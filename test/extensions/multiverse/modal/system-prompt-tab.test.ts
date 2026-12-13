import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import { PromptCache } from '../../../../src/extensions/multiverse/debug/prompt-cache';
import { SystemPromptTab, type SystemPromptTabOptions } from '../../../../src/extensions/multiverse/modal/system-prompt-tab';
import { type ModalLayer, SearchablePreview } from '../../../../src/libs/modal';

const theme = { fg: (_tone: string, text: string) => text, bold: (text: string) => text } as Theme;
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe('SystemPromptTab', () => {
  let directory: string;
  let cache: PromptCache;
  let clock: number;
  let layers: ModalLayer[];

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'system-prompt-tab-'));
    cache = new PromptCache(directory);
    clock = 1_000_000;
    layers = [];
  });

  afterEach(() => {
    for (const layer of layers) layer.dispose?.();
    rmSync(directory, { recursive: true, force: true });
  });

  function setup(overrides: Partial<SystemPromptTabOptions> = {}) {
    const resolvePrompt = mock(async (agent: string) => `fresh prompt for ${agent}`);
    const copy = mock((_text: string) => {});
    const requestRender = mock(() => {});
    const tab = new SystemPromptTab(theme, {
      agents: ['Megamind', 'fixer', 'explorer'],
      cache,
      resolvePrompt,
      copy,
      requestRender,
      now: () => clock,
      ...overrides,
    });
    tab.attach({ pushLayer: layer => { layers.push(layer); }, popLayer: () => {} });
    const open = () => {
      tab.handleNavigation('confirm');
      const preview = layers.at(-1);
      if (!(preview instanceof SearchablePreview)) throw new Error('Expected SearchablePreview');
      return preview;
    };
    return { tab, open, resolvePrompt, copy, requestRender };
  }

  it('lists Megamind and enabled subagents in supplied order and filters them', () => {
    const { tab } = setup();
    expect(tab.label).toBe('System Prompt');
    expect(tab.render(80, undefined)).toEqual(['→ Megamind', '  fixer', '  explorer']);
    tab.applyFilter('fixer');
    expect(tab.render(80, undefined)).toEqual(['→ fixer']);
    tab.applyFilter('not-an-agent');
    expect(tab.render(80, undefined).join('\n')).toContain('No matching items');
    tab.applyFilter('');
    expect(tab.render(80, undefined)).toHaveLength(3);
  });

  it('supports step, page, first and last navigation through ListNavigator', () => {
    const { tab } = setup({ agents: ['Megamind', 'one', 'two', 'three', 'four'] });
    tab.render(80, 3);
    const selected = () => tab.render(80, 3).find(line => line.startsWith('→ '));
    tab.handleNavigation('step-forward');
    expect(selected()).toBe('→ one');
    tab.handleNavigation('step-back');
    expect(selected()).toBe('→ Megamind');
    tab.handleNavigation('page-forward');
    expect(selected()).toBe('→ two');
    tab.handleNavigation('page-back');
    expect(selected()).toBe('→ Megamind');
    tab.handleNavigation('last');
    expect(selected()).toBe('→ four');
    tab.handleNavigation('first');
    expect(selected()).toBe('→ Megamind');
  });

  it('opens cached prompts immediately with relative age without resolving', () => {
    cache.write('fixer', 'cached fixer prompt', clock - 65 * 60_000);
    const { tab, open, resolvePrompt } = setup();
    tab.handleNavigation('step-forward');
    const preview = open();
    const rendered = preview.render(100, 16).join('\n');
    expect(rendered).toContain('System Prompt · fixer');
    expect(rendered).toContain('cached fixer prompt');
    expect(rendered).toContain('updatedAt: 1h 5m');
    expect(resolvePrompt).not.toHaveBeenCalled();
  });

  it('opens immediately on cache miss, resolves and persists the fresh prompt', async () => {
    let finish!: (prompt: string) => void;
    const resolvePrompt = mock(() => new Promise<string>(resolve => { finish = resolve; }));
    const { open, requestRender } = setup({ resolvePrompt });
    const preview = open();
    expect(preview.render(100, 16).join('\n')).toContain('Refreshing...');
    expect(resolvePrompt).toHaveBeenCalledWith('Megamind');
    expect(cache.read('Megamind')).toBeNull();
    finish('resolved Megamind prompt');
    await flush();
    expect(cache.read('Megamind')).toEqual({ version: 1, agent: 'Megamind', prompt: 'resolved Megamind prompt', updatedAt: clock });
    const rendered = preview.render(100, 16).join('\n');
    expect(rendered).toContain('resolved Megamind prompt');
    expect(rendered).toContain('updatedAt: just now');
    expect(rendered).not.toContain('Refreshing...');
    expect(requestRender.mock.calls.length).toBeGreaterThanOrEqual(2);
    clock += 5 * 60_000;
    expect(preview.render(100, 16)[0]).toContain('updatedAt: 5m');
  });

  it('regenerates and overwrites corrupt cache files', async () => {
    writeFileSync(cache.getPath('Megamind'), '{broken json');
    const { open, resolvePrompt } = setup();
    const preview = open();
    await flush();
    expect(resolvePrompt).toHaveBeenCalledTimes(1);
    expect(JSON.parse(readFileSync(cache.getPath('Megamind'), 'utf8'))).toEqual({
      version: 1, agent: 'Megamind', prompt: 'fresh prompt for Megamind', updatedAt: clock,
    });
    const rendered = preview.render(100, 16).join('\n');
    expect(rendered).toContain('fresh prompt for Megamind');
    expect(rendered).toContain('updatedAt: just now');
  });

  it('wraps long lines, preserves blank lines, and copies the raw unwrapped prompt with y', async () => {
    const prompt = `${'x'.repeat(75)}\n\nlast line`;
    cache.write('Megamind', prompt, clock);
    const { open, copy } = setup();
    const preview = open();
    const lines = preview.render(30, 16);
    expect(lines.slice(2, 7)).toEqual(['x'.repeat(30), 'x'.repeat(30), 'x'.repeat(15), '', 'last line']);
    expect(lines.every(line => visibleWidth(line) <= 30)).toBe(true);
    preview.handleInput('y');
    await flush();
    expect(copy).toHaveBeenCalledWith(prompt);
  });

  it('refreshes with r, overwriting the cache prompt and timestamp and updating content', async () => {
    cache.write('Megamind', 'old prompt', clock - 120_000);
    const { open, resolvePrompt, copy } = setup();
    const preview = open();
    expect(preview.render(100, 16).join('\n')).toContain('updatedAt: 2m');
    clock += 60_000;
    preview.handleInput('r');
    await flush();
    expect(resolvePrompt).toHaveBeenCalledWith('Megamind');
    expect(cache.read('Megamind')?.prompt).toBe('fresh prompt for Megamind');
    expect(cache.read('Megamind')?.updatedAt).toBe(clock);
    const rendered = preview.render(100, 16).join('\n');
    expect(rendered).toContain('fresh prompt for Megamind');
    expect(rendered).not.toContain('old prompt');
    expect(rendered).toContain('updatedAt: just now');
    preview.handleInput('y');
    await flush();
    expect(copy).toHaveBeenCalledWith('fresh prompt for Megamind');
    clock += 5 * 60_000;
    expect(preview.render(100, 16)[0]).toContain('updatedAt: 5m');
  });

  it('shows resolution errors cleanly and allows retrying with r', async () => {
    const resolvePrompt = mock(async (): Promise<string> => { throw new Error('Resolver unavailable'); });
    const { open } = setup({ resolvePrompt });
    const preview = open();
    await flush();
    expect(preview.render(120, 16).join('\n')).toContain('Unable to load system prompt: Resolver unavailable');
    expect(cache.read('Megamind')).toBeNull();
    resolvePrompt.mockImplementation(async () => 'recovered');
    preview.handleInput('r');
    await flush();
    const rendered = preview.render(120, 16).join('\n');
    expect(rendered).toContain('recovered');
    expect(rendered).toContain('updatedAt: just now');
    expect(rendered).not.toContain('Resolver unavailable');
  });

  it('preserves cached content and surfaces the error header when refresh fails, then recovers on retry', async () => {
    cache.write('Megamind', 'still useful', clock);
    const resolvePrompt = mock(async (): Promise<string> => {
      throw new Error('offline');
    });
    const { open } = setup({ resolvePrompt });
    const preview = open();
    preview.handleInput('r');
    await flush();
    const failedRender = preview.render(120, 16).join('\n');
    expect(failedRender).toContain('still useful');
    expect(failedRender).toContain('Unable to load system prompt: offline');
    expect(cache.read('Megamind')?.prompt).toBe('still useful');

    resolvePrompt.mockImplementation(async () => 'back online');
    preview.handleInput('r');
    await flush();
    const recoveredRender = preview.render(120, 16).join('\n');
    expect(recoveredRender).toContain('back online');
    expect(recoveredRender).toContain('updatedAt: just now');
    expect(recoveredRender).not.toContain('offline');
    clock += 5 * 60_000;
    expect(preview.render(120, 16)[0]).toContain('updatedAt: 5m');
  });

  it('ignores pending resolution after the preview is disposed', async () => {
    let finish!: (prompt: string) => void;
    const { open, requestRender } = setup({ resolvePrompt: () => new Promise(resolve => { finish = resolve; }) });
    const preview = open();
    preview.dispose();
    const renders = requestRender.mock.calls.length;
    finish('too late');
    await flush();
    expect(cache.read('Megamind')).toBeNull();
    expect(requestRender).toHaveBeenCalledTimes(renders);
  });

  it('handles an empty agent list without opening a preview', () => {
    const { tab, resolvePrompt } = setup({ agents: [] });
    tab.handleNavigation('confirm');
    expect(layers).toHaveLength(0);
    expect(resolvePrompt).not.toHaveBeenCalled();
    expect(tab.hints()).toEqual([]);
  });
});
