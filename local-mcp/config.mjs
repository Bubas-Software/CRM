import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const PROFILES = new Set(['chatgpt', 'claude', 'default']);
const TOKEN_PATTERN = /^gcrm_[A-Za-z0-9_-]{43}$/u;
const PRODUCTION_URL = 'https://crm-gestivo.bubassoftware.com.br/mcp';

export function normalizeProfile(value = 'default') {
  const profile = String(value || 'default').trim().toLowerCase();
  if (!PROFILES.has(profile)) throw new Error('Perfil inválido. Use chatgpt, claude ou default.');
  return profile;
}

export function configPath(profile = 'default') {
  const normalized = normalizeProfile(profile);
  const root = process.env.GESTIVO_CRM_MCP_CONFIG_DIR || (
    process.platform === 'win32'
      ? join(process.env.LOCALAPPDATA || process.env.APPDATA || homedir(), 'Gestivo', 'CRM MCP')
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support', 'Gestivo', 'CRM MCP')
        : join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'Gestivo', 'CRM MCP')
  );
  return join(root, normalized + '.txt');
}

export function parseConfig(text, source = 'arquivo de configuração') {
  const values = new Map();
  for (const [index, originalLine] of String(text).split(/\r?\n/u).entries()) {
    const line = originalLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator < 1) throw new Error(`${source}: linha ${index + 1} inválida.`);
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (!['CRM_MCP_URL', 'CRM_MCP_TOKEN', 'CRM_ENABLE_WRITES'].includes(key)) {
      throw new Error(`${source}: variável não reconhecida na linha ${index + 1}.`);
    }
    if (values.has(key)) throw new Error(`${source}: variável repetida na linha ${index + 1}.`);
    values.set(key, value);
  }

  const urlValue = values.get('CRM_MCP_URL');
  const token = values.get('CRM_MCP_TOKEN');
  const writeValue = values.get('CRM_ENABLE_WRITES') || 'false';
  if (!urlValue || !token) throw new Error(`${source}: configure CRM_MCP_URL e CRM_MCP_TOKEN.`);
  if (!TOKEN_PATTERN.test(token)) throw new Error(`${source}: CRM_MCP_TOKEN não tem um formato válido.`);
  if (!['true', 'false'].includes(writeValue.toLowerCase())) {
    throw new Error(`${source}: CRM_ENABLE_WRITES deve ser true ou false.`);
  }

  let url;
  try {
    url = new URL(urlValue);
  } catch {
    throw new Error(`${source}: CRM_MCP_URL não é uma URL válida.`);
  }
  const isProduction = url.href === PRODUCTION_URL;
  const isLocalDevelopment = url.protocol === 'http:' && url.hostname === '127.0.0.1'
    && url.pathname === '/mcp' && !url.search && !url.hash && !url.username && !url.password;
  if ((!isProduction && !isLocalDevelopment) || urlValue !== url.href) {
    throw new Error(`${source}: CRM_MCP_URL deve apontar para o Gestivo CRM oficial ou para 127.0.0.1 em desenvolvimento.`);
  }

  return { url, token, enableWrites: writeValue.toLowerCase() === 'true' };
}

export async function loadConfig(profile = 'default') {
  const file = configPath(profile);
  let contents;
  try {
    contents = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(`Arquivo de conexão não encontrado: ${file}. Baixe-o em ${PRODUCTION_URL.replace('/mcp', '/mcp-config')} e salve-o nesse caminho.`);
    }
    throw new Error(`Não foi possível ler o arquivo de conexão: ${file}.`);
  }
  return parseConfig(contents, file);
}
