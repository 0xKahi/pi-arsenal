import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { KeybindingsManager } from '@earendil-works/pi-coding-agent';
import { CURSOR_MARKER } from '@earendil-works/pi-tui';
import { AskNavigationScheme } from '../../../src/extensions/ask-user/ui/ask-navigation';
import { EditorLayer } from '../../../src/extensions/ask-user/ui/editor-layer';
import { createModalVim, type ModalVim } from '../../../src/libs/mini-vim';
import { ModalDialog, type ModalTab } from '../../../src/libs/modal';
import { createFakeVimTui, mouse, miniVimTestTheme as theme, withIsolatedVimConfig } from '../../libs/mini-vim-test-support';

let isolated: ReturnType<typeof withIsolatedVimConfig>;
let vim: ModalVim;

beforeEach(() => {
  isolated = withIsolatedVimConfig();
});

afterEach(() => {
  vim?.disposeAll();
  isolated.restore();
});

function makeLayer(initialText = '', heading = ['What should we use?']) {
  const { tui, writes } = createFakeVimTui();
  vim = createModalVim({ tui, theme, cwd: isolated.cwd });
  const events: [string, string | number][] = [];
  const layer = new EditorLayer({
    tui,
    theme,
    vim,
    title: 'Edit answer',
    header: () => heading,
    initialText,
    onSubmit: text => events.push(['submit', text]),
    onDraft: text => events.push(['draft', text]),
    onTabMove: delta => events.push(['move', delta]),
  });
  return { layer, events, tui, writes };
}

test('opens in insert mode and the first Esc changes the label and hint without closing', () => {
  const { layer, events, tui } = makeLayer('draft');
  const requestRender = spyOn(tui, 'requestRender');
  expect(layer.render(100).join('\n')).toContain('INSERT');
  expect(layer.hints()).toContainEqual(['Esc', 'Normal']);
  expect(layer.handleEscape()).toBe(true);
  expect(requestRender).toHaveBeenCalled();
  expect(layer.render(100).join('\n')).toContain('NORMAL');
  expect(layer.hints()).toContainEqual(['Esc', 'Back']);
  expect(layer.handleEscape()).toBe(false);
  expect(layer.getText()).toBe('draft');
  expect(events).toEqual([]);
});

test('newline keys do not move or submit; Enter in insert mode saves untrimmed text', () => {
  const { layer, events } = makeLayer('  first');
  layer.handleInput('\n');
  layer.handleInput('second');
  layer.handleInput('\x1b[13;2u');
  layer.handleInput('third ');
  expect(layer.getText()).toBe('  first\nsecond\nthird ');
  expect(events).toEqual([]);
  layer.handleInput('\r');
  layer.dispose();
  expect(events).toEqual([['submit', '  first\nsecond\nthird ']]);
});

test('Enter in normal mode saves untrimmed text and disposes without saving a draft', () => {
  const { layer, events, writes } = makeLayer('  answer  ');
  layer.focused = true;
  expect(layer.handleEscape()).toBe(true);
  layer.handleInput('\r');
  expect(writes).toEqual(['\x1b[6 q', '\x1b[2 q', '\x1b[0 q']);
  layer.dispose();
  expect(events).toEqual([['submit', '  answer  ']]);
  expect(writes.filter(write => write === '\x1b[0 q')).toHaveLength(1);
});

test('Ctrl+K still kills to the end of the editor line', () => {
  const { layer } = makeLayer('abc');
  layer.handleInput('\x1b[D');
  layer.handleInput('\x0b');
  expect(layer.getText()).toBe('ab');
});

test.each(['insert', 'normal'])('Tab and Shift+Tab save draft before moving in %s mode', mode => {
  const { layer, events } = makeLayer('typed');
  if (mode === 'normal') expect(layer.handleEscape()).toBe(true);
  layer.handleInput('\t');
  layer.handleInput('\x1b[Z');
  expect(events).toEqual([
    ['draft', 'typed'],
    ['move', 1],
    ['draft', 'typed'],
    ['move', -1],
  ]);
});

test('disposing an unsubmitted editor saves the draft and restores the cursor once', () => {
  const { layer, events, writes } = makeLayer();
  layer.focused = true;
  layer.handleInput('typed');
  layer.dispose();
  layer.dispose();
  expect(events).toEqual([['draft', 'typed']]);
  expect(writes).toEqual(['\x1b[6 q', '\x1b[0 q']);
});

