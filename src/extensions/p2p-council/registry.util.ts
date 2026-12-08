import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { link, mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { Atomic } from '../../utils/atomic.util.ts';
import { type FileSearchResult, PathUtil } from '../../utils/path.util.ts';
import { PROMOTION_BASE_DELAY_MS, PROMOTION_JITTER_MS } from './constants.ts';

export interface CouncilRegistryEntry {
  name: string;
  port: number;
  hostPid: number;
  createdAt: string;
  token: string;
}

const PROBE_TIMEOUT_MS = 1500;
const MCP_CONFIG_NAME = /^mcp-[a-zA-Z0-9_]+-[a-zA-Z0-9_]+-[a-f0-9]{16}\.json$/;
const AGY_SETTINGS_SUFFIX = '.agy-settings';

function safeMcpSegment(name: string): string {
  // No hyphens inside segments; the hash distinguishes names that sanitize alike.
  const label = name.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 48);
  return `${label}_${createHash('sha256').update(name).digest('hex').slice(0, 16)}`;
}

function councilMcpPrefix(name: string): string {
  return `mcp-${safeMcpSegment(name)}-`;
}

export class CouncilRegistry {
  private readonly dir: FileSearchResult;

  public constructor(dir: FileSearchResult = PathUtil.findArsenalConfig({ type: 'global', path: 'p2p-councils' })) {
    this.dir = dir;
  }

  private entryPath(name: string): string {
    return join(this.dir.path, `${name}.json`);
  }

  /** Read a single entry, or undefined if it does not exist or fails to parse. */
  public read(name: string): CouncilRegistryEntry | undefined {
    const found = PathUtil.findFile(this.entryPath(name));
    if (!found.exists) return undefined;
    try {
      const parsed = JSON.parse(readFileSync(found.path, 'utf8'));
      if (isCouncilRegistryEntry(parsed)) return parsed;
      return undefined;
    } catch {
      return undefined;
    }
  }

  /** List all raw entries found in the registry directory (not validated for liveness). */
  public list(): CouncilRegistryEntry[] {
    if (!this.dir.exists) return [];
    const entries: CouncilRegistryEntry[] = [];
    for (const file of readdirSync(this.dir.path)) {
      if (!file.endsWith('.json') || MCP_CONFIG_NAME.test(file)) continue;
      const name = file.slice(0, -'.json'.length);
      const entry = this.read(name);
      if (entry) entries.push(entry);
      else this.remove(name);
    }
    return entries;
  }

  /** Create an entry only if no file with its name already exists. */
  public async create(entry: CouncilRegistryEntry): Promise<boolean> {
    await mkdir(this.dir.path, { recursive: true, mode: 0o700 });
    const entryPath = this.entryPath(entry.name);
    const tempPath = `${entryPath}.tmp.${process.pid}.${randomBytes(8).toString('hex')}`;
    try {
      await writeFile(tempPath, JSON.stringify(entry), { flag: 'wx', mode: 0o600 });
      try {
        await link(tempPath, entryPath);
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
        throw error;
      }
    } finally {
      await unlink(tempPath).catch(() => {});
    }
  }

  /** Atomically write (create or replace) an entry via write-temp-then-rename. */
  public async write(entry: CouncilRegistryEntry): Promise<void> {
    mkdirSync(this.dir.path, { recursive: true, mode: 0o700 });
    await Atomic.write({ filePath: this.entryPath(entry.name), data: entry });
  }

