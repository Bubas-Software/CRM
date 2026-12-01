import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, migrate, ensureCompany } from './database.mjs';
import { createOAuthHandler } from './oauth.mjs';
import { createMcpHandler } from './mcp.mjs';
const scryptAsync = promisify(scrypt);
const directory = dirname(fileURLToPath(import.meta.url));
const { fields } = JSON.parse(readFileSync(resolve(directory, 'public/schema.json'), 'utf8'));
const port = Number(process.env.CRM_PORT || 4173);
const host = process.env.CRM_HOST || '127.0.0.1';
const publicUrl = new URL(process.env.CRM_PUBLIC_URL || `http://localhost:${port}`);
if (process.env.NODE_ENV === 'production' && publicUrl.protocol !== 'https:') {
  throw new Error('Configure CRM_PUBLIC_URL com HTTPS antes de iniciar em produção.');
}
const cookieName = 'gestivo_crm_session';
const sessionDays = 7;
const inviteHours = 24;
const trustedProxy = process.env.CRM_TRUST_PROXY === '1';

const assets = {
  '/': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'],
  '/metrics.js': ['metrics.js', 'text/javascript'],
  '/mcp-config': ['mcp-config.html', 'text/html'],
  '/mcp-config.js': ['mcp-config.js', 'text/javascript'],
  '/mcp-config.css': ['mcp-config.css', 'text/css'],
  '/schema.json': ['schema.json', 'application/json'],
  '/oauth.css': ['oauth.css', 'text/css'],
  '/logo.png': ['logo.png', 'image/png'],
  '/logo-dark.png': ['logo-dark.png', 'image/png'],
  '/symbol.png': ['symbol.png', 'image/png'],
};
const iconDirectory = resolve(directory, 'public', 'icons');
const iconAssets = {
  '/icons/icons.css': [resolve(iconDirectory, 'icons.css'), 'text/css'],
  '/icons/sprite.svg': [resolve(iconDirectory, 'sprite.svg'), 'image/svg+xml'],
  ...Object.fromEntries(readdirSync(resolve(iconDirectory, 'svg'))
    .filter(file => /^[a-z][a-z0-9-]*\.svg$/u.test(file))
    .map(file => ['/icons/svg/' + file, [resolve(iconDirectory, 'svg', file), 'image/svg+xml']])),
};
const files = Object.fromEntries(Object.entries({ ...assets, ...iconAssets }).map(([url, [file, type]]) => [
  url, [readFileSync(file.startsWith(directory) ? file : resolve(directory, 'public', file)), type],
]));
const buckets = new Map();
const dummySalt = Buffer.alloc(16, 93);
const dummyPasswordHash = await scryptAsync('invalid-login-password', dummySalt, 64);
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

function json(res, status, value, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  });
  res.end(JSON.stringify(value));
}

