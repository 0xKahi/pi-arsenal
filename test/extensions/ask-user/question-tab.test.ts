import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { KeybindingsManager, Theme } from '@earendil-works/pi-coding-agent';
import { CURSOR_MARKER, TUI_KEYBINDINGS, KeybindingsManager as TuiKeybindingsManager } from '@earendil-works/pi-tui';
import { AskUserFormState } from '../../../src/extensions/ask-user/state/form-state';
import type { NormalizedOption, QuestionType } from '../../../src/extensions/ask-user/types';
import { AskNavigationScheme } from '../../../src/extensions/ask-user/ui/ask-navigation';
import type { AskFormHost } from '../../../src/extensions/ask-user/ui/form-host';
import { QuestionTab } from '../../../src/extensions/ask-user/ui/question-tab';
import { createModalVim, type ModalVim } from '../../../src/libs/mini-vim';
import { ModalDialog, type ModalTab } from '../../../src/libs/modal';
import { createFakeVimTui, miniVimTestTheme, withIsolatedVimConfig } from '../../libs/mini-vim-test-support';

let isolated: ReturnType<typeof withIsolatedVimConfig>;
let vim: ModalVim;

beforeEach(() => {
  isolated = withIsolatedVimConfig();
});

afterEach(() => {
  vim?.disposeAll();
  isolated.restore();
});

const taggingTheme = {
  ...miniVimTestTheme,
  fg: (color: string, text: string) => `<${color}>${text}</${color}>`,
  bold: (text: string) => text,
} as Theme;
const keybindings = new TuiKeybindingsManager(TUI_KEYBINDINGS) as unknown as KeybindingsManager;
const review: ModalTab = { label: 'Review', render: () => ['Review view'], handleInput: () => {}, handleNavigation: () => {}, hints: () => [] };
const down = '\x1b[B';
const up = '\x1b[A';
const enter = '\r';
const esc = '\x1b';
const tabKey = '\t';
const backTab = '\x1b[Z';

const choices: NormalizedOption[] = [
  { label: 'SQLite', value: 'sqlite', recommended: true, description: 'Embedded database' },
  { label: 'Postgres', value: 'postgres', recommended: false },
  { label: 'DuckDB', value: 'duckdb', recommended: false },
];

function setup(type: QuestionType, options = type === 'text' ? [] : choices, { theme = miniVimTestTheme, rows = 24 } = {}) {
  const { tui } = createFakeVimTui({ rows });
  vim = createModalVim({ tui, theme, cwd: isolated.cwd });
  let state = AskUserFormState.create({ questions: [{ id: 'db', label: 'Database', prompt: 'Which database?', type, options }] });
  const host: AskFormHost = {
    get state() {
      return state;
    },
    apply(next) {
      state = 'state' in next ? next.state : next;
      if ('advance' in next && next.advance) dialog.moveTab(1);
    },
    moveTab: delta => dialog.moveTab(delta),
    finish: () => {},
    requestRender: () => tui.requestRender(),
  };
  const question = new QuestionTab(host, 0, { tui, theme, vim });
  const dialog = new ModalDialog(tui, theme, keybindings, {
    tabs: [question, review],
    height: 'fit',
    navigation: new AskNavigationScheme(),
    cancelValue: undefined,
    onComplete: () => {},
  });
  dialog.focused = true;
  return {
    dialog,
    question,
    press: (...keys: string[]) => {
      for (const key of keys) dialog.handleInput(key);
    },
    answer: () => {
      const answer = state.answers.db;
      if (!answer) throw new Error('Missing test answer');
      return answer;
    },
    view: (width = 100) => dialog.render(width).join('\n'),
  };
}

test('recommendation and description render without preselecting', () => {
  const form = setup('single');
  expect(form.view()).toContain('› 1. SQLite  (recommended)  ○');
  expect(form.view()).toContain('Embedded database');
  expect(form.answer().selected).toEqual([]);
  expect(form.question.label).toBe('Database');
});

