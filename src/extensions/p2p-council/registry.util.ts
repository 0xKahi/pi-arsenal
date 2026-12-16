import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { link, mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { Atomic } from '../../utils/atomic.util.ts';
import { type FileSearchResult, PathUtil } from '../../utils/path.util.ts';
import { RawDataParser } from '../../utils/raw-data-parser.util.ts';
import { AGY_SETTINGS_SUFFIX, COUNCIL_MCP_SERVER_NAME, PROBE_TIMEOUT_MS, REGISTRY_PROMOTION_GRACE_MS } from './constants.ts';

export interface CouncilRegistryEntry {
  name: string;
  port: number;
  hostPid: number;
  createdAt: string;
  token: string;
}

const MCP_CONFIG_NAME = /^mcp-[a-zA-Z0-9_]+-[a-zA-Z0-9_]+-[a-f0-9]{16}\.json$/;

function safeMcpSegment(name: string): string {
  // No hyphens inside segments; the hash distinguishes names that sanitize alike.
  const label = name.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 48);
  return `${label}_${createHash('sha256').update(name).digest('hex').slice(0, 16)}`;
}

function councilMcpPrefix(name: string): string {
  return `mcp-${safeMcpSegment(name)}-`;
}

type EntryStatus = { status: 'ok'; entry: CouncilRegistryEntry } | { status: 'missing' } | { status: 'malformed' } | { status: 'io_error' };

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
    try {
      const parsed = RawDataParser.readJsonObject(this.entryPath(name));
      return isCouncilRegistryEntry(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }

  /** Classify an entry file so only genuinely malformed content is ever pruned. */
  private readEntryStatus(name: string): EntryStatus {
    let raw: string;
    try {
      raw = readFileSync(this.entryPath(name), 'utf8');
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { status: 'missing' } : { status: 'io_error' };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return error instanceof SyntaxError ? { status: 'malformed' } : { status: 'io_error' };
    }
    return isCouncilRegistryEntry(parsed) ? { status: 'ok', entry: parsed } : { status: 'malformed' };
  }

  /** List all raw entries found in the registry directory (not validated for liveness). */
  public list(): CouncilRegistryEntry[] {
    if (!this.dir.exists) return [];
    const entries: CouncilRegistryEntry[] = [];
    for (const file of readdirSync(this.dir.path)) {
      if (!file.endsWith('.json') || MCP_CONFIG_NAME.test(file)) continue;
      const name = file.slice(0, -'.json'.length);
      const result = this.readEntryStatus(name);
      if (result.status === 'ok') entries.push(result.entry);
      else if (result.status === 'malformed') this.remove(name);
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
        [COUNCIL_MCP_SERVER_NAME]: {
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
      const config = RawDataParser.readJsonObject(configPath);
      const servers = RawDataParser.asRecord(config?.mcpServers);
      const council = RawDataParser.asRecord(servers?.[COUNCIL_MCP_SERVER_NAME]);
      const authorization = RawDataParser.asRecord(council?.headers)?.Authorization;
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
}

function isCouncilRegistryEntry(value: unknown): value is CouncilRegistryEntry {
  return (
    RawDataParser.isRecord(value) &&
    typeof value.name === 'string' &&
    typeof value.port === 'number' &&
    typeof value.hostPid === 'number' &&
    typeof value.createdAt === 'string' &&
    typeof value.token === 'string' &&
    value.token.length > 0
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
function probeCouncilPort(port: number, token: string, timeoutMs = PROBE_TIMEOUT_MS): Promise<boolean> {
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

/**
 * List only entries that pass liveness validation, pruning stale ones from disk.
 * Resolves in registry order once pruning/promotion checks settle; `onLiveEntries`
 * fires earlier with the immediately-live entries so callers can paint them at once.
 */
export async function listLiveCouncils(
  registry: CouncilRegistry,
  { onLiveEntries }: { onLiveEntries?: (entries: CouncilRegistryEntry[]) => void } = {},
): Promise<CouncilRegistryEntry[]> {
  const all = registry.list();
  const probes = await Promise.all(all.map(async entry => ({ entry, live: await isEntryLive(entry) })));
  onLiveEntries?.(probes.filter(probe => probe.live).map(probe => probe.entry));

  const results = await Promise.all(
    probes.map(async ({ entry, live }) => {
      if (live) return entry;
      const allowPromotion = registry.hasMcpConfigs(entry.name);
      if (allowPromotion) {
        // Preserve configs while a client may be taking over from an unreachable host.
        // Unref'd so a background prune never holds the process open.
        await delay(REGISTRY_PROMOTION_GRACE_MS, undefined, { ref: false });
      }
      const current = registry.read(entry.name);
      if (!current) return undefined;
      if (allowPromotion || !sameHost(current, entry)) {
        if (await isEntryLive(current)) return current;
        if (!sameHost(registry.read(entry.name), current)) return undefined;
      }
      registry.remove(entry.name);
      return undefined;
    }),
  );
  return results.filter(entry => entry !== undefined);
}
