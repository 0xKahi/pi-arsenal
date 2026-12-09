import { randomUUID } from 'node:crypto';
import { chmodSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { chmod, rename, unlink, writeFile } from 'node:fs/promises';

export class Atomic {
  private static readonly pendingUpdates = new Map<string, Promise<void>>();

  /** Serialize in-process read/modify/write operations on the same file. */
  static async serialize(filePath: string, update: () => Promise<void>): Promise<void> {
    const previous = Atomic.pendingUpdates.get(filePath);
    const pending = (previous?.catch(() => {}) ?? Promise.resolve()).then(update);
    Atomic.pendingUpdates.set(filePath, pending);
    try {
      await pending;
    } finally {
      if (Atomic.pendingUpdates.get(filePath) === pending) Atomic.pendingUpdates.delete(filePath);
    }
  }

  /**
   * Synchronous counterpart to {@link Atomic.write}, for callers that sit on a
   * synchronous API and cannot await. Same guarantees: the target is only ever
   * replaced by a complete file, and a failed write leaves no temp file behind.
   */
  static writeSync({ filePath, data, mode = 0o600 }: { filePath: string; data: unknown; mode?: number }): void {
    const tempPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    try {
      writeFileSync(tempPath, JSON.stringify(data, null, 2), { mode });
      // An explicit mode may preserve permissions that the current umask would clear.
      if ((mode & process.umask()) !== 0) chmodSync(tempPath, mode);
      renameSync(tempPath, filePath);
    } catch (error) {
      try {
        unlinkSync(tempPath);
      } catch {}
      throw error;
    }
  }

  static async write({
    filePath,
    data,
    trailingNewline = false,
    mode,
  }: {
    filePath: string;
    data: unknown;
    trailingNewline?: boolean;
    mode?: number;
  }): Promise<void> {
    const tempPath = `${filePath}.tmp.${process.pid}.${randomUUID()}`;
    try {
      const json = JSON.stringify(data, null, 2);
      await writeFile(tempPath, trailingNewline && json !== undefined ? `${json}\n` : json, { mode: mode ?? 0o600 });
      if (mode !== undefined && (mode & process.umask()) !== 0) await chmod(tempPath, mode);
      await rename(tempPath, filePath);
    } catch (error) {
      try {
        await unlink(tempPath);
      } catch {}
      throw error;
    }
  }
}
