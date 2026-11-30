import { spawn } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const PROFILE_PORTS = Object.freeze({
  chatgpt: 49182,
  claude: 49183,
  default: 49184,
});

export function normalizeProfile(value = 'default') {
  const profile = String(value || 'default').trim().toLowerCase();
  if (!Object.hasOwn(PROFILE_PORTS, profile)) {
    throw new Error('Perfil inválido. Use chatgpt, claude ou default.');
  }
  return profile;
}

function dataPath(profile) {
  if (process.platform !== 'win32') {
    throw new Error('O MCP local do Gestivo armazena credenciais com Windows DPAPI e requer Windows.');
  }
  const base = process.env.LOCALAPPDATA || process.env.APPDATA;
  if (!base) throw new Error('Não foi possível localizar a pasta de dados do usuário Windows.');
  return join(base, 'Gestivo', 'CRM MCP', normalizeProfile(profile) + '.dpapi');
}

function runPowerShell(script, input) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script,
    ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', () => reject(new Error('Não foi possível iniciar a proteção de credenciais do Windows.')));
    child.on('close', code => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || 'O Windows não conseguiu proteger as credenciais locais.'));
        return;
      }
      resolve(stdout.trim());
    });
    child.stdin.end(input, 'utf8');
  });
}

const protectScript = [
  "$ErrorActionPreference = 'Stop'",
  '$utf8 = New-Object -TypeName System.Text.UTF8Encoding -ArgumentList $false',
  '[Console]::InputEncoding = $utf8',
  '[Console]::OutputEncoding = $utf8',
  '$payload = [Console]::In.ReadToEnd()',
  '$secure = ConvertTo-SecureString -String $payload -AsPlainText -Force',
  'ConvertFrom-SecureString -SecureString $secure',
].join('; ');

const unprotectScript = [
  "$ErrorActionPreference = 'Stop'",
  '$utf8 = New-Object -TypeName System.Text.UTF8Encoding -ArgumentList $false',
  '[Console]::InputEncoding = $utf8',
  '[Console]::OutputEncoding = $utf8',
  '$payload = [Console]::In.ReadToEnd()',
  '$secure = ConvertTo-SecureString -String $payload',
  '$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)',
  'try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }',
  'finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }',
].join('; ');

export async function loadCredentials(profile) {
  const file = dataPath(profile);
  let encrypted;
  try {
    encrypted = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error('Não foi possível ler as credenciais protegidas do MCP local.');
  }
  try {
    return JSON.parse(await runPowerShell(unprotectScript, encrypted));
  } catch {
    throw new Error('As credenciais locais não puderam ser abertas nesta conta do Windows.');
  }
}

export async function saveCredentials(profile, credentials) {
  const file = dataPath(profile);
  await mkdir(dirname(file), { recursive: true });
  let encrypted;
  try {
    encrypted = await runPowerShell(protectScript, JSON.stringify(credentials));
  } catch {
    throw new Error('Não foi possível proteger as credenciais MCP com o Windows DPAPI.');
  }
  const temporary = file + '.tmp';
  await writeFile(temporary, encrypted + '\n', { encoding: 'utf8', mode: 0o600 });
  await rename(temporary, file);
}

export async function deleteCredentials(profile) {
  const file = dataPath(profile);
  const { rm } = await import('node:fs/promises');
  await rm(file, { force: true });
}
