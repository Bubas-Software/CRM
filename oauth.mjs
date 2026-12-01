import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

const READ_SCOPE = 'crm:read';
const WRITE_SCOPE = 'crm:write';
const REFRESH_SCOPE = 'offline_access';
const ACCESS_TOKEN_SECONDS = 60 * 60;
const REFRESH_TOKEN_DAYS = 30;
const AUTHORIZATION_CODE_SECONDS = 5 * 60;
const AUTHORIZATION_FLOW_MINUTES = 15;

function hash(value) {
  return createHash('sha256').update(value).digest();
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/gu, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function isSafeRedirectUri(value) {
  if (typeof value !== 'string' || value.length > 1000) return false;
  if (value === 'https://chatgpt.com/connector_platform_oauth_redirect'
    || /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,120}$/u.test(value)
    || value === 'https://claude.ai/api/mcp/auth_callback') return true;
  return false;
}

function displayClientName(redirectUri) {
  const hostname = new URL(redirectUri).hostname;
  if (hostname === 'chatgpt.com') return 'ChatGPT';
  if (hostname === 'claude.ai') return 'Claude';
  return 'Aplicativo MCP';
}

function redirectToClient(res, redirectUri, values, status = 302) {
  const callback = new URL(redirectUri);
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null) callback.searchParams.set(key, value);
  }
  res.writeHead(status, { Location: callback.href, 'Cache-Control': 'no-store' });
  res.end();
}

function html(res, status, value) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  res.end(value);
}

function oauthResponse(res, status, value, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
    ...extraHeaders,
  });
  res.end(JSON.stringify(value));
}

function page({ flowId, csrf, clientName, user, message, scopes = [] }) {
  const safeClientName = escapeHtml(clientName);
  const safeMessage = message ? `<p class="message" role="alert">${escapeHtml(message)}</p>` : '';
  const hasWriteAccess = scopes.includes(WRITE_SCOPE);
  const persistence = scopes.includes(REFRESH_SCOPE)
    ? '<p class="footnote">A conexão poderá ser renovada por até 30 dias. Contas suspensas perdem imediatamente o acesso aos tokens.</p>'
    : '';
  const accessDescription = hasWriteAccess
    ? `${safeClientName} poderá consultar, criar, atualizar e arquivar leads, itens do calendário, tarefas de produção, métricas, metas e relatórios do CRM em nome desta conta.`
    : `${safeClientName} poderá consultar leads, calendário de conteúdo, produção, desempenho, metas e relatórios do CRM em nome desta conta.`;
  const loginDescription = hasWriteAccess
    ? 'Entre na sua conta do CRM para revisar e autorizar o acesso de leitura e escrita solicitado.'
    : 'Entre na sua conta do CRM para autorizar o acesso de leitura solicitado.';
  const approvalLabel = hasWriteAccess ? 'Autorizar acesso de leitura e escrita' : 'Autorizar acesso de leitura';
  const identity = user
    ? `<p class="identity">Conectado como <strong>${escapeHtml(user.name)}</strong><br><span>${escapeHtml(user.email)}</span></p>`
    : '';
  const form = user
    ? `<p class="permission">${accessDescription}</p>
      <form action="/oauth/authorize" method="post">
        <input type="hidden" name="flow_id" value="${escapeHtml(flowId)}">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <button class="primary" type="submit" name="action" value="approve">${approvalLabel}</button>
        <button class="secondary" type="submit" name="action" value="deny">Recusar</button>
      </form>`
    : `<p class="permission">${loginDescription}</p>
      <form action="/oauth/authorize" method="post" class="login-form">
        <input type="hidden" name="flow_id" value="${escapeHtml(flowId)}">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <input type="hidden" name="action" value="login">
        <label for="email">E-mail</label>
        <input id="email" name="email" type="email" autocomplete="username" maxlength="254" required>
        <label for="password">Senha</label>
        <input id="password" name="password" type="password" autocomplete="current-password" maxlength="128" required>
        <button class="primary" type="submit">Continuar</button>
      </form>`;
  return `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Autorizar acesso · Gestivo CRM</title><link rel="stylesheet" href="/oauth.css"></head>
<body><main class="card"><img class="logo" src="/logo-dark.png" alt="Gestivo"><p class="eyebrow">Conexão segura</p><h1>Autorizar acesso ao CRM</h1><p class="intro"><strong>${safeClientName}</strong> solicitou acesso ao Gestivo CRM.</p>${identity}${safeMessage}${persistence}${form}<p class="footnote">A senha é usada somente para autenticar esta etapa. Ela não é compartilhada com o aplicativo conectado.</p></main></body>
</html>`;
}