function securityHeaders(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  if (publicUrl.protocol === 'https:') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

function sameOrigin(req) {
  // A trusted reverse proxy can rewrite Host while preserving the browser's Origin.
  const origin = req.headers.origin;
  const host = req.headers.host;
  const valid = origin === publicUrl.origin && (trustedProxy || host === publicUrl.host);
  const path = new URL(req.url, publicUrl).pathname;
  if (!valid && req.method === 'POST' && path === '/oauth/authorize') {
    console.warn('oauth_authorize_origin_rejected', JSON.stringify({
      expectedOrigin: publicUrl.origin,
      origin: typeof origin === 'string' ? origin.slice(0, 200) : null,
      host: typeof host === 'string' ? host.slice(0, 200) : null,
      fetchSite: typeof req.headers['sec-fetch-site'] === 'string'
        ? req.headers['sec-fetch-site'].slice(0, 40)
        : null,
      trustedProxy,
    }));
  }
  return valid;
}

function requireBrowserMutation(req, res) {
  if (!sameOrigin(req) || req.headers['x-requested-with'] !== 'GestivoCRM') {
    json(res, 403, { error: 'Origem inválida.' });
    return false;
  }
  if (req.headers['content-type'] !== 'application/json') {
    json(res, 415, { error: 'Envie os dados do formulário.' });
    return false;
  }
  return true;
}

function requestIp(req) {
  const remote = req.socket.remoteAddress || 'unknown';
  const isLoopbackProxy = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  if (trustedProxy && isLoopbackProxy && req.headers['x-forwarded-for']) {
    return req.headers['x-forwarded-for'].split(',')[0].trim().slice(0, 80) || remote;
  }
  return remote;
}

function allowAttempt(req, key, limit, intervalMs) {
  const now = Date.now();
  if (buckets.size > 5000) {
    for (const [id, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(id);
  }
  const id = key + ':' + requestIp(req);
  const bucket = buckets.get(id);
  if (!bucket || bucket.resetAt <= now) {
    if (buckets.size >= 10_000) return false;
    buckets.set(id, { count: 1, resetAt: now + intervalMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

function readJson(req) {
  return new Promise((resolveBody, rejectBody) => {
    let body = '';
    req.setEncoding('utf8');
    let tooLarge = false;
    req.on('data', chunk => {
      if (tooLarge) return;
      body += chunk;
      if (body.length > 20_000) {
        tooLarge = true;
        rejectBody(Object.assign(new Error('O formulário excede o limite permitido.'), { status: 413 }));
        body = '';
      }
    });
    req.on('end', () => {
      try {
        const value = JSON.parse(body);
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
        resolveBody(value);
      } catch {
        rejectBody(Object.assign(new Error('Os dados enviados são inválidos.'), { status: 400 }));
      }
    });
    req.on('error', rejectBody);
  });
}

function cleanEmail(value) {
  if (typeof value !== 'string') throw new Error('Informe um e-mail válido.');
  const email = value.trim().toLocaleLowerCase('en-US');
  if (!email || email.length > 254 || !emailPattern.test(email)) throw new Error('Informe um e-mail válido.');
  return email;
}

function validatePassword(value) {
  if (typeof value !== 'string' || [...value].length < 12 || [...value].length > 128 || Buffer.byteLength(value) > 512) {
    throw new Error('A senha deve ter entre 12 e 128 caracteres.');
  }
  return value;
}

function normalizeMoney(value) {
  if (!/^\d{1,12}([,.]\d{1,2})?$/u.test(value)) throw new Error('Confira o valor da assinatura.');
  const [whole, fraction = ''] = value.replace(',', '.').split('.');
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

function validate(kind, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Informe os campos do registro.');
  const data = {};
  for (const field of fields[kind]) {
    const value = body[field.key];
    if (value !== undefined && typeof value !== 'string') throw new Error('Valor inválido em ' + field.label + '.');
    const v = value?.trim() || '';
    const invalid = () => { throw new Error('Confira o campo ' + field.label + '.'); };
    if (!v) { if (field.required) invalid(); continue; }
    if (v.length > 4000 || (field.closed && !field.options.includes(v))) invalid();
    if (field.type === 'date' || field.type === 'month') {
      const day = field.type === 'month' ? v + '-01' : v;
      const parsed = new Date(day + 'T00:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(day) || isNaN(parsed) || parsed.toISOString().slice(0, 10) !== day) invalid();
      if (kind === 'weekly' && field.key === 'A' && parsed.getUTCDay() !== 1) throw new Error('Informe a segunda-feira da semana.');
    }
    if (field.type === 'number' && !/^\d{1,12}$/u.test(v)) invalid();
    if (field.type === 'money') data[field.key] = normalizeMoney(v);
    else if (field.type === 'percent' && (!/^\d{1,3}([,.]\d{1,2})?$/u.test(v) || Number(v.replace(',', '.')) > 100)) invalid();
    else if (field.type === 'url') {
      try { if (!['http:', 'https:'].includes(new URL(v).protocol)) invalid(); } catch { invalid(); }
    }
    if (field.type !== 'money') data[field.key] = v;
  }
  if (kind === 'leads') {
    if (data.I === 'Ganho' && (!data.M || !data.O)) throw new Error('Preencha a data de conversão e o valor da assinatura.');
    if (data.M && !data.O) throw new Error('Informe o valor da assinatura convertida.');
    if (data.P && (!data.M || data.P < data.M)) throw new Error('O cancelamento precisa ocorrer na data da conversão ou depois.');
    if (data.I === 'Perdido' && !data.N) throw new Error('Informe o motivo da perda.');
  }
  return data;
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest();
}

function cookieOptions(maxAge) {
  const secure = publicUrl.protocol === 'https:' ? '; Secure' : '';
  return `${cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function readCookie(req) {
  const cookies = req.headers.cookie?.split(';') || [];
  const value = cookies.map(item => item.trim()).find(item => item.startsWith(cookieName + '='));
  return value?.slice(cookieName.length + 1) || '';
}

async function sessionFor(req) {
  const token = readCookie(req);
  if (!/^[A-Za-z0-9_-]{40,50}$/u.test(token)) return null;
  const result = await pool.query(`SELECT users.id AS user_id, users.company_id, users.role, users.name, users.email
    FROM sessions
    JOIN users ON users.id = sessions.user_id AND users.company_id = sessions.company_id
    WHERE sessions.token_hash = $1 AND sessions.expires_at > now() AND users.status = 'active'`, [tokenHash(token)]);
  return result.rows[0] || null;
}

async function authenticateUser(emailValue, passwordValue) {
  let email = '';
  try { email = cleanEmail(emailValue); } catch { /* Keep the same verification cost for malformed e-mails. */ }
  const password = typeof passwordValue === 'string' ? passwordValue : '';
  const result = email
    ? await pool.query(`SELECT id, company_id, email, name, role, status, password_hash
        FROM users WHERE email = $1 LIMIT 1`, [email])
    : { rows: [] };
  const user = result.rows[0];
  const [algorithm, cost, blockSize, parallelization, encodedSalt, encodedHash] = (user?.password_hash || '').split('$');
  const validHash = algorithm === 'scrypt' && cost === '16384' && blockSize === '8' && parallelization === '1';
  const salt = validHash ? Buffer.from(encodedSalt, 'base64url') : dummySalt;
  const expected = validHash ? Buffer.from(encodedHash, 'base64url') : dummyPasswordHash;
  const actual = await scryptAsync(password.slice(0, 512), salt, 64);
  const verified = actual.length === expected.length && timingSafeEqual(actual, expected);
  if (!user || !verified || user.status !== 'active') return null;
  return {
    user_id: user.id,
    company_id: user.company_id,
    role: user.role,
    name: user.name,
    email: user.email,
  };
}

async function requireSession(req, res, adminOnly = false) {
  const user = await sessionFor(req);
  if (!user) {
    json(res, 401, { error: 'Entre na sua conta para continuar.' });
    return null;
  }
  if (adminOnly && user.role !== 'admin') {
    json(res, 403, { error: 'Esta ação exige acesso de administrador.' });
    return null;
  }
  return user;
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}

function isDuplicate(error) {
  return error.code === '23505';
}

async function transaction(callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const value = await callback(client);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function requestAccess(req, res) {
  if (!allowAttempt(req, 'access-request', 5, 60 * 60_000)) return json(res, 429, { error: 'Tente novamente mais tarde.' });
  const body = await readJson(req);
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = cleanEmail(body.email);
  if (!name || name.length > 150) throw new Error('Informe seu nome.');
  const company = await pool.query("SELECT id FROM companies WHERE slug = 'gestivo'");
  if (!company.rowCount) throw new Error('Não foi possível registrar o pedido.');
  try {
    await pool.query(`INSERT INTO access_requests (id, company_id, name, email)
      SELECT $1, $2, $3, $4
      WHERE NOT EXISTS (SELECT 1 FROM users WHERE company_id = $2 AND email = $4)
      AND NOT EXISTS (SELECT 1 FROM access_requests WHERE company_id = $2 AND email = $4 AND status IN ('pending', 'approved'))`,
    [randomUUID(), company.rows[0].id, name, email]);
  } catch (error) {
    if (!isDuplicate(error)) throw error;
  }
  json(res, 202, { message: 'Se o pedido for elegível, a equipe Gestivo avaliará seu acesso.' });
}

async function login(req, res) {
  if (!allowAttempt(req, 'login', 8, 15 * 60_000)) return json(res, 429, { error: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' });
  const body = await readJson(req);
  const email = cleanEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';
  const user = await authenticateUser(email, password);
  if (!user) return json(res, 401, { error: 'E-mail ou senha inválidos.' });
  const token = randomBytes(32).toString('base64url');
  await pool.query(`INSERT INTO sessions (token_hash, user_id, company_id, expires_at)
    VALUES ($1, $2, $3, now() + ($4::int * interval '1 day'))`, [tokenHash(token), user.user_id, user.company_id, sessionDays]);
  json(res, 200, { user: { id: user.user_id, name: user.name, email: user.email, role: user.role } }, {
    'Set-Cookie': `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${sessionDays * 86400}${publicUrl.protocol === 'https:' ? '; Secure' : ''}`,
  });
}

async function activate(req, res) {
  const body = await readJson(req);
  const token = typeof body.token === 'string' ? body.token : '';
  if (!/^[A-Za-z0-9_-]{40,50}$/u.test(token)) throw new Error('O link de ativação é inválido ou expirou.');
  const password = validatePassword(body.password);
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  const passwordHash = ['scrypt', '16384', '8', '1', salt.toString('base64url'), hash.toString('base64url')].join('$');
  const updated = await transaction(async client => {
    const invitation = await client.query(`SELECT id, provisioned_user_id FROM access_requests
      WHERE activation_token_hash = $1 AND status = 'approved' AND activation_expires_at > now()
      FOR UPDATE`, [tokenHash(token)]);
    if (!invitation.rowCount) throw new Error('O link de ativação é inválido ou expirou.');
    const user = await client.query(`UPDATE users SET password_hash = $1, status = 'active', updated_at = now()
      WHERE id = $2 AND status = 'invited' RETURNING id`, [passwordHash, invitation.rows[0].provisioned_user_id]);
    if (!user.rowCount) throw new Error('O link de ativação é inválido ou expirou.');
    await client.query(`UPDATE access_requests SET activation_token_hash = NULL, activation_expires_at = NULL,
      updated_at = now() WHERE id = $1`, [invitation.rows[0].id]);
    return user.rows[0];
  });
  json(res, 200, { userId: updated.id });
}

async function recordMutation(req, res, user, kind, id) {
  if (req.method === 'DELETE' && id) {
    if (!isUuid(id)) return json(res, 404, { error: 'Registro não encontrado.' });
    const removed = await pool.query(`UPDATE records SET archived_at = now(), updated_at = now(), updated_by = $1
      WHERE id = $2 AND kind = $3 AND company_id = $4 AND archived_at IS NULL`, [user.user_id, id, kind, user.company_id]);
    return removed.rowCount ? json(res, 200, {}) : json(res, 404, { error: 'Registro não encontrado.' });
  }
  if ((req.method !== 'POST' && req.method !== 'PUT') || (req.method === 'PUT' && !id) || (req.method === 'POST' && id)) {
    return json(res, 405, { error: 'Método indisponível.' });
  }
  if (id && !isUuid(id)) return json(res, 404, { error: 'Registro não encontrado.' });
  const body = await readJson(req);
  const data = validate(kind, body);
  const signatureAmount = kind === 'leads' && data.O ? data.O : null;
  const recordData = { ...data };
  if (kind === 'leads') delete recordData.O;
  if (req.method === 'POST') {
    const created = await pool.query(`INSERT INTO records
      (id, company_id, kind, data, signature_amount, created_by, updated_by)
      VALUES ($1, $2, $3, $4::jsonb, $5::numeric, $6, $6)
      RETURNING id, kind, data, signature_amount::text AS signature_amount, created_at, updated_at`,
    [randomUUID(), user.company_id, kind, JSON.stringify(recordData), signatureAmount, user.user_id]);
    return json(res, 201, mapRecord(created.rows[0]));
  }
  const updated = await pool.query(`UPDATE records SET data = $1::jsonb, signature_amount = $2::numeric,
    updated_at = now(), updated_by = $3
    WHERE id = $4 AND kind = $5 AND company_id = $6 AND archived_at IS NULL
    RETURNING id, kind, data, signature_amount::text AS signature_amount, created_at, updated_at`,
  [JSON.stringify(recordData), signatureAmount, user.user_id, id, kind, user.company_id]);
  return updated.rowCount ? json(res, 200, mapRecord(updated.rows[0])) : json(res, 404, { error: 'Registro não encontrado.' });
}

function mapRecord(row) {
  const data = row.data;
  if (row.kind === 'leads' && row.signature_amount !== null) data.O = row.signature_amount;
  return { id: row.id, kind: row.kind, data, createdAt: row.created_at, updatedAt: row.updated_at };
}

async function adminRequests(req, res, user, action, id) {
  if (req.method === 'GET' && !id && action === undefined) {
    const result = await pool.query(`SELECT id, name, email, status, created_at, updated_at
      FROM access_requests WHERE company_id = $1 ORDER BY created_at DESC LIMIT 300`, [user.company_id]);
    return json(res, 200, result.rows);
  }
  if (req.method !== 'POST' || !id || !isUuid(id) || !['approve', 'reject'].includes(action)) {
    return json(res, 405, { error: 'Método indisponível.' });
  }
  if (action === 'reject') {
    const result = await pool.query(`UPDATE access_requests SET status = 'rejected', reviewed_by = $1,
      reviewed_at = now(), activation_token_hash = NULL, activation_expires_at = NULL, updated_at = now()
      WHERE id = $2 AND company_id = $3 AND status = 'pending'`, [user.user_id, id, user.company_id]);
    return result.rowCount ? json(res, 200, {}) : json(res, 404, { error: 'Pedido não encontrado ou já analisado.' });
  }
  const activationToken = randomBytes(32).toString('base64url');
  const provisionedUserId = randomUUID();
  try {
    await transaction(async client => {
      const request = await client.query(`SELECT id, email, name FROM access_requests
        WHERE id = $1 AND company_id = $2 AND status = 'pending' FOR UPDATE`, [id, user.company_id]);
      if (!request.rowCount) throw Object.assign(new Error('Pedido não encontrado ou já analisado.'), { status: 404 });
      await client.query(`INSERT INTO users (id, company_id, email, name, role, status)
        VALUES ($1, $2, $3, $4, 'member', 'invited')`, [provisionedUserId, user.company_id, request.rows[0].email, request.rows[0].name]);
      await client.query(`UPDATE access_requests SET status = 'approved', provisioned_user_id = $1,
        activation_token_hash = $2, activation_expires_at = now() + interval '${inviteHours} hours',
        reviewed_by = $3, reviewed_at = now(), updated_at = now()
        WHERE id = $4`, [provisionedUserId, tokenHash(activationToken), user.user_id, id]);
    });
  } catch (error) {
    if (isDuplicate(error)) return json(res, 409, { error: 'Já existe uma conta ou convite para este e-mail.' });
    throw error;
  }
  return json(res, 200, { activationToken, expiresAt: new Date(Date.now() + inviteHours * 3600_000).toISOString() });
}

async function adminUsers(req, res, user, action, id) {
  if (req.method === 'GET' && !id && action === undefined) {
    const result = await pool.query(`SELECT id, email, name, role, status, created_at, updated_at
      FROM users WHERE company_id = $1 ORDER BY created_at ASC`, [user.company_id]);
    return json(res, 200, result.rows);
  }
  if (req.method !== 'POST' || !id || !isUuid(id) || !['disable', 'enable', 'resend'].includes(action)) {
    return json(res, 405, { error: 'Método indisponível.' });
  }
  if (action === 'disable') {
    const result = await pool.query(`UPDATE users SET status = 'disabled', updated_at = now()
      WHERE id = $1 AND company_id = $2 AND role = 'member' AND status = 'active'`, [id, user.company_id]);
    if (!result.rowCount) return json(res, 404, { error: 'Usuário não encontrado.' });
    await pool.query('DELETE FROM sessions WHERE user_id = $1 AND company_id = $2', [id, user.company_id]);
    await pool.query(`UPDATE mcp_oauth_tokens SET revoked_at = now(), updated_at = now()
      WHERE user_id = $1 AND company_id = $2 AND revoked_at IS NULL`, [id, user.company_id]);
    return json(res, 200, {});
  }
  if (action === 'enable') {
    const result = await pool.query(`UPDATE users SET status = 'active', updated_at = now()
      WHERE id = $1 AND company_id = $2 AND role = 'member' AND status = 'disabled'
      AND password_hash IS NOT NULL`, [id, user.company_id]);
    return result.rowCount ? json(res, 200, {}) : json(res, 404, { error: 'Usuário encontrado sem acesso suspenso.' });
  }
  const activationToken = randomBytes(32).toString('base64url');
  const result = await pool.query(`UPDATE access_requests SET activation_token_hash = $1,
    activation_expires_at = now() + interval '${inviteHours} hours', updated_at = now()
    WHERE provisioned_user_id = $2 AND company_id = $3 AND status = 'approved'
      AND EXISTS (SELECT 1 FROM users WHERE id = $2 AND company_id = $3 AND status = 'invited')
    RETURNING id`, [tokenHash(activationToken), id, user.company_id]);
  return result.rowCount ? json(res, 200, { activationToken, expiresAt: new Date(Date.now() + inviteHours * 3600_000).toISOString() })
    : json(res, 404, { error: 'Convite ativo não encontrado.' });
}

function methodNotAllowed(res) {
  return json(res, 405, { error: 'Método indisponível.' });
}

const oauth = createOAuthHandler({
  pool,
  publicUrl,
  sessionFor,
  authenticateUser,
  tokenHash,
  allowAttempt,
  sameOrigin,
  readJson,
  transaction,
  enabled: process.env.CRM_MCP_ENABLED === '1',
});
const mcp = createMcpHandler({ pool, fields, validate, transaction });

async function handle(req, res) {
  securityHeaders(res);
  const pathname = new URL(req.url, publicUrl).pathname;
  if (req.headers.host !== publicUrl.host) return json(res, 400, { error: 'Endereço inválido.' });

  const oauthResult = await oauth.handle(req, res, pathname);
  if (oauthResult === true || oauthResult?.authenticated === false) return;
  if (oauthResult?.authenticated) return mcp.handle(req, res, oauthResult.auth);

  if (req.method === 'GET' && Object.hasOwn(files, pathname)) {
    const [body, type] = files[pathname];
    res.writeHead(200, { 'Content-Type': type + (type.startsWith('image') ? '' : '; charset=utf-8') });
    return res.end(body);
  }
  if (pathname === '/api/auth/login' && req.method === 'POST') {
    if (!requireBrowserMutation(req, res)) return;
    return login(req, res);
  }
  if (pathname === '/api/auth/request-access' && req.method === 'POST') {
    if (!requireBrowserMutation(req, res)) return;
    return requestAccess(req, res);
  }
  if (pathname === '/api/auth/activate' && req.method === 'POST') {
    if (!requireBrowserMutation(req, res)) return;
    return activate(req, res);
  }
  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    if (!requireBrowserMutation(req, res)) return;
    const token = readCookie(req);
    if (token) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash(token)]);
    return json(res, 200, {}, { 'Set-Cookie': cookieOptions(0) });
  }
  if (pathname === '/api/auth/me' && req.method === 'GET') {
    const user = await sessionFor(req);
    return json(res, 200, user ? { authenticated: true, user } : { authenticated: false });
  }
  if (pathname === '/api/mcp/tokens') {
    if (!oauth.enabled) return json(res, 404, { error: 'A conexão MCP está desativada.' });
    if (req.method !== 'GET' && req.method !== 'POST') return methodNotAllowed(res);
    if (req.method === 'POST' && !requireBrowserMutation(req, res)) return;
    const user = await requireSession(req, res);
    if (!user) return;
    if (req.method === 'GET') return json(res, 200, await oauth.listLocalTokens(user));
    if (!allowAttempt(req, 'mcp-token-create', 10, 60 * 60_000)) {
      return json(res, 429, { error: 'Muitas conexões foram criadas. Tente novamente mais tarde.' });
    }
    const body = await readJson(req);
    const created = await oauth.createLocalToken(user, body);
    return json(res, 201, created);
  }
  const mcpTokenMatch = /^\/api\/mcp\/tokens\/([0-9a-f-]{36})$/iu.exec(pathname);
  if (mcpTokenMatch) {
    if (!oauth.enabled) return json(res, 404, { error: 'A conexão MCP está desativada.' });
    if (req.method !== 'DELETE') return methodNotAllowed(res);
    if (!requireBrowserMutation(req, res)) return;
    const user = await requireSession(req, res);
    if (!user) return;
    const revoked = await oauth.revokeLocalToken(user, mcpTokenMatch[1]);
    return revoked ? json(res, 200, {}) : json(res, 404, { error: 'A conexão não foi encontrada.' });
  }
  if (pathname === '/api/records' && req.method === 'GET') {
    const user = await requireSession(req, res);
    if (!user) return;
    const result = await pool.query(`SELECT id, kind, data, signature_amount::text AS signature_amount, created_at, updated_at
      FROM records WHERE company_id = $1 AND archived_at IS NULL ORDER BY created_at DESC`, [user.company_id]);
    return json(res, 200, result.rows.map(mapRecord));
  }
  const adminMatch = /^\/api\/admin\/(requests|users)(?:\/([0-9a-f-]{36})(?:\/(approve|reject|disable|enable|resend))?)?$/iu.exec(pathname);
  if (adminMatch) {
    if (req.method !== 'GET' && !requireBrowserMutation(req, res)) return;
    const user = await requireSession(req, res, true);
    if (!user) return;
    const [, kind, id, action] = adminMatch;
    if (!id && action) return methodNotAllowed(res);
    return kind === 'requests'
      ? adminRequests(req, res, user, action, id)
      : adminUsers(req, res, user, action, id);
  }
  const recordMatch = /^\/api\/records\/([a-z]+)(?:\/([0-9a-f-]{36}))?$/u.exec(pathname);
  if (recordMatch && Object.hasOwn(fields, recordMatch[1])) {
    if (req.method !== 'GET' && !requireBrowserMutation(req, res)) return;
    const user = await requireSession(req, res);
    if (!user) return;
    return recordMutation(req, res, user, recordMatch[1], recordMatch[2]);
  }
  return json(res, 404, { error: 'Página não encontrada.' });
}

await migrate();
await ensureCompany();
const server = createServer((req, res) => {
  handle(req, res).catch(error => {
    if (res.headersSent) return res.destroy();
    const databaseError = /^[0-9A-Z]{5}$/u.test(error.code || '');
    const status = error.status || (error.code === '23505' ? 409 : databaseError ? 500 : error.code ? 503 : 400);
    json(res, status, { error: status >= 500 ? 'O serviço está temporariamente indisponível.'
      : error.message || 'Não foi possível concluir a solicitação.' });
  });
});

server.listen(port, host, () => console.log(`Gestivo CRM disponível em ${publicUrl.origin}`));

async function shutdown() {
  server.close();
  await pool.end();
}
process.once('SIGINT', () => shutdown().then(() => process.exit(0)));
process.once('SIGTERM', () => shutdown().then(() => process.exit(0)));
