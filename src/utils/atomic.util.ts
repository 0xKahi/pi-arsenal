import { randomUUID } from 'node:crypto';
import { chmodSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { readFile, rename, symlink, unlink, writeFile } from 'node:fs/promises';

export class Atomic {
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

  static async write({ filePath, data, trailingNewline = false }: { filePath: string; data: unknown; trailingNewline?: boolean }): Promise<void> {
    const tempPath = `${filePath}.tmp.${process.pid}.${randomUUID()}`;
    try {
      const json = JSON.stringify(data, null, 2);
      await writeFile(tempPath, trailingNewline && json !== undefined ? `${json}\n` : json, { mode: 0o600 });
      await rename(tempPath, filePath);
    } catch (error) {
      try {
        await unlink(tempPath);
      } catch {}
      throw error;
    }
  }

  static async copy({ sourcePath, targetPath }: { sourcePath: string; targetPath: string }): Promise<void> {
    const tempPath = `${targetPath}.tmp.${process.pid}`;
    try {
      const sourceBytes = await readFile(sourcePath);
      await writeFile(tempPath, sourceBytes, { mode: 0o600 });
      await rename(tempPath, targetPath);
    } catch (error) {
      try {
        await unlink(tempPath);
      } catch {}
      throw error;
    }
  }

  static async symlink({ target, linkPath }: { target: string; linkPath: string }): Promise<void> {
    const tempLink = `${linkPath}.tmp.${process.pid}`;
    try {
      await symlink(target, tempLink);
      await rename(tempLink, linkPath);
    } catch (error) {
      try {
        await unlink(tempLink);
      } catch {}
      throw error;
    }
  }
}
