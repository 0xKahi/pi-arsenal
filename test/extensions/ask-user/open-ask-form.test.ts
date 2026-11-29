import { expect, mock, spyOn, test } from 'bun:test';
import type { ExtensionContext, ExtensionUIContext, KeybindingsManager, Theme } from '@earendil-works/pi-coding-agent';
import { type Component, isFocusable, type TUI, TUI_KEYBINDINGS, KeybindingsManager as TuiKeybindingsManager } from '@earendil-works/pi-tui';
import type { NormalizedForm } from '../../../src/extensions/ask-user/types';
import { openAskForm } from '../../../src/extensions/ask-user/ui/open-ask-form';

const identityTheme = { fg: (_color: string, text: string) => text, bold: (text: string) => text } as Theme;
const taggingTheme = {
  fg: (color: string, text: string) => `<${color}>${text}</${color}>`,
  bold: (text: string) => text,
} as Theme;
const keybindings = new TuiKeybindingsManager(TUI_KEYBINDINGS) as unknown as KeybindingsManager;
const tui = { terminal: { rows: 36 }, requestRender: () => undefined } as unknown as TUI;
const form: NormalizedForm = {
  title: 'Project setup',
  questions: [
    { id: 'db', label: 'Database', prompt: 'Which database?', type: 'single', options: [{ label: 'SQLite', value: 'sqlite', recommended: true }] },
  ],
};
const esc = '\x1b';
const ctrlC = '\x03';
const down = '\x1b[B';
const enter = '\r';
const notice = 'Form has answers — press Esc again to cancel';

function fakeUI(theme: Theme) {
  let component: (Component & { dispose?(): void }) | undefined;
  const done = mock(() => {});
  const optionsSeen: Parameters<ExtensionUIContext['custom']>[1][] = [];
  const setWorkingVisible = mock((_value: boolean) => {});
  const custom: ExtensionUIContext['custom'] = (factory, options) => {
    optionsSeen.push(options);
    return new Promise(resolve => {
      let closed = false;
      const mounted = factory(tui, theme, keybindings, result => {
        done();
        closed = true;
        component?.dispose?.();
        component = undefined;
        resolve(result);
      });
      if (mounted instanceof Promise) throw new Error('Expected a synchronous modal factory');
      if (closed) return;
      component = mounted;
      if (isFocusable(mounted)) mounted.focused = true;
    });
  };
  const ctx = { ui: { custom, setWorkingVisible } } as unknown as ExtensionContext;
  return {
    ctx,
    done,
    setWorkingVisible,
    optionsSeen,
    mounted: () => component,
    view: () => component?.render(110).join('\n'),
    press: (...keys: string[]) => {
      for (const key of keys) {
        if (!component?.handleInput) throw new Error('The modal is not mounted');
        component.handleInput(key);
      }
    },
  };
}

function open(signal?: AbortSignal, input = form, theme = identityTheme) {
  const ui = fakeUI(theme);
  return { ...ui, pending: openAskForm(ui.ctx, input, signal) };
}

test('mounts in the editor slot with question-blocked status and hides the working loader until completion', async () => {
  const ui = open(undefined, form, taggingTheme);
  expect(ui.optionsSeen).toEqual([{ blocked: { kind: 'question', message: 'Project setup' } }]);
  expect(ui.view()?.split('\n')).toContain('<toolTitle>ask_user</toolTitle> Project setup');
  expect(ui.setWorkingVisible.mock.calls).toEqual([[false]]);
  expect(ui.done).not.toHaveBeenCalled();
  ui.press(esc);
  expect((await ui.pending).outcome).toBe('cancel');
  expect(ui.mounted()).toBeUndefined();
  expect(ui.setWorkingVisible.mock.calls).toEqual([[false], [true]]);
});

test('an untitled form reports ask_user as the blocked message', async () => {
  const ui = open(undefined, { questions: form.questions }, taggingTheme);
  expect(ui.optionsSeen).toEqual([{ blocked: { kind: 'question', message: 'ask_user' } }]);
  expect(ui.view()?.split('\n')).toContain('<toolTitle>ask_user</toolTitle>');
  ui.press(ctrlC);
  expect((await ui.pending).outcome).toBe('cancel');
});

test.each([esc, ctrlC])('dirty cancel requires two dismissal keys (%j)', async key => {
  const ui = open();
  ui.press('1', key);
  expect(ui.done).not.toHaveBeenCalled();
  expect(ui.view()).toContain(notice);
  ui.press(key);
  expect((await ui.pending).outcome).toBe('cancel');
  expect(ui.done).toHaveBeenCalledTimes(1);
});

test('another key disarms dirty cancel and the next Escape only re-arms it', async () => {
  const ui = open();
  ui.press('1', esc, down);
  expect(ui.view()).not.toContain(notice);
  ui.press(esc);
  expect(ui.view()).toContain(notice);
  expect(ui.done).not.toHaveBeenCalled();
  ui.press(esc);
  expect((await ui.pending).outcome).toBe('cancel');
});

test.each(['submit', 'elaborate', 'cancel'] as const)('Review completes immediately with %s', async outcome => {
  const controller = new AbortController();
  const remove = spyOn(controller.signal, 'removeEventListener');
  const ui = open(controller.signal);
  const staleComponent = ui.mounted();
  ui.press('1');
  if (outcome === 'elaborate') ui.press(down);
  if (outcome === 'cancel') ui.press(down, down);
  ui.press(enter);
  const result = await ui.pending;
  expect(result.outcome).toBe(outcome);
  expect(result.state.answers.db?.selected).toEqual(['sqlite']);
  expect(remove).toHaveBeenCalledTimes(1);
  controller.abort();
  staleComponent?.handleInput?.(enter);
  expect(ui.done).toHaveBeenCalledTimes(1);
});

test('external abort closes the form and removes its listener; later inputs cannot complete it again', async () => {
  const controller = new AbortController();
  const add = spyOn(controller.signal, 'addEventListener');
  const remove = spyOn(controller.signal, 'removeEventListener');
  const ui = open(controller.signal);
  const staleComponent = ui.mounted();
  expect(add).toHaveBeenCalledWith('abort', expect.any(Function), { once: true });
  ui.press(enter);
  controller.abort();
  expect((await ui.pending).outcome).toBe('abort');
  expect(ui.mounted()).toBeUndefined();
  expect(remove).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledWith('abort', add.mock.calls[0]?.[1]);
  staleComponent?.handleInput?.(enter);
  controller.abort();
  expect(ui.done).toHaveBeenCalledTimes(1);
  expect(ui.setWorkingVisible.mock.calls).toEqual([[false], [true]]);
});

test('a pre-aborted signal never mounts or hides the working loader', async () => {
  const ui = open(AbortSignal.abort());
  expect((await ui.pending).outcome).toBe('abort');
  expect(ui.optionsSeen).toEqual([]);
  expect(ui.setWorkingVisible).not.toHaveBeenCalled();
  expect(ui.done).not.toHaveBeenCalled();
});

test('Escape only pops the editor, even when the form is dirty', async () => {
  const ui = open();
  ui.press(' ', 'n', 'Typed note draft');
  expect(ui.view()).toContain('Option note');
  ui.press(esc);
  expect(ui.done).not.toHaveBeenCalled();
  expect(ui.view()).not.toContain(notice);
  expect(ui.view()).toContain('n Option note');
  expect(ui.view()).not.toContain('Typed note draft');
  ui.press(esc);
  expect(ui.view()).toContain(notice);
  ui.press(esc);
  expect((await ui.pending).outcome).toBe('cancel');
});
