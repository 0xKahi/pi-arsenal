import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, rm, rmdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export function getGeminiPiDocsPath(homeDir = homedir()): string {
  return join(homeDir, '.gemini', 'config', 'skills', 'pi-docs', 'SKILL.md');
}

export function renderGeminiPiDocs(docs: string): string {
  return `---\nname: pi-docs\ndescription: Use when the user asks about the Pi coding agent, its SDK, extensions, themes, skills, or TUI.\n---\n\n${docs}\n`;
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

async function safeStat(path: string) {
  return lstat(path).catch(error => {
    if (!missing(error)) throw error;
    return undefined;
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

function validPid(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 0x7fffffff;
}

async function readLockPid(path: string): Promise<number | undefined> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!(await handle.stat()).isFile()) throw new Error(`Unsafe lock: ${path}`);
    let value: unknown;
    try {
      value = JSON.parse(await handle.readFile('utf8'));
    } catch (error) {
      if (error instanceof SyntaxError) return undefined;
      throw error;
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const pid = (value as { pid?: unknown }).pid;
    return validPid(pid) ? pid : undefined;
  } finally {
    await handle.close();
  }
}

/** Attempt every cleanup, but never replace the error that made installation fail. */
async function cleanup(actions: (() => Promise<unknown>)[], failed: boolean): Promise<void> {
  const errors: unknown[] = [];
  for (const action of actions) {
    try {
      await action();
    } catch (error) {
      errors.push(error);
    }
  }
  if (!failed && errors.length) {
    const details = errors.map(error => (error instanceof Error ? error.message : String(error))).join('; ');
    throw new AggregateError(errors, `Gemini Pi docs cleanup failed; inspect the skill temporary file and lock paths: ${details}`);
  }
}

async function acquireRecovery(path: string, token: string): Promise<(() => Promise<void>) | undefined> {
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const info = await safeStat(path);
    if (!info) return undefined;
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Unsafe recovery directory: ${path}`);
    const entries = await readdir(path).catch(error => {
      if (missing(error)) return [];
      throw error;
    });
    // Only our uniquely named owner markers are disposable. Never recursively remove a gate.
    const abandoned: string[] = [];
    let liveOwner = false;
    for (const entry of entries) {
      const match = /^owner-([1-9]\d*)-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(entry);
      const marker = join(path, entry);
      const markerInfo = await safeStat(marker);
      if (!markerInfo) continue;
      if (!match || !validPid(Number(match[1])) || !markerInfo.isFile() || markerInfo.isSymbolicLink() || markerInfo.size !== 0) {
        throw new Error(`Unsafe recovery entry: ${marker}`);
      }
      if (alive(Number(match[1]))) liveOwner = true;
      else abandoned.push(marker);
    }
    if (liveOwner || Date.now() - info.mtimeMs <= 30_000) return undefined;
    const current = await safeStat(path);
    if (current?.ino !== info.ino || current.dev !== info.dev || current.mtimeMs !== info.mtimeMs) return undefined;
    for (const marker of abandoned) await rm(marker, { force: true });
    await rmdir(path).catch(error => {
      if (!missing(error) && (error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error;
    });
    return undefined;
  }
  const info = await safeStat(path);
  if (!info) return undefined;
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Unsafe recovery directory: ${path}`);
  const markerName = `owner-${process.pid}-${token}`;
  const marker = join(path, markerName);
  const teardown = [
    () => rm(marker, { force: true }),
    async () => {
      const current = await safeStat(path);
      if (current?.ino !== info.ino || current.dev !== info.dev || !current.isDirectory() || current.isSymbolicLink()) return;
      await rmdir(path).catch(error => {
        if (!missing(error) && (error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error;
      });
    },
  ];
  let failed = false;
  try {
    // Nonempty gates cannot be removed by competing stale observers. If mkdir's empty
    // gate was removed before this marker was created, verify its identity before acting.
    const handle = await open(marker, 'wx', 0o600);
    await handle.close();
    const current = await lstat(path);
    if (!current.isDirectory() || current.isSymbolicLink()) throw new Error(`Unsafe recovery directory: ${path}`);
    if (current.ino !== info.ino || current.dev !== info.dev) {
      await rm(marker, { force: true });
      return undefined;
    }
    const entries = await readdir(path);
    if (entries.length !== 1 || entries[0] !== markerName) {
      await rm(marker, { force: true });
      return undefined;
    }
    return async () => {
      await cleanup(teardown, false);
    };
  } catch (error) {
    failed = true;
    if (missing(error)) return undefined;
    throw error;
  } finally {
    if (failed) await cleanup(teardown, true);
  }
}

/** Persistent, globally available on-demand skill; never add this path to member cleanup. */
export async function ensureGeminiPiDocs({
  docs,
  homeDir = homedir(),
  lockTimeoutMs = 5_000,
}: {
  docs: string;
  homeDir?: string;
  lockTimeoutMs?: number;
}): Promise<{ path: string; updated: boolean }> {
  const path = getGeminiPiDocsPath(homeDir);
  const lockPath = `${path}.lock`;
  const token = randomUUID();
  const tempPath = `${path}.tmp.${token}`;
  let locked = false;
  let failed = false;
  try {
    await mkdir(homeDir, { recursive: true, mode: 0o700 });
    // Reject redirected directories, including dangling symlinks, before creating files.
    for (const directory of [
      join(homeDir, '.gemini'),
      join(homeDir, '.gemini', 'config'),
      join(homeDir, '.gemini', 'config', 'skills'),
      dirname(path),
    ]) {
      await mkdir(directory, { mode: 0o700 }).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      });
      const info = await lstat(directory);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Unsafe directory: ${directory}`);
    }
    const deadline = Date.now() + lockTimeoutMs;
    while (!locked) {
      try {
        const handle = await open(lockPath, 'wx', 0o600);
        locked = true;
        try {
          await handle.writeFile(JSON.stringify({ pid: process.pid, token }));
        } finally {
          await handle.close();
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        const info = await safeStat(lockPath);
        if (info && (!info.isFile() || info.isSymbolicLink())) throw new Error(`Unsafe lock: ${lockPath}`);
        if (info) {
          const pid = await readLockPid(lockPath).catch(error => {
            if (!missing(error)) throw error;
            return undefined;
          });
          // Never signal invalid PIDs (including process-group values), or evict a live owner.
          if ((pid !== undefined && !alive(pid)) || (pid === undefined && Date.now() - info.mtimeMs > 30_000)) {
            const release = await acquireRecovery(`${lockPath}.recovery`, token);
            if (release) {
              let recoveryFailed = false;
              try {
                const current = await safeStat(lockPath);
                if (current?.ino === info.ino && current.dev === info.dev && current.mtimeMs === info.mtimeMs) {
                  await rm(lockPath, { force: true });
                }
              } catch (error) {
                recoveryFailed = true;
                throw error;
              } finally {
                await cleanup([release], recoveryFailed);
              }
            }
          }
        }
        if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${lockPath}; check its owner before removing a stale lock`);
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    }
    const info = await safeStat(path);
    if (info && (!info.isFile() || info.isSymbolicLink())) throw new Error(`Unsafe skill target: ${path}`);
    const rendered = Buffer.from(renderGeminiPiDocs(docs), 'utf8');
    const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
    if (info) {
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        if (!(await handle.stat()).isFile()) throw new Error(`Unsafe skill target: ${path}`);
        if (hash(await handle.readFile()) === hash(rendered)) return { path, updated: false };
      } finally {
        await handle.close();
      }
    }
    await open(tempPath, 'wx', 0o600).then(async handle => {
      try {
        await handle.writeFile(rendered);
      } finally {
        await handle.close();
      }
    });
    await rename(tempPath, path);
    return { path, updated: true };
  } catch (error) {
    failed = true;
    throw new Error(`Cannot install Gemini Pi documentation skill at ${path}: ${(error as Error).message}`, { cause: error });
  } finally {
    await cleanup([() => rm(tempPath, { force: true }), ...(locked ? [() => rm(lockPath, { force: true })] : [])], failed);
  }
}
