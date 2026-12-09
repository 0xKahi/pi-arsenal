import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleCouncilMcpRequest } from '../../../src/extensions/p2p-council/council-mcp-server.ts';
import { ensureGeminiMcpBridge, getGeminiMcpBridgePath } from '../../../src/extensions/p2p-council/gemini-agy.util.ts';
import { handleBridgeMessage, readBridgeTarget } from '../../../src/extensions/p2p-council/gemini-mcp-bridge.ts';
import { CouncilRegistry } from '../../../src/extensions/p2p-council/registry.util.ts';

const token = 'member-token';
const member = 'gem + rev';
const initializeResult = {
  protocolVersion: '2025-03-26',
  capabilities: { tools: {} },
  serverInfo: { name: 'p2p-council', version: '1.0.0' },
};
const messages = [
  { jsonrpc: '2.0', id: 0, method: 'initialize' },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', method: 'notifications/other' },
  { jsonrpc: '2.0', id: 'list', method: 'tools/list' },
  { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'p2p_ls', arguments: {} } },
  { jsonrpc: '2.0', id: null, method: 'ping' },
  { jsonrpc: '2.0', id: 3, method: 'unknown' },
].map(message => JSON.stringify(message));

let dir: string;
const servers: Server[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gemini-mcp-bridge-'));
});

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
  rmSync(dir, { recursive: true, force: true });
});

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  servers.push(server);
  return (server.address() as AddressInfo).port;
}

async function startCouncil(listDelayMs = 0) {
  const ready: Array<[string, string]> = [];
  const requests: Array<[string | undefined, string | undefined, string | undefined]> = [];
  const port = await listen(
    createServer((req, res) => {
      requests.push([req.method, req.headers.authorization, req.headers['content-type']]);
      void handleCouncilMcpRequest(req, res, {
        authenticateMember: bearer => (bearer === token ? member : undefined),
        onMemberReady: (caller, method) => ready.push([caller, method]),
        onListMembers: async caller => {
          if (listDelayMs) await Bun.sleep(listDelayMs);
          return `Members for ${caller}`;
        },
        onSendMessage: () => ({ text: 'sent' }),
      });
    }),
  );
  const registry = new CouncilRegistry({ path: dir, exists: true });
  const configPath = await registry.writeMcpConfig({ name: 'bridge-test', port, token }, member);
  return { configPath, port, ready, requests };
}

async function runStdio(lines: string[], configPath?: string, expectedDiagnostic?: string): Promise<unknown[]> {
  const env = { ...process.env };
  if (configPath === undefined) delete env.P2P_COUNCIL_MCP_CONFIG;
  else env.P2P_COUNCIL_MCP_CONFIG = configPath;
  await ensureGeminiMcpBridge({ homeDir: dir });
  const child = Bun.spawn([process.execPath, getGeminiMcpBridgePath(dir)], { cwd: dir, env, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' });
  child.stdin.write(`${lines.join('\n')}\n`);
  child.stdin.end();
  const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  expect(exitCode).toBe(0);
  expect(stderr).toBe(expectedDiagnostic === undefined ? '' : `${expectedDiagnostic}\n`);
  expect(stdout.endsWith('\n')).toBe(true);
  return stdout
    .slice(0, -1)
    .split('\n')
    .map(line => JSON.parse(line));
}

function expectActiveResponses(responses: unknown[]): void {
  const expected = [
    { jsonrpc: '2.0', id: 0, result: initializeResult },
    {
      jsonrpc: '2.0',
      id: 'list',
      result: { tools: [expect.objectContaining({ name: 'p2p_ls' }), expect.objectContaining({ name: 'p2p_chat' })] },
    },
    { jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: `Members for ${member}` }] } },
    { jsonrpc: '2.0', id: null, result: {} },
    { jsonrpc: '2.0', id: 3, error: { code: -32601, message: 'Method not found' } },
  ];
  expect(responses).toHaveLength(expected.length);
  expect(responses).toEqual(expect.arrayContaining(expected));
}

function expectForwarded({ ready, requests }: Awaited<ReturnType<typeof startCouncil>>): void {
  expect(ready.map(([, method]) => method).sort()).toEqual(['initialize', 'notifications/initialized', 'tools/list']);
  expect(ready.map(([caller]) => caller)).toEqual([member, member, member]);
  expect(requests).toEqual(messages.map(() => ['POST', `Bearer ${token}`, 'application/json']));
}

