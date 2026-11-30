import { LocalOAuthProvider } from './oauth-provider.mjs';
import { connectRemote, listAllRemoteTools } from './remote-client.mjs';
import { normalizeProfile } from './credential-store.mjs';

function parseArgs(args) {
  const profileArg = args.find(value => value.startsWith('--profile='));
  const profileIndex = args.indexOf('--profile');
  const profileValue = profileArg
    ? profileArg.slice('--profile='.length)
    : profileIndex >= 0 ? args[profileIndex + 1] : 'default';
  return {
    profile: normalizeProfile(profileValue),
    reauthorize: args.includes('--reauthorize'),
  };
}

async function main() {
  const { profile, reauthorize } = parseArgs(process.argv.slice(2));
  const provider = await LocalOAuthProvider.create(profile);
  let connection;
  try {
    if (reauthorize) {
      await provider.clearTokens();
      process.stderr.write('A autorização local anterior foi revogada. Faça login no navegador para gerar uma nova.\n');
    }
    connection = await connectRemote(profile, provider);
    const tools = await listAllRemoteTools(connection);
    await provider.saveToolCatalog(tools);
    process.stderr.write('Conexão local do Gestivo autorizada para ' + profile + '. '
      + tools.length + ' ferramentas disponíveis; credenciais protegidas pelo Windows DPAPI.\n');
  } finally {
    await connection?.client.close().catch(() => {});
    await connection?.transport.close().catch(() => {});
    await provider.close();
  }
}

main().catch(error => {
  process.stderr.write((error instanceof Error ? error.message : 'Falha ao configurar a conexão MCP local.') + '\n');
  process.exitCode = 1;
});
