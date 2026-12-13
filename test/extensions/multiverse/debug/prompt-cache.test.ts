import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cacheKeyForAgent, formatRelativeAge, PromptCache } from '../../../../src/extensions/multiverse/debug/prompt-cache';

let tempDir: string;
let cache: PromptCache;

beforeEach(() => {
  tempDir = mkdtempSync(path.join(tmpdir(), 'prompt-cache-'));
  cache = new PromptCache(tempDir);
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('PromptCache', () => {
  test('round-trips the complete entry and overwrites existing prompts', () => {
    const entry = cache.write('Megamind', 'A prompt\nwith Unicode: ✨', 123456);
    expect(entry).toEqual({ version: 1, agent: 'Megamind', updatedAt: 123456, prompt: 'A prompt\nwith Unicode: ✨' });
    expect(cache.read('Megamind')).toEqual(entry);
    expect(JSON.parse(readFileSync(cache.getPath('Megamind'), 'utf8'))).toEqual(entry);
    const replacement = cache.write('Megamind', 'Replacement', 654321);
    expect(cache.read('Megamind')).toEqual(replacement);
    expect(readdirSync(tempDir)).toEqual([`${cacheKeyForAgent('Megamind')}.json`]);
  });

  test('defaults the timestamp to the current time', () => {
    const before = Date.now();
    const entry = cache.write('agent', 'prompt');
    expect(entry.updatedAt).toBeGreaterThanOrEqual(before);
    expect(entry.updatedAt).toBeLessThanOrEqual(Date.now());
  });

  test('returns null for a missing file', () => {
    expect(cache.read('missing')).toBeNull();
  });

  test('returns null when the cache path cannot be read as a file', () => {
    mkdirSync(cache.getPath('directory'));
    expect(cache.read('directory')).toBeNull();
  });

  const invalidEntries = [
    ['corrupt JSON', '{broken'],
    ['null', 'null'],
    ['array', '[]'],
    ['wrong version', '{"version":2,"agent":"agent","updatedAt":1,"prompt":"text"}'],
    ['missing version', '{"agent":"agent","updatedAt":1,"prompt":"text"}'],
    ['missing agent', '{"version":1,"updatedAt":1,"prompt":"text"}'],
    ['missing timestamp', '{"version":1,"agent":"agent","prompt":"text"}'],
    ['missing prompt', '{"version":1,"agent":"agent","updatedAt":1}'],
    ['wrong agent type', '{"version":1,"agent":5,"updatedAt":1,"prompt":"text"}'],
    ['wrong prompt type', '{"version":1,"agent":"agent","updatedAt":1,"prompt":false}'],
    ['wrong timestamp type', '{"version":1,"agent":"agent","updatedAt":"1","prompt":"text"}'],
    ['infinite timestamp', '{"version":1,"agent":"agent","updatedAt":1e400,"prompt":"text"}'],
    ['negative infinite timestamp', '{"version":1,"agent":"agent","updatedAt":-1e400,"prompt":"text"}'],
    ['null timestamp', '{"version":1,"agent":"agent","updatedAt":null,"prompt":"text"}'],
  ];

  for (const [label, contents] of invalidEntries) {
    test(`recovers from ${label} with a clean overwrite`, () => {
      writeFileSync(cache.getPath('agent'), contents!);
      expect(cache.read('agent')).toBeNull();
      const entry = cache.write('agent', 'recovered', 42);
      expect(cache.read('agent')).toEqual(entry);
    });
  }

  test('creates missing parent directories for atomic writes', () => {
    cache = new PromptCache(path.join(tempDir, 'nested', 'cache'));
    const entry = cache.write('agent', 'prompt', 0);
    expect(cache.read('agent')).toEqual(entry);
    expect(readdirSync(path.dirname(cache.getPath('agent')))).toEqual(['agent.json']);
  });

  test('distinguishes case-sensitive agent names while keeping lowercase names clean', () => {
    expect(cacheKeyForAgent('Megamind')).not.toBe(cacheKeyForAgent('megamind'));
    expect(cacheKeyForAgent('Explorer')).not.toBe(cacheKeyForAgent('explorer'));
    for (const agent of ['explorer', 'fixer', 'visualizer']) {
      expect(path.basename(cache.getPath(agent))).toBe(`${agent}.json`);
    }
    cache.write('Megamind', 'label');
    cache.write('megamind', 'subagent');
    expect(cache.read('Megamind')?.prompt).toBe('label');
    expect(cache.read('megamind')?.prompt).toBe('subagent');
  });

  test('uses safe deterministic filenames without sanitization collisions', () => {
    expect(cacheKeyForAgent('Megamind')).toMatch(/^megamind-[a-f0-9]{8}$/);
    expect(cacheKeyForAgent('agent_2-name')).toBe('agent_2-name');
    expect(cacheKeyForAgent('my/weird agent')).toMatch(/^my-weird-agent-[a-f0-9]{8}$/);
    const names = ['my/weird agent', 'my weird/agent', 'my-weird-agent', '../escape', '..\\escape', '/', '', '---', '✨', '_agent_'];
    const keys = names.map(cacheKeyForAgent);
    expect(new Set(keys).size).toBe(names.length);
    for (const agent of names) {
      const key = cacheKeyForAgent(agent);
      expect(key).toMatch(/^[a-z0-9][a-z0-9_-]*$/);
      expect(cacheKeyForAgent(agent)).toBe(key);
      expect(path.dirname(cache.getPath(agent))).toBe(tempDir);
      expect(path.basename(cache.getPath(agent))).toBe(`${key}.json`);
      cache.write(agent, agent, 123);
      expect(cache.read(agent)?.prompt).toBe(agent);
    }
  });
});

describe('formatRelativeAge', () => {
  const now = 1_000_000_000;
  test('formats sub-minute ages and clamps future timestamps', () => {
    expect(formatRelativeAge(now, now)).toBe('just now');
    expect(formatRelativeAge(now - 59_999, now)).toBe('just now');
    expect(formatRelativeAge(now + 60_000, now)).toBe('just now');
  });

  test('formats minutes, hours, and days, omitting zero units', () => {
    expect(formatRelativeAge(now - 60_000, now)).toBe('1m');
    expect(formatRelativeAge(now - 5 * 60_000, now)).toBe('5m');
    expect(formatRelativeAge(now - (2 * 60 + 15) * 60_000, now)).toBe('2h 15m');
    expect(formatRelativeAge(now - (4 * 1440 + 2 * 60 + 3) * 60_000, now)).toBe('4d 2h 3m');
    expect(formatRelativeAge(now - 60 * 60_000, now)).toBe('1h');
    expect(formatRelativeAge(now - 1440 * 60_000, now)).toBe('1d');
    expect(formatRelativeAge(now - (1440 + 5) * 60_000, now)).toBe('1d 5m');
  });
});