test('handles active messages against the council server, forwarding notifications without a response', async () => {
  const council = await startCouncil();
  const target = readBridgeTarget(council.configPath);
  expect(target).toEqual({
    url: `http://127.0.0.1:${council.port}/mcp?member=${encodeURIComponent(member)}`,
    authorization: `Bearer ${token}`,
  });
  const responses = [];
  for (const message of messages) responses.push(await handleBridgeMessage(message, target));
  expect(responses.slice(1, 3)).toEqual([undefined, undefined]);
  expectActiveResponses(responses.filter(response => response !== undefined));
  expectForwarded(council);
});

test('the bundled bridge has no relative imports', () => {
  const source = readFileSync(new URL('../../../src/extensions/p2p-council/gemini-mcp-bridge.ts', import.meta.url), 'utf8');
  expect(source).not.toMatch(/\b(?:from\s+|import\s*(?:\(\s*)?)['"]\.\.?\//);
});

test('runs the installed stdio shim using the registry config from the environment', async () => {
  const council = await startCouncil();
  expectActiveResponses(await runStdio(messages, council.configPath));
  expectForwarded(council);
});

test.each([undefined, ''])('runs inactive silently for config path %j', async configPath => {
  expect(await runStdio(messages, configPath)).toEqual([
    { jsonrpc: '2.0', id: 0, result: initializeResult },
    { jsonrpc: '2.0', id: 'list', result: { tools: [] } },
    { jsonrpc: '2.0', id: 2, error: { code: -32601, message: 'p2p-council is not active in this session' } },
    { jsonrpc: '2.0', id: null, result: {} },
    { jsonrpc: '2.0', id: 3, error: { code: -32601, message: 'Method not found' } },
  ]);
});

test.each([
  undefined,
  '{broken',
  '{"mcpServers":{"p2p-council":{"url":"http://localhost/mcp"}}}',
  '{"mcpServers":{"p2p-council":{"url":"invalid","headers":{"Authorization":"Bearer member-token"}}}}',
])('reports a set-but-unusable config without responding to notifications: %j', async raw => {
  const configPath = join(dir, 'registry.json');
  if (raw !== undefined) writeFileSync(configPath, raw, { mode: 0o600 });
  expect(readBridgeTarget(configPath)).toBeUndefined();

  const message = `Unreadable or invalid p2p-council MCP config at ${JSON.stringify(configPath)}`;
  expect(await runStdio(messages.slice(0, 5), configPath, message)).toEqual(
    [0, 'list', 2].map(id => ({ jsonrpc: '2.0', id, error: { code: -32000, message } })),
  );
});

test('ignores client JSON-RPC responses', async () => {
  const response = JSON.stringify({ jsonrpc: '2.0', id: 'client-response', result: {} });
  expect(await handleBridgeMessage(response)).toBeUndefined();
  expect(await runStdio([response, ...messages.slice(5, 6)])).toEqual([{ jsonrpc: '2.0', id: null, result: {} }]);
});

test('writes the fast response first and flushes the slow response after stdin closes', async () => {
  const { configPath } = await startCouncil(200);
  expect(await runStdio(messages.slice(4, 6), configPath)).toEqual([
    { jsonrpc: '2.0', id: null, result: {} },
    { jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: `Members for ${member}` }] } },
  ]);
});

test('ignores blank lines and returns a parse error for malformed lines without stopping', async () => {
  expect(await runStdio(['  ', '{broken', '', JSON.stringify({ jsonrpc: '2.0', method: 'ping', id: 1 })])).toEqual([
    { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
    { jsonrpc: '2.0', id: 1, result: {} },
  ]);
});

test('returns JSON-RPC errors for non-2xx, invalid JSON, and network failures but no notification responses', async () => {
  const port = await listen(
    createServer((req, res) => {
      if (req.url === '/disconnected') {
        req.socket.destroy();
      } else if (req.url === '/invalid-json') {
        res.end('not json');
      } else {
        res.writeHead(503).end();
      }
    }),
  );
  for (const [path, message] of [
    ['unavailable', 'p2p-council MCP server returned HTTP 503'],
    ['invalid-json', 'p2p-council MCP server returned invalid JSON'],
    ['disconnected', 'Could not reach the p2p-council MCP server'],
  ]) {
    const target = { url: `http://127.0.0.1:${port}/${path}`, authorization: `Bearer ${token}` };
    expect(await handleBridgeMessage(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }), target)).toEqual({
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32000, message },
    });
    expect(await handleBridgeMessage(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), target)).toBeUndefined();
  }
});