function readForm(req) {
  return new Promise((resolveForm, rejectForm) => {
    if (!/^application\/x-www-form-urlencoded(?:\s*;|$)/iu.test(req.headers['content-type'] || '')) {
      rejectForm(Object.assign(new Error('Tipo de formulário inválido.'), { status: 415 }));
      return;
    }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 20_000) {
        req.destroy();
        rejectForm(Object.assign(new Error('O formulário excede o limite permitido.'), { status: 413 }));
      }
    });
    req.on('end', () => resolveForm(new URLSearchParams(body)));
    req.on('error', rejectForm);
  });
}

function single(form, key, maxLength = 2000) {
  const values = form.getAll(key);
  if (values.length !== 1 || values[0].length > maxLength) return '';
  return values[0];
}

function oauthError(res, error, description, status = 400) {
  return oauthResponse(res, status, { error, error_description: description });
}

function oauthTokenError(res, error, description, status = 400) {
  console.warn('mcp_oauth_token_rejected', JSON.stringify({ error }));
  return oauthError(res, error, description, status);
}

function validClientMetadata(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const redirectUris = body.redirect_uris;
  if (!Array.isArray(redirectUris) || redirectUris.length < 1 || redirectUris.length > 5
    || !redirectUris.every(isSafeRedirectUri) || new Set(redirectUris).size !== redirectUris.length) return null;

  const grantTypes = body.grant_types === undefined ? ['authorization_code'] : body.grant_types;
  const responseTypes = body.response_types === undefined ? ['code'] : body.response_types;
  if (!Array.isArray(grantTypes) || grantTypes.length < 1
    || !grantTypes.every(value => ['authorization_code', 'refresh_token'].includes(value))
    || !grantTypes.includes('authorization_code')) return null;
  if (!Array.isArray(responseTypes) || responseTypes.length !== 1 || responseTypes[0] !== 'code') return null;
  if (body.token_endpoint_auth_method !== undefined && body.token_endpoint_auth_method !== 'none') return null;

  const clientName = typeof body.client_name === 'string' ? body.client_name.trim().slice(0, 120) : '';
  return {
    clientName: clientName || 'Aplicativo MCP',
    redirectUris,
    grantTypes: [...new Set(grantTypes)],
    responseTypes,
  };
}

function validScope(scopeText) {
  const requested = [...new Set((scopeText || READ_SCOPE).split(/\s+/u).filter(Boolean))];
  if (!requested.includes(READ_SCOPE)
    || requested.some(scope => ![READ_SCOPE, WRITE_SCOPE, REFRESH_SCOPE].includes(scope))) return null;
  return requested;
}

