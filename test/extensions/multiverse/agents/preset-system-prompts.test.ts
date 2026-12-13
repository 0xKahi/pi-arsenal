import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import * as fs from 'node:fs';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PresetPromptCache, parsePresetPrompt } from '../../../../src/extensions/multiverse/agents/preset-system-prompts.ts';

const file = (section: string, enabled: string, body = 'Body') => `---\nsection: ${section}\nenabled: ${enabled}\n---\n${body}\n`;

describe('parsePresetPrompt', () => {
  test('accepts enabled prompt and trims body', () => {
    expect(parsePresetPrompt(file('orchestrator_role_hint', 'true', '  Hi  '))).toEqual({
      kind: 'enabled',
      section: 'orchestrator_role_hint',
      body: 'Hi',
    });
  });

  test('disabled prompt ignores a blank body', () => {
    expect(parsePresetPrompt(file('hint', 'false', ''))).toEqual({ kind: 'disabled' });
  });

  test.each([
    ['no frontmatter', 'Body'],
    ['missing section', '---\nenabled: true\n---\nBody'],
    ['missing enabled', '---\nsection: hint\n---\nBody'],
    ['extra field', '---\nsection: hint\nenabled: true\nextra: 1\n---\nBody'],
    ['quoted boolean', '---\nsection: hint\nenabled: "true"\n---\nBody'],
    ['uppercase section', file('Hint', 'true')],
    ['leading digit section', file('1hint', 'true')],
    ['blank enabled body', file('hint', 'true', '  \n ')],
    ['malformed yaml', '---\nsection: [\n---\nBody'],
  ])('rejects %s', (_label, source) => {
    expect(() => parsePresetPrompt(source)).toThrow();
  });
});

