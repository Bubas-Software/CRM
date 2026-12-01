import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

export function createRemoteClient(profile, config) {
  const client = new Client({
    name: 'gestivo-crm-local-' + profile,
    version: '1.0.0',
  });
  const transport = new StreamableHTTPClientTransport(config.url, {
    authProvider: { token: async () => config.token },
    requestInit: { redirect: 'error' },
    redirectPolicy: 'same-origin',
  });
  return { client, transport };
}

export async function connectRemote(profile, config) {
  const connection = createRemoteClient(profile, config);
  try {
    await connection.client.connect(connection.transport);
    return connection;
  } catch (error) {
    await connection.client.close().catch(() => {});
    await connection.transport.close().catch(() => {});
    if (error?.name === 'UnauthorizedError' || error?.name === 'SdkHttpError') {
      throw new Error('A chave do arquivo local foi recusada. Gere uma nova conexão no Gestivo CRM.');
    }
    throw new Error('Não foi possível conectar ao servidor MCP do CRM Gestivo. Confira a internet e o endereço no arquivo local.');
  }
}

export async function listAllRemoteTools(connection) {
  const tools = [];
  let cursor;
  do {
    const page = await connection.client.listTools(cursor ? { cursor } : undefined);
    tools.push(...page.tools);
    cursor = page.nextCursor;
  } while (cursor);
  return tools;
}

export function filterRemoteTools(tools, enableWrites) {
  if (enableWrites) return tools;
  return tools.filter(tool => !/^crm_(?:criar|atualizar|arquivar)_/u.test(tool.name));
}

export async function callRemoteTool(connection, name, args) {
  try {
    return await connection.client.callTool({ name, arguments: args });
  } catch {
    throw new Error('O CRM não concluiu a chamada. Confira se o arquivo local está válido e a conta continua ativa.');
  }
}
