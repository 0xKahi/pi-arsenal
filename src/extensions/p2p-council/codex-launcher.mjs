import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { constants } from 'node:os';

const [path, endpoint, model, effort, prompt] = process.argv.slice(2);
const tokenKey = 'P2P_COUNCIL_CODEX_TOKEN';

function fail() {
  console.error('Council: cannot launch Codex. Check the CLI, private config and conflicting p2p-council MCP settings.');
  process.exitCode = 1;
}

function readToken(configPath, expected) {
  try {
    const url = new URL(expected);
    const member = url.searchParams.get('member');
    if (!member || !Number(url.port || 80) || expected !== `http://127.0.0.1:${url.port || 80}/mcp?member=${encodeURIComponent(member)}`) return;
    const stat = statSync(configPath);
    if (!stat.isFile() || (stat.mode & 0o777) !== 0o600) return;
    const config = JSON.parse(readFileSync(configPath, 'utf8')).mcpServers['p2p-council'];
    if (config.type !== 'http' || config.url !== expected) return;
    const auth = config.headers.Authorization;
    if (typeof auth === 'string' && /^Bearer [a-f0-9]{64}$/.test(auth)) return auth.slice(7);
  } catch {
    // Never propagate parser errors containing private file contents.
  }
}

function launch() {
  const token = readToken(path, endpoint);
  if (!token || !prompt || (effort && !/^(none|minimal|low|medium|high|xhigh)$/.test(effort))) return fail();
  // Codex merges nested server fields, including header helpers. Inspect effective
  // settings without the credential and fail closed before starting the TUI.
  const env = { ...process.env };
  delete env[tokenKey];
  const servers = JSON.parse(
    execFileSync('codex', ['--no-daemon', 'mcp', 'list', '--json'], {
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    }),
  );
  if (!Array.isArray(servers) || servers.some(server => server.name === 'p2p-council')) return fail();

  const args = [
    '--no-daemon',
    '-c',
    `mcp_servers.p2p-council={url="${endpoint}",bearer_token_env_var="${tokenKey}",default_tools_approval_mode="approve"}`,
  ];
  if (model) args.push('--model', model);
  if (effort) args.push('-c', `model_reasoning_effort="${effort}"`);
  args.push('--', prompt);
  // Install handlers before Codex can announce readiness or receive a group signal.
  // Terminal Ctrl+C already reaches the foreground group, including Codex.
  process.on('SIGINT', () => {});
  for (const signal of ['SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));
  const child = spawn('codex', args, { env: { ...env, [tokenKey]: token }, stdio: 'inherit' });
  child.once('error', fail);
  child.once('exit', (code, signal) => {
    const number = signal && constants.signals[signal];
    process.exitCode = code ?? (number ? 128 + number : 1);
  });
}

try {
  launch();
} catch {
  fail();
}