describe('PresetPromptCache', () => {
  let root: string;
  let project: string;
  let global: string;
  let warnings: string[];
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'arsenal-preset-prompts-'));
    project = path.join(root, 'project');
    global = path.join(root, 'global');
    mkdirSync(project);
    mkdirSync(global);
    warnings = [];
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const load = (presetNames: string[], options: { trusted?: boolean } = {}) =>
    PresetPromptCache.load({
      presetNames,
      projectDirectory: options.trusted === false ? undefined : project,
      globalDirectory: global,
      warn: message => warnings.push(message),
    });

  test('missing directories and case-different or non-Markdown names are silent', () => {
    writeFileSync(path.join(global, 'Smart.md'), file('hint', 'true'));
    writeFileSync(path.join(global, 'smart.txt'), file('hint', 'true'));
    mkdirSync(path.join(global, 'smart.md.d'));
    const cache = PresetPromptCache.load({
      presetNames: ['smart'],
      projectDirectory: path.join(root, 'nope'),
      globalDirectory: global,
      warn: m => warnings.push(m),
    });
    expect(cache.get('smart')).toBeUndefined();
    expect(warnings).toEqual([]);
    expect(PresetPromptCache.load({ presetNames: ['smart'], warn: m => warnings.push(m) }).get('smart')).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  test('matches the exact stem and never builds paths from preset names', () => {
    writeFileSync(path.join(global, 'smart.md'), file('hint', 'true'));
    writeFileSync(path.join(root, 'evil.md'), file('hint', 'true'));
    const cache = load(['smart', '../evil', '../global/smart', 'a/b']);
    expect(cache.get('smart')).toMatchObject({ preset: 'smart', section: 'hint', body: 'Body', filePath: path.join(global, 'smart.md') });
    expect(cache.get('../evil')).toBeUndefined();
    expect(cache.get('../global/smart')).toBeUndefined();
    expect(cache.get('a/b')).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  test('does not read an untrusted project', () => {
    writeFileSync(path.join(project, 'smart.md'), 'not valid');
    writeFileSync(path.join(global, 'smart.md'), file('hint', 'true', 'Global'));
    const cache = load(['smart'], { trusted: false });
    expect(cache.get('smart')?.body).toBe('Global');
    expect(warnings).toEqual([]);
  });

  test('trusted project shadows global when valid, disabled or invalid', () => {
    writeFileSync(path.join(global, 'smart.md'), file('hint', 'true', 'Global'));
    writeFileSync(path.join(project, 'smart.md'), file('hint', 'true', 'Project'));
    expect(load(['smart']).get('smart')?.body).toBe('Project');
    writeFileSync(path.join(project, 'smart.md'), file('hint', 'false', 'Project'));
    expect(load(['smart']).get('smart')).toBeUndefined();
    expect(warnings).toEqual([]);
    writeFileSync(path.join(project, 'smart.md'), 'broken');
    expect(load(['smart']).get('smart')).toBeUndefined();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(path.join(project, 'smart.md'));
  });

  test('a failing file does not affect other presets and warns once', () => {
    writeFileSync(path.join(global, 'bad.md'), 'broken');
    writeFileSync(path.join(global, 'good.md'), file('hint', 'true'));
    const cache = load(['bad', 'good']);
    expect(cache.get('good')).toBeDefined();
    expect(warnings).toHaveLength(1);
  });

  test('unreadable file is isolated and still shadows global', () => {
    if (process.getuid?.() === 0) return;
    writeFileSync(path.join(global, 'a.md'), file('hint', 'true'));
    writeFileSync(path.join(project, 'a.md'), file('hint', 'true', 'Project'));
    writeFileSync(path.join(global, 'b.md'), file('hint', 'true'));
    chmodSync(path.join(project, 'a.md'), 0o000);
    try {
      const cache = load(['a', 'b']);
      expect(cache.get('a')).toBeUndefined();
      expect(cache.get('b')).toBeDefined();
      expect(warnings).toHaveLength(1);
    } finally {
      chmodSync(path.join(project, 'a.md'), 0o600);
    }
  });

  test('lists each source once, skips empty names, and reads only winning files', () => {
    for (const name of ['a', 'b', 'c']) writeFileSync(path.join(global, `${name}.md`), file('hint', 'true', `G${name}`));
    writeFileSync(path.join(project, 'a.md'), file('hint', 'true', 'Pa'));
    const list = spyOn(fs, 'readdirSync');
    const read = spyOn(fs, 'readFileSync');
    try {
      const cache = load(['a', 'b', 'c', '', 'a']);
      expect(list.mock.calls.map(call => call[0])).toEqual([project, global]);
      expect(read.mock.calls.map(call => call[0]).sort()).toEqual([path.join(project, 'a.md'), path.join(global, 'b.md'), path.join(global, 'c.md')].sort());
      expect(cache.get('a')?.body).toBe('Pa');
      expect(cache.get('')).toBeUndefined();
    } finally {
      list.mockRestore();
      read.mockRestore();
    }
  });

  test('does not list or read anything for only empty names or when project wins everything', () => {
    writeFileSync(path.join(project, 'a.md'), file('hint', 'true'));
    writeFileSync(path.join(global, 'a.md'), 'broken');
    const list = spyOn(fs, 'readdirSync');
    const read = spyOn(fs, 'readFileSync');
    try {
      load(['']);
      expect(list).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
      load(['a']);
      expect(list.mock.calls.map(call => call[0])).toEqual([project]);
      expect(read.mock.calls.map(call => call[0])).toEqual([path.join(project, 'a.md')]);
      expect(warnings).toEqual([]);
    } finally {
      list.mockRestore();
      read.mockRestore();
    }
  });

  test('isolates a read error and an unlistable source', () => {
    writeFileSync(path.join(global, 'a.md'), file('hint', 'true'));
    writeFileSync(path.join(global, 'b.md'), file('hint', 'true'));
    const realRead = fs.readFileSync;
    const read = spyOn(fs, 'readFileSync').mockImplementation(((target: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      if (String(target).endsWith('a.md')) throw new Error('EIO');
      return (realRead as (...args: unknown[]) => unknown)(target, ...rest);
    }) as typeof fs.readFileSync);
    try {
      const cache = load(['a', 'b']);
      expect(cache.get('a')).toBeUndefined();
      expect(cache.get('b')).toBeDefined();
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('EIO');
    } finally {
      read.mockRestore();
    }
    warnings = [];
    const bad = PresetPromptCache.load({ presetNames: ['a'], projectDirectory: path.join(project, 'x'), globalDirectory: global, warn: m => warnings.push(m) });
    expect(bad.get('a')).toBeDefined();
    expect(warnings).toEqual([]);
  });

  test('unlistable source (ENOTDIR) warns once and does not affect the other source', () => {
    const notDir = path.join(root, 'file.txt');
    writeFileSync(notDir, 'x');
    writeFileSync(path.join(global, 'a.md'), file('hint', 'true', 'G'));
    writeFileSync(path.join(global, 'b.md'), file('hint', 'true', 'G'));
    const cache = PresetPromptCache.load({ presetNames: ['a', 'b'], projectDirectory: notDir, globalDirectory: global, warn: m => warnings.push(m) });
    expect(cache.get('a')?.body).toBe('G');
    expect(cache.get('b')?.body).toBe('G');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(notDir);
    expect(warnings[0]).toContain('unable to list system prompts');
    expect(warnings[0]).toContain('ENOTDIR');
  });

  test('warnOnce dedupes by file and reason; reload reads fresh content', () => {
    writeFileSync(path.join(global, 'smart.md'), file('hint', 'true', 'One'));
    const cache = load(['smart']);
    expect(cache.warnOnce('f', 'r', 'first')).toBe(true);
    expect(cache.warnOnce('f', 'r', 'again')).toBe(false);
    expect(cache.warnOnce('f', 'other', 'second')).toBe(true);
    expect(warnings).toEqual(['first', 'second']);
    writeFileSync(path.join(global, 'smart.md'), file('hint', 'true', 'Two'));
    expect(cache.get('smart')?.body).toBe('One');
    expect(load(['smart']).get('smart')?.body).toBe('Two');
  });
});
