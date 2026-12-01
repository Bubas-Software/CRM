import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID, scrypt } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { promisify } from 'node:util';
import { test } from 'node:test';
import pg from 'pg';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const { Pool } = pg;
const scryptAsync = promisify(scrypt);
const testDatabaseUrl = process.env.CRM_TEST_DATABASE_URL || '';
const adminUrl = testDatabaseUrl ? new URL(testDatabaseUrl) : null;
const databaseName = adminUrl?.pathname.slice(1) || '';
const allowedHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
if (adminUrl && (!allowedHosts.has(adminUrl.hostname) || !databaseName.endsWith('_test'))) {
  throw new Error('CRM_TEST_DATABASE_URL deve apontar para um banco local descartável cujo nome termina em _test.');
}

async function unusedPort() {
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  return port;
}

async function passwordHash(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64);
  return ['scrypt', '16384', '8', '1', salt.toString('base64url'), key.toString('base64url')].join('$');
}

async function login(baseUrl, email, password) {
  const response = await fetch(baseUrl + '/api/auth/login', {
    method: 'POST',
    headers: {
      Origin: baseUrl,
      'X-Requested-With': 'GestivoCRM',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  return cookie;
}

async function api(baseUrl, path, { cookie, method = 'GET', body, origin = baseUrl, csrf = true } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (origin) headers.Origin = origin;
  if (csrf) headers['X-Requested-With'] = 'GestivoCRM';
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  return fetch(baseUrl + path, { method, headers, body });
}

test('login, aprovação, convite de uso único, isolamento da empresa e valor NUMERIC',
  { skip: !testDatabaseUrl && 'Configure CRM_TEST_DATABASE_URL para executar a integração com PostgreSQL local.' },
  async () => {
    const schema = 'crm_test_' + randomBytes(10).toString('hex');
    const adminPool = new Pool({ connectionString: testDatabaseUrl, max: 1 });
    let child;
    try {
      await adminPool.query(`CREATE SCHEMA "${schema}"`);
      const runtimeUrl = new URL(testDatabaseUrl);
      runtimeUrl.searchParams.set('options', `-c search_path=${schema}`);
      const port = await unusedPort();
      const baseUrl = `http://localhost:${port}`;
      const environment = {
        ...process.env,
        DATABASE_URL: runtimeUrl.href,
        CRM_HOST: '127.0.0.1',
        CRM_PORT: String(port),
        CRM_PUBLIC_URL: baseUrl,
        CRM_TRUST_PROXY: '0',
        CRM_MCP_ENABLED: '1',
      };
      child = spawn(process.execPath, ['server.mjs'], { cwd: new URL('..', import.meta.url), env: environment, stdio: ['ignore', 'ignore', 'pipe'] });
      let startupError = '';
      child.stderr.setEncoding('utf8').on('data', chunk => { startupError += chunk.slice(0, 2000); });
      let ready = false;
      for (let attempt = 0; attempt < 80; attempt += 1) {
        try {
          const response = await fetch(baseUrl + '/api/auth/me');
          if (response.status === 200) { ready = true; break; }
        } catch { /* the server is still starting */ }
        if (child.exitCode !== null) break;
        await new Promise(resolve => setTimeout(resolve, 150));
      }
      assert.ok(ready, 'the test server should start PostgreSQL migrations: ' + startupError);

      const company = await adminPool.query(`SELECT id FROM "${schema}".companies WHERE slug = 'gestivo'`);
      const companyId = company.rows[0].id;
      const adminId = randomUUID();
      const adminPassword = 'ApenasTesteAdmin-2026!';
      const adminHash = await passwordHash(adminPassword);
      await adminPool.query(`INSERT INTO "${schema}".users
        (id, company_id, email, name, password_hash, role, status)
        VALUES ($1, $2, 'admin@crm-test.local', 'Admin de teste', $3, 'admin', 'active')`,
      [adminId, companyId, adminHash]);

      const csrfFailure = await api(baseUrl, '/api/auth/request-access', {
        method: 'POST', csrf: false, body: { name: 'Pessoa de teste', email: 'member@crm-test.local' },
      });
      assert.equal(csrfFailure.status, 403);

      const requestResponse = await api(baseUrl, '/api/auth/request-access', {
        method: 'POST', body: { name: 'Pessoa de teste', email: 'member@crm-test.local' },
      });
      assert.equal(requestResponse.status, 202);
      const unapprovedUser = await adminPool.query(`SELECT id FROM "${schema}".users WHERE email = 'member@crm-test.local'`);
      assert.equal(unapprovedUser.rowCount, 0, 'a public access request must not create a login account');

      const adminCookie = await login(baseUrl, 'admin@crm-test.local', adminPassword);
      const pending = await api(baseUrl, '/api/admin/requests', { cookie: adminCookie });
      assert.equal(pending.status, 200);
      const [request] = await pending.json();
      assert.equal(request.email, 'member@crm-test.local');

      const approved = await api(baseUrl, `/api/admin/requests/${request.id}/approve`, {
        cookie: adminCookie, method: 'POST', body: {},
      });
      assert.equal(approved.status, 200);
      const { activationToken } = await approved.json();
      assert.equal(typeof activationToken, 'string');
      const memberId = (await adminPool.query(`SELECT provisioned_user_id FROM "${schema}".access_requests WHERE id = $1`, [request.id])).rows[0].provisioned_user_id;
      const memberPassword = 'ApenasTesteMembro-2026!';
      const activation = await api(baseUrl, '/api/auth/activate', {
        method: 'POST', body: { token: activationToken, password: memberPassword },
      });
      assert.equal(activation.status, 200);
      const replay = await api(baseUrl, '/api/auth/activate', {
        method: 'POST', body: { token: activationToken, password: memberPassword },
      });
      assert.equal(replay.status, 400, 'an activation token can only be used once');

      const memberCookie = await login(baseUrl, 'member@crm-test.local', memberPassword);
      const adminRouteDenied = await api(baseUrl, '/api/admin/requests', { cookie: memberCookie });
      assert.equal(adminRouteDenied.status, 403);

      const connectionResponse = await api(baseUrl, '/api/mcp/tokens', {
        cookie: memberCookie, method: 'POST', body: { name: 'Cliente de teste', writeAccess: true },
      });
      assert.equal(connectionResponse.status, 201);
      const localToken = await connectionResponse.json();
      assert.match(localToken.token, /^gcrm_[A-Za-z0-9_-]{43}$/u);
      const storedToken = await adminPool.query(`SELECT token_hash, scopes, user_id, company_id
        FROM "${schema}".mcp_api_tokens WHERE id = $1`, [localToken.id]);
      assert.deepEqual(storedToken.rows[0].token_hash, createHash('sha256').update(localToken.token).digest());
      assert.deepEqual(storedToken.rows[0].scopes, ['crm:read', 'crm:write']);
      assert.equal(storedToken.rows[0].user_id, memberId);
      assert.equal(storedToken.rows[0].company_id, companyId);

      const listedConnections = await api(baseUrl, '/api/mcp/tokens', { cookie: memberCookie });
      const [listedToken] = await listedConnections.json();
      assert.equal(listedToken.id, localToken.id);
      assert.equal(Object.hasOwn(listedToken, 'token'), false, 'listing a connection never returns its secret');

      const mcpClient = new Client({ name: 'crm-test-client', version: '1.0.0' });
      const mcpTransport = new StreamableHTTPClientTransport(new URL('/mcp', baseUrl), {
        authProvider: { token: async () => localToken.token },
        requestInit: { redirect: 'error' },
      });
      try {
        await mcpClient.connect(mcpTransport);
        const toolPage = await mcpClient.listTools();
        assert.ok(toolPage.tools.some(tool => tool.name === 'crm_criar_lead'));
        const profile = await mcpClient.callTool({ name: 'crm_perfil', arguments: {} });
        assert.equal(JSON.parse(profile.content[0].text).email, 'member@crm-test.local');
      } finally {
        await mcpClient.close().catch(() => {});
        await mcpTransport.close().catch(() => {});
      }

      const revokedToken = await api(baseUrl, `/api/mcp/tokens/${localToken.id}`, {
        cookie: memberCookie, method: 'DELETE', body: {},
      });
      assert.equal(revokedToken.status, 200);
      const revokedAuth = await fetch(baseUrl + '/mcp', { headers: { Authorization: `Bearer ${localToken.token}` } });
      assert.equal(revokedAuth.status, 401, 'revoked local keys cannot authenticate');

      const secondCompanyId = randomUUID();
      const secondUserId = randomUUID();
      const secondHash = await passwordHash('AnotherTenant-Test-2026!');
      await adminPool.query(`INSERT INTO "${schema}".companies (id, name, slug)
        VALUES ($1, 'Outra empresa de teste', 'outra-empresa')`, [secondCompanyId]);
      await adminPool.query(`INSERT INTO "${schema}".users
        (id, company_id, email, name, password_hash, role, status)
        VALUES ($1, $2, 'other@crm-test.local', 'Outro tenant', $3, 'member', 'active')`,
      [secondUserId, secondCompanyId, secondHash]);
      const foreignRecordId = randomUUID();
      await adminPool.query(`INSERT INTO "${schema}".records
        (id, company_id, kind, data, created_by, updated_by)
        VALUES ($1, $2, 'leads', '{"A":"2026-11-27","B":"Privado de outro tenant","H":"Qualificado","I":"Em contato"}'::jsonb, $3, $3)`,
      [foreignRecordId, secondCompanyId, secondUserId]);

      const created = await api(baseUrl, '/api/records/leads', {
        cookie: memberCookie,
        method: 'POST',
        body: {
          A: '2026-11-27', B: 'Lead da equipe', H: 'Qualificado', I: 'Em contato', O: '1234,56',
          company_id: secondCompanyId,
        },
      });
      assert.equal(created.status, 201);
      const lead = await created.json();
      assert.equal(lead.data.O, '1234.56');
      const stored = await adminPool.query(`SELECT company_id, signature_amount::text AS amount
        FROM "${schema}".records WHERE id = $1`, [lead.id]);
      assert.equal(stored.rows[0].company_id, companyId);
      assert.equal(stored.rows[0].amount, '1234.56');

      const memberRecords = await api(baseUrl, '/api/records', { cookie: memberCookie });
      const visible = await memberRecords.json();
      assert.ok(visible.some(record => record.id === lead.id));
      assert.ok(!visible.some(record => record.id === foreignRecordId));

      const disabled = await api(baseUrl, `/api/admin/users/${memberId}/disable`, {
        cookie: adminCookie, method: 'POST', body: {},
      });
      assert.equal(disabled.status, 200);
      const revokedSession = await api(baseUrl, '/api/records', { cookie: memberCookie });
      assert.equal(revokedSession.status, 401);
    } finally {
      if (child && child.exitCode === null) {
        child.kill();
        await Promise.race([once(child, 'exit'), new Promise(resolve => setTimeout(resolve, 3000))]);
      }
      await adminPool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {});
      await adminPool.end().catch(() => {});
    }
  });
