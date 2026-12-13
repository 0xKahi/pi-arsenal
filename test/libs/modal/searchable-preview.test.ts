import { expect, test } from 'bun:test';
import type { KeybindingsManager, Theme } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import {
  CURRENT_MATCH_SGR,
  expandJsonSpan,
  findMatches,
  highlightLine,
  ModalDialog,
  type ModalTab,
  matchColumns,
  prettifyJson,
  SearchablePreview,
  shiftJsonSpan,
  VimNavigationScheme,
} from '../../../src/libs/modal';

const theme = { fg: (_tone: string, value: string) => value, bold: (value: string) => value } as Theme;
function preview(copy: (text: string) => void = () => {}) {
  return new SearchablePreview(theme, { title: 'Preview', body: () => ['alpha', 'beta', 'ALPHA'], copy, copyText: () => 'raw text' });
}

test('/ captures query keys; Enter releases ownership and n/N wrap matches', () => {
  const layer = preview();
  layer.render(60, 10);
  expect(layer.inputPolicy).toBe('navigation-first');
  layer.handleInput('/');
  expect(layer.inputPolicy).toBe('text-focused');
  layer.handleInput('alpha');
  expect(layer.render(60, 10).join('\n')).toContain('1/2');
  layer.handleInput('\r');
  expect(layer.inputPolicy).toBe('navigation-first');
  layer.handleInput('n');
  expect(layer.render(60, 10).join('\n')).toContain('2/2');
  layer.handleInput('N');
  expect(layer.render(60, 10).join('\n')).toContain('1/2');
  layer.handleInput('N');
  expect(layer.render(60, 10).join('\n')).toContain('2/2');
});

test('y copies raw text, not the query or highlighted rendered text', async () => {
  const copied: string[] = [];
  const layer = preview(text => {
    copied.push(text);
  });
  layer.render(60, 10);
  layer.handleInput('y');
  await Promise.resolve();
  expect(copied).toEqual(['raw text']);
  expect(layer.render(60, 10).join('\n')).toContain('Copied');
  layer.dispose();
});

test('Esc clears active query first; subsequent Esc pops through the real shell', () => {
  const layer = preview();
  const tab: ModalTab = {
    label: 'Test',
    render: () => ['underlying tab'],
    handleInput: () => {},
    handleNavigation: () => {},
    hints: () => [],
    attach: context => context.pushLayer(layer),
  };
  const dialog = new ModalDialog(
    { terminal: { rows: 30 }, requestRender: () => {} } as unknown as TUI,
    theme,
    { matches: () => false } as unknown as KeybindingsManager,
    { tabs: [tab], navigation: new VimNavigationScheme(), cancelValue: undefined, onComplete: () => {} },
  );
  dialog.render(60);
  dialog.handleInput('/');
  dialog.handleInput('alpha');
  expect(dialog.render(60).join('\n')).toContain('1/2');
  dialog.handleInput('\u001b');
  expect(layer.inputPolicy).toBe('navigation-first');
  expect(dialog.render(60).join('\n')).not.toContain('Search:');
  expect(dialog.render(60).join('\n')).toContain('Preview');
  dialog.handleInput('\u001b');
  expect(dialog.render(60).join('\n')).toContain('underlying tab');
});

test('shell hints surround own hints except while editing or showing copy status', async () => {
  const layer = preview();
  layer.setShellHints(
    [['j/k', 'Scroll']],
    [
      ['Tab', 'Switch'],
      ['Esc', 'Back'],
    ],
  );
  const row = layer.render(240, 10).find(line => line.includes('y Copy')) ?? '';
  expect(row).toContain('j/k Scroll · / Search · n/N Next/Previous · y Copy · Tab Switch · Esc Back');
  expect(layer.hints()).not.toContainEqual(['Esc', 'Back']);
  layer.handleInput('/');
  const editing = layer.render(240, 10).join('\n');
  expect(editing).toContain('Enter Confirm · Esc Clear');
  expect(editing).not.toContain('Tab Switch');
  expect(editing).not.toContain('j/k Scroll');
  layer.handleEscape();
  layer.handleInput('y');
  await Promise.resolve();
  const copied = layer.render(240, 10).join('\n');
  expect(copied).toContain('Copied 8 characters');
  expect(copied).not.toContain('Esc Back');
  layer.dispose();
});

test('confirmed-query Esc is not consumed', () => {
  const layer = preview();
  layer.render(60, 10);
  layer.handleInput('/');
  layer.handleInput('alpha');
  layer.handleInput('\r');
  expect(layer.handleEscape()).toBe(false);
});

test('refresh updates backing content, metadata, matches and copy text while ignoring duplicate requests', async () => {
  let finish!: (result: { meta?: string }) => void;
  let text = 'alpha';
  let calls = 0;
  let renders = 0;
  const copied: string[] = [];
  const layer = new SearchablePreview(theme, {
    title: 'Preview', meta: 'old', body: () => text.split('\n'), copyText: () => text,
    copy: value => { copied.push(value); }, requestRender: () => { renders++; },
    onRefresh: () => { calls++; return new Promise<{ meta?: string }>(resolve => { finish = resolve; }); },
  });
  layer.render(100, 12);
  layer.handleInput('/');
  layer.handleInput('alpha');
  layer.handleInput('\r');
  layer.handleInput('r');
  layer.handleInput('r');
  expect(calls).toBe(1);
  expect(layer.render(100, 12).join('\n')).toContain('Refreshing...');
  text = 'alpha\nalpha\nnew content';
  finish({ meta: 'new meta' });
  await Promise.resolve();
  const output = layer.render(100, 12).join('\n');
  expect(output).toContain('new meta');
  expect(output).toContain('new content');
  expect(output).toContain('1/2');
  expect(output).not.toContain('Refreshing...');
  expect(renders).toBe(2);
  layer.handleInput('y');
  await Promise.resolve();
  expect(copied).toEqual([text]);
  layer.dispose();
});

