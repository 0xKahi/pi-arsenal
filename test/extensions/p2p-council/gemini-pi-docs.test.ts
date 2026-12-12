import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ensureGeminiPiDocs, getGeminiPiDocsPath, renderGeminiPiDocs } from '../../../src/extensions/p2p-council/gemini-pi-docs.ts';

let homeDir: string;
let path: string;
beforeEach(() => {
  homeDir = mkdtempSync(join(tmpdir(), 'gemini-pi-docs-'));
  path = getGeminiPiDocsPath(homeDir);
});
afterEach(() => rmSync(homeDir, { recursive: true, force: true }));

function seed() {
  mkdirSync(dirname(path), { recursive: true });
}

function expectClean() {
  expect(readdirSync(dirname(path)).filter(name => name !== 'SKILL.md' && name !== 'other.md')).toEqual([]);
}

describe('Gemini persistent Pi docs installer (isolated homes)', () => {
  test('renders deterministic UTF-8 on-demand skill guidance and creates private paths', async () => {
    const docs = '# Pi documentation\nRead only when relevant: /π/README.md';
    expect(path).toBe(join(homeDir, '.gemini/config/skills/pi-docs/SKILL.md'));
    expect(renderGeminiPiDocs(docs)).toBe(
      `---\nname: pi-docs\ndescription: Use when the user asks about the Pi coding agent, its SDK, extensions, themes, skills, or TUI.\n---\n\n${docs}\n`,
    );
    expect(await ensureGeminiPiDocs({ docs, homeDir })).toEqual({ path, updated: true });
    expect(readFileSync(path, 'utf8')).toBe(renderGeminiPiDocs(docs));
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(existsSync(join(homeDir, '.gemini/config/rules'))).toBe(false);
    for (const directory of [join(homeDir, '.gemini'), join(homeDir, '.gemini/config'), join(homeDir, '.gemini/config/skills'), dirname(path)]) {
      expect(statSync(directory).mode & 0o777).toBe(0o700);
    }
    expectClean();
  });

  test('leaves an existing legacy rule untouched when installing the skill', async () => {
    const legacyPath = join(homeDir, '.gemini/config/rules/PI_DOCS.md');
    mkdirSync(dirname(legacyPath), { recursive: true });
    writeFileSync(legacyPath, 'legacy rule content');
    expect(await ensureGeminiPiDocs({ docs: 'on-demand docs', homeDir })).toEqual({ path, updated: true });
    expect(readFileSync(legacyPath, 'utf8')).toBe('legacy rule content');
    expect(readFileSync(path, 'utf8')).toBe(renderGeminiPiDocs('on-demand docs'));
    expectClean();
  });

  test('skips identical bytes without changing inode or mtime and atomically replaces changes', async () => {
    await ensureGeminiPiDocs({ docs: 'old', homeDir });
    writeFileSync(join(dirname(path), 'other.md'), 'unrelated');
    utimesSync(path, 1, 1);
    const before = statSync(path);
    expect(await ensureGeminiPiDocs({ docs: 'old', homeDir })).toEqual({ path, updated: false });
    expect(statSync(path).ino).toBe(before.ino);
    expect(statSync(path).mtimeMs).toBe(before.mtimeMs);
    expect(await ensureGeminiPiDocs({ docs: 'new installation paths', homeDir })).toEqual({ path, updated: true });
    expect(statSync(path).ino).not.toBe(before.ino);
    expect(readFileSync(path, 'utf8')).toBe(renderGeminiPiDocs('new installation paths'));
    expect(readFileSync(join(dirname(path), 'other.md'), 'utf8')).toBe('unrelated');
    expectClean();
  });

  test.each(['missing', 'stale'] as const)('independent concurrent processes install exactly once with a %s lock', async state => {
    if (state === 'stale') {
      seed();
      const child = Bun.spawn([process.execPath, '--eval', ''], { stdout: 'ignore', stderr: 'ignore' });
      await child.exited;
      writeFileSync(`${path}.lock`, JSON.stringify({ pid: child.pid, token: 'dead' }));
    }
    const modulePath = new URL('../../../src/extensions/p2p-council/gemini-pi-docs.ts', import.meta.url).href;
    const script = `import { ensureGeminiPiDocs } from ${JSON.stringify(modulePath)}; console.log(JSON.stringify(await ensureGeminiPiDocs({ homeDir: ${JSON.stringify(homeDir)}, docs: 'same guidance' })));`;
    const processes = Array.from({ length: 6 }, () =>
      Bun.spawn([process.execPath, '--eval', script], {
        env: { ...process.env, HOME: homeDir },
        stdout: 'pipe',
        stderr: 'pipe',
      }),
    );
    const results = await Promise.all(
      processes.map(async child => {
        const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
        expect(stderr).toBe('');
        expect(code).toBe(0);
        return JSON.parse(stdout) as { updated: boolean };
      }),
    );
    expect(results.filter(result => result.updated)).toHaveLength(1);
    expect(readFileSync(path, 'utf8')).toBe(renderGeminiPiDocs('same guidance'));
    expectClean();
  });

  test.each(['symlink', 'directory', 'dangling symlink'] as const)('rejects an unsafe %s skill and releases the lock', async kind => {
    seed();
    const victim = join(homeDir, 'victim');
    if (kind === 'directory') mkdirSync(path);
    else {
      if (kind === 'symlink') writeFileSync(victim, 'keep me');
      symlinkSync(victim, path);
    }
    await expect(ensureGeminiPiDocs({ docs: 'new', homeDir })).rejects.toThrow('Unsafe skill target');
    if (kind === 'symlink') expect(readFileSync(victim, 'utf8')).toBe('keep me');
    if (kind === 'dangling symlink') expect(existsSync(victim)).toBe(false);
    expectClean();
  });

  test.each([
    '.gemini',
    '.gemini/config',
    '.gemini/config/skills',
    '.gemini/config/skills/pi-docs',
  ])('rejects redirected parent directory %s without writing through it', async directory => {
    const elsewhere = join(homeDir, 'elsewhere');
    mkdirSync(elsewhere);
    const redirected = join(homeDir, directory);
    mkdirSync(dirname(redirected), { recursive: true });
    symlinkSync(elsewhere, redirected);
    await expect(ensureGeminiPiDocs({ docs: 'new', homeDir })).rejects.toThrow('Unsafe directory');
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  test('recovers a dead owner and an abandoned empty lock', async () => {
    seed();
    // Obtain a PID known to have exited, instead of guessing an unused PID.
    const child = Bun.spawn([process.execPath, '--eval', ''], { stdout: 'ignore', stderr: 'ignore' });
    await child.exited;
    writeFileSync(`${path}.lock`, JSON.stringify({ pid: child.pid, token: 'dead' }));
    expect((await ensureGeminiPiDocs({ docs: 'first', homeDir })).updated).toBe(true);
    writeFileSync(`${path}.lock`, '');
    utimesSync(`${path}.lock`, 1, 1);
    expect((await ensureGeminiPiDocs({ docs: 'second', homeDir })).updated).toBe(true);
    expectClean();
  });

  test.each([
    ['null', null],
    ['string pid', { pid: 'not-a-pid' }],
    ['object pid', { pid: {} }],
    ['negative pid', { pid: -1 }],
    ['fractional pid', { pid: 1.5 }],
  ] as const)('recovers stale %s lock JSON', async (_label, owner) => {
    seed();
    writeFileSync(`${path}.lock`, JSON.stringify(owner));
    utimesSync(`${path}.lock`, 1, 1);
    expect(await ensureGeminiPiDocs({ docs: 'recovered', homeDir, lockTimeoutMs: 200 })).toEqual({ path, updated: true });
    expect(readFileSync(path, 'utf8')).toBe(renderGeminiPiDocs('recovered'));
    expectClean();
  });

  test.each(['{', 'null', JSON.stringify({ pid: 'not-a-pid' })])('preserves a fresh malformed lock: %s', async owner => {
    await ensureGeminiPiDocs({ docs: 'previous', homeDir });
    writeFileSync(`${path}.lock`, owner);
    await expect(ensureGeminiPiDocs({ docs: 'new', homeDir, lockTimeoutMs: 40 })).rejects.toThrow('Timed out waiting');
    expect(readFileSync(`${path}.lock`, 'utf8')).toBe(owner);
    expect(readFileSync(path, 'utf8')).toBe(renderGeminiPiDocs('previous'));
    rmSync(`${path}.lock`);
    expectClean();
  });

  test('recovers a dead lock with an abandoned empty recovery directory', async () => {
    seed();
    const child = Bun.spawn([process.execPath, '--eval', ''], { stdout: 'ignore', stderr: 'ignore' });
    await child.exited;
    writeFileSync(`${path}.lock`, JSON.stringify({ pid: child.pid, token: 'dead' }));
    mkdirSync(`${path}.lock.recovery`);
    utimesSync(`${path}.lock.recovery`, 1, 1);
    expect(await ensureGeminiPiDocs({ docs: 'recovered', homeDir, lockTimeoutMs: 200 })).toEqual({ path, updated: true });
    expect(readFileSync(path, 'utf8')).toBe(renderGeminiPiDocs('recovered'));
    expectClean();
  });

  test.each(['symlink', 'file', 'nonempty directory'] as const)('preserves an unsafe recovery %s and the dead lock', async kind => {
    seed();
    const child = Bun.spawn([process.execPath, '--eval', ''], { stdout: 'ignore', stderr: 'ignore' });
    await child.exited;
    const owner = JSON.stringify({ pid: child.pid, token: 'dead' });
    writeFileSync(`${path}.lock`, owner);
    const recovery = `${path}.lock.recovery`;
    const victim = join(homeDir, 'victim');
    mkdirSync(victim);
    writeFileSync(join(victim, 'keep'), 'untouched');
    if (kind === 'symlink') symlinkSync(victim, recovery);
    else if (kind === 'file') writeFileSync(recovery, 'untouched');
    else {
      mkdirSync(recovery);
      writeFileSync(join(recovery, 'keep'), 'untouched');
    }
    // Age the target, not a symlink's referent.
    if (kind !== 'symlink') utimesSync(recovery, 1, 1);
    await expect(ensureGeminiPiDocs({ docs: 'new', homeDir, lockTimeoutMs: 40 })).rejects.toThrow();
    expect(readFileSync(`${path}.lock`, 'utf8')).toBe(owner);
    expect(readFileSync(join(victim, 'keep'), 'utf8')).toBe('untouched');
    if (kind === 'symlink') expect(statSync(recovery).ino).toBe(statSync(victim).ino);
    else if (kind === 'file') expect(readFileSync(recovery, 'utf8')).toBe('untouched');
    else expect(readFileSync(join(recovery, 'keep'), 'utf8')).toBe('untouched');
    expect(existsSync(path)).toBe(false);
  });

  test('cleans the empty recovery gate when owner marker creation fails', async () => {
    seed();
    const owner = 'null';
    writeFileSync(`${path}.lock`, owner);
    utimesSync(`${path}.lock`, 1, 1);
    const modulePath = new URL('../../../src/extensions/p2p-council/gemini-pi-docs.ts', import.meta.url).href;
    const script = `
      import { mock } from 'bun:test';
      import * as fs from 'node:fs/promises';
      const real = { ...fs };
      let injected = 0;
      mock.module('node:fs/promises', () => ({ ...real, open: async (target, ...args) => {
        if (target.startsWith(${JSON.stringify(`${path}.lock.recovery/owner-`)})) {
          injected++;
          throw Object.assign(new Error('injected recovery marker creation failure'), { code: 'EACCES' });
        }
        return real.open(target, ...args);
      }}));
      const { ensureGeminiPiDocs } = await import(${JSON.stringify(modulePath)});
      let message;
      try { await ensureGeminiPiDocs({ homeDir: ${JSON.stringify(homeDir)}, docs: 'new', lockTimeoutMs: 200 }); }
      catch (error) { message = error.message; }
      console.log(JSON.stringify({ message, injected }));
    `;
    const child = Bun.spawn([process.execPath, '--eval', script], {
      env: { ...process.env, HOME: homeDir },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    expect(stderr).toBe('');
    expect(code).toBe(0);
    const result = JSON.parse(stdout) as { message: string; injected: number };
    expect(result.injected).toBe(1);
    expect(result.message).toContain('injected recovery marker creation failure');
    expect(existsSync(`${path}.lock.recovery`)).toBe(false);
    expect(readFileSync(`${path}.lock`, 'utf8')).toBe(owner);
    expect(existsSync(path)).toBe(false);
    expect(await ensureGeminiPiDocs({ docs: 'retry', homeDir, lockTimeoutMs: 200 })).toEqual({ path, updated: true });
    expectClean();
  });

  test('opens an existing skill with O_NONBLOCK and O_NOFOLLOW', async () => {
    await ensureGeminiPiDocs({ docs: 'existing', homeDir });
    const modulePath = new URL('../../../src/extensions/p2p-council/gemini-pi-docs.ts', import.meta.url).href;
    // Observe flags without swapping in a FIFO, which could hang a regressed implementation.
    const script = `
      import { mock } from 'bun:test';
      import { constants } from 'node:fs';
      import * as fs from 'node:fs/promises';
      const real = { ...fs };
      const flags = [];
      mock.module('node:fs/promises', () => ({ ...real, open: async (target, mode, ...args) => {
        if (target === ${JSON.stringify(path)}) flags.push(mode);
        return real.open(target, mode, ...args);
      }}));
      const { ensureGeminiPiDocs } = await import(${JSON.stringify(modulePath)});
      const result = await ensureGeminiPiDocs({ homeDir: ${JSON.stringify(homeDir)}, docs: 'existing' });
      console.log(JSON.stringify({ result, flags, nonblock: constants.O_NONBLOCK, nofollow: constants.O_NOFOLLOW }));
    `;
    const child = Bun.spawn([process.execPath, '--eval', script], {
      env: { ...process.env, HOME: homeDir },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    expect(stderr).toBe('');
    expect(code).toBe(0);
    const result = JSON.parse(stdout) as { result: { path: string; updated: boolean }; flags: number[]; nonblock: number; nofollow: number };
    expect(result.result).toEqual({ path, updated: false });
    expect(result.flags).toHaveLength(1);
    const [flags = 0] = result.flags;
    expect(flags & result.nonblock).toBe(result.nonblock);
    expect(flags & result.nofollow).toBe(result.nofollow);
    expect(readFileSync(path, 'utf8')).toBe(renderGeminiPiDocs('existing'));
    expectClean();
  });

  test('preserves the primary error and releases the lock when temporary cleanup fails', async () => {
    seed();
    mkdirSync(path);
    const modulePath = new URL('../../../src/extensions/p2p-council/gemini-pi-docs.ts', import.meta.url).href;
    // Keep module mocks in a separate process so other tests retain real filesystem APIs.
    const script = `
      import { mock } from 'bun:test';
      import * as fs from 'node:fs/promises';
      import { existsSync } from 'node:fs';
      const real = { ...fs };
      const attempts = [];
      mock.module('node:fs/promises', () => ({ ...real, rm: async (target, options) => {
        attempts.push(target);
        if (target.startsWith(${JSON.stringify(`${path}.tmp.`)})) throw new Error('injected temporary cleanup failure');
        return real.rm(target, options);
      }}));
      const { ensureGeminiPiDocs } = await import(${JSON.stringify(modulePath)});
      let message;
      try { await ensureGeminiPiDocs({ homeDir: ${JSON.stringify(homeDir)}, docs: 'new' }); }
      catch (error) { message = error.message; }
      console.log(JSON.stringify({ message, attempts, locked: existsSync(${JSON.stringify(`${path}.lock`)}) }));
    `;
    const child = Bun.spawn([process.execPath, '--eval', script], {
      env: { ...process.env, HOME: homeDir },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    expect(stderr).toBe('');
    expect(code).toBe(0);
    const result = JSON.parse(stdout) as { message: string; attempts: string[]; locked: boolean };
    expect(result.message).toContain('Unsafe skill target');
    expect(result.attempts.some(target => target.startsWith(`${path}.tmp.`))).toBe(true);
    expect(result.attempts).toContain(`${path}.lock`);
    expect(result.locked).toBe(false);
    expectClean();
  });

  test('bounds waiting for a live owner, preserving its lock and previous skill', async () => {
    await ensureGeminiPiDocs({ docs: 'previous', homeDir });
    const owner = JSON.stringify({ pid: process.pid, token: 'other owner' });
    writeFileSync(`${path}.lock`, owner);
    utimesSync(`${path}.lock`, 1, 1);
    await expect(ensureGeminiPiDocs({ docs: 'new', homeDir, lockTimeoutMs: 40 })).rejects.toThrow('Timed out waiting');
    expect(readFileSync(`${path}.lock`, 'utf8')).toBe(owner);
    expect(readFileSync(path, 'utf8')).toBe(renderGeminiPiDocs('previous'));
    rmSync(`${path}.lock`);
    expectClean();
  });

  test('rejects unsafe lock targets without touching the skill', async () => {
    seed();
    const victim = join(homeDir, 'victim');
    writeFileSync(victim, 'keep');
    symlinkSync(victim, `${path}.lock`);
    await expect(ensureGeminiPiDocs({ docs: 'new', homeDir })).rejects.toThrow('Unsafe lock');
    expect(readFileSync(victim, 'utf8')).toBe('keep');
    expect(existsSync(path)).toBe(false);
  });
});
