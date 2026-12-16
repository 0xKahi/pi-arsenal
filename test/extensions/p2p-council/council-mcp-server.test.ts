import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { P2pCouncilState, type P2pCouncilStateDeps } from '../../../src/extensions/p2p-council/p2p-council-state.ts';
import { CouncilRegistry, type CouncilRegistryEntry } from '../../../src/extensions/p2p-council/registry.util.ts';
import { TerminalMux } from '../../../src/extensions/p2p-council/terminal-mux.ts';
import { P2pCouncilConfigSchema } from '../../../src/schemas/p2p-council.config.schema.ts';
import { PathUtil } from '../../../src/utils/path.util.ts';

describe('council Streamable HTTP MCP', () => {
  let dir: string;
  let registry: CouncilRegistry;
  let entry: CouncilRegistryEntry;
  let base: string;
  let workerToken: string;
  let otherToken: string;
  let host: P2pCouncilState;
  const states: P2pCouncilState[] = [];
  const hostBatch = jest.fn();
  const sendText = jest.fn(async () => {});

  function spawn(name: string, overrides: Partial<P2pCouncilStateDeps> = {}): P2pCouncilState {
    const state = new P2pCouncilState({
      registry,
      identity: { name, cwd: dir },
      getModelId: () => undefined,
      getContextSnapshot: () => undefined,
      isIdle: () => true,
      deliverBatch: () => {},
      runRemotePrompt: () => {},
      notify: () => {},
      onChange: () => {},
      ...overrides,
    });
    states.push(state);
    return state;
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'council-mcp-'));
    registry = new CouncilRegistry(PathUtil.findFile(dir));
    hostBatch.mockClear();
    sendText.mockReset();
    let pane = 0;
    host = spawn('host', {
      deliverBatch: hostBatch,
      terminalMux: {
        equalizePanes: async () => {},
        computeSplitTarget: new TerminalMux().computeSplitTarget,
        splitPane: async () => ({ paneId: `%${++pane}` }),
        sendText,
        closePane: async () => {},
        isPaneAlive: async () => true,
      },
      trustClaudeWorkspace: () => {},
      resolveClaudeDefaultModel: () => ({}),
      claudeReadyTimeoutMs: 0,
    });
    expect(await host.createCouncil('mcp-team')).toEqual({ success: true });
    const registered = registry.read('mcp-team');
    if (!registered) throw new Error('missing registry entry');
    entry = registered;
    base = `http://127.0.0.1:${entry.port}`;
    const config = P2pCouncilConfigSchema.parse({ externalHarnesses: ['claude'] });
    async function spawnMember(name: string): Promise<string> {
      const result = await host.manageMembers(
        { action: 'add', members: [{ name, harness: 'claude' }] },
        { config, detectedMux: { paneId: '%0', mux: 'tmux' } },
      );
      expect(result.results).toMatchObject([{ name, ok: true }]);
      const path = registry.findMcpConfig(entry.name, name);
      const token = path && registry.readMcpConfigToken(path);
      if (!token) throw new Error('missing member token');
      return token;
    }
    workerToken = await spawnMember('worker');
    otherToken = await spawnMember('other');
  });

  afterEach(() => {
    for (const state of states.reverse()) state.dispose();
    states.length = 0;
    rmSync(dir, { recursive: true, force: true });
  });

  function post(body: string, path = '/mcp?member=worker', headers: Record<string, string> = {}): Promise<Response> {
    return fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${workerToken}`, ...headers },
      body,
    });
  }

  function rpc(method: string, params?: unknown, path?: string): Promise<Response> {
    return post(JSON.stringify({ jsonrpc: '2.0', id: 'req-1', method, params }), path);
  }

  function chat(args?: unknown): Promise<Response> {
    return rpc('tools/call', { name: 'p2p_chat', arguments: args });
  }

  test('rejects missing and wrong Bearer tokens and any Origin header', async () => {
    const missing = await fetch(`${base}/mcp?member=host`, { method: 'POST' });
    expect(missing.status).toBe(401);
    expect(missing.headers.get('WWW-Authenticate')).toBe('Bearer');
    const wrong = `${workerToken.startsWith('a') ? 'b' : 'a'}${workerToken.slice(1)}`;
    expect((await post('{}', undefined, { Authorization: `Bearer ${wrong}` })).status).toBe(401);
    expect((await post('{}', undefined, { Authorization: `Bearer ${entry.token}` })).status).toBe(401);
    const origin = await post('{}', undefined, { Origin: '' });
    expect(origin.status).toBe(403);
    expect(origin.headers.get('Content-Type')).toBe('application/json');
    expect(await origin.json()).toMatchObject({ error: expect.any(String) });
  });

  test('rejects impersonation and accepts a valid token without a member query', async () => {
    expect(workerToken).not.toBe(otherToken);
    const response = await rpc('ping', undefined, '/mcp?member=other');
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Token does not match requested member' });
    expect((await rpc('ping', undefined, '/mcp?member=worker&member=other')).status).toBe(403);
    expect((await rpc('ping', undefined, '/mcp')).status).toBe(200);
  });

  test('rejects invalid paths, methods, JSON, and oversized bodies', async () => {
    expect((await post('{}', '/elsewhere')).status).toBe(404);
    const get = await fetch(`${base}/mcp?member=worker`, { headers: { Authorization: `Bearer ${workerToken}` } });
    expect(get.status).toBe(405);
    expect(get.headers.get('Allow')).toBe('POST');
    const invalid = await post('{');
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32700 } });
    expect((await post('x'.repeat(1024 * 1024 + 1))).status).toBe(413);

    // No Content-Length: the cap also applies while reading a chunked upload.
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(`${base}/mcp?member=worker`, { method: 'POST', headers: { Authorization: `Bearer ${workerToken}` } }, res => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.write('x'.repeat(1024 * 1024));
      req.end('x');
    });
    expect(status).toBe(413);
  });

  test('initializes without a session, accepts notifications, and exposes only the two communication tools', async () => {
    const initialized = await rpc('initialize', { protocolVersion: '2025-03-26' });
    expect(initialized.status).toBe(200);
    expect(initialized.headers.get('Content-Type')).toBe('application/json');
    expect(initialized.headers.has('Mcp-Session-Id')).toBe(false);
    expect(await initialized.json()).toEqual({
      jsonrpc: '2.0',
      id: 'req-1',
      result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'p2p-council', version: '1.0.0' } },
    });
    const notification = await post(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    expect(notification.status).toBe(202);
    expect(await notification.text()).toBe('');
    expect(await (await rpc('ping')).json()).toEqual({ jsonrpc: '2.0', id: 'req-1', result: {} });
    const list = await rpc('tools/list');
    expect(await list.json()).toMatchObject({
      result: {
        tools: [
          { name: 'p2p_ls', inputSchema: { type: 'object', properties: {} } },
          {
            name: 'p2p_chat',
            inputSchema: {
              type: 'object',
              required: ['requests'],
              additionalProperties: false,
              properties: {
                requests: {
                  type: 'array',
                  minItems: 1,
                  items: {
                    type: 'object',
                    required: ['to', 'message'],
                    additionalProperties: false,
                    properties: { to: { type: 'string', minLength: 1 }, message: { type: 'string', minLength: 1 } },
                  },
                },
              },
            },
          },
        ],
      },
    });
    for (const name of ['p2p_council', 'p2p_ask', 'p2p_send']) {
      expect(await (await rpc('tools/call', { name })).json()).toMatchObject({ error: { code: -32601 } });
    }
  });

  test('rejects invalid batches atomically before sending to any target', async () => {
    const valid = { to: 'other', message: 'deliver this' };
    const invalidBatches = [
      undefined,
      {},
      { requests: {} },
      { requests: [] },
      ...[null, { to: '', message: 'hi' }, { to: 'host', message: '' }, { to: 'host', message: 42 }, { to: 'host', message: 'hi', wait: false }]
        .map(entry => ({ requests: [valid, entry] })),
    ];
    for (const args of invalidBatches) {
      const response = await chat(args);
      expect(await response.json()).toMatchObject({ result: { isError: true, content: [{ type: 'text', text: expect.any(String) }] } });
    }
    const duplicate = await chat({ requests: [valid, { to: 'other', message: 'different message' }] });
    expect(await duplicate.json()).toMatchObject({
      result: { isError: true, content: [{ type: 'text', text: 'Duplicate target "other"' }] },
    });
    expect(sendText).not.toHaveBeenCalled();
  });

  test('reports a tool error when every delivery fails', async () => {
    const response = await chat({ requests: [{ to: 'worker', message: 'self' }, { to: 'missing', message: 'missing' }] });
    expect(await response.json()).toMatchObject({
      result: {
        isError: true,
        content: [{ type: 'text', text: '"worker": Failed: Cannot send to yourself\n"missing": Failed: Member "missing" not found' }],
      },
    });
  });

  test('shares the WebSocket port and delivers concurrently in input order as the registered caller', async () => {
    const reply = Promise.withResolvers<{ content: string; from: string }[]>();
    const client = spawn('client', { deliverBatch: items => reply.resolve(items) });
    expect((await client.joinCouncil(entry, { memberRole: 'reviewer' })).success).toBe(true);
    expect(client.getRoster().map(member => member.identity.name)).toEqual(['client', 'host', 'worker', 'other']);

    const roster = await rpc('tools/call', { name: 'p2p_ls' });
    expect(await roster.json()).toMatchObject({
      result: { content: [{ type: 'text', text: expect.stringContaining('worker (you)') }] },
    });

    const paneDelivery = Promise.withResolvers<void>();
    sendText.mockImplementationOnce(() => paneDelivery.promise);
    const response = chat({ requests: [
      { to: 'other', message: 'Claude pane' },
      { to: 'client', message: 'MCP to WebSocket' },
      { to: 'Client', message: 'case-sensitive name' },
      { to: 'host', message: 'from MCP' },
    ] });
    try {
      // The later WebSocket delivery must arrive even while the first pane delivery is pending.
      expect(await reply.promise).toEqual([{ content: 'MCP to WebSocket', from: 'worker' }]);
    } finally {
      paneDelivery.resolve();
    }
    expect(await (await response).json()).toMatchObject({
      result: {
        isError: false,
        content: [{
          type: 'text',
          text: [
            '"other": Accepted message for transport to "other"',
            '"client": Accepted message for transport to "client"',
            '"Client": Failed: Member "Client" not found',
            '"host": Accepted message for transport to "host"',
          ].join('\n'),
        }],
      },
    });
    expect(sendText).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 100 && hostBatch.mock.calls.length === 0; i++) await Bun.sleep(10);
    expect(hostBatch).toHaveBeenCalledWith([{ content: 'from MCP', from: 'worker' }]);

    host.dispose();
    await expect(rpc('ping')).rejects.toThrow();
  });
});
