import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { loadCredentials, PROFILE_PORTS, normalizeProfile, saveCredentials } from './credential-store.mjs';

export const CRM_MCP_URL = new URL('https://crm-gestivo.bubassoftware.com.br/mcp');
const CRM_ORIGIN = CRM_MCP_URL.origin;
const AUTH_TIMEOUT_MS = 5 * 60_000;

const CLIENT_NAMES = Object.freeze({
  chatgpt: 'Gestivo CRM local para ChatGPT Desktop',
  claude: 'Gestivo CRM local para Claude Desktop',
  default: 'Gestivo CRM local',
});

function sendHtml(res, status, title, message) {
  const body = '<!doctype html><html lang="pt-BR"><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>' + title + '</title><body style="font:16px system-ui;max-width:620px;margin:12vh auto;padding:24px;color:#123b46">'
    + '<h1>' + title + '</h1><p>' + message + '</p></body></html>';
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function openBrowser(url) {
  const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url.href], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.once('error', () => {
    process.stderr.write('Não foi possível abrir o navegador. Confirme se há um navegador padrão no Windows.\n');
  });
  child.unref();
}

export class LocalOAuthProvider {
  static async create(profile) {
    const normalized = normalizeProfile(profile);
    return new LocalOAuthProvider(normalized, await loadCredentials(normalized));
  }

  constructor(profile, credentials) {
    this.profile = normalizeProfile(profile);
    this.credentials = credentials || {};
    this.callbackServer = null;
    this.callbackResult = null;
    this.callbackError = null;
    this.callbackWaiter = null;
    this.authorizationPending = false;
    this.codeVerifierValue = null;
    this.lastState = null;
  }

  get redirectUrl() {
    return 'http://127.0.0.1:' + PROFILE_PORTS[this.profile] + '/oauth/callback';
  }

