import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { getGeminiMcpBridgePath } from '../../../src/extensions/p2p-council/gemini-agy.util.ts';
import { P2pCouncilState, type P2pCouncilStateDeps } from '../../../src/extensions/p2p-council/p2p-council-state.ts';
import { CouncilRegistry, type CouncilRegistryEntry, councilUrl, listLiveCouncils } from '../../../src/extensions/p2p-council/registry.util.ts';
import { type DetectedMux, TerminalMux } from '../../../src/extensions/p2p-council/terminal-mux.ts';
import { createP2pChatTool } from '../../../src/extensions/p2p-council/tools/p2p-chat.tool.ts';
import { P2pCouncilConfigSchema } from '../../../src/schemas/p2p-council.config.schema.ts';
import { PathUtil } from '../../../src/utils/path.util.ts';

function makeDeps(overrides: Partial<P2pCouncilStateDeps> & { name: string; registry: CouncilRegistry }): P2pCouncilStateDeps {
  return {
    identity: { name: overrides.name, description: undefined, cwd: `/tmp/${overrides.name}` },
    getModelId: () => 'gpt-5.6-sol',
    getContextSnapshot: () => ({ tokens: 1000, contextWindow: 10000 }),
    isIdle: () => true,
    deliverBatch: () => {},
    runRemotePrompt: () => {},
    notify: () => {},
    onChange: () => {},
    trustClaudeWorkspace: () => {},
    resolveClaudeDefaultModel: () => ({}),
    claudeReadyTimeoutMs: 0,
    ...overrides,
  };
}

function mockMux() {
  let nextId = 0;
  const dead = new Set<string>();
  return {
    dead,
    computeSplitTarget: new TerminalMux().computeSplitTarget,
    splitPane: jest.fn(async (_options: Parameters<TerminalMux['splitPane']>[0]) => ({ paneId: `%${++nextId}` })),
    sendText: jest.fn(async (_options: Parameters<TerminalMux['sendText']>[0]) => {}),
    closePane: jest.fn(async (_pane: DetectedMux) => {}),
    isPaneAlive: jest.fn(async ({ paneId }: DetectedMux) => !dead.has(paneId)),
  };
}

function getMemberToken(registry: CouncilRegistry, council: string, member: string): string {
  const configPath = registry.findMcpConfig(council, member);
  const token = configPath && registry.readMcpConfigToken(configPath);
  if (!token) throw new Error('missing member token');
  return token;
}