test('a bounded viewport keeps the caret visible at the end of a multiline draft', () => {
  const { layer } = makeLayer('first\nsecond\nthird\nlast');
  layer.focused = true;
  const view = layer.render(80, 2);
  expect(view).toHaveLength(2);
  expect(view.find(line => line.includes(CURSOR_MARKER))).toContain('last');
});

test('ModalDialog routes j/k to the focused editor instead of AskNavigationScheme', () => {
  const { layer, events, tui } = makeLayer();
  const tab: ModalTab = {
    label: 'Question',
    render: () => ['navigation view'],
    handleNavigation: mock(() => {}),
    handleInput: () => {},
    hints: () => [],
    attach: context => context.pushLayer(layer),
  };
  const keybindings = { matches: () => false } as unknown as KeybindingsManager;
  const dialog = new ModalDialog(tui, theme, keybindings, {
    tabs: [tab],
    navigation: new AskNavigationScheme(),
    cancelValue: undefined,
    onComplete: () => {},
  });
  dialog.focused = true;
  for (const key of ['j', 'k', 'q', 'G']) dialog.handleInput(key);
  expect(tab.handleNavigation).not.toHaveBeenCalled();
  expect(layer.getText()).toBe('jkqG');
  dialog.handleInput('\x1b');
  expect(layer.focused).toBe(true);
  expect(events).toEqual([]);
  dialog.handleInput('\x1b');
  expect(events).toEqual([['draft', 'jkqG']]);
});

test('ModalDialog routes Ctrl+J to the editor and two Esc presses pop it with the draft', () => {
  const { layer, events, tui } = makeLayer('first');
  const consume = mock(() => ({ handled: true, action: 'step-forward' as const }));
  const onComplete = mock(() => {});
  const tab: ModalTab = {
    label: 'Question',
    render: () => ['navigation view'],
    handleNavigation: () => {},
    handleInput: () => {},
    hints: () => [],
    attach: context => context.pushLayer(layer),
  };
  const keybindings = { matches: () => false } as unknown as KeybindingsManager;
  const dialog = new ModalDialog(tui, theme, keybindings, {
    tabs: [tab],
    navigation: { consume, reset: () => {}, hints: () => [] },
    cancelValue: undefined,
    onComplete,
  });
  dialog.focused = true;
  expect(layer.focused).toBe(true);
  const view = dialog.render(100).join('\n');
  expect(view).toContain('What should we use?');
  expect(view).toContain('Enter Save');
  dialog.handleInput('\n');
  dialog.handleInput('second');
  expect(consume).not.toHaveBeenCalled();
  dialog.handleInput('\x1b');
  expect(layer.focused).toBe(true);
  expect(dialog.render(100).join('\n')).toContain('Esc Back');
  dialog.handleInput('\x1b');
  expect(layer.focused).toBe(false);
  expect(dialog.render(100)).toContain('navigation view');
  expect(events).toEqual([['draft', 'first\nsecond']]);
  expect(onComplete).not.toHaveBeenCalled();
});

/** Renders, then finds the layer-local cell of the first occurrence of `target`. */
function locate(layer: EditorLayer, target: string, width = 80, height?: number) {
  const rows = layer.render(width, height).map(row => Bun.stripANSI(row.replaceAll(CURSOR_MARKER, '')));
  const y = rows.findIndex(row => row.includes(target));
  expect(y).toBeGreaterThanOrEqual(0);
  return { x: rows[y]?.indexOf(target) ?? 0, y };
}

function click(layer: EditorLayer, { x, y }: { x: number; y: number }, count = 1) {
  for (let i = 1; i <= count; i++) {
    layer.handleMouse(mouse('press', x, y));
    layer.handleMouse(mouse('release', x, y));
    layer.handleMouse(mouse('click', x, y, i));
  }
}

test('click places the cursor on the clicked character', () => {
  const { layer } = makeLayer('use MySQL');
  layer.focused = true;
  const cell = locate(layer, 'MySQL');
  expect(layer.handleMouse(mouse('press', cell.x, cell.y))).toMatchObject({ capture: true, focus: true });
  layer.handleMouse(mouse('release', cell.x, cell.y));
  layer.handleMouse(mouse('click', cell.x, cell.y, 1));
  layer.handleInput('>');
  expect(layer.getText()).toBe('use >MySQL');
});

