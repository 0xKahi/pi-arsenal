import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { WebSocketServer } from 'ws';
import { CouncilRegistry, isEntryLive, isPidAlive, listLiveCouncils } from '../../../src/extensions/p2p-council/registry.util.ts';
import { PathUtil } from '../../../src/utils/path.util.ts';

describe('CouncilRegistry', () => {
  let dir: string;
  let registry: CouncilRegistry;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'p2p-registry-'));
    registry = new CouncilRegistry(PathUtil.findFile(dir));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('round-trips entries and removes only the requested entry, even if already absent', async () => {
    const first = { name: 'a', port: 1, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' };
    const second = { ...first, name: 'b', port: 2 };
    expect(registry.read(first.name)).toBeUndefined();
    await registry.write(first);
    await registry.write(second);
    expect(registry.read(first.name)).toEqual(first);
    expect(registry.list().sort((a, b) => a.name.localeCompare(b.name))).toEqual([first, second]);

    registry.remove(first.name);
    registry.remove(first.name);
    expect(registry.read(first.name)).toBeUndefined();
    expect(registry.list()).toEqual([second]);
  });

  test('list prunes token-less registry entries', () => {
    const file = join(dir, 'old.json');
    writeFileSync(file, JSON.stringify({ name: 'old', port: 12345, hostPid: process.pid, createdAt: new Date().toISOString() }));

    expect(registry.list()).toEqual([]);
    expect(existsSync(file)).toBe(false);
  });

  test('list prunes malformed JSON entries and their MCP configs', async () => {
    const file = join(dir, 'broken.json');
    writeFileSync(file, '{not json');
    const config = await registry.writeMcpConfig({ name: 'broken', port: 1, token: 'token' }, 'worker');

    expect(registry.list()).toEqual([]);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(config)).toBe(false);
  });

  test.skipIf(process.getuid?.() === 0)('list preserves entries and MCP configs on transient I/O errors', async () => {
    const entry = { name: 'locked', port: 1, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' };
    await registry.write(entry);
    const config = await registry.writeMcpConfig(entry, 'worker');
    const file = join(dir, 'locked.json');
    chmodSync(file, 0o000);
    try {
      expect(registry.list()).toEqual([]);
      expect(existsSync(file)).toBe(true);
      expect(existsSync(config)).toBe(true);
    } finally {
      chmodSync(file, 0o600);
    }
    expect(registry.list()).toEqual([entry]);
  });

  test('scopes private MCP configs to their exact council despite similar sanitized names', async () => {
    const shared = { port: 12345, token: 'token' };
    const first = await registry.writeMcpConfig({ ...shared, name: 'team-a' }, '../member');
    const second = await registry.writeMcpConfig({ ...shared, name: 'team_a' }, '../member');
    const third = await registry.writeMcpConfig({ ...shared, name: 'team-a-backup' }, '../member');
    expect(dirname(first)).toBe(dir);
    expect(registry.list()).toEqual([]);
    expect(registry.findMcpConfig('team-a', '../member')).toBe(first);
    registry.remove('team-a');
    expect(existsSync(first)).toBe(false);
    expect(existsSync(second)).toBe(true);
    expect(existsSync(third)).toBe(true);
  });
});

describe('isPidAlive', () => {
  test('treats EPERM as a live process', () => {
    const kill = jest.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('permission denied'), { code: 'EPERM' });
    });
    try {
      expect(isPidAlive(123)).toBe(true);
    } finally {
      kill.mockRestore();
    }
  });
});