test('single Enter selects and advances; Space clears; an out-of-range digit does nothing', () => {
  const form = setup('single');
  form.press('9');
  expect(form.dialog.activeIndex).toBe(0);
  expect(form.answer().selected).toEqual([]);
  form.press(down, enter);
  expect(form.answer().selected).toEqual(['postgres']);
  expect(form.question.label).toBe('Database ✓');
  expect(form.dialog.activeTab).toBe(review);
  form.press(backTab, ' ');
  expect(form.answer().selected).toEqual([]);
  expect(form.dialog.activeIndex).toBe(0);
  form.press('1');
  expect(form.answer().selected).toEqual(['sqlite']);
  expect(form.dialog.activeTab).toBe(review);
});

test('multi digits toggle two options; Enter on an unselected option only advances', () => {
  const form = setup('multi');
  form.press('1', '\x1b[51u'); // Kitty-encoded 3.
  expect(form.answer().selected).toEqual(['sqlite', 'duckdb']);
  expect(form.dialog.activeIndex).toBe(0);
  form.press(up, enter);
  expect(form.answer().selected).toEqual(['sqlite', 'duckdb']);
  expect(form.dialog.activeTab).toBe(review);
});

test('single custom draft survives Esc, and saving it replaces the selection and advances', () => {
  const form = setup('single');
  form.press(' ', down, down, down, enter, 'My', esc);
  expect(form.view()).toContain('Esc Back');
  form.press(esc);
  expect(form.answer().custom).toBeUndefined();
  expect(form.answer().selected).toEqual(['sqlite']);
  form.press(enter, 'SQL', enter);
  expect(form.answer().custom).toEqual({ text: 'MySQL', selected: true });
  expect(form.answer().selected).toEqual([]);
  expect(form.dialog.activeTab).toBe(review);
  form.press(backTab, ' ');
  expect(form.answer().custom).toEqual({ text: 'MySQL', selected: false });
});

test('multi custom draft survives switching tabs and saves alongside a supplied option', () => {
  const form = setup('multi');
  form.press('1', down, down, down, ' ', 'My', tabKey);
  expect(form.dialog.activeTab).toBe(review);
  expect(form.answer().custom).toBeUndefined();
  form.press(backTab, 'SQL', enter);
  expect(form.answer().selected).toEqual(['sqlite']);
  expect(form.answer().custom).toEqual({ text: 'MySQL', selected: true });
  expect(form.dialog.activeIndex).toBe(0);
  expect(form.view()).toContain('Type your own…: MySQL  [x]');
});

test('option notes keep unselected options unselected; n does not open on the custom row', () => {
  const form = setup('single');
  form.press('n', 'first', esc, esc, 'n', ' draft', enter);
  expect(form.answer().optionNotes).toEqual({ sqlite: 'first draft' });
  expect(form.answer().selected).toEqual([]);
  expect(form.question.label).toBe('Database •');
  expect(form.view()).toContain('SQLite  (recommended) \uf420');
  form.press(down, down, down, 'n');
  expect(form.view()).not.toContain('Option note');
  expect(form.view()).toContain('Enter Type');
});

test.each([
  ['multi', '[x]', '[ ]'],
  ['single', '●', '○'],
] as const)('colors only the checked selection indicator for %s choices', (type, checked, unchecked) => {
  const form = setup(type, choices, { theme: taggingTheme });
  expect(form.view()).toContain(`<accent>› 1. SQLite  (recommended)</accent>  ${unchecked}\n`);
  form.press(' ');
  expect(form.view()).toContain(`<accent>› 1. SQLite  (recommended)</accent>  <accent>${checked}</accent>\n`);
  expect(form.view()).toContain(`  2. Postgres  ${unchecked}\n`);
});

test('styles the option-note editor heading and saved note indicator', () => {
  // Leave room for the full header as well as the editor in the bounded dialog.
  const form = setup('single', choices, { theme: taggingTheme, rows: 28 });
  form.press('n');
  expect(form.view()).toContain('Which database?\n\n<mdHeading>SQLite</mdHeading>\n');
  form.press('A note', enter);
  expect(form.view()).toContain('<accent>› 1. SQLite  (recommended)</accent> <syntaxString>\uf420</syntaxString>  ○');
});

