import { Client, StreamableHTTPClientTransport, UnauthorizedError } from '@modelcontextprotocol/client';
import { CRM_MCP_URL } from './oauth-provider.mjs';

function createRemoteClient(profile, provider) {
  const client = new Client({
    name: 'gestivo-crm-local-' + profile,
    version: '1.0.0',
  });
  const transport = new StreamableHTTPClientTransport(CRM_MCP_URL, {
    authProvider: provider,
    redirectPolicy: 'error',
  });
  return { client, transport };
}

function isUnauthorized(error) {
  return error instanceof UnauthorizedError || error?.name === 'UnauthorizedError';
}

async function closeConnection(connection) {
  if (!connection) return;
  await connection.client.close().catch(() => {});
  await connection.transport.close().catch(() => {});
}

export async function connectRemote(profile, provider) {
  let connection = createRemoteClient(profile, provider);
  try {
    await connection.client.connect(connection.transport);
    return connection;
  } catch (error) {
    if (!isUnauthorized(error)) {
      await closeConnection(connection);
      throw new Error('Não foi possível conectar ao servidor MCP do CRM Gestivo.');
    }
  }

  try {
    const callbackParams = await provider.waitForCallback();
    await connection.transport.finishAuth(callbackParams);
    await closeConnection(connection);
    connection = createRemoteClient(profile, provider);
    await connection.client.connect(connection.transport);
    return connection;
  } catch (error) {
    await closeConnection(connection);
    if (error instanceof Error && /autorização|autoriza|OAuth/iu.test(error.message)) throw error;
    throw new Error('A autorização local não foi concluída. Inicie a conexão novamente.');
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

export async function callRemoteTool(profile, provider, getConnection, setConnection, name, args) {
  let connection = await getConnection();
  try {
    return await connection.client.callTool({ name, arguments: args });
  } catch (error) {
    if (!isUnauthorized(error) || !provider.hasPendingCallback) {
      throw new Error('O CRM não concluiu a chamada. Confira se a conta continua ativa e autorizada.');
    }
    try {
      const callbackParams = await provider.waitForCallback();
      await connection.transport.finishAuth(callbackParams);
      await closeConnection(connection);
      connection = await connectRemote(profile, provider);
      setConnection(connection);
      return await connection.client.callTool({ name, arguments: args });
    } catch {
      await closeConnection(connection);
      throw new Error('A autorização do CRM expirou. Execute novamente o comando local de conexão.');
    }
  }
}