  get clientMetadata() {
    return {
      client_name: CLIENT_NAMES[this.profile],
      redirect_uris: [this.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      application_type: 'native',
      scope: 'crm:read crm:write offline_access',
    };
  }

  get toolCatalog() {
    return Array.isArray(this.credentials.toolCatalog) ? this.credentials.toolCatalog : [];
  }

  get hasPendingCallback() {
    return Boolean(this.authorizationPending || this.callbackWaiter || this.callbackResult || this.callbackError);
  }

  async state() {
    this.lastState = randomBytes(32).toString('base64url');
    return this.lastState;
  }

  async clientInformation(context) {
    if (!this.credentials.clientInformation) return undefined;
    if (context?.issuer && this.credentials.issuer && context.issuer !== this.credentials.issuer) return undefined;
    return this.credentials.clientInformation;
  }

  async saveClientInformation(information, context) {
    this.credentials.clientInformation = information;
    this.credentials.issuer = context?.issuer || information.issuer || this.credentials.issuer;
    await this.persist();
  }

  async tokens(context) {
    if (!this.credentials.tokens) return undefined;
    if (context?.issuer && this.credentials.issuer && context.issuer !== this.credentials.issuer) return undefined;
    return this.credentials.tokens;
  }

  async saveTokens(tokens, context) {
    this.credentials.tokens = tokens;
    this.credentials.issuer = context?.issuer || tokens.issuer || this.credentials.issuer;
    this.codeVerifierValue = null;
    this.lastState = null;
    await this.persist();
  }

  async saveCodeVerifier(verifier) {
    this.codeVerifierValue = verifier;
  }

  async codeVerifier() {
    if (!this.codeVerifierValue) throw new Error('A validação PKCE local expirou. Inicie a conexão novamente.');
    return this.codeVerifierValue;
  }

  async invalidateCredentials(scope) {
    if (scope === 'all') {
      this.credentials = {};
      this.codeVerifierValue = null;
    } else if (scope === 'client') {
      delete this.credentials.clientInformation;
      delete this.credentials.issuer;
    } else if (scope === 'tokens') {
      delete this.credentials.tokens;
    } else if (scope === 'verifier') {
      this.codeVerifierValue = null;
    } else if (scope === 'discovery') {
      delete this.credentials.discovery;
    }
    await this.persist();
  }

  async persist() {
    await saveCredentials(this.profile, this.credentials);
  }

  async saveToolCatalog(tools) {
    this.credentials.toolCatalog = tools.map(tool => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: tool.annotations,
    }));
    await this.persist();
  }

  async clearTokens() {
    const token = this.credentials.tokens?.refresh_token || this.credentials.tokens?.access_token;
    const clientId = this.credentials.clientInformation?.client_id;
    if (token && clientId) {
      const body = new URLSearchParams({ token, client_id: clientId });
      const response = await fetch(new URL('/oauth/revoke', CRM_ORIGIN), {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error('Não foi possível revogar a autorização local anterior.');
    }
    delete this.credentials.tokens;
    this.codeVerifierValue = null;
    await this.persist();
  }

  async startCallbackServer() {
    if (this.callbackServer) return;
    const port = PROFILE_PORTS[this.profile];
    const server = createServer((req, res) => {
      if (req.method !== 'GET') {
        sendHtml(res, 405, 'Método inválido', 'Volte ao aplicativo e tente novamente.');
        return;
      }
      const requestUrl = new URL(req.url || '/', this.redirectUrl);
      if (requestUrl.origin !== new URL(this.redirectUrl).origin) {
        sendHtml(res, 403, 'Acesso recusado', 'Esta autorização só pode voltar para este computador.');
        return;
      }
      if (requestUrl.pathname === '/oauth/callback/complete') {
        const denied = requestUrl.searchParams.get('result') === 'denied';
        sendHtml(res, denied ? 400 : 200,
          denied ? 'Autorização não concluída' : 'Conexão autorizada',
          denied ? 'Feche esta janela e tente conectar novamente.' : 'A autorização foi recebida. Feche esta janela e volte ao Gestivo.');
        return;
      }
      if (requestUrl.pathname !== '/oauth/callback') {
        sendHtml(res, 404, 'Endereço não encontrado', 'Volte ao aplicativo Gestivo.');
        return;
      }
      if (req.headers.host !== '127.0.0.1:' + port
        || (req.socket.remoteAddress !== '127.0.0.1' && req.socket.remoteAddress !== '::ffff:127.0.0.1')) {
        sendHtml(res, 403, 'Acesso recusado', 'Esta autorização só pode voltar para este computador.');
        return;
      }
      const params = requestUrl.searchParams;
      const receivedState = params.get('state');
      if (params.getAll('state').length !== 1 || params.getAll('code').length > 1
        || params.getAll('error').length > 1
        || !this.lastState || !receivedState || receivedState !== this.lastState) {
        sendHtml(res, 400, 'Resposta inválida', 'Esta resposta não corresponde à autorização em andamento. Volte ao Gestivo e tente novamente.');
        return;
      }
      if (params.has('error') || params.getAll('code').length !== 1 || !params.get('code')) {
        this.failCallback(new Error('A autorização não foi concluída. Tente conectar novamente pelo aplicativo.'));
        res.writeHead(303, {
          Location: '/oauth/callback/complete?result=denied',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        });
        res.end();
        return;
      }
      this.resolveCallback(new URLSearchParams(params));
      res.writeHead(303, {
        Location: '/oauth/callback/complete',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      });
      res.end();
    });
    server.on('error', error => {
      if (error.code === 'EADDRINUSE') {
        process.stderr.write('A porta local de autorização do perfil ' + this.profile
          + ' já está em uso. Feche outra conexão Gestivo e tente novamente.\n');
      }
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    this.callbackServer = server;
  }

  resolveCallback(params) {
    this.authorizationPending = false;
    if (this.callbackWaiter) {
      const waiter = this.callbackWaiter;
      this.callbackWaiter = null;
      waiter.resolve(params);
    } else this.callbackResult = params;
  }

  failCallback(error) {
    this.authorizationPending = false;
    if (this.callbackWaiter) {
      const waiter = this.callbackWaiter;
      this.callbackWaiter = null;
      waiter.reject(error);
    } else this.callbackError = error;
  }

  waitForCallback(timeoutMs = AUTH_TIMEOUT_MS) {
    if (this.callbackResult) {
      const result = this.callbackResult;
      this.callbackResult = null;
      return Promise.resolve(result);
    }
    if (this.callbackError) {
      const error = this.callbackError;
      this.callbackError = null;
      return Promise.reject(error);
    }
    if (!this.callbackWaiter) {
      let timer;
      const promise = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          if (this.callbackWaiter?.timer === timer) this.callbackWaiter = null;
          this.authorizationPending = false;
          reject(new Error('A autorização demorou mais de cinco minutos. Inicie a conexão novamente.'));
        }, timeoutMs);
        this.callbackWaiter = { resolve, reject, promise: null, timer };
      });
      this.callbackWaiter.promise = promise;
    }
    const waiter = this.callbackWaiter;
    return waiter.promise.finally(() => {
      clearTimeout(waiter.timer);
      if (this.callbackWaiter === waiter) this.callbackWaiter = null;
    });
  }

  async redirectToAuthorization(authorizationUrl) {
    const target = new URL(authorizationUrl);
    if (target.origin !== CRM_ORIGIN || target.pathname !== '/oauth/authorize'
      || target.searchParams.get('redirect_uri') !== this.redirectUrl
      || !this.lastState || target.searchParams.get('state') !== this.lastState) {
      throw new Error('O destino da autorização MCP não corresponde ao CRM Gestivo.');
    }
    await this.startCallbackServer();
    this.authorizationPending = true;
    process.stderr.write('Abrindo o CRM Gestivo para autorizar o acesso local de ' + this.profile + '.\n');
    openBrowser(target);
  }

  async close() {
    if (!this.callbackServer) return;
    await new Promise(resolve => this.callbackServer.close(resolve));
    this.callbackServer = null;
  }
}
