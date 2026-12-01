import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filterRemoteTools } from '../local-mcp/remote-client.mjs';
import { parseConfig } from '../local-mcp/config.mjs';

const token = 'gcrm_' + 'a'.repeat(43);
const base = `CRM_MCP_URL=https://crm-gestivo.bubassoftware.com.br/mcp\nCRM_MCP_TOKEN=${token}`;

test('local MCP config defaults to read-only and accepts explicit write access', () => {
  const readOnly = parseConfig(base);
  assert.equal(readOnly.enableWrites, false);
  assert.equal(readOnly.url.href, 'https://crm-gestivo.bubassoftware.com.br/mcp');
  assert.equal(readOnly.token, token);

  const readWrite = parseConfig(base + '\nCRM_ENABLE_WRITES=true');
  assert.equal(readWrite.enableWrites, true);
});

test('local MCP config rejects credentials sent to an untrusted host', () => {
  assert.throws(() => parseConfig(base.replace('crm-gestivo.bubassoftware.com.br', 'attacker.example')),
    /CRM_MCP_URL deve apontar/u);
});

test('local MCP config rejects malformed or duplicated credentials', () => {
  assert.throws(() => parseConfig(base.replace(token, 'not-a-key')), /formato válido/u);
  assert.throws(() => parseConfig(base + `\nCRM_MCP_TOKEN=${token}`), /repetida/u);
  assert.throws(() => parseConfig(base + '\nCRM_ENABLE_WRITES=yes'), /true ou false/u);
});

test('read-only local profile does not advertise write tools', () => {
  const tools = [
    { name: 'crm_perfil' },
    { name: 'crm_listar_leads' },
    { name: 'crm_criar_lead' },
    { name: 'crm_atualizar_calendario' },
    { name: 'crm_arquivar_lead' },
  ];
  assert.deepEqual(filterRemoteTools(tools, false).map(item => item.name), ['crm_perfil', 'crm_listar_leads']);
  assert.equal(filterRemoteTools(tools, true).length, tools.length);
});
