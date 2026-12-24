import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { FLUSH_DELAY_MS, PROMPT_INACTIVITY_MS } from '../../../src/extensions/p2p-council/constants.ts';
import { getGeminiMcpBridgePath } from '../../../src/extensions/p2p-council/gemini-agy.util.ts';
import { getGeminiPiDocsPath, renderGeminiPiDocs } from '../../../src/extensions/p2p-council/gemini-pi-docs.ts';
import { P2pCouncilState, type P2pCouncilStateDeps } from '../../../src/extensions/p2p-council/p2p-council-state.ts';
import { CouncilRegistry, type CouncilRegistryEntry, councilUrl, listLiveCouncils } from '../../../src/extensions/p2p-council/registry.util.ts';
import type { ManageAddMemberSpec } from '../../../src/extensions/p2p-council/protocol.types.ts';
import { type DetectedMux, TerminalMux } from '../../../src/extensions/p2p-council/terminal-mux.ts';
import { createP2pChatTool } from '../../../src/extensions/p2p-council/tools/p2p-chat.tool.ts';
import { renderPiDocs } from '../../../src/extensions/p2p-council/state/pi-docs.ts';
import { P2pCouncilConfigSchema } from '../../../src/schemas/p2p-council.config.schema.ts';
import { PathUtil } from '../../../src/utils/path.util.ts';
import { SYNC_STATUS_DEPS, waitFor } from './test-support.ts';

const tmux = { paneId: '%0', mux: 'tmux' } as const;
const claudeConfig = P2pCouncilConfigSchema.parse({ externalHarnesses: ['claude'] });

async function addClaudeMember(state: P2pCouncilState, spec: ManageAddMemberSpec = { name: 'worker' }) {
  const { results } = await state.manageMembers(
    { action: 'add', members: [{ ...spec, harness: 'claude' }] },
    { config: claudeConfig, detectedMux: tmux },
  );
  return results[0];
}

function makeDeps(overrides: Partial<P2pCouncilStateDeps> & { name: string; registry: CouncilRegistry }): P2pCouncilStateDeps {
  return {
    identity: { name: overrides.name, cwd: `/tmp/${overrides.name}` },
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
    ...SYNC_STATUS_DEPS,
    ...overrides,
  };
}

