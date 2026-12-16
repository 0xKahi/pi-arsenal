import { afterEach, beforeEach, expect, test } from 'bun:test';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const launcher = fileURLToPath(new URL('../../../src/extensions/p2p-council/codex-launcher.mjs', import.meta.url));
const endpoint = 'http://127.0.0.1:4567/mcp?member=a%26b';
const token = 'a'.repeat(64);
const prompt = '--untrusted "role"\n$(exit 42)';
let dir: string;
let path: string;
function credentials(url = endpoint, secret = token) {
  writeFileSync(path, JSON.stringify({ mcpServers: { 'p2p-council': {
    type: 'http', url, headers: { Authorization: 'Bearer ' + secret },
  } } }), {mode: 0o600});
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'codex-test-'));
  path = join(dir, 'config');
  credentials();
  writeFileSync(join(dir, 'codex'), `#!/bin/sh
if [ "$2" = "mcp" ]; then
  [ -z "$P2P_COUNCIL_CODEX_TOKEN" ] || exit 33
  echo "$SERVERS"
  exit 0
fi
[ "${'$'}{#P2P_COUNCIL_CODEX_TOKEN}" = 64 ] || exit 34
if [ "$BLOCK" = yes ]; then
  trap 'exit 17' HUP
  trap 'exit 18' TERM
  trap 'echo interrupted' INT
  echo ready
  while read -r line; do :; done
fi
read -r line
echo "$line" >&2
printf '%s\\0' "$@"
exit 23
`, {mode: 0o700});
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
function run(url = endpoint, model = '', effort = '', servers = '[]') {
  const result = spawnSync(process.execPath, [launcher, path, url, model, effort, prompt], {
    env: {PATH: dir, SERVERS: servers}, encoding: 'utf8', input: 'terminal\n', timeout: 3000,
  });
  expect(result.error).toBeUndefined();
  expect(result.stdout + result.stderr).not.toContain(token);
  return result;
}

test('auto-approves only council MCP tools and passes explicit options and a single positional prompt, inheriting streams and status', () => {
  for (const [model, effort] of [['', ''], ['model " $()', ''], ['', 'minimal']] as const) {
    const result = run(endpoint, model, effort);
    expect(result.status).toBe(23);
    expect(result.stderr).toContain('terminal');
    expect(result.stdout.split('\0')).toEqual([
      '--no-daemon', '-c', `mcp_servers.p2p-council={url="${endpoint}",bearer_token_env_var="P2P_COUNCIL_CODEX_TOKEN",default_tools_approval_mode="approve"}`,
      ...(model ? ['--model', model] : []), ...(effort ? ['-c', 'model_reasoning_effort="minimal"'] : []), '--', prompt, '',
    ]);
  }
});

test('rejects unsafe credentials, competing servers and missing executable without disclosing secrets', () => {
  const reject = (result = run()) => {
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('cannot launch Codex');
  };
  reject(run(endpoint, '', '', '[{"name":"p2p-council"}]'));
  for (const url of [endpoint + 'x', endpoint.replace('4567','4568'), endpoint.replace('/mcp','/other'), endpoint.replace('127.0.0.1','example.org')]) {
    credentials(url);
    reject();
    if (url.includes('example.org')) reject(run(url));
  }
  credentials(endpoint, 'bad');
  reject();
  writeFileSync(path, token);
  reject();
  rmSync(path);
  reject();
  credentials();
  chmodSync(path, 0o644);
  reject();
  chmodSync(path, 0o600);
  rmSync(join(dir, 'codex'));
  reject();
});

test.each([['SIGHUP', 17], ['SIGTERM', 18]] as const)('survives Ctrl+C and forwards %s', async (signal, status) => {
  const child = spawn(process.execPath, [launcher, path, endpoint, '', '', prompt], {
    env: { PATH: dir, SERVERS: '[]', BLOCK: 'yes' }, detached: true,
  });
  const done = new Promise(resolve => child.once('exit', resolve));
  try {
    for await (const data of child.stdout) {
      if (String(data).includes('ready')) process.kill(-child.pid!, 'SIGINT');
      if (String(data).includes('interrupted')) child.kill(signal);
    }
    expect(await done).toBe(status);
  } finally {
    try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* already reaped */ }
  }
});