async function callMcp(entry: Pick<CouncilRegistryEntry, 'port'>, caller: string, token: string, name: string, args?: object) {
  const response = await fetch(`http://127.0.0.1:${entry.port}/mcp?member=${encodeURIComponent(caller)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  expect(response.status).toBe(200);
  return response.json();
}

async function waitFor(check: () => boolean, timeoutMs = 1000): Promise<void> {
  for (let i = 0; i < timeoutMs / 10 && !check(); i++) await Bun.sleep(10);
  expect(check()).toBe(true);
}

describe('P2pCouncilState', () => {
  let dir: string;
  let registry: CouncilRegistry;
  const created: P2pCouncilState[] = [];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'p2p-state-'));
    registry = new CouncilRegistry(PathUtil.findFile(dir));
  });

  afterEach(() => {
    for (const state of created) state.dispose();
    created.length = 0;
    rmSync(dir, { recursive: true, force: true });
  });

  function spawn(name: string, overrides: Partial<P2pCouncilStateDeps> = {}): P2pCouncilState {
    const state = new P2pCouncilState(makeDeps({ name, registry, ...overrides }));
    created.push(state);
    return state;
  }

  test('createCouncil starts a host and writes a live registry entry', async () => {
    const host = spawn('host-a');
    const result = await host.createCouncil('team-a');
    expect(result.success).toBe(true);
    expect(host.getConnectionType()).toBe('host');
    expect(host.getCouncilName()).toBe('team-a');
    expect(registry.exists('team-a')).toBe(true);
  });

  test('concurrent council creates claim the registry entry exclusively', async () => {
    const first = spawn('host-first');
    const second = spawn('host-second');
    const results = await Promise.all([first.createCouncil('exclusive-team'), second.createCouncil('exclusive-team')]);
    expect(results.filter(result => result.success)).toHaveLength(1);
    const loserIndex = results[0]?.success ? 1 : 0;
    const loser = loserIndex === 0 ? first : second;
    expect(results[loserIndex]).toMatchObject({ success: false, error: expect.stringContaining('already exists') });
    expect(loser.getConnectionType()).toBe('disconnected');
    const winner = results[0]?.success ? first : second;
    const entry = registry.read('exclusive-team');
    expect(entry?.port).toBe((winner as unknown as { councilPort: number }).councilPort);
  });

  test('host requires the council token and rejects Origin headers', async () => {
    const host = spawn('secure-host');
    await host.createCouncil('secure-council');
    const entry = registry.read('secure-council');
    if (!entry) throw new Error('missing entry');

    const rejected = (url: string, headers?: Record<string, string>) =>
      new Promise<boolean>(resolve => {
        const socket = new WebSocket(url, { headers });
        socket.on('open', () => {
          socket.close();
          resolve(false);
        });
        socket.on('error', () => resolve(true));
      });

    expect(await rejected(`ws://127.0.0.1:${entry.port}`)).toBe(true);
    expect(await rejected(councilUrl(entry.port, 'wrong-token'))).toBe(true);
    expect(await rejected(councilUrl(entry.port, entry.token), { Origin: 'https://example.com' })).toBe(true);

    const valid = new WebSocket(councilUrl(entry.port, entry.token));
    await new Promise<void>((resolve, reject) => {
      valid.once('open', resolve);
      valid.once('error', reject);
    });
    valid.close();
  });

  test('rejects a socket registering with an invalid member name', async () => {
    const host = spawn('host-invalid-name');
    await host.createCouncil('invalid-name-council');
    const entry = registry.read('invalid-name-council');
    if (!entry) throw new Error('missing entry');
    const socket = new WebSocket(councilUrl(entry.port, entry.token));
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => socket.send(JSON.stringify({ type: 'register', name: 'two words' })));
      socket.once('close', () => resolve());
      socket.once('error', reject);
    });
    expect(host.getRoster().map(member => member.identity.name)).toEqual(['host-invalid-name']);
  });

  test('createCouncil rejects a name with a live registry entry', async () => {
    const host = spawn('host-a');
    await host.createCouncil('dup-council');

    const other = spawn('host-b');
    const result = await other.createCouncil('dup-council');
    expect(result.success).toBe(false);
  });

  test('client joins a council and both sides see the roster', async () => {
    const host = spawn('host-a');
    await host.createCouncil('team-b');
    const entry = registry.read('team-b');
    expect(entry).toBeDefined();
    if (!entry) return;

    const client = spawn('client-a');
    const join = await client.joinCouncil(entry);
    expect(join.success).toBe(true);
    expect(client.getConnectionType()).toBe('client');

    const hostRoster = host.getRoster();
    const clientRoster = client.getRoster();
    expect(hostRoster.map(r => r.identity.name).sort()).toEqual(['client-a', 'host-a']);
    expect(clientRoster.map(r => r.identity.name).sort()).toEqual(['client-a', 'host-a']);
    expect(hostRoster.find(r => r.identity.name === 'host-a')).toMatchObject({ connectionType: 'host', isSelf: true });
    expect(hostRoster.find(r => r.identity.name === 'client-a')).toMatchObject({ connectionType: 'client', isSelf: false });
    expect(clientRoster.find(r => r.identity.name === 'host-a')).toMatchObject({ connectionType: 'host', isSelf: false });
    expect(clientRoster.find(r => r.identity.name === 'client-a')).toMatchObject({ connectionType: 'client', isSelf: true });
  });

  test('canonical model IDs survive registration, welcome snapshots, status updates, roster access, and peeks', async () => {
    let clientModelId = 'gpt-5.6-sol';
    const host = spawn('host-model', { getModelId: () => 'claude-sonnet-4-5' });
    await host.createCouncil('model-council');
    const entry = registry.read('model-council');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-model', { getModelId: () => clientModelId });
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    expect(host.getRoster().find(member => member.identity.name === 'client-model')?.identity.model).toBe('gpt-5.6-sol');
    expect(client.getRoster().find(member => member.identity.name === 'host-model')?.identity.model).toBe('claude-sonnet-4-5');

    clientModelId = 'gpt-5.7-sol';
    client.setActiveTool('bash');
    await Bun.sleep(20);
    expect(host.getRoster().find(member => member.identity.name === 'client-model')?.identity.model).toBe('gpt-5.7-sol');

    const viewer = spawn('viewer');
    const peek = await viewer.peek(entry);
    expect(peek?.host?.model).toBe('claude-sonnet-4-5');
    expect(peek?.clients.find(member => member.name === 'client-model')?.model).toBe('gpt-5.7-sol');
  });

  test('a joining client immediately receives the host and all existing clients with explicit connection types', async () => {
    const host = spawn('host-a');
    await host.createCouncil('topology-council');
    const entry = registry.read('topology-council');
    if (!entry) throw new Error('missing entry');
    const clientA = spawn('client-a');
    await clientA.joinCouncil(entry);
    const clientB = spawn('client-b');
    const result = await clientB.joinCouncil(entry);

    expect(result.success).toBe(true);
    expect(clientB.getRoster().map(member => ({ name: member.identity.name, connectionType: member.connectionType, isSelf: member.isSelf }))).toEqual(
      [
        { name: 'client-b', connectionType: 'client', isSelf: true },
        { name: 'host-a', connectionType: 'host', isSelf: false },
        { name: 'client-a', connectionType: 'client', isSelf: false },
      ],
    );
  });

  test('join fails cleanly when an open transport never sends welcome', async () => {
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise<void>((resolve, reject) => {
      server.once('listening', () => resolve());
      server.once('error', reject);
    });
    const address = server.address();
    if (typeof address !== 'object' || address === null) throw new Error('missing server address');
    const client = spawn('client-a');
    const result = await client.joinCouncil({
      name: 'silent-council',
      port: address.port,
      hostPid: process.pid,
      createdAt: new Date().toISOString(),
      token: 'test-token',
    });

    expect(result).toEqual({ success: false, error: 'welcome handshake timed out' });
    expect(client.getConnectionType()).toBe('disconnected');
    expect(client.getCouncilName()).toBeUndefined();
    expect(client.getRoster()).toEqual([]);
    await new Promise<void>(resolve => server.close(() => resolve()));
  }, 5000);

  test('council deduplicates a colliding member name', async () => {
    const host = spawn('host-a');
    await host.createCouncil('team-c');
    const entry = registry.read('team-c');
    if (!entry) throw new Error('missing entry');

    const client1 = spawn('same-name');
    await client1.joinCouncil(entry);
    const client2 = spawn('same-name');
    await client2.joinCouncil(entry);
    await Bun.sleep(20);

    expect(client1.getSelfName()).toBe('same-name');
    expect(client2.getSelfName()).toBe('same-name-2');
  });

  test('getDefaultName returns the resolved identity name', () => {
    const state = spawn('fixer');
    expect(state.getDefaultName()).toBe('fixer');
    expect(state.getSelfName()).toBe('fixer');
  });

  test('joinCouncil registers under an overridden member name', async () => {
    const host = spawn('host-a');
    await host.createCouncil('team-override');
    const entry = registry.read('team-override');
    if (!entry) throw new Error('missing entry');

    const client = spawn('fixer');
    await client.joinCouncil(entry, 'fixer-ui');
    await Bun.sleep(20);

    expect(client.getSelfName()).toBe('fixer-ui');
    expect(host.getRoster().some(member => member.identity.name === 'fixer-ui')).toBe(true);
  });

  test('joinCouncil without an override registers under the default name', async () => {
    const host = spawn('host-a');
    await host.createCouncil('team-default');
    const entry = registry.read('team-default');
    if (!entry) throw new Error('missing entry');

    const client = spawn('fixer');
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    expect(client.getSelfName()).toBe('fixer');
  });

  test('name and role overrides apply only to the connection and an empty role clears the YAML default', async () => {
    const config = 'name: fixer\nrole: default reviewer\n';
    const roleDir = join(dir, '.arsenal');
    mkdirSync(roleDir);
    const roleFile = join(roleDir, 'p2p-role.yml');
    writeFileSync(roleFile, config);
    const identity = { name: 'fixer', cwd: dir, description: 'default reviewer' };
    const host = spawn('fixer', { identity });
    expect(await host.createCouncil('team-host-override', { memberName: 'fixer-host', memberRole: 'host role' })).toEqual({ success: true });
    const entry = registry.read('team-host-override');
    if (!entry) throw new Error('missing entry');

    const client = spawn('fixer', { identity });
    expect((await client.joinCouncil(entry, { memberName: 'worker', memberRole: 'worker role' })).success).toBe(true);
    expect(client.getRoster().find(member => !member.isSelf)?.identity).toMatchObject({ name: 'fixer-host', role: 'host role' });
    expect(host.getRoster().find(member => !member.isSelf)?.identity).toMatchObject({ name: 'worker', role: 'worker role' });

    expect((await client.joinCouncil(entry, { memberRole: '' })).success).toBe(true);
    for (const state of [client, host]) {
      const cleared = state.getRoster().find(member => member.identity.name === 'fixer')?.identity;
      expect(cleared).toBeDefined();
      expect(cleared?.role).toBeUndefined();
      expect(cleared?.description).toBeUndefined();
    }

    expect((await client.joinCouncil(entry, { memberName: 'default-role' })).success).toBe(true);
    expect(host.getRoster().find(member => member.identity.name === 'default-role')?.identity.role).toBe('default reviewer');
    expect((await client.createCouncil('new-council', { memberRole: '' })).success).toBe(true);
    expect(client.getSelfName()).toBe('fixer');
    expect(client.getRoster()[0]?.identity.role).toBeUndefined();
    expect(readFileSync(roleFile, 'utf8')).toBe(config);
  });

  test('an overridden member name is deduplicated like any other name', async () => {
    const host = spawn('host-a');
    await host.createCouncil('team-override-dup');
    const entry = registry.read('team-override-dup');
    if (!entry) throw new Error('missing entry');

    const client1 = spawn('alpha');
    await client1.joinCouncil(entry, 'shared');
    const client2 = spawn('beta');
    await client2.joinCouncil(entry, 'shared');
    await Bun.sleep(20);

    expect(client1.getSelfName()).toBe('shared');
    expect(client2.getSelfName()).toBe('shared-2');
  });

  test('getDefaultName is unaffected by an override or a host-assigned dedupe suffix', async () => {
    const host = spawn('host-a');
    await host.createCouncil('team-default-stable');
    const entry = registry.read('team-default-stable');
    if (!entry) throw new Error('missing entry');

    const squatter = spawn('squatter');
    await squatter.joinCouncil(entry, 'fixer');

    const client = spawn('fixer');
    await client.joinCouncil(entry, 'fixer');
    await Bun.sleep(20);

    expect(client.getSelfName()).toBe('fixer-2');
    expect(client.getDefaultName()).toBe('fixer');

    client.disconnect('manual');
    expect(client.getDefaultName()).toBe('fixer');
  });

  test('membership changes update the roster and notify the host', async () => {
    const hostNotify = jest.fn();
    const host = spawn('host', { notify: hostNotify });
    await host.createCouncil('roster-council');
    const entry = registry.read('roster-council');
    if (!entry) throw new Error('missing entry');

    const observer = spawn('observer');
    await observer.joinCouncil(entry);
    const worker = spawn('worker');
    await worker.joinCouncil(entry);
    await waitFor(() => observer.getRoster().some(member => member.identity.name === 'worker'));
    expect(hostNotify.mock.calls.filter(([message]) => message.includes('worker') && message.includes('joined'))).toHaveLength(1);

    worker.disconnect('manual');
    await waitFor(() => !observer.getRoster().some(member => member.identity.name === 'worker'));
    expect(hostNotify.mock.calls.filter(([message]) => message.includes('worker') && message.includes('left'))).toHaveLength(1);
  });

  test('status propagates from client to host and back to other members', async () => {
    const host = spawn('host-a');
    await host.createCouncil('team-d');
    const entry = registry.read('team-d');
    if (!entry) throw new Error('missing entry');

    const client = spawn('client-a');
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    client.setActiveTool('bash');
    await Bun.sleep(20);

    const statusOnHost = host.getRoster().find(r => r.identity.name === 'client-a')?.status;
    expect(statusOnHost?.kind).toBe('tool');
  });

  test('chat waits for the target to become idle and delivers one ordered batch', async () => {
    const isIdle = jest.fn(() => false);
    const deliverBatch = jest.fn();
    const host = spawn('host-a', { isIdle, deliverBatch });
    await host.createCouncil('team-e');
    const entry = registry.read('team-e');
    if (!entry) throw new Error('missing entry');

    const client = spawn('client-a');
    await client.joinCouncil(entry);
    isIdle.mockClear();
    expect(client.sendChat('host-a', 'hello host')).toEqual({ success: true });
    expect(client.sendChat('host-a', 'second message')).toEqual({ success: true });
    await waitFor(() => isIdle.mock.calls.length > 0);
    expect(deliverBatch).not.toHaveBeenCalled();

    isIdle.mockReturnValue(true);
    host.wakeInboxFlush();
    await waitFor(() => deliverBatch.mock.calls.length > 0);
    expect(deliverBatch).toHaveBeenCalledTimes(1);
    expect(deliverBatch).toHaveBeenCalledWith([{ content: 'hello host', from: 'client-a' }, { content: 'second message', from: 'client-a' }]);
  });

  test('chat targeting an unknown member fails with not_found', async () => {
    const host = spawn('host-a');
    await host.createCouncil('team-f');
    const entry = registry.read('team-f');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-a');
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    const result = client.sendChat('ghost', 'hi');
    expect(result).toEqual({ success: false, error: 'not_found' });
  });

  test('askPrompt round-trips through prompt_request/prompt_response', async () => {
    const host = spawn('host-a', {
      runRemotePrompt: (from, prompt) => {
        // Simulate the remote agent finishing a turn and answering.
        setTimeout(() => host.resolveRemotePrompt(`echo: ${prompt} (from ${from})`), 5);
      },
    });
    await host.createCouncil('team-g');
    const entry = registry.read('team-g');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-a');
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    const result = await client.askPrompt('host-a', 'what is up');
    expect(result.error).toBeUndefined();
    expect(result.response).toBe('echo: what is up (from client-a)');
  });

  test('askPrompt against a busy target returns an error', async () => {
    const host = spawn('host-a', { isIdle: () => false });
    await host.createCouncil('team-h');
    const entry = registry.read('team-h');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-a');
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    host.setAgentRunning(true);
    const result = await client.askPrompt('host-a', 'ping');
    expect(result.error).toBe('Terminal is busy');
  });

  test('declines a remote prompt when runtime is not idle', async () => {
    const host = spawn('host-busy', { isIdle: () => false });
    await host.createCouncil('team-busy');
    const entry = registry.read('team-busy');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-busy');
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    const result = await client.askPrompt('host-busy', 'ping');
    expect(result.error).toBe('Terminal is busy');
  });

  test('peek returns the roster without registering the peeker as a member', async () => {
    const host = spawn('host-a');
    await host.createCouncil('team-i');
    const entry = registry.read('team-i');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-a');
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    const peeker = spawn('peeker');
    const snapshot = await peeker.peek(entry);
    expect(snapshot?.councilName).toBe('team-i');
    expect(snapshot?.host?.name).toBe('host-a');
    expect(snapshot?.clients.map(c => c.name)).toEqual(['client-a']);

    // The peeker must not appear in the host's or client's live roster.
    const hostRoster = host.getRoster().map(r => r.identity.name);
    expect(hostRoster).not.toContain('peeker');
  });

  test('manual disconnect removes the registry entry when no clients remain', async () => {
    const host = spawn('host-a');
    await host.createCouncil('team-j');
    expect(registry.exists('team-j')).toBe(true);
    host.disconnect('manual');
    expect(registry.exists('team-j')).toBe(false);
    expect(host.getConnectionType()).toBe('disconnected');
  });

  test('member_left fires when a client disconnects, and roster updates on the host', async () => {
    const host = spawn('host-a');
    await host.createCouncil('team-k');
    const entry = registry.read('team-k');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-a');
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    client.disconnect('manual');
    await Bun.sleep(20);

    const hostRoster = host.getRoster().map(r => r.identity.name);
    expect(hostRoster).toEqual(['host-a']);
  });

  test('runtime replacement rejects stale callbacks and refreshes model/context status', async () => {
    let oldChanges = 0;
    let newChanges = 0;
    const host = spawn('host-binding', { onChange: () => oldChanges++ });
    await host.createCouncil('binding-council');
    const oldToken = host.attachRuntime(makeDeps({ name: 'host-binding', registry, getModelId: () => 'old-model', onChange: () => oldChanges++ }));
    host.detachRuntime(oldToken);

    const newToken = host.attachRuntime(
      makeDeps({
        name: 'host-binding',
        registry,
        getModelId: () => 'new-model',
        getContextSnapshot: () => ({ tokens: 42, contextWindow: 100 }),
        onChange: () => newChanges++,
      }),
    );
    host.setActiveTool('stale-tool', oldToken);

    expect(host.getRoster()[0]?.identity.model).toBe('new-model');
    expect(host.getRoster()[0]?.identity.context).toEqual({ tokens: 42, contextWindow: 100 });
    expect(host.getRoster()[0]?.status?.kind).toBe('idle');
    expect(newChanges).toBeGreaterThan(0);
    expect(host.isRuntimeAttached()).toBe(true);
    host.setActiveTool('bash', newToken);
    expect(host.getRoster()[0]?.status).toMatchObject({ kind: 'tool', toolName: 'bash' });
  });

  test('queues chat while detached and rejects prompts temporarily', async () => {
    const batches: { from: string; content: string }[][] = [];
    const host = spawn('host-detached');
    await host.createCouncil('detached-council');
    const entry = registry.read('detached-council');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-detached');
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    const token = host.attachRuntime(makeDeps({ name: 'host-detached', registry }));
    host.detachRuntime(token);
    client.sendChat('host-detached', 'first');
    client.sendChat('host-detached', 'second');
    const unavailable = await client.askPrompt('host-detached', 'do work');
    expect(unavailable.error).toBe('runtime_temporarily_unavailable');

    host.attachRuntime(
      makeDeps({
        name: 'host-detached',
        registry,
        deliverBatch: items => batches.push(items),
      }),
    );
    await waitFor(() => batches.length > 0);
    expect(batches).toEqual([[{ from: 'client-detached', content: 'first' }, { from: 'client-detached', content: 'second' }]]);
  });

  test('detach terminates outgoing and incoming runtime-owned prompt work', async () => {
    const host = spawn('host-prompts', { runRemotePrompt: () => {} });
    await host.createCouncil('prompt-detach-council');
    const entry = registry.read('prompt-detach-council');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-prompts', { runRemotePrompt: () => {} });
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    const hostToken = host.attachRuntime(makeDeps({ name: 'host-prompts', registry, runRemotePrompt: () => {} }));
    const incoming = client.askPrompt('host-prompts', 'incoming work');
    await Bun.sleep(10);
    host.detachRuntime(hostToken);
    expect((await incoming).error).toBe('runtime_replaced');

    host.attachRuntime(makeDeps({ name: 'host-prompts', registry, runRemotePrompt: () => {} }));
    const clientToken = client.attachRuntime(makeDeps({ name: 'client-prompts', registry, runRemotePrompt: () => {} }));
    const outgoing = client.askPrompt('host-prompts', 'outgoing work');
    await Bun.sleep(10);
    client.detachRuntime(clientToken);
    expect((await outgoing).error).toBe('runtime_replaced');
  });

  test('handoff timeout disposes transport, registry ownership, and retained queues', async () => {
    const host = spawn('host-timeout');
    await host.createCouncil('timeout-council');
    const token = host.attachRuntime(makeDeps({ name: 'host-timeout', registry }));

    jest.useFakeTimers();
    try {
      host.detachRuntime(token);
      jest.advanceTimersByTime(5001);
      expect(host.isConnected()).toBe(false);
      expect(host.isRuntimeAttached()).toBe(false);
      expect(registry.exists('timeout-council')).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  test('disconnect clears a remote prompt before joining another council', async () => {
    const hostA = spawn('host-a-prompt', { runRemotePrompt: () => {} });
    await hostA.createCouncil('prompt-council-a');
    const entryA = registry.read('prompt-council-a');
    if (!entryA) throw new Error('missing entry');
    const callerA = spawn('caller-a');
    await callerA.joinCouncil(entryA);
    await Bun.sleep(20);

    const pending = callerA.askPrompt('host-a-prompt', 'unfinished');
    await Bun.sleep(20);
    hostA.disconnect('manual');

    const hostB = spawn('host-b-prompt');
    await hostB.createCouncil('prompt-council-b');
    const entryB = registry.read('prompt-council-b');
    if (!entryB) throw new Error('missing entry');
    await hostA.joinCouncil(entryB);
    await Bun.sleep(20);
    hostA.resolveRemotePrompt('stale response');

    expect((await pending).error).toBe('disconnected:host-a-prompt');
    expect(hostA.getConnectionType()).toBe('client');
  });

  test('pending ask to a crashed host fails immediately as disconnected', async () => {
    const host = spawn('host-crash-ask', { runRemotePrompt: () => {} });
    await host.createCouncil('crash-ask-council');
    const entry = registry.read('crash-ask-council');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-crash-ask');
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    const pending = client.askPrompt('host-crash-ask', 'unfinished');
    await Bun.sleep(20);
    host.debugSimulateCrash();
    expect(await pending).toMatchObject({ error: 'disconnected:host-crash-ask' });
  });

  test('host batch add waits for Pi registration and independently handles Claude and invalid entries', async () => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux, detectMux: () => ({ mux: 'tmux', paneId: '%0' }) });
    await host.createCouncil('managed');
    const entry = registry.read('managed');
    if (!entry) throw new Error('missing entry');
    const config = P2pCouncilConfigSchema.parse({
      externalHarnesses: ['claude'],
      variants: { pi: { quick: { provider: 'test-provider', modelId: 'test-model', reasoning: 'low' } }, claude: { review: { model: 'sonnet' } } },
    });
    const paneReady = Promise.withResolvers<{ paneId: string }>();
    mux.splitPane.mockImplementationOnce(() => paneReady.promise);
    let finished = false;
    const adding = host
      .manageMembers({
        action: 'add',
        members: [
          { name: 'worker', role: '', variant: 'quick' },
          { name: 'invalid-variant', variant: 'missing' },
          { name: 'not a name' },
          { name: 'reviewer', harness: 'claude', role: 'review code', variant: 'review', cwd: dir },
        ],
      }, { config })
      .then(response => {
        finished = true;
        return response;
      });
    await waitFor(() => mux.splitPane.mock.calls.length === 1);
    const worker = spawn('worker-process');
    const joining = worker.joinCouncil(entry, { memberName: 'worker', lineage: ['untrusted'], paneId: '%999', memberRole: 'not the requested role' });
    await Bun.sleep(20);
    expect(worker.isConnected()).toBe(false);
    expect(finished).toBe(false);
    paneReady.resolve({ paneId: '%50' });
    expect((await joining).success).toBe(true);
    expect(await adding).toMatchObject({
      type: 'manage_response',
      action: 'add',
      results: [
        { name: 'worker', ok: true, harness: 'pi', variant: 'quick', paneId: '%50', cwd: '/tmp/host' },
        { name: 'invalid-variant', ok: false, error: 'Unknown pi variant "missing". Allowed variants: default, quick' },
        { name: 'not a name', ok: false, error: expect.stringContaining('contain no whitespace') },
        { name: 'reviewer', ok: true, harness: 'claude', variant: 'review', role: 'review code', cwd: dir, paneId: '%1' },
      ],
    });
    expect(mux.splitPane.mock.calls[0]?.[0]).toMatchObject({
      command: ['pi', '--council', 'managed', '--council-member-name', 'worker', '--council-member-role', '',
        '--provider', 'test-provider', '--model', 'test-model', '--thinking', 'low'],
      env: { PI_COUNCIL_LINEAGE: '["host"]', PI_COUNCIL_MUX: 'tmux', PI_COUNCIL_VARIANT: 'quick' },
      targetPaneId: '%0', direction: 'right',
    });
    expect(mux.splitPane.mock.calls[1]?.[0]).toMatchObject({ targetPaneId: '%50', direction: 'below' });
    const workerIdentity = host.getRoster().find(member => member.identity.name === 'worker')?.identity;
    expect(workerIdentity).toMatchObject({ paneId: '%50', lineage: ['host'], mux: 'tmux' });
    expect(workerIdentity?.role).toBeUndefined();
    expect(await host.manageMembers({ action: 'add', members: [{ name: 'denied', harness: 'claude' }] })).toMatchObject({
      results: [{ name: 'denied', ok: false, error: 'Harness "claude" is not allowed. Allowed harnesses: pi' }],
    });
    expect(await host.manageMembers({ action: 'kick', members: [{ name: 'reviewer' }, { name: 'missing' }] })).toMatchObject({
      results: [{ name: 'reviewer', ok: true, harness: 'claude', paneId: '%1' }, { name: 'missing', ok: false }],
    });
    expect(registry.findMcpConfig(entry.name, 'reviewer')).toBeUndefined();
    expect(mux.closePane.mock.calls).toEqual([[{ paneId: '%1', mux: 'tmux' }]]);
  });

  test('client management uses the authenticated socket, transitive lineage, and the last remaining managed pane', async () => {
    const mux = mockMux();
    const getConfig = () => P2pCouncilConfigSchema.parse({ variants: { pi: { server: { provider: 'host-provider', modelId: 'host-model' } } } });
    const host = spawn('host', { terminalMux: mux, getConfig });
    await host.createCouncil('lineage');
    const entry = registry.read('lineage');
    if (!entry) throw new Error('missing entry');
    const ancestorNotify = jest.fn();
    const ancestor = spawn('agent1', {
      notify: ancestorNotify,
      detectMux: () => ({ mux: 'tmux', paneId: '%0' }),
    });
    const manual = spawn('manual');
    await ancestor.joinCouncil(entry);
    await manual.joinCouncil(entry);

    async function addChild(caller: P2pCouncilState, name: string, overrides: Partial<P2pCouncilStateDeps> = {}) {
      const expectedSplits = mux.splitPane.mock.calls.length + 1;
      const adding = caller.manageMembers({
        action: 'add',
        members: [{ name, variant: 'server' }, { name: '' }, { name: 'bad-variant', variant: 'unknown' }],
      });
      await waitFor(() => mux.splitPane.mock.calls.length === expectedSplits);
      const child = spawn(name, overrides);
      expect((await child.joinCouncil(entry!, { memberName: name })).success).toBe(true);
      const response = await adding;
      expect(response).toMatchObject({
        type: 'manage_response', action: 'add', id: expect.any(String),
        results: [{ name, ok: true }, { name: '', ok: false }, { name: 'bad-variant', ok: false, error: expect.stringContaining('Unknown pi variant') }],
      });
      return child;
    }

    const agent2 = await addChild(ancestor, 'agent2');
    const kickedNotify = jest.fn();
    const agent3 = await addChild(agent2, 'agent3', { notify: kickedNotify });
    expect(host.getRoster().find(member => member.identity.name === 'agent2')?.identity.lineage).toEqual(['agent1']);
    expect(host.getRoster().find(member => member.identity.name === 'agent3')?.identity.lineage).toEqual(['agent1', 'agent2']);
    expect(mux.splitPane.mock.calls[0]?.[0]).toMatchObject({ targetPaneId: '%0', direction: 'right' });
    expect(mux.splitPane.mock.calls[0]?.[0].command.slice(-4)).toEqual(['--provider', 'host-provider', '--model', 'host-model']);
    expect(mux.splitPane.mock.calls[1]?.[0]).toMatchObject({ targetPaneId: '%1', direction: 'below' });
    const denied = await agent3.manageMembers({ action: 'kick', members: [{ name: 'agent1' }, { name: 'agent2' }, { name: 'manual' }] });
    expect(denied.results.map(result => result.error)).toEqual(Array(3).fill('Permission denied: you can only kick members in your lineage'));
    expect(mux.closePane).not.toHaveBeenCalled();

    const socket = new WebSocket(councilUrl(entry.port, entry.token));
    try {
      const response = await new Promise<unknown>((resolve, reject) => {
        socket.on('error', reject);
        socket.once('open', () => socket.send(JSON.stringify({ type: 'register', name: 'impostor' })));
        socket.on('message', raw => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'welcome') {
            socket.send(JSON.stringify({ type: 'manage_request', id: 'forged', action: 'kick', members: [{ name: 'agent3' }], callerName: 'agent1', from: 'agent1' }));
          } else if (msg.type === 'manage_response') resolve(msg);
        });
      });
      expect(response).toMatchObject({ id: 'forged', results: [{ name: 'agent3', ok: false, error: expect.stringContaining('Permission denied') }] });
      expect(mux.closePane).not.toHaveBeenCalled();
    } finally {
      socket.close();
    }

    expect(await ancestor.manageMembers({ action: 'kick', members: [{ name: 'agent3' }] })).toMatchObject({
      results: [{ name: 'agent3', ok: true, harness: 'pi', paneId: '%2' }],
    });
    await waitFor(() => !agent3.isConnected() && !ancestor.getRoster().some(member => member.identity.name === 'agent3'));
    expect(kickedNotify).toHaveBeenCalledWith('Kicked from council "lineage"', 'warning');
    expect(ancestorNotify).not.toHaveBeenCalledWith(expect.stringContaining('"agent3" left council'), expect.any(String));

    const agent4 = await addChild(agent2, 'agent4');
    expect(mux.splitPane.mock.calls[2]?.[0]).toMatchObject({ targetPaneId: '%1', direction: 'below' });
    agent2.disconnect('manual');
    await waitFor(() => !host.getRoster().some(member => member.identity.name === 'agent2'));
    // If the pane is already gone, a close error must not prevent membership cleanup.
    mux.dead.add('%3');
    mux.closePane.mockRejectedValueOnce(new Error('already closed'));
    expect(await ancestor.manageMembers({ action: 'kick', members: [{ name: 'agent4' }] })).toMatchObject({ results: [{ name: 'agent4', ok: true, harness: 'pi' }] });
    await waitFor(() => !agent4.isConnected());
    expect(mux.closePane.mock.calls).toEqual([[{ paneId: '%2', mux: 'tmux' }], [{ paneId: '%3', mux: 'tmux' }]]);
  });

  test('a timed-out Pi pane is closed and does not block the next member in the batch', async () => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux, piJoinTimeoutMs: 40 });
    await host.createCouncil('timeout');
    const config = P2pCouncilConfigSchema.parse({ externalHarnesses: ['claude'] });
    const result = await host.manageMembers({ action: 'add', members: [{ name: 'never-joined' }, { name: 'claude-peer', harness: 'claude' }] },
      { config, detectedMux: { mux: 'tmux', paneId: '%0' } });
    expect(result.results).toMatchObject([
      { name: 'never-joined', ok: false, error: 'Timed out waiting for Pi member to join council' },
      { name: 'claude-peer', ok: true, paneId: '%2' },
    ]);
    expect(mux.closePane.mock.calls).toEqual([[{ paneId: '%1', mux: 'tmux' }]]);
    expect(mux.splitPane.mock.calls[1]?.[0]).toMatchObject({ targetPaneId: '%0', direction: 'right' });
  });

  test('waits for the Claude workspace trust hook before splitting, without failing on a trust write error', async () => {
    const mux = mockMux();
    const allowSplit = Promise.withResolvers<void>();
    const trust = jest.fn((_cwd: string) => allowSplit.promise);
    const host = spawn('host', {
      terminalMux: mux,
      trustClaudeWorkspace: trust,
      identity: { name: 'host', cwd: dir, description: undefined },
    });
    await host.createCouncil('claude-trust');
    const spawning = host.spawnExternalClaudeMember({ name: 'worker', caller: 'host', cwd: dir, callerPaneId: '%0', mux: 'tmux' });
    await waitFor(() => trust.mock.calls.length === 1);
    expect(trust).toHaveBeenCalledWith(dir);
    expect(mux.splitPane).not.toHaveBeenCalled();
    allowSplit.reject(new Error('config not writable'));
    expect(await spawning).toMatchObject({ success: true });
    expect(mux.splitPane).toHaveBeenCalledTimes(1);
  });

  test('auto-trusts only Claude working directories inside the caller workspace', async () => {
    const trustClaudeWorkspace = jest.fn((_cwd: string) => {});
    const host = spawn('host', { terminalMux: mockMux(), trustClaudeWorkspace });
    await host.createCouncil('scoped-trust');
    const entry = registry.read('scoped-trust');
    if (!entry) throw new Error('missing entry');
    const workspace = join(dir, 'project');
    const caller = spawn('caller', { identity: { name: 'caller', description: undefined, cwd: workspace } });
    expect(await caller.joinCouncil(entry)).toMatchObject({ success: true });

    for (const cwd of [workspace, join(workspace, 'subdir'), join(dir, 'project-other')]) {
      expect(await host.spawnExternalClaudeMember({ name: 'worker', caller: 'caller', cwd, callerPaneId: '%0', mux: 'tmux' })).toMatchObject({
        success: true,
      });
    }
    expect(trustClaudeWorkspace.mock.calls).toEqual([[workspace], [join(workspace, 'subdir')]]);
  });

  test.each(['initialize', 'notifications/initialized', 'tools/list'])('Claude spawn waits for authenticated MCP readiness via %s', async method => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux, claudeReadyTimeoutMs: 2_000 });
    await host.createCouncil('claude-ready');
    const entry = registry.read('claude-ready');
    if (!entry) throw new Error('missing entry');
    let settled = false;
    const spawning = host.spawnExternalClaudeMember({ name: 'worker', caller: 'host', callerPaneId: '%0', mux: 'tmux' }).then(result => {
      settled = true;
      return result;
    });
    await waitFor(() => host.getRoster().some(member => member.identity.name === 'worker'));
    expect(settled).toBe(false);

    const memberToken = getMemberToken(registry, entry.name, 'worker');
    const post = (member: string, method: string, token = memberToken) =>
      fetch(`http://127.0.0.1:${entry.port}/mcp?member=${member}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: method.startsWith('notifications/') ? undefined : 1, method }),
      });
    expect((await post('worker', 'initialize', 'wrong-token')).status).toBe(401);
    expect((await post('host', 'initialize')).status).toBe(403);
    expect((await post('worker', 'ping')).status).toBe(200);
    expect(settled).toBe(false);

    expect((await post('worker', method)).status).toBe(method === 'notifications/initialized' ? 202 : 200);
    expect(await spawning).toMatchObject({ success: true, identity: { name: 'worker', paneId: '%1' } });
    expect(mux.isPaneAlive).not.toHaveBeenCalled();
  });

  test.each([true, false])('Claude MCP timeout keeps a live pane and removes a dead one (alive: %s)', async alive => {
    const mux = mockMux();
    if (!alive) mux.dead.add('%1');
    const host = spawn('host', { terminalMux: mux, claudeReadyTimeoutMs: 25 });
    await host.createCouncil('claude-timeout');
    const result = await host.spawnExternalClaudeMember({ name: 'worker', caller: 'host', callerPaneId: '%0', mux: 'tmux' });
    expect(mux.isPaneAlive.mock.calls).toEqual([[{ mux: 'tmux', paneId: '%1' }]]);
    expect(mux.closePane).not.toHaveBeenCalled();
    if (alive) {
      expect(result).toMatchObject({ success: true, identity: { name: 'worker' } });
      expect(registry.findMcpConfig('claude-timeout', 'worker')).toBeDefined();
    } else {
      expect(result).toEqual({ success: false, error: 'Claude pane exited before connecting to council MCP' });
      expect(host.getRoster().map(member => member.identity.name)).toEqual(['host']);
      expect(registry.findMcpConfig('claude-timeout', 'worker')).toBeUndefined();
    }
  });

  test.each(['remove', 'stop'])('cancels the Claude readiness wait on %s', async action => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux, claudeReadyTimeoutMs: 10_000 });
    await host.createCouncil('claude-cancel');
    const spawning = host.spawnExternalClaudeMember({ name: 'worker', caller: 'host', callerPaneId: '%0', mux: 'tmux' });
    await waitFor(() => host.getRoster().some(member => member.identity.name === 'worker'));
    if (action === 'remove') host.removeExternalMember('worker');
    else host.dispose();
    expect(await spawning).toEqual({
      success: false,
      error: action === 'remove' ? 'Claude member was removed before becoming ready' : 'not_host',
    });
    expect(mux.isPaneAlive).not.toHaveBeenCalled();
    expect(registry.findMcpConfig('claude-cancel', 'worker')).toBeUndefined();
  });

  test.each(['sonnet', undefined])('reports the default Claude model in the roster (configured: %s)', async model => {
    const mux = mockMux();
    const resolveClaudeDefaultModel = jest.fn((_cwd: string) => (model === undefined ? {} : { model }));
    const host = spawn('host', { terminalMux: mux, resolveClaudeDefaultModel });
    await host.createCouncil('claude-council');

    const result = await host.spawnExternalClaudeMember({
      name: 'worker',
      caller: 'host',
      callerPaneId: '%0',
      mux: 'tmux',
      cwd: dir,
      variant: 'default',
    });
    const identity = { name: 'worker', variant: 'default', model: model ?? 'default' };
    expect(result).toMatchObject({ success: true, identity });
    expect(host.getRoster().find(member => member.identity.name === 'worker')).toMatchObject({ identity });
    expect(resolveClaudeDefaultModel).toHaveBeenCalledWith(dir);
    expect(mux.splitPane.mock.calls[0]?.[0].command).not.toContain('--model');
  });

  test('spawns Claude with an additive private config and lays out panes below the last live one', async () => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux });
    await host.createCouncil('claude-council');
    const entry = registry.read('claude-council');
    if (!entry) throw new Error('missing entry');
    const client = spawn('worker');
    await client.joinCouncil(entry);

    const options = {
      name: 'worker',
      caller: 'worker',
      callerPaneId: '%0',
      mux: 'tmux',
      cwd: dir,
      role: 'review patches',
      variant: 'review',
      variantConfig: { model: 'sonnet', effort: 'high' },
    } as const;
    expect(await host.spawnExternalClaudeMember(options)).toMatchObject({
      success: true,
      identity: { name: 'worker-2', paneId: '%1', harness: 'claude', lineage: ['worker'], variant: 'review', model: 'sonnet', cwd: dir },
    });
    const configPath = registry.findMcpConfig(entry.name, 'worker-2');
    if (!configPath) throw new Error('missing config');
    expect(statSync(configPath).mode & 0o777).toBe(0o600);
    const memberToken = getMemberToken(registry, entry.name, 'worker-2');
    expect(memberToken).toMatch(/^[a-f0-9]{64}$/);
    expect(memberToken).not.toBe(entry.token);
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({
      mcpServers: {
        'p2p-council': {
          type: 'http',
          url: `http://127.0.0.1:${entry.port}/mcp?member=worker-2`,
          headers: { Authorization: `Bearer ${memberToken}` },
        },
      },
    });
    const first = mux.splitPane.mock.calls[0]?.[0];
    expect(first).toMatchObject({ mux: 'tmux', targetPaneId: '%0', direction: 'right', cwd: dir });
    expect(first?.command).toEqual([
      'claude', '--name', 'worker-2', '--model', 'sonnet', '--effort', 'high', '--mcp-config', configPath,
      '--allowedTools', 'mcp__p2p-council__*', '--append-system-prompt', expect.any(String),
    ]);
    const prompt = first?.command.at(-1);
    for (const text of ['claude-council', 'worker-2', 'review patches', 'mcp__p2p-council__p2p_ls', 'mcp__p2p-council__p2p_chat({ requests: [{ to, message }] })']) {
      expect(prompt).toContain(text);
    }
    expect(first?.command).not.toContain('--strict-mcp-config');
    await waitFor(() => client.getRoster().some(member => member.identity.name === 'worker-2'));
    expect(client.getRoster().find(member => member.identity.name === 'worker-2')).toMatchObject({
      identity: { role: 'review patches', mux: 'tmux' }, status: { kind: 'idle' },
    });

    expect(await host.spawnExternalClaudeMember({ ...options, name: 'other' })).toMatchObject({ success: true });
    expect(mux.splitPane.mock.calls[1]?.[0]).toMatchObject({ targetPaneId: '%1', direction: 'below' });
    mux.dead.add('%2');
    expect(await host.spawnExternalClaudeMember({ ...options, name: 'last' })).toMatchObject({ success: true });
    expect(mux.splitPane.mock.calls[2]?.[0]).toMatchObject({ targetPaneId: '%1', direction: 'below' });

    expect(host.removeExternalMember('worker-2')).toBe(true);
    expect(existsSync(configPath)).toBe(false);
    await waitFor(() => !client.getRoster().some(member => member.identity.name === 'worker-2'));
    mux.splitPane.mockRejectedValueOnce(new Error('split failed'));
    expect(await host.spawnExternalClaudeMember({ ...options, name: 'failed' })).toEqual({ success: false, error: 'split failed' });
    expect(registry.findMcpConfig(entry.name, 'failed')).toBeUndefined();
    host.disconnect('manual');
    expect(readdirSync(dir)).toEqual([]);
  });

  test('routes host, WebSocket, and MCP sends to Claude and reports lazy pane cleanup', async () => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux });
    await host.createCouncil('claude-chat');
    const entry = registry.read('claude-chat');
    if (!entry) throw new Error('missing entry');
    const client = spawn('pi-peer');
    const options = { name: 'claude-peer', caller: 'host', callerPaneId: '%0', mux: 'tmux' } as const;
    await host.spawnExternalClaudeMember(options);
    await client.joinCouncil(entry);

    const hostSend = host.sendChat('claude-peer', 'from host');
    expect(hostSend.success && (await hostSend.delivery)).toEqual({ success: true });
    expect(client.sendChat('claude-peer', 'from pi')).toEqual({ success: true });
    await waitFor(() => mux.sendText.mock.calls.length === 2);
    await host.spawnExternalClaudeMember({ ...options, name: 'mcp-peer' });
    const token = getMemberToken(registry, entry.name, 'mcp-peer');
    expect(await callMcp(entry, 'mcp-peer', token, 'p2p_chat', { requests: [{ to: 'claude-peer', message: 'from MCP' }] })).toHaveProperty('result');
    const suffix = ' (Reply using the mcp__p2p-council__p2p_chat tool.)';
    expect(mux.sendText.mock.calls.map(([call]) => call)).toEqual([
      { paneId: '%1', mux: 'tmux', text: `[Council message from "host"]: from host${suffix}`, onSpillFile: expect.any(Function) },
      { paneId: '%1', mux: 'tmux', text: `[Council message from "pi-peer"]: from pi${suffix}`, onSpillFile: expect.any(Function) },
      { paneId: '%1', mux: 'tmux', text: `[Council message from "mcp-peer"]: from MCP${suffix}`, onSpillFile: expect.any(Function) },
    ]);
    expect(await client.askPrompt('claude-peer', 'question')).toEqual({ error: expect.stringContaining('use p2p_chat with wait: false') });

    mux.dead.add('%1');
    const failed = host.sendChat('claude-peer', 'dead pane');
    expect(failed.success && (await failed.delivery)).toEqual({ success: false, error: expect.stringContaining('pane unavailable') });
    expect(registry.findMcpConfig(entry.name, 'claude-peer')).toBeUndefined();
    expect(mux.sendText).toHaveBeenCalledTimes(3);
    await waitFor(() => !client.getRoster().some(member => member.identity.name === 'claude-peer'));
    expect(host.sendChat('claude-peer', 'removed')).toEqual({ success: false, error: 'not_found' });

  });

  test('keeps a live Claude pane after a transient send error', async () => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux });
    await host.createCouncil('retry-chat');
    await host.spawnExternalClaudeMember({ name: 'worker', caller: 'host', callerPaneId: '%0', mux: 'tmux' });

    mux.sendText.mockRejectedValueOnce(new Error('mux error'));
    const failed = host.sendChat('worker', 'first attempt');
    expect(failed.success && (await failed.delivery)).toMatchObject({ success: false });
    expect(registry.findMcpConfig('retry-chat', 'worker')).toBeDefined();
    expect(host.getRoster().some(member => member.identity.name === 'worker')).toBe(true);
    const retry = host.sendChat('worker', 'retry');
    expect(retry.success && (await retry.delivery)).toEqual({ success: true });
  });

  test('removes Claude chat spill files when removing the external member', async () => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux });
    await host.createCouncil('spill-cleanup');
    await host.spawnExternalClaudeMember({ name: 'worker', caller: 'host', callerPaneId: '%0', mux: 'tmux' });

    const spillPaths = [join(dir, 'spill-1.txt'), join(dir, 'spill-2.txt')];
    for (const path of spillPaths) {
      mux.sendText.mockImplementationOnce(async ({ onSpillFile }) => {
        writeFileSync(path, 'spilled message');
        onSpillFile?.(path);
      });
      const sent = host.sendChat('worker', 'line one\nline two');
      expect(sent.success && (await sent.delivery)).toEqual({ success: true });
      expect(existsSync(path)).toBe(true);
    }
    expect(host.removeExternalMember('worker')).toBe(true);
    expect(spillPaths.some(path => existsSync(path))).toBe(false);
  });

  test('starts a 30s liveness timer only for external panes and clears it when the last pane exits', async () => {
    const startInterval = jest.spyOn(globalThis, 'setInterval');
    const clear = jest.spyOn(globalThis, 'clearInterval');
    try {
      const mux = mockMux();
      const host = spawn('host', { terminalMux: mux });
      await host.createCouncil('claude-liveness');
      const entry = registry.read('claude-liveness');
      if (!entry) throw new Error('missing entry');
      const client = spawn('pi-peer');
      await client.joinCouncil(entry);
      expect((host as unknown as { externalLivenessTimer: unknown }).externalLivenessTimer).toBeNull();
      const timerIndex = startInterval.mock.calls.length; // The HTTP server also owns a timer.
      await host.spawnExternalClaudeMember({ name: 'claude-peer', caller: 'host', callerPaneId: '%0', mux: 'tmux' });
      expect(startInterval).toHaveBeenCalledTimes(timerIndex + 1);
      const tick = startInterval.mock.calls[timerIndex]?.[0];
      expect(startInterval.mock.calls[timerIndex]?.[1]).toBe(30_000);
      if (typeof tick !== 'function') throw new Error('missing timer callback');
      mux.dead.add('%1');
      tick();
      await waitFor(() => !host.getRoster().some(member => member.identity.name === 'claude-peer'));
      expect(registry.findMcpConfig(entry.name, 'claude-peer')).toBeUndefined();
      expect(mux.isPaneAlive.mock.calls).toEqual([[{ mux: 'tmux', paneId: '%1' }]]);
      expect(clear).toHaveBeenCalledWith(startInterval.mock.results[timerIndex]?.value);
    } finally {
      startInterval.mockRestore();
      clear.mockRestore();
    }
  });

  test('promotion preserves Pi-spawned pane tracking for a subsequent kick', async () => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux });
    await host.createCouncil('pi-pane-failover');
    const entry = registry.read('pi-pane-failover');
    if (!entry) throw new Error('missing entry');
    const nextHost = spawn('next-host', { terminalMux: mux, detectMux: () => ({ mux: 'tmux', paneId: '%0' }) });
    expect(await nextHost.joinCouncil(entry, { mux: 'tmux', paneId: '%0' })).toMatchObject({ success: true });

    const adding = nextHost.manageMembers({ action: 'add', members: [{ name: 'worker' }] });
    await waitFor(() => mux.splitPane.mock.calls.length === 1);
    const worker = spawn('worker');
    const options = { paneId: '%1', mux: 'tmux' as const, lineage: ['next-host'] };
    expect(await worker.joinCouncil(entry, options)).toMatchObject({ success: true });
    expect(await adding).toMatchObject({ results: [{ name: 'worker', ok: true, paneId: '%1' }] });
    await waitFor(() => nextHost.getRoster().some(member => member.identity.name === 'worker'));

    host.debugSimulateCrash();
    worker.disconnect('manual');
    await waitFor(() => nextHost.getConnectionType() === 'host', 3000);
    const promoted = registry.read(entry.name);
    if (!promoted) throw new Error('missing promoted entry');
    expect(await worker.joinCouncil(promoted, options)).toMatchObject({ success: true });
    expect(await nextHost.manageMembers({ action: 'kick', members: [{ name: 'worker' }] })).toMatchObject({
      results: [{ name: 'worker', ok: true, paneId: '%1' }],
    });
    expect(mux.closePane.mock.calls).toEqual([[{ mux: 'tmux', paneId: '%1' }]]);
  });

  test('promotion preserves the external pane, config, port, token, and MCP connectivity', async () => {
    const mux = mockMux();
    const host = spawn('host-a', { terminalMux: mux });
    await host.createCouncil('team-l');
    const entry = registry.read('team-l');
    if (!entry) throw new Error('missing entry');
    const external = await host.spawnExternalClaudeMember({
      caller: 'host-a',
      callerPaneId: '%0',
      mux: 'tmux',
      name: 'claude-peer',
      role: 'assistant',
      variant: 'review',
      variantConfig: { model: 'sonnet' },
      cwd: dir,
    });
    if (!external.success) throw new Error(external.error);
    const configPath = registry.findMcpConfig(entry.name, external.identity.name);
    if (!configPath) throw new Error('missing config');
    const memberToken = getMemberToken(registry, entry.name, external.identity.name);
    const delivered = Promise.withResolvers<{ content: string; from: string }[]>();
    const client = spawn('client-a', { terminalMux: mux, deliverBatch: items => delivered.resolve(items) });
    await client.joinCouncil(entry, { memberName: 'promoted-host', memberRole: 'reviewer' });
    expect(client.getRoster().find(member => member.identity.name === 'claude-peer')).toMatchObject({ identity: external.identity });

    host.debugSimulateCrash();
    expect(existsSync(configPath)).toBe(true);
    const live = await listLiveCouncils(registry);
    expect(live.map(council => council.name)).toEqual(['team-l']);
    expect(existsSync(configPath)).toBe(true);

    expect(client.getConnectionType()).toBe('host');
    expect(client.getCouncilName()).toBe('team-l');
    expect(client.getRoster()[0]?.identity).toMatchObject({ name: 'promoted-host', role: 'reviewer' });
    expect(client.getRoster().find(member => member.identity.name === 'claude-peer')).toMatchObject({
      identity: external.identity, status: { kind: 'idle' },
    });
    const promoted = registry.read('team-l');
    expect(promoted?.port).toBe(entry.port);
    expect(promoted?.token).toBe(entry.token);
    expect(await callMcp(entry, 'claude-peer', memberToken, 'p2p_ls')).toMatchObject({
      result: { content: [{ text: expect.stringContaining('claude-peer (you)') }] },
    });
    expect(await callMcp(entry, 'claude-peer', memberToken, 'p2p_chat', { requests: [{ to: 'promoted-host', message: 'after failover' }] })).toHaveProperty('result');
    expect(await delivered.promise).toEqual([{ content: 'after failover', from: 'claude-peer' }]);
    expect(mux.splitPane).toHaveBeenCalledTimes(1);
    expect(client.removeExternalMember('claude-peer')).toBe(true);
    expect(existsSync(configPath)).toBe(false);
  }, 10000);

  describe('Gemini external members', () => {
    const council = 'aa';
    const member = 'gem-rev';
    const serverKey = 'p2p-council';
    const config = P2pCouncilConfigSchema.parse({
      externalHarnesses: ['gemini'],
      variants: { gemini: { review: { model: 'gemini-pro', effort: 'high' } } },
    });
    const unrelatedConfig = { theme: 'dark', mcpServers: { other: { command: 'unrelated' } } };
    const permissions = { allow: ['mcp(p2p-council/p2p_ls)', 'mcp(p2p-council/p2p_chat)'] };
    let homeDir: string;
    let mcpConfigPath: string;
    let workspace: string;
    let mux: ReturnType<typeof mockMux>;

    beforeEach(() => {
      homeDir = join(dir, 'home');
      const configDir = join(homeDir, '.gemini', 'config');
      mcpConfigPath = join(configDir, 'mcp_config.json');
      mkdirSync(configDir, { recursive: true });
      writeFileSync(mcpConfigPath, JSON.stringify(unrelatedConfig));
      workspace = join(dir, 'workspace');
      mkdirSync(workspace);
      mux = mockMux();
    });

    function geminiState(name: string, overrides: Partial<P2pCouncilStateDeps> = {}) {
      return spawn(name, {
        getConfig: () => config,
        terminalMux: mux,
        detectMux: () => ({ mux: 'tmux', paneId: '%0' }),
        geminiHomeDir: homeDir,
        identity: { name, cwd: workspace, description: undefined },
        ...overrides,
      });
    }

    async function start(overrides?: Partial<P2pCouncilStateDeps>) {
      const host = geminiState('host', overrides);
      expect(await host.createCouncil(council)).toEqual({ success: true });
      const entry = registry.read(council);
      if (!entry) throw new Error('missing council entry');
      return { host, entry };
    }

    function addGemini(caller: P2pCouncilState, options: { name?: string; cwd?: string; role?: string; variant?: string } = {}) {
      return caller.manageMembers({ action: 'add', members: [{ name: member, harness: 'gemini', ...options }] });
    }

    function configPathForSplit(index = 0): string {
      const [env, assignment, launcher] = mux.splitPane.mock.calls[index]?.[0].command ?? [];
      const prefix = 'P2P_COUNCIL_MCP_CONFIG=';
      if (env !== 'env' || launcher !== 'agy' || !assignment?.startsWith(prefix) || assignment.length === prefix.length) {
        throw new Error('missing agy MCP config environment assignment');
      }
      return assignment.slice(prefix.length);
    }

    function expectRegistryConfig(entry: CouncilRegistryEntry, name: string, index = 0): string {
      const configPath = configPathForSplit(index);
      expect(registry.findMcpConfig(council, name)).toBe(configPath);
      expect(statSync(configPath).mode & 0o777).toBe(0o600);
      const token = getMemberToken(registry, council, name);
      expect(token).not.toBe(entry.token);
      expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({
        mcpServers: {
          [serverKey]: {
            type: 'http',
            url: `http://127.0.0.1:${entry.port}/mcp?member=${encodeURIComponent(name)}`,
            headers: { Authorization: `Bearer ${token}` },
          },
        },
      });
      return token;
    }

    function settingsPathForSplit(index = 0): string {
      const command = mux.splitPane.mock.calls[index]?.[0].command;
      const flagIndex = command?.indexOf('--settings') ?? -1;
      const path = flagIndex < 0 ? undefined : command?.[flagIndex + 1];
      if (!path) throw new Error('missing agy --settings path');
      return path;
    }

    function expectBridgeRegistered() {
      expect(JSON.parse(readFileSync(mcpConfigPath, 'utf8'))).toEqual({
        ...unrelatedConfig,
        mcpServers: { ...unrelatedConfig.mcpServers, [serverKey]: { command: 'bun', args: [getGeminiMcpBridgePath(homeDir)] } },
      });
    }

    function expectGeminiFilesRemoved(settingsPath: string) {
      expect(registry.findMcpConfig(council, member)).toBeUndefined();
      expect(existsSync(configPathForSplit())).toBe(false);
      expect(existsSync(settingsPath)).toBe(false);
      expectBridgeRegistered();
    }

    test('spawns agy with the variant, scoped private MCP settings, and an interactive prompt, then waits for MCP', async () => {
      const { host, entry } = await start({ externalReadyTimeoutMs: 2_000 });
      const cwd = join(workspace, 'review');
      mkdirSync(cwd);
      const globalSettingsDir = join(homeDir, '.gemini', 'antigravity-cli');
      const globalSettingsPath = join(globalSettingsDir, 'settings.json');
      mkdirSync(globalSettingsDir);
      const globalSettings = '{"model":"user-default","trustedWorkspaces":["/unrelated"]}';
      writeFileSync(globalSettingsPath, globalSettings);
      let settled = false;
      const adding = addGemini(host, { cwd, role: 'review patches', variant: 'review' }).then(response => {
        settled = true;
        return response;
      });
      await waitFor(() => host.getRoster().some(({ identity }) => identity.name === member));
      expect(settled).toBe(false);

      const configPath = configPathForSplit();
      const token = expectRegistryConfig(entry, member);
      expectBridgeRegistered();
      const settingsPath = settingsPathForSplit();
      expect(dirname(settingsPath)).toBe(dir);
      expect(statSync(settingsPath).mode & 0o777).toBe(0o600);
      expect(JSON.parse(readFileSync(settingsPath, 'utf8'))).toEqual({
        permissions,
        trustedWorkspaces: [realpathSync(cwd)],
      });
      expect(registry.list().map(council => council.name)).toEqual([council]);
      expect(existsSync(settingsPath)).toBe(true);
      expect(readFileSync(globalSettingsPath, 'utf8')).toBe(globalSettings);

      const split = mux.splitPane.mock.calls[0]?.[0];
      expect(split).toMatchObject({ cwd, targetPaneId: '%0', mux: 'tmux' });
      expect(split?.command).toEqual([
        'env',
        `P2P_COUNCIL_MCP_CONFIG=${configPath}`,
        'agy',
        '--model',
        'gemini-pro',
        '--effort',
        'high',
        '--settings',
        settingsPath,
        '--prompt-interactive',
        expect.any(String),
      ]);
      for (const part of [council, member, 'review patches', 'MCP server "p2p-council"', 'p2p_ls', 'p2p_chat({ requests: [{ to, message }] })']) {
        expect(split?.command.at(-1)).toContain(part);
      }

      expect(split?.command.at(-1)).toEndWith('Wait for council messages before acting unless your role requires immediate action.');

      const response = await fetch(`http://127.0.0.1:${entry.port}/mcp?member=${member}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      });
      expect(response.status).toBe(200);
      expect(await adding).toMatchObject({ results: [{ name: member, ok: true, harness: 'gemini', variant: 'review', cwd, paneId: '%1' }] });
      expect(mux.isPaneAlive).not.toHaveBeenCalled();
    });

    test('two Gemini members share the bridge but use distinct private MCP configs', async () => {
      const { host, entry } = await start();
      const secondMember = 'gem-second';
      expect(await addGemini(host)).toMatchObject({ results: [{ ok: true }] });
      expect(await addGemini(host, { name: secondMember })).toMatchObject({ results: [{ ok: true }] });

      const firstToken = expectRegistryConfig(entry, member);
      const secondToken = expectRegistryConfig(entry, secondMember, 1);
      expect(firstToken).not.toBe(secondToken);
      expect(configPathForSplit()).not.toBe(configPathForSplit(1));
      expect(settingsPathForSplit()).not.toBe(settingsPathForSplit(1));
      expectBridgeRegistered();

      const response = await fetch(`http://127.0.0.1:${entry.port}/mcp?member=${secondMember}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${firstToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      expect(response.status).toBe(403);
    });

    test.each([false, true])('omits workspace trust outside a remote caller workspace (via symlink: %s)', async viaSymlink => {
      const { entry } = await start();
      const callerCwd = join(workspace, 'caller');
      const outside = join(workspace, 'caller-other');
      mkdirSync(callerCwd);
      mkdirSync(outside);
      const alias = join(callerCwd, 'symlink-to-outside');
      if (viaSymlink) symlinkSync(outside, alias);
      const caller = geminiState('caller', { identity: { name: 'caller', description: undefined, cwd: callerCwd } });
      expect(await caller.joinCouncil(entry)).toMatchObject({ success: true });

      expect(await addGemini(caller, { cwd: viaSymlink ? alias : outside })).toMatchObject({ results: [{ ok: true, harness: 'gemini' }] });
      expect(JSON.parse(readFileSync(settingsPathForSplit(), 'utf8'))).toEqual({ permissions });
      expect(mux.splitPane.mock.calls[0]?.[0].command).not.toContain('--model');
      expect(mux.splitPane.mock.calls[0]?.[0].command).not.toContain('--effort');
    });

    test('rejects disallowed Gemini and unknown Gemini variants before spawning', async () => {
      let currentConfig = P2pCouncilConfigSchema.parse({});
      const { host } = await start({ getConfig: () => currentConfig });
      expect(await addGemini(host)).toMatchObject({
        results: [{ ok: false, error: 'Harness "gemini" is not allowed. Allowed harnesses: pi' }],
      });
      currentConfig = config;
      expect(await addGemini(host, { variant: 'typo' })).toMatchObject({
        results: [{ ok: false, error: 'Unknown gemini variant "typo". Allowed variants: default, review' }],
      });
      expect(mux.splitPane).not.toHaveBeenCalled();
      expect(JSON.parse(readFileSync(mcpConfigPath, 'utf8'))).toEqual(unrelatedConfig);
    });

    test.each([false, true])('checks the pane after readiness times out (alive: %s)', async alive => {
      const { host } = await start({ externalReadyTimeoutMs: 25 });
      if (!alive) mux.dead.add('%1');
      const result = await addGemini(host);

      expect(mux.isPaneAlive.mock.calls).toEqual([[{ mux: 'tmux', paneId: '%1' }]]);
      const settingsPath = settingsPathForSplit();
      if (alive) {
        expect(result).toMatchObject({ results: [{ name: member, ok: true, harness: 'gemini' }] });
        expect(host.getRoster().map(({ identity }) => identity.name)).toEqual(['host', member]);
        expect(existsSync(settingsPath)).toBe(true);
        host.disconnect('manual');
      } else {
        expect(result).toMatchObject({ results: [{ name: member, ok: false, error: 'Gemini pane exited before connecting to council MCP' }] });
        expect(host.getRoster().map(({ identity }) => identity.name)).toEqual(['host']);
      }
      expectGeminiFilesRemoved(settingsPath);
    });

    test('rolls back Gemini files when splitting the pane fails', async () => {
      const { host } = await start();
      mux.splitPane.mockRejectedValueOnce(new Error('split failed'));

      expect(await addGemini(host)).toMatchObject({ results: [{ ok: false, error: 'split failed' }] });
      expectGeminiFilesRemoved(settingsPathForSplit());
    });

    test('cleans up the registry config and session settings, but keeps the bridge, on a dead-pane liveness check', async () => {
      const { host } = await start();
      const interval = jest.spyOn(globalThis, 'setInterval');
      try {
        expect(await addGemini(host)).toMatchObject({ results: [{ ok: true }] });
        const tick = interval.mock.calls.find(([, ms]) => ms === 30_000)?.[0];
        if (typeof tick !== 'function') throw new Error('missing external liveness timer');
        const settingsPath = settingsPathForSplit();

        mux.dead.add('%1');
        tick();

        await waitFor(() => !host.getRoster().some(({ identity }) => identity.name === member));
        expectGeminiFilesRemoved(settingsPath);
      } finally {
        interval.mockRestore();
      }
    });

    test('delivers wait:false with the Gemini MCP reply reminder and rejects wait:true per entry', async () => {
      const { host } = await start();
      expect(await addGemini(host)).toMatchObject({ results: [{ ok: true }] });
      const secondMember = 'gem-wait';
      expect(await addGemini(host, { name: secondMember })).toMatchObject({ results: [{ ok: true }] });
      expect(await host.askPrompt(secondMember, 'question')).toEqual({ error: expect.stringContaining('use p2p_chat with wait: false') });

      const chat = await createP2pChatTool(host).execute(
        'test-chat',
        { requests: [{ to: secondMember, message: 'question', wait: true }, { to: member, message: 'review this', wait: false }] },
        undefined,
        undefined,
        undefined as never,
      );

      expect(chat.details).toMatchObject({
        entries: [
          { to: secondMember, harness: 'gemini', state: 'failure', message: expect.stringContaining('Use wait: false') },
          { to: member, harness: 'gemini', state: 'success', delivery: 'pane' },
        ],
      });
      expect(mux.sendText.mock.calls).toEqual([[{
        paneId: '%1',
        mux: 'tmux',
        text: '[Council message from "host"]: review this (Reply using the p2p-council MCP p2p_chat tool.)',
        onSpillFile: expect.any(Function),
      }]]);
    });

    test('kick reports Gemini, closes the pane, and removes its files and spill files', async () => {
      const { host } = await start();
      expect(await addGemini(host)).toMatchObject({ results: [{ ok: true }] });
      const spillPath = join(dir, 'message.txt');
      mux.sendText.mockImplementationOnce(async ({ onSpillFile }) => {
        writeFileSync(spillPath, 'spilled message');
        onSpillFile?.(spillPath);
      });
      const chat = host.sendChat(member, 'review this');
      expect(chat.success && (await chat.delivery)).toEqual({ success: true });
      expect(existsSync(spillPath)).toBe(true);

      expect(await host.manageMembers({ action: 'kick', members: [{ name: member }] })).toMatchObject({
        results: [{ name: member, ok: true, harness: 'gemini', paneId: '%1' }],
      });

      expect(mux.closePane.mock.calls).toEqual([[{ mux: 'tmux', paneId: '%1' }]]);
      expect(host.getRoster().map(({ identity }) => identity.name)).toEqual(['host']);
      expect(existsSync(spillPath)).toBe(false);
      expectGeminiFilesRemoved(settingsPathForSplit());
    });

    test('promotion skips a Gemini member with a missing registry config and closes its pane', async () => {
      const { host, entry } = await start();
      const nextHost = geminiState('next-host');
      expect(await nextHost.joinCouncil(entry)).toMatchObject({ success: true });
      expect(await addGemini(nextHost)).toMatchObject({ results: [{ ok: true }] });
      await waitFor(() => nextHost.getRoster().some(row => row.identity.name === member));
      rmSync(configPathForSplit());

      host.debugSimulateCrash();
      await waitFor(() => nextHost.getConnectionType() === 'host', 3_000);

      expect(nextHost.getRoster().map(row => row.identity.name)).toEqual(['next-host']);
      expect(nextHost.removeExternalMember(member)).toBe(false);
      expect(mux.closePane.mock.calls).toEqual([[{ mux: 'tmux', paneId: '%1' }]]);
    });

    test.each(['kick', 'disconnect'] as const)('promotion preserves Gemini identity and MCP auth, then cleans up on %s', async action => {
      const { host, entry } = await start();
      const nextHost = geminiState('next-host');
      expect(await nextHost.joinCouncil(entry)).toMatchObject({ success: true });
      expect(await addGemini(nextHost, { role: 'review patches', variant: 'review' })).toMatchObject({ results: [{ ok: true }] });
      const identity = { name: member, harness: 'gemini', variant: 'review', lineage: ['next-host'], paneId: '%1', mux: 'tmux', role: 'review patches' };
      const token = expectRegistryConfig(entry, member);
      const settingsPath = settingsPathForSplit();
      await waitFor(() => nextHost.getRoster().some(row => row.identity.name === member));

      host.debugSimulateCrash();
      await waitFor(() => nextHost.getConnectionType() === 'host', 3_000);

      expect(nextHost.getRoster().find(row => row.identity.name === member)).toMatchObject({ identity, status: { kind: 'idle' } });
      expect(expectRegistryConfig(entry, member)).toBe(token);
      expect(existsSync(settingsPath)).toBe(true);
      expect(await callMcp(entry, member, token, 'p2p_ls')).toMatchObject({
        result: { content: [{ text: expect.stringContaining(`${member} (you)`) }] },
      });
      expect(mux.splitPane).toHaveBeenCalledTimes(1);

      if (action === 'kick') {
        expect(await nextHost.manageMembers({ action: 'kick', members: [{ name: member }] })).toMatchObject({
          results: [{ name: member, ok: true, harness: 'gemini', paneId: '%1' }],
        });
        expect(mux.closePane.mock.calls).toEqual([[{ mux: 'tmux', paneId: '%1' }]]);
      } else {
        nextHost.disconnect('manual');
      }
      expectGeminiFilesRemoved(settingsPath);
    });
  });
});