  /** Write a private, additive Claude MCP config without exposing its path on the wire. */
  public async writeMcpConfig(entry: Pick<CouncilRegistryEntry, 'name' | 'port' | 'token'>, member: string): Promise<string> {
    await mkdir(this.dir.path, { recursive: true, mode: 0o700 });
    const path = join(this.dir.path, `${councilMcpPrefix(entry.name)}${safeMcpSegment(member)}-${randomBytes(8).toString('hex')}.json`);
    const config = {
      mcpServers: {
        'p2p-council': {
          type: 'http',
          url: `http://127.0.0.1:${entry.port}/mcp?member=${encodeURIComponent(member)}`,
          headers: { Authorization: `Bearer ${entry.token}` },
        },
      },
    };
    try {
      await writeFile(path, JSON.stringify(config), { mode: 0o600, flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') await unlink(path).catch(() => {});
      throw error;
    }
    return path;
  }

  /** Recover the Bearer token from an existing Claude MCP config. */
  public readMcpConfigToken(configPath: string): string | undefined {
    try {
      const config = JSON.parse(readFileSync(configPath, 'utf8'));
      const authorization: unknown = config?.mcpServers?.['p2p-council']?.headers?.Authorization;
      return typeof authorization === 'string' ? authorization.match(/^Bearer (\S+)$/i)?.[1] : undefined;
    } catch {
      return undefined;
    }
  }

  /** Recover an existing config after host promotion. */
  public findMcpConfig(council: string, member: string): string | undefined {
    const prefix = `${councilMcpPrefix(council)}${safeMcpSegment(member)}-`;
    const file = this.findMcpConfigs(prefix)[0];
    return file ? join(this.dir.path, file) : undefined;
  }

  public hasMcpConfigs(council: string): boolean {
    return this.findMcpConfigs(councilMcpPrefix(council)).length > 0;
  }

  private findMcpConfigs(prefix: string, includeSidecars = false): string[] {
    try {
      return readdirSync(this.dir.path).filter(file => {
        if (!file.startsWith(prefix)) return false;
        const configName = includeSidecars && file.endsWith(AGY_SETTINGS_SUFFIX) ? file.slice(0, -AGY_SETTINGS_SUFFIX.length) : file;
        return MCP_CONFIG_NAME.test(configName);
      });
    } catch {
      return [];
    }
  }

  /** Remove an entry and its external member configs. Safe when already absent. */
  public remove(name: string): void {
    try {
      rmSync(this.entryPath(name), { force: true });
    } catch {
      // best-effort cleanup
    }
    for (const file of this.findMcpConfigs(councilMcpPrefix(name), true)) {
      try {
        rmSync(join(this.dir.path, file), { force: true });
      } catch {
        // best-effort cleanup
      }
    }
  }

  public exists(name: string): boolean {
    return PathUtil.findFile(this.entryPath(name)).exists;
  }
}

function isCouncilRegistryEntry(value: unknown): value is CouncilRegistryEntry {
  if (value === null || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.name === 'string' &&
    typeof v.port === 'number' &&
    typeof v.hostPid === 'number' &&
    typeof v.createdAt === 'string' &&
    typeof v.token === 'string' &&
    v.token.length > 0
  );
}

export function generateCouncilToken(): string {
  return randomBytes(32).toString('base64url');
}

export function councilUrl(port: number, token: string): string {
  return `ws://127.0.0.1:${port}/?token=${encodeURIComponent(token)}`;
}

/** Cheap liveness check: does a process with this pid currently exist? */
export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Connect probe: does something answer a WebSocket handshake on this port? */
export function probeCouncilPort(port: number, token: string, timeoutMs = PROBE_TIMEOUT_MS): Promise<boolean> {
  return new Promise(resolve => {
    let settled = false;
    const socket = new WebSocket(councilUrl(port, token));
    const finish = (result: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeAllListeners();
      try {
        socket.close();
      } catch {
        // ignore
      }
      resolve(result);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    timer.unref?.();
    socket.on('open', () => finish(true));
    socket.on('error', () => finish(false));
  });
}

/**
 * Validate a registry entry for staleness: check host pid liveness first
 * (cheap), then fall back to a connect probe. Returns true when the council
 * appears reachable.
 */
export async function isEntryLive(entry: CouncilRegistryEntry): Promise<boolean> {
  if (!isPidAlive(entry.hostPid)) return false;
  return probeCouncilPort(entry.port, entry.token);
}

function sameHost(left: CouncilRegistryEntry | undefined, right: CouncilRegistryEntry): boolean {
  return left?.createdAt === right.createdAt && left.hostPid === right.hostPid && left.token === right.token && left.port === right.port;
}

/** List only entries that pass liveness validation, pruning stale ones from disk. */
export async function listLiveCouncils(registry: CouncilRegistry): Promise<CouncilRegistryEntry[]> {
  const all = registry.list();
  const results = await Promise.all(
    all.map(async entry => {
      if (await isEntryLive(entry)) return entry;
      const hasConfigs = registry.hasMcpConfigs(entry.name);
      if (hasConfigs) {
        // Don't unlink configs during the window in which a client may take over the same port.
        await delay(PROMOTION_BASE_DELAY_MS + PROMOTION_JITTER_MS + 250);
      }
      const current = registry.read(entry.name);
      if (!current) return undefined;
      if (hasConfigs || !sameHost(current, entry)) {
        if (await isEntryLive(current)) return current;
        if (!sameHost(registry.read(entry.name), current)) return undefined;
      }
      registry.remove(entry.name);
      return undefined;
    }),
  );
  return results.filter(entry => entry !== undefined);
}
