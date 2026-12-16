import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, rename, rm } from 'node:fs/promises';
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
    throw new AggregateError(errors, `Gemini Pi docs cleanup failed; inspect the skill temporary file: ${details}`);
  }
}

/** Persistent, globally available on-demand skill; never add this path to member cleanup. */
export async function ensureGeminiPiDocs({
  docs,
  homeDir = homedir(),
}: {
  docs: string;
  homeDir?: string;
}): Promise<{ path: string; updated: boolean }> {
  const path = getGeminiPiDocsPath(homeDir);
  const token = randomUUID();
  const tempPath = `${path}.tmp.${token}`;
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
    const rendered = Buffer.from(renderGeminiPiDocs(docs), 'utf8');
    const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
    const renderedHash = hash(rendered);
    /** Returns whether the target exists and already matches; rejects unsafe targets. */
    const matches = async (): Promise<boolean | undefined> => {
      const info = await safeStat(path);
      if (!info) return undefined;
      if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Unsafe skill target: ${path}`);
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(error => {
        if (missing(error)) return undefined;
        throw error;
      });
      if (!handle) return undefined;
      try {
        if (!(await handle.stat()).isFile()) throw new Error(`Unsafe skill target: ${path}`);
        return hash(await handle.readFile()) === renderedHash;
      } finally {
        await handle.close();
      }
    };
    if ((await matches()) === true) return { path, updated: false };
    const temp = await open(tempPath, 'wx', 0o600);
    try {
      await temp.writeFile(rendered);
    } finally {
      await temp.close();
    }
    const current = await matches();
    if (current === undefined) {
      // Exclusive link: exactly one concurrent first installer wins.
      try {
        await link(tempPath, path);
        return { path, updated: true };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        if ((await matches()) === true) return { path, updated: false };
      }
    } else if (current === true) {
      return { path, updated: false };
    }
    await rename(tempPath, path);
    return { path, updated: true };
  } catch (error) {
    failed = true;
    throw new Error(`Cannot install Gemini Pi documentation skill at ${path}: ${(error as Error).message}`, { cause: error });
  } finally {
    await cleanup([() => rm(tempPath, { force: true })], failed);
  }
}