describe('isEntryLive / listLiveCouncils', () => {
  let dir: string;
  let registry: CouncilRegistry;
  let server: WebSocketServer;
  let port: number;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'p2p-registry-live-'));
    registry = new CouncilRegistry(PathUtil.findFile(dir));
    server = new WebSocketServer({
      port: 0,
      host: '127.0.0.1',
      verifyClient: ({ req }: { req: IncomingMessage }) => req.url === '/?token=test-token',
    });
    await new Promise<void>(resolve => server.once('listening', resolve));
    const address = server.address();
    port = typeof address === 'object' && address !== null ? address.port : 0;
  });

  afterEach(async () => {
    rmSync(dir, { recursive: true, force: true });
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  test('prunes a reaped host without MCP configs immediately, even if its port is reachable', async () => {
    const child = Bun.spawn([process.execPath, '-e', '']);
    expect(await child.exited).toBe(0);
    expect(isPidAlive(child.pid)).toBe(false);

    const entry = { name: 'dead', port, hostPid: child.pid, createdAt: new Date().toISOString(), token: 'test-token' };
    await registry.write(entry);
    expect(await isEntryLive(entry)).toBe(false);

    const listing = listLiveCouncils(registry);
    const first = await Promise.race([listing, Bun.sleep(0).then(() => 'still waiting')]);
    await listing;
    expect(first).toEqual([]);
    expect(registry.read(entry.name)).toBeUndefined();
  });

  test('preserves MCP configs for a reaped host while waiting for promotion', async () => {
    const child = Bun.spawn([process.execPath, '-e', '']);
    expect(await child.exited).toBe(0);
    const entry = { name: 'promoting', port, hostPid: child.pid, createdAt: new Date().toISOString(), token: 'test-token' };
    await registry.write(entry);
    const config = await registry.writeMcpConfig(entry, 'worker');

    const listing = listLiveCouncils(registry);
    const first = await Promise.race([listing, Bun.sleep(0).then(() => 'still waiting')]);
    const configPreserved = existsSync(config);
    const promoted = { ...entry, hostPid: process.pid };
    await registry.write(promoted);
    const live = await listing;

    expect(first).toBe('still waiting');
    expect(configPreserved).toBe(true);
    expect(live).toEqual([promoted]);
    expect(existsSync(config)).toBe(true);
  });

  test('listLiveCouncils prunes failed probes despite a live PID and preserves live-entry order', async () => {
    const createdAt = new Date().toISOString();
    await registry.write({ name: 'live', port, hostPid: process.pid, createdAt, token: 'test-token' });
    await registry.write({ name: 'stale', port, hostPid: process.pid, createdAt, token: 'stale-token' });
    await registry.write({ name: 'also-live', port, hostPid: process.pid, createdAt, token: 'test-token' });
    const staleConfig = await registry.writeMcpConfig({ name: 'stale', port, token: 'stale-token' }, 'worker');
    const liveConfig = await registry.writeMcpConfig({ name: 'live', port, token: 'test-token' }, 'worker');
    const expectedLiveOrder = registry
      .list()
      .filter(entry => entry.name !== 'stale')
      .map(entry => entry.name);

    const live = await listLiveCouncils(registry);
    expect(live).toHaveLength(2);
    expect(live.map(e => e.name)).toEqual(expectedLiveOrder);
    expect(registry.read('stale')).toBeUndefined();
    expect(registry.read('live')).toBeDefined();
    expect(registry.read('also-live')).toBeDefined();
    expect(existsSync(staleConfig)).toBe(false);
    expect(existsSync(liveConfig)).toBe(true);
  });

  test('onLiveEntries paints live entries in registry order before slow promotion checks settle', async () => {
    const child = Bun.spawn([process.execPath, '-e', '']);
    expect(await child.exited).toBe(0);
    const createdAt = new Date().toISOString();
    const live = { name: 'live', port, hostPid: process.pid, createdAt, token: 'test-token' };
    const dead = { name: 'dead-with-config', port, hostPid: child.pid, createdAt, token: 'test-token' };
    await registry.write(live);
    await registry.write(dead);
    const config = await registry.writeMcpConfig(dead, 'worker');

    const phases: string[][] = [];
    const listing = listLiveCouncils(registry, { onLiveEntries: entries => phases.push(entries.map(e => e.name)) });
    const first = await Promise.race([listing, Bun.sleep(100).then(() => 'still waiting')]);

    expect(first).toBe('still waiting');
    expect(phases).toEqual([['live']]);
    expect(existsSync(config)).toBe(true);
    expect((await listing).map(e => e.name)).toEqual(['live']);
    expect(existsSync(config)).toBe(false);
  });
});