test('drag selects text, and the visual-mode hint and Esc return to normal mode', () => {
  const { layer, events } = makeLayer('use MySQL');
  layer.focused = true;
  const cell = locate(layer, 'MySQL');
  layer.handleMouse(mouse('press', cell.x, cell.y));
  layer.handleMouse(mouse('drag', cell.x + 1, cell.y));
  layer.handleMouse(mouse('release', cell.x + 1, cell.y));
  expect(layer.render(80).join('\n')).toContain('VISUAL');
  expect(layer.hints()).toContainEqual(['Esc', 'Normal']);
  expect(layer.handleEscape()).toBe(true);
  expect(layer.render(80).join('\n')).toContain('NORMAL');
  expect(layer.hints()).toContainEqual(['Esc', 'Back']);
  expect(layer.getText()).toBe('use MySQL');
  expect(events).toEqual([]);
});

test('double-click selects a word that c replaces', () => {
  const { layer } = makeLayer('use MySQL now');
  layer.focused = true;
  click(layer, locate(layer, 'SQL'), 2);
  layer.handleInput('c');
  layer.handleInput('SQLite');
  expect(layer.getText()).toBe('use SQLite now');
});

test('triple-click selects only the clicked logical line', () => {
  const { layer } = makeLayer('first line\nsecond line');
  layer.focused = true;
  click(layer, locate(layer, 'second'), 3);
  layer.handleInput('c');
  layer.handleInput('new');
  expect(layer.getText()).toBe('first line\nnew');
});

test('a wrapped heading offsets the editor rows', () => {
  const { layer } = makeLayer('use MySQL', ['Which database should this project use?']);
  layer.focused = true;
  const cell = locate(layer, 'MySQL', 20);
  expect(cell.y).toBeGreaterThan(3);
  click(layer, cell, 2);
  layer.handleInput('c');
  layer.handleInput('Redis');
  expect(layer.getText()).toBe('use Redis');
});

test('double-click in a cropped editor keeps the view still and selects the clicked word', () => {
  const { layer } = makeLayer('one\ntwo\nthree\nfour\nfive\nsix');
  layer.focused = true;
  const before = layer.render(80, 7).map(row => row.replaceAll(CURSOR_MARKER, ''));
  expect(before.join('\n')).not.toContain('one');
  const cell = locate(layer, 'four', 80, 7);
  click(layer, cell, 2);
  expect(locate(layer, 'four', 80, 7)).toEqual(cell);
  layer.handleInput('c');
  layer.handleInput('4');
  expect(layer.getText()).toBe('one\ntwo\nthree\n4\nfive\nsix');
});

test('a drag ending on the heading stays with the editor without navigating', () => {
  const { layer, events } = makeLayer('use MySQL');
  layer.focused = true;
  const cell = locate(layer, 'MySQL');
  layer.handleMouse(mouse('press', cell.x, cell.y));
  expect(layer.handleMouse(mouse('drag', 0, 0))).toBeDefined();
  expect(layer.handleMouse(mouse('release', 0, 0))).toBeDefined();
  expect(layer.hints()).toContainEqual(['Esc', 'Normal']);
  expect(layer.render(80).join('\n')).toContain('VISUAL');
  expect(events).toEqual([]);
});

test('presses on the heading and hints leave the editor unchanged', () => {
  const { layer, events } = makeLayer('use MySQL');
  layer.focused = true;
  for (const target of ['What should', 'Edit answer', 'Enter Save']) {
    const cell = locate(layer, target);
    expect(layer.handleMouse(mouse('press', cell.x, cell.y))).toBeUndefined();
    expect(layer.handleMouse(mouse('click', cell.x, cell.y, 2))).toBeUndefined();
  }
  expect(layer.render(80).join('\n')).toContain('INSERT');
  layer.handleInput('!');
  expect(layer.getText()).toBe('use MySQL!');
  expect(events).toEqual([]);
});

test('mouse events are ignored once closed', () => {
  const { layer } = makeLayer('use MySQL');
  const cell = locate(layer, 'MySQL');
  layer.dispose();
  expect(layer.handleMouse(mouse('press', cell.x, cell.y))).toBeUndefined();
});

test('mouse: false makes no Vim selection', () => {
  const dir = join(isolated.cwd, '.pi', 'extensions', 'pi-vim-keys');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ mouse: false }));
  const { layer } = makeLayer('use MySQL');
  layer.focused = true;
  const cell = locate(layer, 'MySQL');
  expect(layer.handleMouse(mouse('press', cell.x, cell.y))).toBeUndefined();
  expect(layer.handleMouse(mouse('drag', cell.x + 3, cell.y))).toBeUndefined();
  expect(layer.render(80).join('\n')).toContain('INSERT');
});