test('public refresh invokes the callback directly even while editing a query', async () => {
  let calls = 0;
  const layer = new SearchablePreview(theme, {
    title: 'Preview', body: () => ['body'], copy: () => {}, copyText: () => '',
    onRefresh: () => { calls++; },
  });
  layer.handleInput('/');
  layer.refresh();
  expect(calls).toBe(1);
  await Promise.resolve();
  expect(layer.inputPolicy).toBe('text-focused');
  layer.dispose();
});

for (const outcome of ['undefined', 'empty', 'reject'] as const) {
  test(`refresh restores live metadata after an override when result is ${outcome}`, async () => {
    let age = 'just now';
    let calls = 0;
    const layer = new SearchablePreview(theme, {
      title: 'Preview', meta: () => `updatedAt: ${age}`,
      body: () => ['cached body'], copy: () => {}, copyText: () => '',
      onRefresh: async () => {
        if (++calls === 1) return { meta: 'old override' };
        if (outcome === 'reject') throw new Error('offline');
        return outcome === 'empty' ? {} : undefined;
      },
    });
    layer.refresh();
    await Promise.resolve();
    expect(layer.render(100, 10)[0]).toContain('old override');
    layer.refresh();
    await Promise.resolve();
    expect(layer.render(100, 10)[0]).toContain('updatedAt: just now');
    age = '5m';
    expect(layer.render(100, 10)[0]).toContain('updatedAt: 5m');
    expect(layer.render(100, 10).join('\n')).toContain('cached body');
    layer.dispose();
  });
}

test('refresh hint is opt-in and r remains query text while editing', () => {
  let calls = 0;
  const layer = new SearchablePreview(theme, {
    title: 'Preview', body: () => ['r'], copy: () => {}, copyText: () => 'r',
    onRefresh: () => { calls++; },
  });
  expect(preview().hints()).not.toContainEqual(['r', 'Refresh']);
  expect(layer.hints()).toContainEqual(['r', 'Refresh']);
  layer.render(100, 10);
  layer.handleInput('/');
  layer.handleInput('r');
  layer.handleInput('\r');
  expect(calls).toBe(0);
  expect(layer.render(100, 10).join('\n')).toContain('Search: r · 1/1');
});

test('refresh completion after disposal cannot render or mutate metadata', async () => {
  let finish!: (value: { meta?: string }) => void;
  let renders = 0;
  const layer = new SearchablePreview(theme, {
    title: 'Preview', meta: 'original', body: () => ['body'], copy: () => {}, copyText: () => '',
    requestRender: () => { renders++; }, onRefresh: () => new Promise<{ meta?: string }>(resolve => { finish = resolve; }),
  });
  layer.render(100, 10);
  layer.handleInput('r');
  const before = layer.render(100, 10);
  layer.dispose();
  finish({ meta: 'stale' });
  await Promise.resolve();
  expect(renders).toBe(1);
  expect(layer.render(100, 10)).toEqual(before);
});

test('refresh supports void metadata and recovers from throwing or rejected callbacks', async () => {
  let calls = 0;
  let text = 'old';
  const layer = new SearchablePreview(theme, {
    title: 'Preview', meta: () => text, body: () => [text], copy: () => {}, copyText: () => text,
    onRefresh: (): Promise<never> | undefined => {
      calls++;
      if (calls === 1) throw new Error('sync failure');
      if (calls === 2) return Promise.reject(new Error('async failure'));
      text = 'updated';
    },
  });
  for (let index = 0; index < 3; index++) {
    layer.handleInput('r');
    await Promise.resolve();
    expect(layer.render(100, 10).join('\n')).not.toContain('Refreshing...');
  }
  expect(calls).toBe(3);
  expect(layer.render(100, 10).join('\n')).toContain('updated');
});

test('search/highlight/JSON helpers retain upstream pure behavior', () => {
  expect(findMatches('a.b A.B', 'a.b')).toEqual([
    { start: 0, end: 3 },
    { start: 4, end: 7 },
  ]);
  expect(findMatches('x', ' ')).toEqual([]);
  expect(matchColumns('界a', { start: 1, end: 2 })).toEqual({ start: 2, end: 3 });
  expect(highlightLine('abc', [{ start: 0, end: 1, current: true }])).toContain(CURRENT_MATCH_SGR);
  expect(highlightLine('界', [{ start: 1, end: 2 }])).toBe('界');
  expect(prettifyJson('{"a":1}')).toBe('{\n  "a": 1\n}');
  expect(expandJsonSpan('x{"a":1}', { start: 1, end: 8 })).toBe('x{\n  "a": 1\n}');
  expect(expandJsonSpan('broken', { start: 0, end: 6 })).toBe('broken');
  expect(shiftJsonSpan({ start: 3, end: 7 }, 2)).toEqual({ start: 1, end: 5 });
});