function mockMux() {
  let nextId = 0;
  const dead = new Set<string>();
  return {
    dead,
    equalizePanes: async () => {},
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

describe('P2pCouncilState', () => {
  let dir: string;
  let registry: CouncilRegistry;
  const created: P2pCouncilState[] = [];
  const stopTransports = new Map<P2pCouncilState, () => void>();

  function crashHost(host: P2pCouncilState) {
    const stop = stopTransports.get(host);
    if (!stop) throw new Error('Missing host transport');
    stop();
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'p2p-state-'));
    registry = new CouncilRegistry(PathUtil.findFile(dir));
  });

  afterEach(() => {
    for (const state of created.reverse()) state.dispose();
    stopTransports.clear();
    created.length = 0;
    rmSync(dir, { recursive: true, force: true });
  });

  function spawn(name: string, overrides: Partial<P2pCouncilStateDeps> = {}): P2pCouncilState {
    const createHostServer: NonNullable<P2pCouncilStateDeps['createHostServer']> = listener => {
      const server = createServer(listener);
      const connections = new Set<Socket>();
      server.on('connection', socket => {
        connections.add(socket);
        socket.once('close', () => connections.delete(socket));
      });
      stopTransports.set(state, () => {
        // Drop the transport without deleting the registry entry or member files.
        server.close();
        for (const socket of connections) socket.destroy();
      });
      return server;
    };
    const state = new P2pCouncilState(makeDeps({ name, registry, createHostServer, ...overrides }));
    created.push(state);
    return state;
  }

  test('concurrent council creates claim the registry entry exclusively', async () => {
    const first = spawn('host-first');
    const second = spawn('host-second');
    const results = await Promise.all([first.createCouncil('exclusive-team'), second.createCouncil('exclusive-team')]);
    expect(results.filter(result => result.success)).toHaveLength(1);
    const [winner, loser] = results[0]?.success ? [first, second] : [second, first];
    expect(loser.isConnected()).toBe(false);
    expect(winner.getRoster().find(row => row.isSelf)?.connectionType).toBe('host');
    expect(winner.getCouncilName()).toBe('exclusive-team');

    const entry = registry.read('exclusive-team');
    if (!entry) throw new Error('missing winning registry entry');
    const client = spawn('client');
    expect((await client.joinCouncil(entry)).success).toBe(true);
    expect(winner.getRoster().map(({ identity }) => identity.name)).toEqual([winner.getSelfName(), 'client']);
    expect(loser.getRoster()).toEqual([]);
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

  test('client joins a council and both sides see the roster', async () => {
    const host = spawn('host-a');
    await host.createCouncil('team-b');
    const entry = registry.read('team-b');
    expect(entry).toBeDefined();
    if (!entry) return;

    const client = spawn('client-a');
    const join = await client.joinCouncil(entry);
    expect(join.success).toBe(true);
    expect(client.getRoster().find(row => row.isSelf)?.connectionType).toBe('client');

    const hostRoster = host.getRoster();
    const clientRoster = client.getRoster();
    expect(hostRoster.map(r => r.identity.name).sort()).toEqual(['client-a', 'host-a']);
    expect(clientRoster.map(r => r.identity.name).sort()).toEqual(['client-a', 'host-a']);
    expect(hostRoster.find(r => r.identity.name === 'host-a')).toMatchObject({ connectionType: 'host', isSelf: true });
    expect(hostRoster.find(r => r.identity.name === 'client-a')).toMatchObject({ connectionType: 'client', isSelf: false });
    expect(clientRoster.find(r => r.identity.name === 'host-a')).toMatchObject({ connectionType: 'host', isSelf: false });
    expect(clientRoster.find(r => r.identity.name === 'client-a')).toMatchObject({ connectionType: 'client', isSelf: true });
  });

  test('samples local context once per status push, not on roster reads or peer lookups', async () => {
    let tokens = 10;
    const getContextSnapshot = jest.fn(() => ({ tokens, contextWindow: 100 }));
    const onChange = jest.fn();
    const host = spawn('host', { getContextSnapshot, onChange });
    await host.createCouncil('cached-context');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(getContextSnapshot).toHaveBeenCalledTimes(1);
    const getRoster = jest.spyOn(host, 'getRoster');

    tokens = 25;
    expect(host.getRoster()[0]?.identity.context?.tokens).toBe(10);
    getRoster.mockClear();
    expect(host.sendChat('missing', 'chat')).toEqual({ success: false, error: 'not_found' });
    expect(await host.askPrompt('missing', 'prompt')).toEqual({ error: 'not_found' });
    expect(getRoster).not.toHaveBeenCalled();
    expect(getContextSnapshot).toHaveBeenCalledTimes(1);

    const token = host.attachRuntime(makeDeps({ name: 'host', registry, getContextSnapshot, onChange }));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(getContextSnapshot).toHaveBeenCalledTimes(2);
    expect(host.getRoster()[0]?.identity.context?.tokens).toBe(25);
    tokens = 50;
    host.refreshRuntime(token);
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(getContextSnapshot).toHaveBeenCalledTimes(3);
    expect(host.getRoster()[0]?.identity.context?.tokens).toBe(50);
    getRoster.mockRestore();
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
    const client = spawn('client-a', { welcomeTimeoutMs: 50 });
    const result = await client.joinCouncil({
      name: 'silent-council',
      port: address.port,
      hostPid: process.pid,
      createdAt: new Date().toISOString(),
      token: 'test-token',
    });

    expect(result).toMatchObject({ success: false });
    expect(client.isConnected()).toBe(false);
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

  test('name and role overrides apply only to the connection and an empty role clears the YAML default', async () => {
    const config = 'name: fixer\nrole: default reviewer\n';
    const roleDir = join(dir, '.arsenal');
    mkdirSync(roleDir);
    const roleFile = join(roleDir, 'p2p-role.yml');
    writeFileSync(roleFile, config);
    const identity = { name: 'fixer', cwd: dir };
    const host = spawn('fixer', { identity });
    expect(await host.createCouncil('team-host-override', { memberName: 'fixer-host', memberRole: 'host role' })).toEqual({ success: true });
    const entry = registry.read('team-host-override');
    if (!entry) throw new Error('missing entry');

    const client = spawn('fixer', { identity });
    const updatedConfig = 'name: fixer\nrole: changed after activation\n';
    writeFileSync(roleFile, updatedConfig);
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
    expect(readFileSync(roleFile, 'utf8')).toBe(updatedConfig);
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
    expect(host.getRoster().map(({ identity }) => identity.name)).toContain('fixer-2');
    expect(client.getDefaultName()).toBe('fixer');

    client.disconnect();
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
    expect(host.getRoster().map(({ identity }) => identity.name)).toContain('worker');
    expect(hostNotify.mock.calls.filter(([message]) => message.includes('worker'))).toHaveLength(1);

    hostNotify.mockClear();
    worker.disconnect();
    await waitFor(() => !observer.getRoster().some(member => member.identity.name === 'worker'));
    expect(host.getRoster().map(({ identity }) => identity.name)).not.toContain('worker');
    expect(hostNotify.mock.calls.filter(([message]) => message.includes('worker'))).toHaveLength(1);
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

  test('backs off inbox polling while busy and wakes immediately when notified', async () => {
    const isIdle = jest.fn(() => false);
    const deliverBatch = jest.fn();
    const host = spawn('host', { isIdle, deliverBatch });
    await host.createCouncil('flush-backoff');
    const entry = registry.read('flush-backoff');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client');
    await client.joinCouncil(entry);
    expect(client.sendChat('host', 'queued')).toEqual({ success: true });
    await waitFor(() => isIdle.mock.calls.length > 0);

    isIdle.mockClear();
    jest.useFakeTimers();
    try {
      // Recreate the busy timer under the fake clock.
      host.wakeInboxFlush();
      jest.advanceTimersByTime(1);
      expect(isIdle).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(500);
      expect(isIdle).toHaveBeenCalledTimes(1);

      isIdle.mockReturnValue(true);
      host.wakeInboxFlush();
      jest.advanceTimersByTime(1);
      expect(deliverBatch).toHaveBeenCalledWith([{ from: 'client', content: 'queued' }]);
      jest.advanceTimersByTime(10 * FLUSH_DELAY_MS);
      expect(isIdle).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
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

  test('extends prompt inactivity from the latest status without replacing the timer on receipt', async () => {
    const host = spawn('host');
    await host.createCouncil('prompt-inactivity');
    const entry = registry.read('prompt-inactivity');
    if (!entry) throw new Error('missing entry');
    const peer = new WebSocket(councilUrl(entry.port, entry.token));
    await new Promise<void>((resolve, reject) => {
      peer.on('error', reject);
      peer.once('open', () => peer.send(JSON.stringify({ type: 'register', name: 'peer' })));
      peer.once('message', () => resolve());
    });

    jest.useFakeTimers();
    let now = 0;
    const clock = jest.spyOn(performance, 'now').mockImplementation(() => now);
    const timers = jest.spyOn(globalThis, 'setTimeout');
    try {
      const pending = host.askPrompt('peer', 'waiting');
      let settled = false;
      void pending.then(() => { settled = true; });
      now = PROMPT_INACTIVITY_MS / 2;
      jest.advanceTimersByTime(now);
      const activity = new Promise<void>(resolve => {
        const unsubscribe = host.subscribe(() => {
          unsubscribe();
          resolve();
        });
      });
      peer.send(JSON.stringify({ type: 'status_update', name: 'peer', status: { kind: 'thinking', since: 0 } }));
      await activity;
      expect(timers.mock.calls.filter(([, delay]) => delay === PROMPT_INACTIVITY_MS)).toHaveLength(1);

      now = PROMPT_INACTIVITY_MS;
      jest.advanceTimersByTime(PROMPT_INACTIVITY_MS / 2);
      await Promise.resolve();
      expect(settled).toBe(false);
      now += PROMPT_INACTIVITY_MS / 2;
      jest.advanceTimersByTime(PROMPT_INACTIVITY_MS / 2);
      expect(await pending).toEqual({ error: `inactivity_timeout:peer:${PROMPT_INACTIVITY_MS / 1000}s` });
    } finally {
      timers.mockRestore();
      clock.mockRestore();
      jest.useRealTimers();
      peer.terminate();
    }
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

  test('setAgentRunning broadcasts thinking and idle even when the runtime reports idle', async () => {
    const host = spawn('host', { isIdle: () => true });
    await host.createCouncil('agent-running');
    const entry = registry.read('agent-running');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client');
    expect((await client.joinCouncil(entry)).success).toBe(true);
    const hostStatus = (state: P2pCouncilState) => state.getRoster().find(({ identity }) => identity.name === 'host')?.status?.kind;

    expect(hostStatus(host)).toBe('idle');
    expect(hostStatus(client)).toBe('idle');
    host.setAgentRunning(true);
    expect(hostStatus(host)).toBe('thinking');
    await waitFor(() => hostStatus(client) === 'thinking');

    host.setAgentRunning(false);
    expect(hostStatus(host)).toBe('idle');
    await waitFor(() => hostStatus(client) === 'idle');
  });

  test('declines a remote prompt when runtime is not idle', async () => {
    const runRemotePrompt = jest.fn();
    const host = spawn('host-busy', { isIdle: () => false, runRemotePrompt });
    await host.createCouncil('team-busy');
    const entry = registry.read('team-busy');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-busy');
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    const result = await client.askPrompt('host-busy', 'ping');
    expect(result).toMatchObject({ error: expect.any(String) });
    expect(runRemotePrompt).not.toHaveBeenCalled();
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
    expect(registry.read('team-j')).toBeDefined();
    host.disconnect();
    expect(registry.read('team-j')).toBeUndefined();
    expect(host.isConnected()).toBe(false);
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
      expect(() => host.attachRuntime(makeDeps({ name: 'host-timeout', registry }))).toThrow('disposed');
      expect(registry.read('timeout-council')).toBeUndefined();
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
    hostA.disconnect();

    const hostB = spawn('host-b-prompt');
    await hostB.createCouncil('prompt-council-b');
    const entryB = registry.read('prompt-council-b');
    if (!entryB) throw new Error('missing entry');
    await hostA.joinCouncil(entryB);
    await Bun.sleep(20);
    hostA.resolveRemotePrompt('stale response');

    expect((await pending).error).toBe('disconnected:host-a-prompt');
    expect(hostA.getRoster().find(row => row.isSelf)?.connectionType).toBe('client');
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
    crashHost(host);
    expect(await pending).toMatchObject({ error: 'disconnected:host-crash-ask' });
  });

  test.each([
    { muxType: 'rex', layout: 'vertical', firstHarness: 'pi' },
    { muxType: 'rex', layout: 'vertical', firstHarness: 'claude' },
    { muxType: 'rex', layout: 'horizontal', firstHarness: 'pi' },
    { muxType: 'rex', layout: 'horizontal', firstHarness: 'claude' },
    { muxType: 'tmux', layout: 'vertical', firstHarness: 'pi' },
    { muxType: 'tmux', layout: 'vertical', firstHarness: 'claude' },
  ] as const)('spawns $firstHarness first with $muxType floating $layout layout and resets after kicks', async ({ muxType, layout, firstHarness }) => {
    const mux = mockMux();
    const config = P2pCouncilConfigSchema.parse({
      externalHarnesses: ['claude'],
      councilLayout: { layout: 'float', float: { width: 0.7, height: 0.7, layout } },
    });
    const host = spawn('host', {
      terminalMux: mux,
      getConfig: () => config,
      detectMux: () => ({ mux: muxType, paneId: 'caller' }),
    });
    expect((await host.createCouncil('floating-members')).success).toBe(true);
    const entry = registry.read('floating-members');
    if (!entry) throw new Error('missing council');

    async function addMember(name: string, harness: 'pi' | 'claude') {
      const expectedSplits = mux.splitPane.mock.calls.length + 1;
      const adding = host.manageMembers({ action: 'add', members: [{ name, harness }] });
      await waitFor(() => mux.splitPane.mock.calls.length === expectedSplits);
      if (harness === 'pi') {
        expect((await spawn(`${name}-process`).joinCouncil(entry!, { memberName: name })).success).toBe(true);
      }
      expect((await adding).results).toMatchObject([{ name, ok: true, harness, paneId: `%${expectedSplits}` }]);
    }

    const firstTarget = muxType === 'rex'
      ? { mode: 'float', callerPaneId: 'caller', bounds: [0.15, 0.15, 0.7, 0.7] }
      : { targetPaneId: 'caller', direction: 'right' };
    await addMember('first', firstHarness);
    expect(mux.splitPane.mock.calls[0]?.[0]).toMatchObject({ ...firstTarget, mux: muxType });

    await addMember('second', firstHarness === 'pi' ? 'claude' : 'pi');
    expect(mux.splitPane.mock.calls[1]?.[0]).toMatchObject({
      mux: muxType, targetPaneId: '%1', direction: muxType === 'rex' && layout === 'vertical' ? 'right' : 'below',
    });
    expect(mux.splitPane.mock.calls[1]?.[0].mode).not.toBe('float');

    expect((await host.manageMembers({ action: 'kick', members: [{ name: 'first' }, { name: 'second' }] })).results)
      .toMatchObject([{ name: 'first', ok: true }, { name: 'second', ok: true }]);
    expect(mux.closePane.mock.calls).toEqual([
      [{ mux: muxType, paneId: '%1' }],
      [{ mux: muxType, paneId: '%2' }],
    ]);
    await addMember('fresh', firstHarness);
    expect(mux.splitPane.mock.calls[2]?.[0]).toMatchObject({ ...firstTarget, mux: muxType });
  });

  test.each(['snap-left', 'snap-right'] as const)('%s stacks below and rebalances after departures and failed joins', async layout => {
    const mux = mockMux();
    const equalizePanes = jest.fn(async (_options: Parameters<TerminalMux['equalizePanes']>[0]) => {});
    const config = P2pCouncilConfigSchema.parse({
      externalHarnesses: ['claude'],
      councilLayout: { layout: 'float', float: { width: 0.8, height: 0.6, layout } },
    });
    const host = spawn('host', {
      terminalMux: { ...mux, equalizePanes },
      getConfig: () => config,
      detectMux: () => ({ mux: 'rex', paneId: 'caller' }),
      piJoinTimeoutMs: 50,
    });
    expect((await host.createCouncil('snap-members')).success).toBe(true);
    async function add(name: string) {
      const result = await host.manageMembers({ action: 'add', members: [{ name, harness: 'claude' }] });
      expect(result.results).toMatchObject([{ ok: true }]);
    }
    async function expectEqualHeights(paneIds: string[]) {
      await waitFor(() => equalizePanes.mock.calls.at(-1)?.[0].paneIds.length === paneIds.length);
      expect(equalizePanes).toHaveBeenLastCalledWith({ mux: 'rex', direction: 'below', paneIds });
      equalizePanes.mockClear();
    }

    const fresh = { mode: 'snap', layout, callerPaneId: 'caller' };
    await add('first');
    await add('middle');
    await add('last');
    expect(mux.splitPane.mock.calls[0]?.[0]).toMatchObject(fresh);
    expect(mux.splitPane.mock.calls[1]?.[0]).toMatchObject({ targetPaneId: '%1', direction: 'below' });
    expect(mux.splitPane.mock.calls[2]?.[0]).toMatchObject({ targetPaneId: '%2', direction: 'below' });
    await expectEqualHeights(['%1', '%2', '%3']);

    await host.manageMembers({ action: 'kick', members: [{ name: 'middle' }] });
    await expectEqualHeights(['%1', '%3']);
    const failed = await host.manageMembers({ action: 'add', members: [{ name: 'never-joined' }] });
    expect(failed.results).toMatchObject([{ ok: false }]);
    expect(mux.splitPane.mock.calls[3]?.[0]).toMatchObject({ targetPaneId: '%3', direction: 'below' });
    expect(mux.closePane).toHaveBeenCalledWith({ mux: 'rex', paneId: '%4' });
    await expectEqualHeights(['%1', '%3']);

    await host.manageMembers({ action: 'kick', members: [{ name: 'first' }, { name: 'last' }] });
    await add('fresh');
    expect(mux.splitPane.mock.calls[4]?.[0]).toMatchObject(fresh);
  });

  test('opens a fresh floating layer when all tracked floating panes die without being kicked', async () => {
    const mux = mockMux();
    const config = P2pCouncilConfigSchema.parse({
      councilLayout: { layout: 'float', float: { width: 0.7, height: 0.7, layout: 'vertical' } },
    });
    const host = spawn('host', {
      terminalMux: mux,
      getConfig: () => config,
      detectMux: () => ({ mux: 'rex', paneId: 'caller' }),
    });
    expect((await host.createCouncil('dead-floating-members')).success).toBe(true);
    const entry = registry.read('dead-floating-members');
    if (!entry) throw new Error('missing council');

    async function addMember(name: string) {
      const expectedSplits = mux.splitPane.mock.calls.length + 1;
      const adding = host.manageMembers({ action: 'add', members: [{ name }] });
      await waitFor(() => mux.splitPane.mock.calls.length === expectedSplits);
      expect((await spawn(`${name}-process`).joinCouncil(entry!, { memberName: name })).success).toBe(true);
      expect((await adding).results).toMatchObject([{ name, ok: true, paneId: `%${expectedSplits}` }]);
    }

    const floatingTarget = { mux: 'rex', mode: 'float', callerPaneId: 'caller', bounds: [0.15, 0.15, 0.7, 0.7] };
    await addMember('first');
    await addMember('second');
    expect(mux.splitPane.mock.calls[0]?.[0]).toMatchObject(floatingTarget);
    expect(mux.splitPane.mock.calls[1]?.[0]).toMatchObject({ targetPaneId: '%1', direction: 'right' });

    mux.dead.add('%1');
    mux.dead.add('%2');
    mux.isPaneAlive.mockClear();
    await addMember('fresh');
    // Target selection checks the old panes; the queued rebalance also checks the new one.
    expect(mux.isPaneAlive.mock.calls).toEqual([
      [{ mux: 'rex', paneId: '%1' }],
      [{ mux: 'rex', paneId: '%2' }],
      [{ mux: 'rex', paneId: '%1' }],
      [{ mux: 'rex', paneId: '%2' }],
      [{ mux: 'rex', paneId: '%3' }],
    ]);
    expect(mux.splitPane.mock.calls[2]?.[0]).toMatchObject(floatingTarget);
    expect(mux.closePane).not.toHaveBeenCalled();
    expect(host.getRoster().map(row => row.identity.name)).toEqual(['host', 'first', 'second', 'fresh']);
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
        { name: 'invalid-variant', ok: false, error: expect.any(String) },
        { name: 'not a name', ok: false, error: expect.any(String) },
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
      results: [{ name: 'denied', ok: false, error: expect.any(String) }],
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
        results: [{ name, ok: true }, { name: '', ok: false }, { name: 'bad-variant', ok: false, error: expect.any(String) }],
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
    expect(denied.results).toMatchObject(['agent1', 'agent2', 'manual'].map(name => ({ name, ok: false })));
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
      expect(response).toMatchObject({ id: 'forged', results: [{ name: 'agent3', ok: false, error: expect.any(String) }] });
      expect(mux.closePane).not.toHaveBeenCalled();
    } finally {
      socket.close();
    }

    ancestorNotify.mockClear();
    expect(await ancestor.manageMembers({ action: 'kick', members: [{ name: 'agent3' }] })).toMatchObject({
      results: [{ name: 'agent3', ok: true, harness: 'pi', paneId: '%2' }],
    });
    await waitFor(() => !agent3.isConnected() && !ancestor.getRoster().some(member => member.identity.name === 'agent3'));
    expect(kickedNotify).toHaveBeenCalledWith(expect.any(String), 'warning');
    expect(ancestorNotify).not.toHaveBeenCalledWith(expect.stringContaining('agent3'), expect.any(String));

    const agent4 = await addChild(agent2, 'agent4');
    expect(mux.splitPane.mock.calls[2]?.[0]).toMatchObject({ targetPaneId: '%1', direction: 'below' });
    agent2.disconnect();
    await waitFor(() => !host.getRoster().some(member => member.identity.name === 'agent2'));
    // If the pane is already gone, a close error must not prevent membership cleanup.
    mux.dead.add('%3');
    mux.closePane.mockRejectedValueOnce(new Error('already closed'));
    expect(await ancestor.manageMembers({ action: 'kick', members: [{ name: 'agent4' }] })).toMatchObject({ results: [{ name: 'agent4', ok: true, harness: 'pi' }] });
    await waitFor(() => !agent4.isConnected());
    expect(mux.closePane.mock.calls).toEqual([[{ paneId: '%2', mux: 'tmux' }], [{ paneId: '%3', mux: 'tmux' }]]);
  });

  test('splits Pi panes in order while later members register first', async () => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux, piJoinTimeoutMs: 2_000 });
    await host.createCouncil('parallel-pi');
    const entry = registry.read('parallel-pi');
    if (!entry) throw new Error('missing council');
    let settled = false;
    const adding = host.manageMembers(
      { action: 'add', members: [{ name: 'first' }, { name: 'second' }] },
      { detectedMux: tmux },
    ).finally(() => { settled = true; });

    await waitFor(() => mux.splitPane.mock.calls.length === 2);
    expect(mux.splitPane.mock.calls.map(([split]) => split)).toMatchObject([
      { targetPaneId: '%0', direction: 'right' },
      { targetPaneId: '%1', direction: 'below' },
    ]);
    expect((await spawn('second').joinCouncil(entry)).success).toBe(true);
    expect(host.getRoster().map(row => row.identity.name)).toEqual(['host', 'second']);
    expect(settled).toBe(false);

    expect((await spawn('first').joinCouncil(entry)).success).toBe(true);
    expect((await adding).results).toMatchObject([
      { name: 'first', ok: true, paneId: '%1' },
      { name: 'second', ok: true, paneId: '%2' },
    ]);
    expect(mux.closePane).not.toHaveBeenCalled();
  });

  test('records the next split before Claude readiness and lets a Pi sibling join first', async () => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux, claudeReadyTimeoutMs: 2_000, piJoinTimeoutMs: 2_000 });
    await host.createCouncil('parallel-claude');
    const entry = registry.read('parallel-claude');
    if (!entry) throw new Error('missing council');
    let settled = false;
    const adding = host.manageMembers(
      { action: 'add', members: [{ name: 'reviewer', harness: 'claude' }, { name: 'worker' }] },
      { config: claudeConfig, detectedMux: tmux },
    ).finally(() => { settled = true; });

    await waitFor(() => mux.splitPane.mock.calls.length === 2);
    expect(mux.splitPane.mock.calls[1]?.[0]).toMatchObject({ targetPaneId: '%1', direction: 'below' });
    expect((await spawn('worker').joinCouncil(entry)).success).toBe(true);
    expect(settled).toBe(false);
    const token = getMemberToken(registry, entry.name, 'reviewer');
    const initialized = await fetch(`http://127.0.0.1:${entry.port}/mcp?member=reviewer`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'initialize', id: 1 }),
    });
    expect(initialized.status).toBe(200);
    await initialized.text();
    expect((await adding).results).toMatchObject([
      { name: 'reviewer', ok: true, paneId: '%1' },
      { name: 'worker', ok: true, paneId: '%2' },
    ]);
  });

  test('a timed-out Pi pane is closed and removed without blocking its sibling', async () => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux, piJoinTimeoutMs: 150 });
    await host.createCouncil('timeout');
    const config = P2pCouncilConfigSchema.parse({ externalHarnesses: ['claude'] });
    const result = await host.manageMembers({ action: 'add', members: [{ name: 'never-joined' }, { name: 'claude-peer', harness: 'claude' }] },
      { config, detectedMux: { mux: 'tmux', paneId: '%0' } });
    expect(result.results).toMatchObject([
      { name: 'never-joined', ok: false, error: expect.any(String) },
      { name: 'claude-peer', ok: true, paneId: '%2' },
    ]);
    expect(mux.closePane.mock.calls).toEqual([[{ paneId: '%1', mux: 'tmux' }]]);
    expect(mux.splitPane.mock.calls[1]?.[0]).toMatchObject({ targetPaneId: '%1', direction: 'below' });

    // The cleanup must forget the failed pane even if the mux still reports it alive.
    expect((await host.manageMembers({ action: 'kick', members: [{ name: 'claude-peer' }] })).results).toMatchObject([{ ok: true }]);
    expect((await addClaudeMember(host, { name: 'never-joined' }))).toMatchObject({ name: 'never-joined', ok: true, paneId: '%3' });
    expect(mux.splitPane.mock.calls[2]?.[0]).toMatchObject({ targetPaneId: '%0', direction: 'right' });
  });

  test('cancels both pending readiness waits when the requesting client leaves', async () => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux, getConfig: () => claudeConfig, piJoinTimeoutMs: 10_000, claudeReadyTimeoutMs: 10_000 });
    await host.createCouncil('cancel-batch');
    const entry = registry.read('cancel-batch');
    if (!entry) throw new Error('missing council');
    const caller = spawn('caller');
    expect((await caller.joinCouncil(entry)).success).toBe(true);

    const adding = caller.manageMembers(
      { action: 'add', members: [{ name: 'worker' }, { name: 'reviewer', harness: 'claude' }] },
      { detectedMux: tmux },
    );
    await waitFor(() => host.getRoster().some(row => row.identity.name === 'reviewer'));
    caller.disconnect();

    await waitFor(() => mux.closePane.mock.calls.length === 2);
    expect(mux.closePane.mock.calls.map(([pane]) => pane.paneId).sort()).toEqual(['%1', '%2']);
    expect(host.getRoster().map(row => row.identity.name)).toEqual(['host']);
    expect(registry.findMcpConfig(entry.name, 'reviewer')).toBeUndefined();
    expect((await adding).results.map(result => result.ok)).toEqual([false, false]);
  });

  test('waits for the Claude workspace trust hook before splitting, without failing on a trust write error', async () => {
    const mux = mockMux();
    const allowSplit = Promise.withResolvers<void>();
    const trust = jest.fn((_cwd: string) => allowSplit.promise);
    const host = spawn('host', {
      terminalMux: mux,
      trustClaudeWorkspace: trust,
      identity: { name: 'host', cwd: dir },
    });
    await host.createCouncil('claude-trust');
    const spawning = addClaudeMember(host, { name: 'worker', cwd: dir });
    await waitFor(() => trust.mock.calls.length === 1);
    expect(trust).toHaveBeenCalledWith(dir);
    expect(mux.splitPane).not.toHaveBeenCalled();
    allowSplit.reject(new Error('config not writable'));
    expect(await spawning).toMatchObject({ ok: true });
    expect(mux.splitPane).toHaveBeenCalledTimes(1);
  });

  test.each(['initialize', 'notifications/initialized', 'tools/list'])('Claude spawn waits for authenticated MCP readiness via %s', async method => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux, claudeReadyTimeoutMs: 2_000 });
    await host.createCouncil('claude-ready');
    const entry = registry.read('claude-ready');
    if (!entry) throw new Error('missing entry');
    let settled = false;
    const spawning = addClaudeMember(host).then(result => {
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
    expect(await spawning).toMatchObject({ ok: true, name: 'worker', paneId: '%1' });
    expect(mux.isPaneAlive).not.toHaveBeenCalled();
  });

  test.each(['remove', 'stop'])('cancels the Claude readiness wait on %s', async action => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux, claudeReadyTimeoutMs: 10_000 });
    await host.createCouncil('claude-cancel');
    const spawning = addClaudeMember(host);
    await waitFor(() => host.getRoster().some(member => member.identity.name === 'worker'));
    if (action === 'remove') host.removeExternalMember('worker');
    else host.dispose();
    expect(await spawning).toEqual({
      name: 'worker',
      ok: false,
      error: action === 'remove' ? expect.any(String) : 'not_host',
    });
    expect(mux.isPaneAlive).not.toHaveBeenCalled();
    expect(registry.findMcpConfig('claude-cancel', 'worker')).toBeUndefined();
  });

  test.each(['sonnet', undefined])('reports the default Claude model in the roster (configured: %s)', async model => {
    const mux = mockMux();
    const resolveClaudeDefaultModel = jest.fn((_cwd: string) => (model === undefined ? {} : { model }));
    const host = spawn('host', { terminalMux: mux, resolveClaudeDefaultModel });
    await host.createCouncil('claude-council');

    const result = await addClaudeMember(host, { name: 'worker', cwd: dir, variant: 'default' });
    const identity = { name: 'worker', variant: 'default', model: model ?? 'default' };
    expect(result).toMatchObject({ name: 'worker', variant: 'default', ok: true });
    expect(host.getRoster().find(member => member.identity.name === 'worker')).toMatchObject({ identity });
    expect(resolveClaudeDefaultModel).toHaveBeenCalledWith(dir);
    expect(mux.splitPane.mock.calls[0]?.[0].command).not.toContain('--model');
  });

  test('spawns Claude with an additive private config and lays out panes below the last live one', async () => {
    const mux = mockMux();
    const config = P2pCouncilConfigSchema.parse({ externalHarnesses: ['claude'], variants: { claude: { review: { model: 'sonnet', effort: 'high' } } } });
    const host = spawn('host', { terminalMux: mux, getConfig: () => config });
    await host.createCouncil('claude-council');
    const entry = registry.read('claude-council');
    if (!entry) throw new Error('missing entry');
    const client = spawn('worker');
    await client.joinCouncil(entry);

    const add = async (name: string) => {
      const response = await client.manageMembers(
        { action: 'add', members: [{ name, cwd: dir, harness: 'claude', role: 'review patches', variant: 'review' }] },
        { detectedMux: tmux },
      );
      return response.results[0];
    };
    expect(await add('worker')).toMatchObject({ ok: true, name: 'worker-2', paneId: '%1', harness: 'claude', variant: 'review', cwd: dir });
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
    expect(first?.command.filter(arg => arg === '--append-system-prompt')).toHaveLength(1);
    expect(prompt?.split(renderPiDocs())).toHaveLength(2);
    expect(prompt).toBe([
      'You are member "worker-2" of the council "claude-council".',
      'Your role: review patches',
      'Use mcp__p2p-council__p2p_ls to list council members and mcp__p2p-council__p2p_chat({ requests: [{ to, message }] }) to message or reply to them.',
      '',
      renderPiDocs(),
    ].join('\n'));
    for (const text of ['claude-council', 'worker-2', 'review patches', 'mcp__p2p-council__p2p_ls', 'mcp__p2p-council__p2p_chat']) {
      expect(prompt).toContain(text);
    }
    expect(first?.command).not.toContain('--strict-mcp-config');
    await waitFor(() => client.getRoster().some(member => member.identity.name === 'worker-2'));
    expect(client.getRoster().find(member => member.identity.name === 'worker-2')).toMatchObject({
      identity: { role: 'review patches', mux: 'tmux', model: 'sonnet', lineage: ['worker'] }, status: { kind: 'idle' },
    });

    expect(await add('other')).toMatchObject({ name: 'other', ok: true });
    expect(mux.splitPane.mock.calls[1]?.[0]).toMatchObject({ targetPaneId: '%1', direction: 'below' });
    mux.dead.add('%2');
    expect(await add('last')).toMatchObject({ name: 'last', ok: true });
    expect(mux.splitPane.mock.calls[2]?.[0]).toMatchObject({ targetPaneId: '%1', direction: 'below' });

    expect(host.removeExternalMember('worker-2')).toBe(true);
    expect(existsSync(configPath)).toBe(false);
    await waitFor(() => !client.getRoster().some(member => member.identity.name === 'worker-2'));
    mux.splitPane.mockRejectedValueOnce(new Error('split failed'));
    expect(await add('failed')).toEqual({ name: 'failed', ok: false, error: 'split failed' });
    expect(registry.findMcpConfig(entry.name, 'failed')).toBeUndefined();
    host.disconnect();
    expect(readdirSync(dir)).toEqual([]);
  });

  test('keeps a live Claude pane after a transient send error', async () => {
    const mux = mockMux();
    const host = spawn('host', { terminalMux: mux });
    await host.createCouncil('retry-chat');
    expect(await addClaudeMember(host)).toMatchObject({ ok: true });

    mux.sendText.mockRejectedValueOnce(new Error('mux error'));
    const failed = host.sendChat('worker', 'first attempt');
    expect(failed.success && (await failed.delivery)).toMatchObject({ success: false });
    expect(registry.findMcpConfig('retry-chat', 'worker')).toBeDefined();
    expect(host.getRoster().some(member => member.identity.name === 'worker')).toBe(true);
    const retry = host.sendChat('worker', 'retry');
    expect(retry.success && (await retry.delivery)).toEqual({ success: true });
    expect(mux.isPaneAlive.mock.calls).toEqual([[{ paneId: '%1', mux: 'tmux' }]]);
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

    crashHost(host);
    worker.disconnect();
    await waitFor(() => nextHost.getRoster().some(row => row.isSelf && row.connectionType === 'host'), 3000);
    const promoted = registry.read(entry.name);
    if (!promoted) throw new Error('missing promoted entry');
    expect(await worker.joinCouncil(promoted, options)).toMatchObject({ success: true });
    expect(await nextHost.manageMembers({ action: 'kick', members: [{ name: 'worker' }] })).toMatchObject({
      results: [{ name: 'worker', ok: true, paneId: '%1' }],
    });
    expect(mux.closePane.mock.calls).toEqual([[{ mux: 'tmux', paneId: '%1' }]]);
  });

  describe.each(['claude', 'gemini', 'codex'] as const)('%s external members', harness => {
    const council = 'external-council';
    const member = 'worker';
    const config = P2pCouncilConfigSchema.parse({
      externalHarnesses: [harness],
      variants: { [harness]: { review: { model: 'review-model' } } },
    });
    const trustClaudeWorkspace = jest.fn((_cwd: string) => {});
    let mux: ReturnType<typeof mockMux>;
    let homeDir: string;

    beforeEach(() => {
      mux = mockMux();
      homeDir = join(dir, 'home');
      trustClaudeWorkspace.mockClear();
    });

    function externalState(name: string, overrides: Partial<P2pCouncilStateDeps> = {}) {
      return spawn(name, {
        identity: { name, cwd: dir },
        terminalMux: mux,
        detectMux: () => ({ mux: 'tmux', paneId: '%0' }),
        geminiHomeDir: homeDir,
        trustClaudeWorkspace,
        getConfig: () => config,
        ...overrides,
      });
    }

    async function start(overrides?: Partial<P2pCouncilStateDeps>) {
      const host = externalState('host', overrides);
      expect(await host.createCouncil(council)).toEqual({ success: true });
      const entry = registry.read(council);
      if (!entry) throw new Error('missing council entry');
      return { host, entry };
    }

    async function add(caller: P2pCouncilState, options: { name?: string; cwd?: string; role?: string; variant?: string } = {}) {
      const response = await caller.manageMembers({ action: 'add', members: [{ name: member, harness, ...options }] });
      expect(response.results).toHaveLength(1);
      return response.results[0];
    }

    if (harness === 'codex') {
      test('validates host-routed adds and launches only explicit overrides with one docs section', async () => {
        let settings = P2pCouncilConfigSchema.parse({});
        const { host, entry } = await start({ getConfig: () => settings, resolveCodexDefaults: () => ({model:'file', effort:'low'}) });
        const caller = externalState('caller');
        expect((await caller.joinCouncil(entry)).success).toBe(true);
        expect(await add(caller)).toMatchObject({ok:false});
        settings = P2pCouncilConfigSchema.parse({externalHarnesses:[harness], variants:{codex:{review:{model:'chosen'}, deep:{effort:'xhigh'}}}});
        expect(await add(caller, {variant:'unknown'})).toMatchObject({ok:false});
        expect(mux.splitPane).not.toHaveBeenCalled();
        for (const [variant, model, effort] of [['default','',''],['review','chosen',''],['deep','','xhigh']] as const) {
          const cwd = join(dir,variant);
          mkdirSync(cwd);
          expect(await add(caller, {name:variant, cwd, role:'inspect', variant:variant === 'default' ? undefined : variant})).toMatchObject({ok:true,variant,harness});
          const split = mux.splitPane.mock.calls.at(-1)![0];
          expect(split.cwd).toBe(cwd);
          expect(split.command).toEqual([process.execPath, expect.stringMatching(/^\/.*\/codex-launcher\.mjs$/),
            registry.findMcpConfig(council,variant), `http://127.0.0.1:${entry.port}/mcp?member=${variant}`,model,effort,expect.any(String)]);
          const prompt = split.command.at(-1)!;
          expect(prompt.split(renderPiDocs())).toHaveLength(2);
          for (const text of [variant,council,'inspect','p2p_chat','p2p_ls','Wait for council messages']) expect(prompt).toContain(text);
          expect(host.getRoster().find(row=>row.identity.name===variant)?.identity.model).toBe(model || 'file');
        }
        expect(trustClaudeWorkspace).not.toHaveBeenCalled();
      });

      test('isolates concurrent connections and revokes credentials after a lineage kick', async () => {
        const {host,entry} = await start({externalReadyTimeoutMs:5000, resolveCodexDefaults:()=>({})});
        mux.splitPane.mockRejectedValueOnce(new Error('split failed'));
        expect(await add(host)).toMatchObject({ok:false});
        expectFilesRemoved([]);
        const names = [member,'other'];
        const adding = host.manageMembers({action:'add', members:names.map(name=>({name,harness}))});
        await waitFor(()=>host.getRoster().length===3);
        const [first,second] = names.map(name=>getMemberToken(registry,council,name)) as [string,string];
        expect(first).not.toBe(second);
        const post = (name:string,token:string,method='tools/list')=>fetch(`http://127.0.0.1:${entry.port}/mcp?member=${name}`,{
          method:'POST', headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id:1,method}),
        });
        expect((await post(member,second)).status).toBe(403);
        expect((await post('other',first)).status).toBe(403);
        expect((await post(member,first,'initialize')).status).toBe(200);
        expect(await (await post('other',second)).json()).toMatchObject({result:{tools:[{name:'p2p_ls'},{name:'p2p_chat'}]}});
        expect((await adding).results.every(r=>r.ok)).toBe(true);
        expect(host.getRoster().find(row=>row.identity.name===member)?.identity.model).toBe('default');
        const spill = join(dir,'failed-spill');
        mux.sendText.mockImplementationOnce(async ({onSpillFile})=>{
          writeFileSync(spill,'text');
          onSpillFile?.(spill);
          throw new Error('transient');
        });
        const sent = host.sendChat(member,'test');
        expect(sent.success && await sent.delivery).toMatchObject({success:false});
        expect((await post(member,first)).status).toBe(200);
        expect(existsSync(spill)).toBe(true);
        expect((await host.manageMembers({action:'kick',members:[{name:member}]})).results[0]?.ok).toBe(true);
        expectFilesRemoved([spill]);
        expect((await post(member,first)).status).toBe(401);
      });

      test.each(['missing', 'corrupt'])('promotion rejects %s credentials', async mode => {
        const {host,entry} = await start();
        const peer = externalState('peer');
        expect((await peer.joinCouncil(entry)).success).toBe(true);
        expect(await add(peer)).toMatchObject({ok:true});
        await waitFor(()=>peer.getRoster().length===3);
        const paths = memberFiles();
        const path = paths[0]!;
        if(mode==='missing') rmSync(path);
        else writeFileSync(path,'{');
        crashHost(host);
        await waitFor(()=>peer.getRoster().some(r=>r.isSelf && r.connectionType==='host'),3000);
        expect(peer.getRoster().map(r=>r.identity.name)).toEqual(['peer']);
        expect(mux.closePane).toHaveBeenCalledWith({mux:'tmux',paneId:'%1'});
        expectFilesRemoved(paths);
      });
    }

    test.each([false, true])('serializes tmux sends per member (removed while queued: %s)', async removed => {
      const { host } = await start();
      expect(await add(host)).toMatchObject({ ok: true });
      expect(await add(host, { name: 'other' })).toMatchObject({ ok: true });
      const enter = Promise.withResolvers<void>();
      mux.sendText.mockImplementationOnce(() => enter.promise);
      const send = (name: string, text: string) => {
        const result = host.sendChat(name, text);
        if (!result.success) throw new Error('unexpected routing failure');
        return result.delivery;
      };
      const first = send(member, 'first');
      const second = send(member, 'second');
      expect(await send('other', 'independent')).toEqual({ success: true });
      expect(mux.sendText.mock.calls.map(([send]) => send.paneId)).toEqual(['%1', '%2']);
      if (removed) {
        expect(host.removeExternalMember(member)).toBe(true);
        expect(await add(host)).toMatchObject({ ok: true });
      }
      enter.resolve();
      expect(await first).toEqual({ success: true });
      expect(await second).toMatchObject({ success: !removed });
      expect(mux.sendText).toHaveBeenCalledTimes(removed ? 2 : 3);
      if (!removed) expect(mux.sendText.mock.calls[2]?.[0].text).toContain('second');
    });

    function geminiSettings(paneIndex = 0) {
      if (harness !== 'gemini') return undefined;
      const command = mux.splitPane.mock.calls[paneIndex]?.[0].command ?? [];
      const flag = command.indexOf('--settings');
      const path = flag < 0 ? undefined : command[flag + 1];
      if (!path) throw new Error('missing Gemini --settings path');
      return path;
    }

    function memberFiles() {
      const configPath = registry.findMcpConfig(council, member);
      if (!configPath) throw new Error('missing member config');
      const settingsPath = geminiSettings();
      return settingsPath ? [configPath, settingsPath] : [configPath];
    }

    function expectFilesRemoved(paths: string[], name = member) {
      expect(registry.findMcpConfig(council, name)).toBeUndefined();
      for (const path of paths) expect(existsSync(path)).toBe(false);
      if (harness === 'gemini') {
        const bridge = getGeminiMcpBridgePath(homeDir);
        expect(existsSync(bridge)).toBe(true);
        expect(JSON.parse(readFileSync(join(homeDir, '.gemini/config/mcp_config.json'), 'utf8'))).toMatchObject({
          mcpServers: { 'p2p-council': { command: 'bun', args: [bridge] } },
        });
      }
    }

    test.each([['live', true], ['dead', false]] as const)('checks a %s pane after MCP readiness times out', async (_state, alive) => {
      const { host } = await start({ claudeReadyTimeoutMs: 25, externalReadyTimeoutMs: 25 });
      if (!alive) mux.dead.add('%1');
      const result = await add(host);

      expect(mux.isPaneAlive.mock.calls).toEqual([[{ mux: 'tmux', paneId: '%1' }]]);
      expect(mux.closePane.mock.calls).toEqual(alive ? [] : [[{ paneId: '%1', mux: 'tmux' }]]);
      expect(host.getRoster().map(({ identity }) => identity.name)).toEqual(alive ? ['host', member] : ['host']);
      if (alive) {
        expect(result).toMatchObject({ name: member, ok: true, harness });
        const paths = memberFiles();
        for (const path of paths) expect(existsSync(path)).toBe(true);
        host.disconnect();
        expectFilesRemoved(paths);
      } else {
        expect(result).toMatchObject({ name: member, ok: false, error: expect.any(String) });
        const settingsPath = geminiSettings();
        expectFilesRemoved(settingsPath ? [settingsPath] : []);
      }
    });

    test('trusts only directories inside the remote caller workspace, including symlink resolution', async () => {
      const { entry } = await start();
      const workspace = join(dir, 'caller');
      const child = join(workspace, 'subdir');
      const outside = join(dir, 'caller-other');
      mkdirSync(child, { recursive: true });
      mkdirSync(outside);
      const alias = join(workspace, 'symlink-to-outside');
      symlinkSync(outside, alias);
      const caller = externalState('caller', { identity: { name: 'caller', cwd: workspace } });
      expect((await caller.joinCouncil(entry)).success).toBe(true);

      for (const [index, cwd] of [workspace, child, outside, alias].entries()) {
        expect(await add(caller, { name: `worker-${index}`, cwd })).toMatchObject({ ok: true, harness });
        const settingsPath = geminiSettings(index);
        if (settingsPath) {
          const settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
          if (index < 2) expect(settings.trustedWorkspaces).toEqual([realpathSync(cwd)]);
          else expect(settings).not.toHaveProperty('trustedWorkspaces');
          expect(mux.splitPane.mock.calls[index]?.[0].command).not.toContain('--model');
          expect(mux.splitPane.mock.calls[index]?.[0].command).not.toContain('--effort');
        }
      }
      if (harness === 'claude') expect(trustClaudeWorkspace.mock.calls).toEqual([[workspace], [child]]);
    });

    test('starts liveness checks for an external pane and clears the timer after removing it', async () => {
      const realSetInterval = globalThis.setInterval;
      const timers = new Map<ReturnType<typeof setInterval>, () => void>();
      const trackInterval = <Args extends unknown[]>(callback: (...args: Args) => void, delay?: number, ...args: Args) => {
        const handle = realSetInterval(callback, delay, ...args);
        if (delay === 30_000) timers.set(handle, () => callback(...args));
        return handle;
      };
      const interval = jest.spyOn(globalThis, 'setInterval').mockImplementation(trackInterval as typeof setInterval);
      const clear = jest.spyOn(globalThis, 'clearInterval');
      try {
        const { host, entry } = await start();
        const client = spawn('pi-peer');
        expect((await client.joinCouncil(entry)).success).toBe(true);
        const existingTimers = new Set(timers.keys()); // The server and Pi client have their own timers.
        expect(await add(host)).toMatchObject({ ok: true });
        const paths = memberFiles();
        const addedTimers = [...timers].filter(([handle]) => !existingTimers.has(handle));
        expect(addedTimers).toHaveLength(1);
        const [timer] = addedTimers;
        if (!timer) throw new Error('missing external liveness timer');

        mux.dead.add('%1');
        const [handle, tick] = timer;
        tick();

        await waitFor(() => !host.getRoster().some(({ identity }) => identity.name === member));
        expectFilesRemoved(paths);
        expect(mux.isPaneAlive.mock.calls).toEqual([[{ mux: 'tmux', paneId: '%1' }]]);
        expect(clear).toHaveBeenCalledWith(handle);
      } finally {
        interval.mockRestore();
        clear.mockRestore();
      }
    });

    test('routes pane chat, rejects prompt waits, and cleans up files on kick or failed delivery', async () => {
      const { host, entry } = await start();
      const client = spawn('pi-peer');
      expect(await add(host)).toMatchObject({ ok: true });
      const paths = memberFiles();
      expect((await client.joinCouncil(entry)).success).toBe(true);
      const mcpPeer = 'mcp-peer';
      expect(await add(host, { name: mcpPeer })).toMatchObject({ ok: true });
      const token = getMemberToken(registry, entry.name, mcpPeer);
      const mcpConfig = registry.findMcpConfig(council, mcpPeer);
      if (!mcpConfig) throw new Error('missing second member config');
      const mcpSettings = geminiSettings(1);

      const spillPaths = [join(dir, 'spill-1.txt'), join(dir, 'spill-2.txt')];
      for (const path of spillPaths) {
        mux.sendText.mockImplementationOnce(async ({ onSpillFile }) => {
          writeFileSync(path, 'spilled message');
          onSpillFile?.(path);
        });
      }
      const chat = await createP2pChatTool(host).execute(
        'test-chat',
        { requests: [{ to: mcpPeer, message: 'question', wait: true }, { to: member, message: 'from host', wait: false }] },
        undefined,
        undefined,
        undefined as never,
      );
      expect(chat.details).toMatchObject({
        entries: [
          { to: mcpPeer, harness, state: 'failure' },
          { to: member, harness, state: 'success', delivery: 'pane' },
        ],
      });
      expect(await client.askPrompt(member, 'question')).toMatchObject({ error: expect.any(String) });
      expect(client.sendChat(member, 'from pi')).toEqual({ success: true });
      await waitFor(() => mux.sendText.mock.calls.length === 2);
      expect(await callMcp(entry, mcpPeer, token, 'p2p_chat', { requests: [{ to: member, message: 'from MCP' }] }))
        .toMatchObject({ result: { isError: false } });

      const sends = mux.sendText.mock.calls.map(([send]) => send);
      expect(sends).toHaveLength(3);
      for (const [index, [sender, message]] of [['host', 'from host'], ['pi-peer', 'from pi'], [mcpPeer, 'from MCP']].entries()) {
        const send = sends[index];
        expect(send).toMatchObject({ paneId: '%1', mux: 'tmux', onSpillFile: expect.any(Function) });
        expect(send?.tmuxSubmitDelayMs).toBe(harness === 'codex' ? 1000 : undefined);
        expect(send?.text).toContain(sender);
        expect(send?.text).toContain(message);
        expect(send?.text).toContain(harness === 'claude' ? 'mcp__p2p-council__p2p_chat' : 'p2p-council MCP p2p_chat');
      }
      for (const path of spillPaths) expect(existsSync(path)).toBe(true);

      expect(await host.manageMembers({ action: 'kick', members: [{ name: member }] })).toMatchObject({
        results: [{ name: member, ok: true, harness, paneId: '%1' }],
      });
      expect(mux.closePane.mock.calls).toEqual([[{ mux: 'tmux', paneId: '%1' }]]);
      expect(host.getRoster().some(({ identity }) => identity.name === member)).toBe(false);
      await waitFor(() => !client.getRoster().some(({ identity }) => identity.name === member));
      expectFilesRemoved([...paths, ...spillPaths]);

      mux.dead.add('%2');
      mux.sendText.mockRejectedValueOnce(new Error('pane not found'));
      const failed = host.sendChat(mcpPeer, 'dead pane');
      expect(failed.success && (await failed.delivery)).toMatchObject({ success: false, error: expect.any(String) });
      expectFilesRemoved(mcpSettings ? [mcpConfig, mcpSettings] : [mcpConfig], mcpPeer);
      expect(mux.sendText).toHaveBeenCalledTimes(4);
      await waitFor(() => !client.getRoster().some(({ identity }) => identity.name === mcpPeer));
      expect(host.sendChat(mcpPeer, 'removed')).toEqual({ success: false, error: 'not_found' });
    });

    const promotionActions: ('remove' | 'kick' | 'disconnect')[] = harness === 'claude' ? ['remove'] : ['kick', 'disconnect'];
    test.each(promotionActions)('promotion preserves the pane, registry and MCP auth before %s', async action => {
      const { host, entry } = await start();
      const delivered = Promise.withResolvers<{ content: string; from: string }[]>();
      const nextHost = externalState('next-host', { deliverBatch: items => delivered.resolve(items) });
      expect((await nextHost.joinCouncil(entry, { memberName: 'promoted-host', memberRole: 'reviewer' })).success).toBe(true);
      expect(await add(nextHost, { role: 'review patches', variant: 'review' })).toMatchObject({ ok: true });
      const identity = { name: member, harness, variant: 'review', model: 'review-model', lineage: ['promoted-host'], paneId: '%1', mux: 'tmux', role: 'review patches', cwd: dir };
      const paths = memberFiles();
      const filesBeforeCrash = paths.map(path => readFileSync(path, 'utf8'));
      const token = getMemberToken(registry, council, member);
      const memberRow = () => nextHost.getRoster().find(row => row.identity.name === member);
      await waitFor(() => memberRow() !== undefined);
      expect(memberRow()).toMatchObject({ identity });

      crashHost(host);
      for (const path of paths) expect(existsSync(path)).toBe(true);
      expect((await listLiveCouncils(registry)).map(row => row.name)).toEqual([council]);
      await waitFor(() => nextHost.getRoster().some(row => row.isSelf && row.connectionType === 'host'), 3_000);

      expect(nextHost.getCouncilName()).toBe(council);
      expect(nextHost.getRoster()[0]?.identity).toMatchObject({ name: 'promoted-host', role: 'reviewer' });
      expect(memberRow()).toMatchObject({ identity, status: { kind: 'idle' } });
      expect(registry.read(council)).toMatchObject({ port: entry.port, token: entry.token });
      expect(paths.map(path => readFileSync(path, 'utf8'))).toEqual(filesBeforeCrash);
      expect(await callMcp(entry, member, token, 'p2p_ls')).toMatchObject({
        result: { content: [{ text: expect.stringContaining(member) }] },
      });
      expect(await callMcp(entry, member, token, 'p2p_chat', { requests: [{ to: 'promoted-host', message: 'after failover' }] }))
        .toMatchObject({ result: { isError: false } });
      expect(await delivered.promise).toEqual([{ content: 'after failover', from: member }]);
      expect(mux.splitPane).toHaveBeenCalledTimes(1);

      if (action === 'kick') {
        expect(await nextHost.manageMembers({ action: 'kick', members: [{ name: member }] })).toMatchObject({
          results: [{ name: member, ok: true, harness, paneId: '%1' }],
        });
        expect(mux.closePane.mock.calls).toEqual([[{ mux: 'tmux', paneId: '%1' }]]);
      } else if (action === 'remove') {
        expect(nextHost.removeExternalMember(member)).toBe(true);
      } else {
        nextHost.disconnect();
      }
      expectFilesRemoved(paths);
    }, 10_000);
  });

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
        identity: { name, cwd: workspace },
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
      expect(readFileSync(getGeminiPiDocsPath(homeDir), 'utf8')).toBe(renderGeminiPiDocs(renderPiDocs()));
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
      expect(getGeminiPiDocsPath(homeDir)).toBe(join(homeDir, '.gemini/config/skills/pi-docs/SKILL.md'));
      expect(existsSync(join(homeDir, '.gemini/config/rules'))).toBe(false);
      expect(readFileSync(getGeminiPiDocsPath(homeDir), 'utf8')).toBe(renderGeminiPiDocs(renderPiDocs()));
      expect(split?.command.at(-1)).not.toContain(renderPiDocs());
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
      for (const part of [council, member, 'review patches', 'p2p-council', 'p2p_ls', 'p2p_chat']) {
        expect(split?.command.at(-1)).toContain(part);
      }

      const response = await fetch(`http://127.0.0.1:${entry.port}/mcp?member=${member}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      });
      expect(response.status).toBe(200);
      expect(await adding).toMatchObject({ results: [{ name: member, ok: true, harness: 'gemini', variant: 'review', cwd, paneId: '%1' }] });
      expect(mux.isPaneAlive).not.toHaveBeenCalled();
    });

    test.each(['kick', 'disconnect'] as const)('the global docs skill persists after %s', async action => {
      const { host } = await start();
      const originalSplit = mux.splitPane.getMockImplementation();
      mux.splitPane.mockImplementation(async args => {
        // Skill installation must precede even the pane-launch boundary.
        expect(readFileSync(getGeminiPiDocsPath(homeDir), 'utf8')).toBe(renderGeminiPiDocs(renderPiDocs()));
        return originalSplit!(args);
      });
      expect(await addGemini(host)).toMatchObject({ results: [{ ok: true }] });
      const settingsPath = settingsPathForSplit();
      if (action === 'kick') {
        expect(await host.manageMembers({ action: 'kick', members: [{ name: member }] })).toMatchObject({ results: [{ ok: true }] });
      } else host.disconnect();
      expectGeminiFilesRemoved(settingsPath);
    });

    test('an unsafe Gemini skill fails only that member and cleans its registry config', async () => {
      const { host } = await start();
      const skillPath = getGeminiPiDocsPath(homeDir);
      mkdirSync(dirname(skillPath), { recursive: true });
      const victim = join(homeDir, 'user-skill.md');
      writeFileSync(victim, 'keep user content');
      symlinkSync(victim, skillPath);
      const response = await host.manageMembers({
        action: 'add',
        members: [{ name: member, harness: 'gemini' }, { name: 'sibling', harness: 'claude' }],
      }, {
        config: P2pCouncilConfigSchema.parse({ externalHarnesses: ['gemini', 'claude'] }),
        detectedMux: tmux,
      });
      expect(response).toMatchObject({ results: [
        { name: member, ok: false, error: expect.stringContaining('Cannot install Gemini Pi documentation skill') },
        { name: 'sibling', ok: true },
      ] });
      expect(registry.findMcpConfig(council, member)).toBeUndefined();
      expect(readFileSync(victim, 'utf8')).toBe('keep user content');
      expect(existsSync(`${skillPath}.lock`)).toBe(false);
      expect(mux.splitPane).toHaveBeenCalledTimes(1);
      expect(mux.splitPane.mock.calls[0]?.[0].command[0]).toBe('claude');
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

    test('rejects disallowed Gemini and unknown Gemini variants before spawning', async () => {
      let currentConfig = P2pCouncilConfigSchema.parse({});
      const { host } = await start({ getConfig: () => currentConfig });
      expect(await addGemini(host)).toMatchObject({
        results: [{ ok: false, error: expect.any(String) }],
      });
      currentConfig = config;
      expect(await addGemini(host, { variant: 'typo' })).toMatchObject({
        results: [{ ok: false, error: expect.any(String) }],
      });
      expect(mux.splitPane).not.toHaveBeenCalled();
      expect(JSON.parse(readFileSync(mcpConfigPath, 'utf8'))).toEqual(unrelatedConfig);
    });

    test('rolls back Gemini files when splitting the pane fails', async () => {
      const { host } = await start();
      mux.splitPane.mockRejectedValueOnce(new Error('split failed'));

      expect(await addGemini(host)).toMatchObject({ results: [{ ok: false, error: 'split failed' }] });
      expectGeminiFilesRemoved(settingsPathForSplit());
    });

    test('promotion skips a Gemini member with a missing registry config and closes its pane', async () => {
      const { host, entry } = await start();
      const nextHost = geminiState('next-host');
      expect(await nextHost.joinCouncil(entry)).toMatchObject({ success: true });
      expect(await addGemini(nextHost)).toMatchObject({ results: [{ ok: true }] });
      await waitFor(() => nextHost.getRoster().some(row => row.identity.name === member));
      rmSync(configPathForSplit());

      crashHost(host);
      await waitFor(() => nextHost.getRoster().some(row => row.isSelf && row.connectionType === 'host'), 3_000);

      expect(nextHost.getRoster().map(row => row.identity.name)).toEqual(['next-host']);
      expect(nextHost.removeExternalMember(member)).toBe(false);
      expect(mux.closePane.mock.calls).toEqual([[{ mux: 'tmux', paneId: '%1' }]]);
    });
  });
});
