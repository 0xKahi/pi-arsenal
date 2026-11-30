import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import type { KeybindingsManager } from '@earendil-works/pi-coding-agent';
import { CURSOR_MARKER } from '@earendil-works/pi-tui';
import { AskNavigationScheme } from '../../../src/extensions/ask-user/ui/ask-navigation';
import { EditorLayer } from '../../../src/extensions/ask-user/ui/editor-layer';
import { createModalVim, type ModalVim } from '../../../src/libs/mini-vim';
import { ModalDialog, type ModalTab } from '../../../src/libs/modal';
import { createFakeVimTui, miniVimTestTheme as theme, withIsolatedVimConfig } from '../../libs/mini-vim-test-support';

let isolated: ReturnType<typeof withIsolatedVimConfig>;
let vim: ModalVim;

beforeEach(() => {
  isolated = withIsolatedVimConfig();
});

afterEach(() => {
  vim?.disposeAll();
  isolated.restore();
});

function makeLayer(initialText = '') {
  const { tui, writes } = createFakeVimTui();
  vim = createModalVim({ tui, theme, cwd: isolated.cwd });
  const events: [string, string | number][] = [];
  const layer = new EditorLayer({
    tui,
    theme,
    vim,
    title: 'Edit answer',
    header: () => ['What should we use?'],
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
