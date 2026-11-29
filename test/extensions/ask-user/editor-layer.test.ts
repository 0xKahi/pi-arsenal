import { expect, mock, test } from 'bun:test';
import type { KeybindingsManager, Theme } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import { AskNavigationScheme } from '../../../src/extensions/ask-user/ui/ask-navigation';
import { EditorLayer } from '../../../src/extensions/ask-user/ui/editor-layer';
import { ModalDialog, type ModalTab } from '../../../src/libs/modal';

const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text } as Theme;
const tui = { terminal: { rows: 24 }, requestRender: () => undefined } as unknown as TUI;

function makeLayer(initialText = '') {
  const events: [string, string | number][] = [];
  const layer = new EditorLayer({
    tui,
    theme,
    title: 'Edit answer',
    header: () => ['What should we use?'],
    initialText,
    onSubmit: text => events.push(['submit', text]),
    onDraft: text => events.push(['draft', text]),
    onTabMove: delta => events.push(['move', delta]),
  });
  return { layer, events };
}

test('newline keys do not move or submit; Enter saves before the editor clears', () => {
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

test('Ctrl+K still kills to the end of the editor line', () => {
  const { layer } = makeLayer('abc');
  layer.handleInput('\x1b[D');
  layer.handleInput('\x0b');
  expect(layer.getText()).toBe('ab');
});

test('Tab and Shift+Tab save draft before moving', () => {
  const { layer, events } = makeLayer('typed');
  layer.handleInput('\t');
  layer.handleInput('\x1b[Z');
  expect(events).toEqual([
    ['draft', 'typed'],
    ['move', 1],
    ['draft', 'typed'],
    ['move', -1],
  ]);
});

test('disposing an unsubmitted editor keeps the typed draft exactly once', () => {
  const { layer, events } = makeLayer();
  layer.handleInput('typed');
  layer.dispose();
  layer.dispose();
  expect(events).toEqual([['draft', 'typed']]);
});

test('ModalDialog routes j/k to the focused editor instead of AskNavigationScheme', () => {
  const { layer, events } = makeLayer('');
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
  expect(events).toEqual([['draft', 'jkqG']]);
});

test('ModalDialog routes Ctrl+J to the focused editor and Esc pops it with the draft', () => {
  const { layer, events } = makeLayer('first');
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
  expect(layer.focused).toBe(false);
  expect(dialog.render(100)).toContain('navigation view');
  expect(events).toEqual([['draft', 'first\nsecond']]);
  expect(onComplete).not.toHaveBeenCalled();
});
