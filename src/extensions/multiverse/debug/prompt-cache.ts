import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Atomic } from '../../../utils/atomic.util';
import { CACHED_PROMPTS_ROOT } from '../constants';

export interface CachedPromptEntry {
  version: 1;
  agent: string;
  updatedAt: number; // epoch ms
  prompt: string;
}

/** Keep readable names while distinguishing names that require sanitization. */
export function cacheKeyForAgent(agent: string): string {
  const lowercase = agent.toLowerCase();
  const sanitized = lowercase.replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '') || 'agent';
  if (sanitized === agent) return sanitized;
  const hash = createHash('sha256').update(agent).digest('hex').slice(0, 8);
  return `${sanitized}-${hash}`;
}

export class PromptCache {
  constructor(private readonly baseDir: string = CACHED_PROMPTS_ROOT) {}

  getPath(agent: string): string {
    return path.resolve(this.baseDir, `${cacheKeyForAgent(agent)}.json`);
  }

  read(agent: string): CachedPromptEntry | null {
    try {
      const entry: unknown = JSON.parse(readFileSync(this.getPath(agent), 'utf8'));
      if (
        typeof entry !== 'object' ||
        entry === null ||
        !('version' in entry) ||
        entry.version !== 1 ||
        !('agent' in entry) ||
        typeof entry.agent !== 'string' ||
        !('updatedAt' in entry) ||
        typeof entry.updatedAt !== 'number' ||
        !Number.isFinite(entry.updatedAt) ||
        !('prompt' in entry) ||
        typeof entry.prompt !== 'string'
      )
        return null;
      return entry as CachedPromptEntry;
    } catch {
      return null;
    }
  }

  write(agent: string, prompt: string, now?: number): CachedPromptEntry {
    const entry: CachedPromptEntry = { version: 1, agent, updatedAt: now ?? Date.now(), prompt };
    mkdirSync(this.baseDir, { recursive: true });
    Atomic.writeSync({ filePath: this.getPath(agent), data: entry });
    return entry;
  }
}

export function formatRelativeAge(updatedAt: number, now = Date.now()): string {
  const diffMs = Math.max(0, now - updatedAt);
  if (diffMs < 60_000) return 'just now';
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  return [days ? `${days}d` : '', hours ? `${hours}h` : '', minutes ? `${minutes}m` : ''].filter(Boolean).join(' ');
}