export function createOAuthHandler({
  pool,
  publicUrl,
  sessionFor,
  authenticateUser,
  tokenHash,
  allowAttempt,
  sameOrigin,
  readJson,
  transaction,
  enabled,
}) {
  const issuer = publicUrl.origin;
  const resource = new URL('/mcp', issuer).href;
  const acceptedResources = [resource, issuer];
  const resourceMetadataUrl = new URL('/.well-known/oauth-protected-resource/mcp', issuer).href;
  const endpoints = {
    authorization_endpoint: new URL('/oauth/authorize', issuer).href,
    token_endpoint: new URL('/oauth/token', issuer).href,
    registration_endpoint: new URL('/oauth/register', issuer).href,
    revocation_endpoint: new URL('/oauth/revoke', issuer).href,
  };

  async function getClient(clientId) {
    if (typeof clientId !== 'string' || clientId.length > 160) return null;
    const result = await pool.query(`SELECT client_id, client_name, redirect_uris, grant_types, response_types,
        token_endpoint_auth_method
      FROM mcp_oauth_clients WHERE client_id = $1`, [clientId]);
    return result.rows[0] || null;
  }

  async function authorizeGet(req, res, requestUrl) {
    const params = requestUrl.searchParams;
    for (const key of ['client_id', 'redirect_uri', 'response_type', 'state', 'code_challenge', 'code_challenge_method', 'scope', 'resource']) {
      if (params.getAll(key).length > 1) {
        return html(res, 400, page({ clientName: 'Cliente MCP', message: 'A solicitação de autorização não é válida.' }));
      }
    }
    const clientId = params.get('client_id') || '';
    const redirectUri = params.get('redirect_uri') || '';
    const client = await getClient(clientId);
    if (!client || !client.redirect_uris.includes(redirectUri) || !isSafeRedirectUri(redirectUri)) {
      return html(res, 400, page({ clientName: 'Cliente MCP', message: 'A solicitação de autorização não é válida.' }));
    }

    const state = params.get('state') || '';
    const codeChallenge = params.get('code_challenge') || '';
    const codeChallengeMethod = params.get('code_challenge_method') || '';
    const responseType = params.get('response_type') || '';
    const requestedResource = params.get('resource') || resource;
    const scopes = validScope(params.get('scope') || '');
    if (responseType !== 'code' || state.length < 1 || state.length > 512 || /[\r\n]/u.test(state)) {
      return redirectToClient(res, redirectUri, { error: 'invalid_request', error_description: 'Solicitação OAuth inválida.', state, iss: issuer });
    }
    if (!/^[A-Za-z0-9_-]{43}$/u.test(codeChallenge) || codeChallengeMethod !== 'S256') {
      return redirectToClient(res, redirectUri, { error: 'invalid_request', error_description: 'PKCE S256 é obrigatório.', state, iss: issuer });
    }
    if (!acceptedResources.includes(requestedResource)) {
      return redirectToClient(res, redirectUri, { error: 'invalid_target', error_description: 'O recurso solicitado não é este CRM.', state, iss: issuer });
    }
    if (!scopes) {
      return redirectToClient(res, redirectUri, { error: 'invalid_scope', error_description: 'O CRM exige crm:read e aceita crm:write e offline_access como escopos adicionais.', state, iss: issuer });
    }
    if (scopes.includes(REFRESH_SCOPE) && !client.grant_types.includes('refresh_token')) {
      return redirectToClient(res, redirectUri, { error: 'invalid_scope', error_description: 'O aplicativo não habilitou renovação de acesso.', state, iss: issuer });
    }

    await pool.query('DELETE FROM mcp_oauth_flows WHERE expires_at <= now() OR consumed_at IS NOT NULL');
    const id = randomUUID();
    const csrf = randomBytes(32).toString('base64url');
    const user = await sessionFor(req);
    await pool.query(`INSERT INTO mcp_oauth_flows
      (id, csrf_token_hash, client_id, redirect_uri, state, code_challenge, scopes, resource,
       user_id, company_id, expires_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now() + ($11::int * interval '1 minute'))`,
    [id, tokenHash(csrf), clientId, redirectUri, state, codeChallenge, scopes, resource,
      user?.user_id || null, user?.company_id || null, AUTHORIZATION_FLOW_MINUTES]);

    return html(res, 200, page({ flowId: id, csrf, clientName: displayClientName(redirectUri), user, scopes }));
  }

  async function authorizePost(req, res) {
    // Some embedded browsers send an opaque Origin value for a same-origin form POST.
    // This exception is limited to the public host and the browser's same-origin
    // Fetch Metadata signal; the per-flow CSRF token is still checked below.
    const originIsOpaque = !req.headers.origin || req.headers.origin === 'null';
    const sameOriginFormFallback = originIsOpaque
      && req.headers['sec-fetch-site'] === 'same-origin'
      && req.headers.host === publicUrl.host;
    if (!sameOriginFormFallback && !sameOrigin(req)) {
      return oauthResponse(res, 403, { error: 'A origem desta solicitação é inválida.' });
    }
    const form = await readForm(req);
    const flowId = single(form, 'flow_id', 36);
    const csrf = single(form, 'csrf', 64);
    const action = single(form, 'action', 16);
    if (!/^[0-9a-f-]{36}$/iu.test(flowId) || !/^[A-Za-z0-9_-]{40,50}$/u.test(csrf)) {
      return html(res, 400, page({ clientName: 'Cliente MCP', message: 'A solicitação expirou. Volte ao aplicativo e tente novamente.' }));
    }
    const flowResult = await pool.query(`SELECT * FROM mcp_oauth_flows
      WHERE id = $1 AND csrf_token_hash = $2 AND expires_at > now() AND consumed_at IS NULL`,
    [flowId, tokenHash(csrf)]);
    const flow = flowResult.rows[0];
    if (!flow) return html(res, 400, page({ clientName: 'Cliente MCP', message: 'A solicitação expirou. Volte ao aplicativo e tente novamente.' }));

    if (action === 'login' && !flow.user_id) {
      if (!allowAttempt(req, 'oauth-login', 8, 15 * 60_000)) {
        return html(res, 429, page({ flowId, csrf, clientName: displayClientName(flow.redirect_uri), scopes: flow.scopes, message: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' }));
      }
      const email = single(form, 'email', 254);
      const password = single(form, 'password', 128);
      const user = await authenticateUser(email, password);
      if (!user) return html(res, 401, page({ flowId, csrf, clientName: displayClientName(flow.redirect_uri), scopes: flow.scopes, message: 'E-mail ou senha inválidos.' }));
      await pool.query(`UPDATE mcp_oauth_flows SET user_id = $1, company_id = $2, updated_at = now()
        WHERE id = $3 AND csrf_token_hash = $4 AND expires_at > now() AND consumed_at IS NULL`,
      [user.user_id, user.company_id, flowId, tokenHash(csrf)]);
      return html(res, 200, page({ flowId, csrf, clientName: displayClientName(flow.redirect_uri), user, scopes: flow.scopes }));
    }

    if (action !== 'approve' && action !== 'deny') {
      return html(res, 400, page({ clientName: displayClientName(flow.redirect_uri), scopes: flow.scopes, message: 'A ação solicitada é inválida.' }));
    }
    if (action === 'deny') {
      await pool.query(`UPDATE mcp_oauth_flows SET consumed_at = now(), updated_at = now()
        WHERE id = $1 AND csrf_token_hash = $2 AND consumed_at IS NULL`, [flowId, tokenHash(csrf)]);
      return redirectToClient(res, flow.redirect_uri, {
        error: 'access_denied', error_description: 'O usuário recusou o acesso.', state: flow.state, iss: issuer,
      }, 303);
    }
    if (!flow.user_id || !flow.company_id) {
      return html(res, 401, page({ flowId, csrf, clientName: displayClientName(flow.redirect_uri), scopes: flow.scopes, message: 'Entre na sua conta antes de autorizar.' }));
    }

    const code = randomBytes(32).toString('base64url');
    try {
      await transaction(async client => {
      const lockedFlow = await client.query(`SELECT * FROM mcp_oauth_flows
        WHERE id = $1 AND csrf_token_hash = $2 AND expires_at > now() AND consumed_at IS NULL FOR UPDATE`,
      [flowId, tokenHash(csrf)]);
      if (!lockedFlow.rowCount) throw new Error('expired_flow');
      const activeUser = await client.query(`SELECT 1 FROM users
        WHERE id = $1 AND company_id = $2 AND status = 'active'`, [flow.user_id, flow.company_id]);
      if (!activeUser.rowCount) throw new Error('inactive_user');
      await client.query(`INSERT INTO mcp_oauth_codes
        (code_hash, client_id, redirect_uri, code_challenge, scopes, resource, user_id, company_id, expires_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + ($9::int * interval '1 second'))`,
      [tokenHash(code), flow.client_id, flow.redirect_uri, flow.code_challenge, flow.scopes, flow.resource,
        flow.user_id, flow.company_id, AUTHORIZATION_CODE_SECONDS]);
      await client.query('UPDATE mcp_oauth_flows SET consumed_at = now(), updated_at = now() WHERE id = $1', [flowId]);
      });
    } catch (error) {
      if (error.message === 'inactive_user') {
        return html(res, 401, page({ clientName: displayClientName(flow.redirect_uri), scopes: flow.scopes, message: 'Esta conta não está ativa.' }));
      }
      return html(res, 400, page({ clientName: displayClientName(flow.redirect_uri), scopes: flow.scopes, message: 'A solicitação expirou. Volte ao aplicativo e tente novamente.' }));
    }

    return redirectToClient(res, flow.redirect_uri, { code, state: flow.state, iss: issuer }, 303);
  }

  async function registerClient(req, res) {
    if (!allowAttempt(req, 'oauth-register', 30, 60 * 60_000)) return oauthError(res, 'temporarily_unavailable', 'Tente novamente mais tarde.', 429);
    if (!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type'] || '')) {
      return oauthError(res, 'invalid_client_metadata', 'Envie os metadados do cliente em JSON.', 415);
    }
    const body = await readJson(req);
    const metadata = validClientMetadata(body);
    if (!metadata) return oauthError(res, 'invalid_client_metadata', 'Metadados do cliente ou URLs de retorno não permitidos.');
    const clientId = randomUUID();
    await pool.query(`INSERT INTO mcp_oauth_clients
      (client_id, client_name, redirect_uris, grant_types, response_types, token_endpoint_auth_method)
      VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, 'none')`,
    [clientId, metadata.clientName, JSON.stringify(metadata.redirectUris), JSON.stringify(metadata.grantTypes), JSON.stringify(metadata.responseTypes)]);
    return oauthResponse(res, 201, {
      client_id: clientId,
      client_name: metadata.clientName,
      redirect_uris: metadata.redirectUris,
      grant_types: metadata.grantTypes,
      response_types: metadata.responseTypes,
      token_endpoint_auth_method: 'none',
      client_id_issued_at: Math.floor(Date.now() / 1000),
    });
  }

  async function issueToken(client, user, scopes, tokenResource, db = pool, refreshExpiresAt = null) {
    const accessToken = randomBytes(32).toString('base64url');
    const refreshToken = client.grant_types.includes('refresh_token') ? randomBytes(32).toString('base64url') : null;
    await db.query(`INSERT INTO mcp_oauth_tokens
      (access_token_hash, refresh_token_hash, client_id, scopes, resource, user_id, company_id,
       access_expires_at, refresh_expires_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7,
        now() + ($8::int * interval '1 second'),
        COALESCE($10::timestamptz, now() + ($9::int * interval '1 day')))` ,
    [tokenHash(accessToken), refreshToken ? tokenHash(refreshToken) : null, client.client_id,
      scopes, tokenResource, user.user_id || user.id, user.company_id,
      ACCESS_TOKEN_SECONDS, REFRESH_TOKEN_DAYS, refreshExpiresAt]);
    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_SECONDS,
      ...(refreshToken ? { refresh_token: refreshToken } : {}),
      scope: scopes.join(' '),
    };
  }

  async function token(req, res) {
    console.info('mcp_oauth_token_request_received');
    const form = await readForm(req);
    if (req.headers.authorization) return oauthTokenError(res, 'invalid_client', 'Este servidor aceita clientes públicos com PKCE.');
    if (form.getAll('resource').length > 1) return oauthTokenError(res, 'invalid_request', 'Informe um único recurso.');
    const grantType = single(form, 'grant_type', 80);
    const clientId = single(form, 'client_id', 160);
    const client = await getClient(clientId);
    if (!client || client.token_endpoint_auth_method !== 'none') return oauthTokenError(res, 'invalid_client', 'Cliente OAuth inválido.', 401);

    if (grantType === 'authorization_code') {
      const code = single(form, 'code', 100);
      const redirectUri = single(form, 'redirect_uri', 1000);
      const verifier = single(form, 'code_verifier', 128);
      const codeHash = tokenHash(code);
      try {
        let result;
        await transaction(async db => {
        const found = await db.query(`SELECT code.*, users.id AS active_user_id
          FROM mcp_oauth_codes AS code
          JOIN users ON users.id = code.user_id AND users.company_id = code.company_id AND users.status = 'active'
          WHERE code.code_hash = $1 AND code.client_id = $2 AND code.redirect_uri = $3
            AND code.expires_at > now() AND code.consumed_at IS NULL FOR UPDATE OF code`,
        [codeHash, clientId, redirectUri]);
        if (!found.rowCount) throw new Error('invalid_grant');
        const authorization = found.rows[0];
        if (!/^[A-Za-z0-9._~-]{43,128}$/u.test(verifier)) throw new Error('invalid_grant');
        const actualChallenge = hash(verifier).toString('base64url');
        const expectedBuffer = Buffer.from(authorization.code_challenge);
        const actualBuffer = Buffer.from(actualChallenge);
        if (expectedBuffer.length !== actualBuffer.length || !timingSafeEqual(expectedBuffer, actualBuffer)) throw new Error('invalid_grant');
        const requestedResource = single(form, 'resource', 1000) || authorization.resource;
        if (requestedResource !== authorization.resource) throw new Error('invalid_target');
        await db.query('UPDATE mcp_oauth_codes SET consumed_at = now(), updated_at = now() WHERE code_hash = $1', [codeHash]);
        const issued = await issueToken(client, { user_id: authorization.user_id, company_id: authorization.company_id }, authorization.scopes, authorization.resource, db);
        result = issued;
        });
        console.info('mcp_oauth_token_issued', JSON.stringify({ grant_type: 'authorization_code' }));
        return oauthResponse(res, 200, result);
      } catch (error) {
        return oauthTokenError(res, error.message === 'invalid_target' ? 'invalid_target' : 'invalid_grant', 'Código inválido, expirado ou já utilizado.');
      }
    }

    if (grantType === 'refresh_token') {
      if (!client.grant_types.includes('refresh_token')) return oauthTokenError(res, 'unauthorized_client', 'Este cliente não habilitou renovação de token.');
      const refreshToken = single(form, 'refresh_token', 100);
      const presentedResource = single(form, 'resource', 1000);
      try {
        let issued;
        await transaction(async db => {
        const found = await db.query(`SELECT token.*, users.id AS active_user_id
          FROM mcp_oauth_tokens AS token
          JOIN users ON users.id = token.user_id AND users.company_id = token.company_id AND users.status = 'active'
          WHERE token.refresh_token_hash = $1 AND token.client_id = $2 AND token.revoked_at IS NULL
            AND token.refresh_expires_at > now() FOR UPDATE OF token`, [tokenHash(refreshToken), clientId]);
        if (!found.rowCount) throw new Error('invalid_grant');
        const old = found.rows[0];
        if (presentedResource && presentedResource !== old.resource) throw new Error('invalid_target');
        await db.query('UPDATE mcp_oauth_tokens SET revoked_at = now(), updated_at = now() WHERE access_token_hash = $1', [old.access_token_hash]);
        issued = await issueToken(client,
          { user_id: old.user_id, company_id: old.company_id }, old.scopes, old.resource, db, old.refresh_expires_at);
        });
        console.info('mcp_oauth_token_issued', JSON.stringify({ grant_type: 'refresh_token' }));
        return oauthResponse(res, 200, issued);
      } catch (error) {
        return oauthTokenError(res, error.message === 'invalid_target' ? 'invalid_target' : 'invalid_grant', 'Token inválido, expirado ou já renovado.');
      }
    }

    return oauthTokenError(res, 'unsupported_grant_type', 'Tipo de autorização não suportado.');
  }

  async function revoke(req, res) {
    const form = await readForm(req);
    const clientId = single(form, 'client_id', 160);
    const tokenValue = single(form, 'token', 100);
    if (tokenValue) {
      const digest = tokenHash(tokenValue);
      await pool.query(`UPDATE mcp_oauth_tokens SET revoked_at = now(), updated_at = now()
        WHERE (access_token_hash = $1 OR refresh_token_hash = $1) AND revoked_at IS NULL
          AND ($2 = '' OR client_id = $2)`, [digest, clientId]);
    }
    res.writeHead(200, { 'Cache-Control': 'no-store', Pragma: 'no-cache' });
    res.end();
  }

  async function authenticateAccessToken(req, res) {
    const header = req.headers.authorization || '';
    const match = /^Bearer ([A-Za-z0-9_-]{40,60})$/u.exec(header);
    if (!match) {
      oauthResponse(res, 401, { error: 'authorization_required' }, {
        'WWW-Authenticate': `Bearer resource_metadata="${resourceMetadataUrl}", scope="${READ_SCOPE} ${WRITE_SCOPE}"`,
      });
      return null;
    }
    if (match[1].startsWith('gcrm_')) {
      const result = await pool.query(`SELECT token.id, token.scopes, token.expires_at,
          users.id AS user_id, users.company_id, users.role, users.name, users.email
        FROM mcp_api_tokens AS token
        JOIN users ON users.id = token.user_id AND users.company_id = token.company_id
        WHERE token.token_hash = $1 AND token.revoked_at IS NULL
          AND token.expires_at > now() AND users.status = 'active'`, [tokenHash(match[1])]);
      const record = result.rows[0];
      if (!record || !record.scopes.includes(READ_SCOPE)) {
        oauthResponse(res, 401, { error: 'invalid_token' }, {
          'WWW-Authenticate': `Bearer error="invalid_token", resource_metadata="${resourceMetadataUrl}", scope="${READ_SCOPE} ${WRITE_SCOPE}"`,
        });
        return null;
      }
      await pool.query('UPDATE mcp_api_tokens SET last_used_at = now(), updated_at = now() WHERE id = $1', [record.id]);
      return {
        token: match[1],
        clientId: 'crm-local-' + record.id,
        scopes: record.scopes,
        expiresAt: Math.floor(new Date(record.expires_at).getTime() / 1000),
        resource: new URL(resource),
        resourceMetadataUrl,
        extra: {
          userId: record.user_id,
          companyId: record.company_id,
          role: record.role,
          name: record.name,
          email: record.email,
        },
      };
    }
    const result = await pool.query(`SELECT token.client_id, token.scopes, token.resource, token.access_expires_at,
        users.id AS user_id, users.company_id, users.role, users.name, users.email
      FROM mcp_oauth_tokens AS token
      JOIN users ON users.id = token.user_id AND users.company_id = token.company_id
      WHERE token.access_token_hash = $1 AND token.revoked_at IS NULL
        AND token.access_expires_at > now() AND token.resource = ANY($2::text[]) AND users.status = 'active'`,
    [tokenHash(match[1]), acceptedResources]);
    const record = result.rows[0];
    if (!record || !record.scopes.includes(READ_SCOPE)) {
      oauthResponse(res, 401, { error: 'invalid_token' }, {
        'WWW-Authenticate': `Bearer error="invalid_token", resource_metadata="${resourceMetadataUrl}", scope="${READ_SCOPE} ${WRITE_SCOPE}"`,
      });
      return null;
    }
    await pool.query('UPDATE mcp_oauth_tokens SET last_used_at = now(), updated_at = now() WHERE access_token_hash = $1', [tokenHash(match[1])]);
    return {
      token: match[1],
      clientId: record.client_id,
      scopes: record.scopes,
      expiresAt: Math.floor(new Date(record.access_expires_at).getTime() / 1000),
      resource: new URL(record.resource),
      resourceMetadataUrl,
      extra: {
        userId: record.user_id,
        companyId: record.company_id,
        role: record.role,
        name: record.name,
        email: record.email,
      },
    };
  }

  async function createLocalToken(user, { name, writeAccess = false } = {}) {
    const safeName = typeof name === 'string' ? name.trim() : '';
    if (!safeName || safeName.length > 80) throw new Error('Informe um nome de até 80 caracteres para a conexão.');
    if (typeof writeAccess !== 'boolean') throw new Error('A permissão de escrita precisa ser verdadeira ou falsa.');
    const id = randomUUID();
    const tokenValue = 'gcrm_' + randomBytes(32).toString('base64url');
    const scopes = writeAccess ? [READ_SCOPE, WRITE_SCOPE] : [READ_SCOPE];
    const result = await pool.query(`INSERT INTO mcp_api_tokens
      (id, name, token_hash, scopes, user_id, company_id, expires_at)
      VALUES ($1, $2, $3, $4, $5, $6, now() + interval '365 days')
      RETURNING created_at, expires_at`,
    [id, safeName, tokenHash(tokenValue), scopes, user.user_id, user.company_id]);
    return {
      id,
      name: safeName,
      token: tokenValue,
      scopes,
      createdAt: result.rows[0].created_at,
      expiresAt: result.rows[0].expires_at,
    };
  }

  async function listLocalTokens(user) {
    const result = await pool.query(`SELECT id, name, scopes, created_at, expires_at, last_used_at, revoked_at
      FROM mcp_api_tokens WHERE user_id = $1 AND company_id = $2 ORDER BY created_at DESC`,
    [user.user_id, user.company_id]);
    return result.rows.map(row => ({
      id: row.id,
      name: row.name,
      scopes: row.scopes,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      lastUsedAt: row.last_used_at,
      revokedAt: row.revoked_at,
    }));
  }

  async function revokeLocalToken(user, id) {
    const result = await pool.query(`UPDATE mcp_api_tokens SET revoked_at = now(), updated_at = now()
      WHERE id = $1 AND user_id = $2 AND company_id = $3 AND revoked_at IS NULL RETURNING id`,
    [id, user.user_id, user.company_id]);
    return result.rowCount > 0;
  }

  async function handle(req, res, pathname) {
    if (!enabled) return false;
    const requestUrl = new URL(req.url, publicUrl);
    if (pathname === '/.well-known/oauth-protected-resource' || pathname === '/.well-known/oauth-protected-resource/mcp') {
      if (req.method !== 'GET') oauthResponse(res, 405, { error: 'method_not_allowed' });
      else oauthResponse(res, 200, {
        resource: pathname.endsWith('/mcp') ? resource : issuer,
        authorization_servers: [issuer],
        scopes_supported: [READ_SCOPE, WRITE_SCOPE],
        bearer_methods_supported: ['header'],
      });
      return true;
    }
    if (pathname === '/.well-known/oauth-authorization-server') {
      if (req.method !== 'GET') oauthResponse(res, 405, { error: 'method_not_allowed' });
      else oauthResponse(res, 200, {
        issuer,
        ...endpoints,
        authorization_response_iss_parameter_supported: true,
        client_id_metadata_document_supported: false,
        token_endpoint_auth_methods_supported: ['none'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        scopes_supported: [READ_SCOPE, WRITE_SCOPE, REFRESH_SCOPE],
      });
      return true;
    }
    if (pathname === '/oauth/register') {
      if (req.method !== 'POST') oauthResponse(res, 405, { error: 'method_not_allowed' });
      else await registerClient(req, res);
      return true;
    }
    if (pathname === '/oauth/authorize') {
      if (req.method === 'GET') await authorizeGet(req, res, requestUrl);
      else if (req.method === 'POST') await authorizePost(req, res);
      else oauthResponse(res, 405, { error: 'method_not_allowed' });
      return true;
    }
    if (pathname === '/oauth/token') {
      if (req.method !== 'POST') oauthError(res, 'invalid_request', 'Use POST para solicitar um token.', 405);
      else await token(req, res);
      return true;
    }
    if (pathname === '/oauth/revoke') {
      if (req.method !== 'POST') oauthResponse(res, 405, { error: 'method_not_allowed' });
      else await revoke(req, res);
      return true;
    }
    if (pathname === '/mcp') {
      if (!['GET', 'POST', 'DELETE'].includes(req.method)) {
        res.writeHead(405, { Allow: 'GET, POST, DELETE' });
        res.end();
        return { authenticated: false };
      }
      const auth = await authenticateAccessToken(req, res);
      if (!auth) return { authenticated: false };
      req.auth = auth;
      return { authenticated: true, auth };
    }
    return false;
  }

  return { handle, resource, resourceMetadataUrl, enabled, createLocalToken, listLocalTokens, revokeLocalToken };
}