test('normal-mode j does not move the option highlight and q does not close the editor', () => {
  const form = setup('single');
  form.press('n', 'draft', esc, 'j', 'q');
  expect(form.view()).toContain('Option note');
  expect(form.view().replaceAll(CURSOR_MARKER, '')).toContain('draft');
  form.press(esc);
  expect(form.view()).toContain('› 1. SQLite');

  form.press('j');
  expect(form.view()).toContain('› 2. Postgres');
});

test('defer clears selection, keeps both kinds of note, advances, and can be undone', () => {
  const form = setup('single');
  form.press(' ', 'n', 'option', enter, 'N', 'question', enter, 'd');
  expect(form.answer()).toMatchObject({ deferred: true, selected: [], note: 'question', optionNotes: { sqlite: 'option' } });
  expect(form.dialog.activeTab).toBe(review);
  expect(form.question.label).toBe('Database ⏸ •');
  form.press(backTab);
  expect(form.view()).toContain('Deferred — press d to undo');
  expect(form.view()).toContain('Note: question');
  form.press('d');
  expect(form.answer().deferred).toBe(false);
  expect(form.dialog.activeIndex).toBe(0);
});

test('text auto-opens during initial activation; Enter in normal mode saves and advances', () => {
  const form = setup('text');
  expect(form.view()).toContain('Edit answer');
  form.press('pi-ask', esc, enter);
  expect(form.answer().text).toBe('pi-ask');
  expect(form.dialog.activeTab).toBe(review);
});

test('two Esc presses keep the text draft without advancing and Enter opens the editor again', () => {
  const form = setup('text');
  form.press('typed', esc);
  expect(form.answer().text).toBeUndefined();
  expect(form.view()).toContain('Edit answer');
  form.press(esc);
  expect(form.answer().text).toBe('typed');
  expect(form.dialog.activeIndex).toBe(0);
  expect(form.view()).not.toContain('Edit answer');
  expect(form.view()).toContain('typed');
  form.press(enter, '\x15', enter);
  expect(form.answer().text).toBeUndefined();
  expect(form.dialog.activeIndex).toBe(0);
});

test('Tab commits text and returning reuses one editor layer', () => {
  const form = setup('text');
  form.press('pi', tabKey);
  expect(form.dialog.activeTab).toBe(review);
  expect(form.answer().text).toBe('pi');
  form.press(backTab, '-ask', backTab);
  expect(form.answer().text).toBe('pi-ask');
  expect(form.dialog.activeTab).toBe(review);
  form.press(tabKey);
  expect(form.view()).toContain('Edit answer');
  form.press(esc, esc);
  expect(form.view()).not.toContain('Edit answer');
  expect(form.view()).toContain('pi-ask');
});

test('preview splits at 100 columns, stacks at 60, and pages without moving the option cursor', () => {
  const options = choices.map((option, index) => ({
    ...option,
    preview: Array.from({ length: 10 }, (_, line) => `Preview ${index + 1} line ${line + 1}`).join('\n'),
  }));
  const form = setup('preview', options);
  expect(form.view(100)).toMatch(/› 1\. SQLite.*│ Preview 1 line 1/);
  const narrow = form.view(60);
  expect(narrow).not.toContain('│');
  expect(narrow.indexOf('SQLite')).toBeLessThan(narrow.indexOf('Preview 1 line 1'));
  form.press('\x04');
  expect(form.view(60)).not.toMatch(/Preview 1 line 1\n/);
  expect(form.view(60)).toContain('› 1. SQLite');
  form.press('\x15');
  expect(form.view(60)).toMatch(/Preview 1 line 1\n/);
  form.press(down);
  expect(form.view(100)).toContain('Preview 2 line 1');
});

test('long option lists scroll to keep the highlighted row visible', () => {
  const options = Array.from({ length: 20 }, (_, i) => ({ label: `Option ${i + 1}`, value: String(i), recommended: false }));
  const form = setup('single', options);
  expect(form.view()).not.toContain('20. Option 20');
  form.press(...Array<string>(19).fill(down));
  expect(form.view()).toContain('› 20. Option 20');
  expect(form.view()).not.toMatch(/\b1\. Option 1 {2}○/);
  form.press(down);
  expect(form.view()).toContain('› Type your own…');
});
