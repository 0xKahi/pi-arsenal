import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

  test('write then read round-trips an entry', async () => {
    await registry.write({ name: 'frontend', port: 12345, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' });
    const entry = registry.read('frontend');
    expect(entry?.name).toBe('frontend');
    expect(entry?.port).toBe(12345);
  });

  test('list returns all written entries', async () => {
    await registry.write({ name: 'a', port: 1, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' });
    await registry.write({ name: 'b', port: 2, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' });
    const names = registry
      .list()
      .map(e => e.name)
      .sort();
    expect(names).toEqual(['a', 'b']);
  });

  test('remove deletes an entry and is safe when already absent', async () => {
    await registry.write({ name: 'a', port: 1, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' });
    registry.remove('a');
    expect(registry.exists('a')).toBe(false);
    expect(() => registry.remove('a')).not.toThrow();
  });

  test('exists reflects presence', async () => {
    expect(registry.exists('missing')).toBe(false);
    await registry.write({ name: 'present', port: 1, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' });
    expect(registry.exists('present')).toBe(true);
  });

  test('list prunes token-less registry entries', () => {
    const file = join(dir, 'old.json');
    writeFileSync(file, JSON.stringify({ name: 'old', port: 12345, hostPid: process.pid, createdAt: new Date().toISOString() }));

    expect(registry.list()).toEqual([]);
    expect(existsSync(file)).toBe(false);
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

  test('does not discover or migrate entries from the legacy p2p-hubs directory', () => {
    const legacyDir = join(dir, 'p2p-hubs');
    const councilDir = join(dir, 'p2p-councils');
    mkdirSync(legacyDir);
    writeFileSync(
      join(legacyDir, 'legacy.json'),
      JSON.stringify({ name: 'legacy', port: 12345, hostPid: process.pid, createdAt: new Date().toISOString() }),
    );

    const councilRegistry = new CouncilRegistry({ exists: false, path: councilDir });

    expect(councilRegistry.list()).toEqual([]);
    expect(existsSync(join(legacyDir, 'legacy.json'))).toBe(true);
    expect(existsSync(councilDir)).toBe(false);
  });
});

describe('isPidAlive', () => {
  test('returns true for the current process', () => {
    expect(isPidAlive(process.pid)).toBe(true);
  });

  test('returns false for a pid unlikely to exist', () => {
    expect(isPidAlive(999_999)).toBe(false);
  });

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
    server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise<void>(resolve => server.once('listening', resolve));
    const address = server.address();
    port = typeof address === 'object' && address !== null ? address.port : 0;
  });

  afterEach(async () => {
    rmSync(dir, { recursive: true, force: true });
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  test('a live council with a reachable port and alive pid passes validation', async () => {
    const entry = { name: 'live', port, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' };
    expect(await isEntryLive(entry)).toBe(true);
  });

  test('a dead-pid entry fails validation without probing the port', async () => {
    const entry = { name: 'dead', port, hostPid: 999_999, createdAt: new Date().toISOString(), token: 'test-token' };
    expect(await isEntryLive(entry)).toBe(false);
  });

  test('an unreachable port fails validation even with a live pid', async () => {
    const entry = { name: 'unreachable', port: 1, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' };
    expect(await isEntryLive(entry)).toBe(false);
  });

  test('listLiveCouncils prunes stale entries and preserves live-entry order', async () => {
    const createdAt = new Date().toISOString();
    await registry.write({ name: 'live', port, hostPid: process.pid, createdAt, token: 'test-token' });
    await registry.write({ name: 'stale', port: 1, hostPid: 999_999, createdAt, token: 'test-token' });
    await registry.write({ name: 'also-live', port, hostPid: process.pid, createdAt, token: 'test-token' });
    const staleConfig = await registry.writeMcpConfig({ name: 'stale', port: 1, token: 'test-token' }, 'worker');
    const liveConfig = await registry.writeMcpConfig({ name: 'live', port, token: 'test-token' }, 'worker');
    const expectedLiveOrder = registry.list().filter(entry => entry.name !== 'stale').map(entry => entry.name);

    const live = await listLiveCouncils(registry);
    expect(live.map(e => e.name)).toEqual(expectedLiveOrder);
    expect(registry.exists('stale')).toBe(false);
    expect(registry.exists('live')).toBe(true);
    expect(registry.exists('also-live')).toBe(true);
    expect(existsSync(staleConfig)).toBe(false);
    expect(existsSync(liveConfig)).toBe(true);
  });
});
