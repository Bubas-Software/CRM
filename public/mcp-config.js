const form = document.querySelector('#create-form');
const profile = document.querySelector('#profile');
const nameInput = document.querySelector('#name');
const writeAccess = document.querySelector('#write-access');
const tokenList = document.querySelector('#token-list');
const status = document.querySelector('#status');
const configDirectory = '%LOCALAPPDATA%\\Gestivo\\CRM MCP';
const mcpUrl = 'https://crm-gestivo.bubassoftware.com.br/mcp';

function showStatus(message, isError = false) {
  status.textContent = message;
  status.classList.toggle('error', isError);
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.method && options.method !== 'GET') {
    headers.set('Content-Type', 'application/json');
    headers.set('X-Requested-With', 'GestivoCRM');
  }
  const response = await fetch(path, { ...options, headers, credentials: 'same-origin' });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401 && payload.authenticated === false) {
    window.location.assign('/');
    throw new Error('Entre no CRM para gerenciar as conexões locais.');
  }
  if (!response.ok) throw new Error(payload.error || 'Não foi possível concluir a solicitação.');
  return payload;
}

function localDate(value) {
  if (!value) return 'Nunca usada';
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function renderTokens(items) {
  if (!items.length) {
    tokenList.innerHTML = '<p class="empty">Nenhuma conexão local cadastrada.</p>';
    return;
  }
  tokenList.replaceChildren(...items.map(item => {
    const row = document.createElement('article');
    row.className = 'token-row';
    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = item.name;
    const meta = document.createElement('div');
    meta.className = 'token-meta';
    const scopes = item.scopes.includes('crm:write') ? 'Leitura e escrita' : 'Somente leitura';
    meta.textContent = `${scopes} · vence ${localDate(item.expiresAt)} · usada ${localDate(item.lastUsedAt)}`;
    info.append(title, meta);
    if (item.revokedAt || new Date(item.expiresAt) <= new Date()) {
      const state = document.createElement('span');
      state.className = 'token-meta';
      state.textContent = item.revokedAt ? 'Revogada' : 'Expirada';
      row.append(info, state);
    } else {
      const button = document.createElement('button');
      button.className = 'revoke';
      button.type = 'button';
      button.textContent = 'Revogar';
      button.addEventListener('click', () => revokeToken(item.id, button));
      row.append(info, button);
    }
    return row;
  }));
}

async function refreshTokens() {
  tokenList.innerHTML = '<p class="empty">Carregando conexões…</p>';
  try {
    renderTokens(await api('/api/mcp/tokens'));
  } catch (error) {
    tokenList.innerHTML = '';
    showStatus(error.message, true);
  }
}

function downloadConfig(token, selectedProfile, enableWrites) {
  const content = [
    '# Chave privada do Gestivo CRM. Não inclua este arquivo no Git nem o compartilhe.',
    `CRM_MCP_URL=${mcpUrl}`,
    `CRM_MCP_TOKEN=${token}`,
    `CRM_ENABLE_WRITES=${enableWrites ? 'true' : 'false'}`,
    '',
  ].join('\r\n');
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `gestivo-crm-${selectedProfile}.txt`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function revokeToken(id, button) {
  if (!window.confirm('Revogar esta conexão? O arquivo correspondente deixará de funcionar.')) return;
  button.disabled = true;
  try {
    await api(`/api/mcp/tokens/${id}`, { method: 'DELETE', body: '{}' });
    showStatus('Conexão revogada.');
    await refreshTokens();
  } catch (error) {
    button.disabled = false;
    showStatus(error.message, true);
  }
}

profile.addEventListener('change', () => {
  nameInput.value = profile.value === 'claude' ? 'Claude Desktop' : 'ChatGPT Desktop';
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button[type=submit]');
  button.disabled = true;
  showStatus('Gerando o arquivo…');
  try {
    const selectedProfile = profile.value;
    const enableWrites = writeAccess.checked;
    const created = await api('/api/mcp/tokens', {
      method: 'POST',
      body: JSON.stringify({ name: nameInput.value, writeAccess: enableWrites }),
    });
    downloadConfig(created.token, selectedProfile, enableWrites);
    showStatus(`Arquivo baixado. Se necessário, crie ${configDirectory}; mova-o para ${configDirectory}\\${selectedProfile}.txt e reinicie o aplicativo desktop.`);
    await refreshTokens();
  } catch (error) {
    showStatus(error.message, true);
  } finally {
    button.disabled = false;
  }
});

document.querySelector('#refresh').addEventListener('click', refreshTokens);

api('/api/auth/me').then(result => {
  if (!result.authenticated) window.location.assign('/');
  else refreshTokens();
}).catch(error => showStatus(error.message, true));
