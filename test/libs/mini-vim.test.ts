import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CURSOR_MARKER, type TuiMouseEvent } from '@earendil-works/pi-tui';
import { createModalVim, MiniVimViewport } from '../../src/libs/mini-vim';
import { createFakeVimTui, miniVimTestTheme, mouse, withIsolatedVimConfig } from './mini-vim-test-support';

test('viewport follows the caret minimally, retaining its offset without a marker and clamping on shrink', () => {
  const view = new MiniVimViewport();
  const crop = (caret: number, length = 8) =>
    view
      .crop(
        Array.from({ length }, (_, i) => String(i) + (i === caret ? CURSOR_MARKER : '')),
        2,
        3,
      )
      .map(row => row.replace(CURSOR_MARKER, ''));
  expect(crop(6)).toEqual(['4', '5', '6']);
  expect(crop(4)).toEqual(['4', '5', '6']);
  expect(crop(3)).toEqual(['3', '4', '5']);
  expect(crop(-1)).toEqual(['3', '4', '5']);
  expect(crop(-1, 4)).toEqual(['1', '2', '3']);
});

test('viewport restores full control coordinates even during captured drags', () => {
  const view = new MiniVimViewport();
  const events: TuiMouseEvent[] = [];
  const control = {
    handleMouse(event: TuiMouseEvent) {
      events.push(event);
      return { focus: true };
    },
  };
  view.crop(['a', 'b', 'c', 'd', CURSOR_MARKER], 2, 2);
  expect(view.handleMouse(mouse('press', 3, 1), control)).toBeUndefined();
  for (const [type, y] of [
    ['press', 2],
    ['drag', 1],
    ['release', 4],
  ] as const) {
    const event = mouse(type, 3, y);
    expect(view.handleMouse(event, control)).toEqual({ focus: true });
    expect(events.pop()).toEqual({ ...event, y: y + 1, height: 5 });
  }
});

const CURSOR_RESET = '\x1b[0 q';

describe('createModalVim', () => {
  let isolated: ReturnType<typeof withIsolatedVimConfig>;

  beforeEach(() => {
    isolated = withIsolatedVimConfig();
  });

  afterEach(() => {
    isolated.restore();
  });

  test('restores the cursor for every tracked control and only once per control', () => {
    const { tui, writes } = createFakeVimTui();
    const vim = createModalVim({ tui, theme: miniVimTestTheme, cwd: isolated.cwd });
    const editor = vim.createEditor({ initialMode: 'insert' });
    const input = vim.createInput();

    // Give both controls a cursor shape so each disposal is observable.
    editor.focused = true;
    input.focused = true;
    expect(writes).toEqual(['\x1b[6 q', '\x1b[2 q']);

    vim.disposeAll();
    expect(writes.slice(2)).toEqual([CURSOR_RESET, CURSOR_RESET]);

    vim.disposeAll();
    editor.dispose();
    input.dispose();
    expect(writes.slice(2)).toEqual([CURSOR_RESET, CURSOR_RESET]);
  });

  test('lets a popped layer restore its own cursor before modal teardown', () => {
    const { tui, writes } = createFakeVimTui();
    const vim = createModalVim({ tui, theme: miniVimTestTheme, cwd: isolated.cwd });
    const editor = vim.createEditor();
    editor.focused = true;
    editor.dispose();
    expect(writes).toEqual(['\x1b[2 q', CURSOR_RESET]);

    const input = vim.createInput({ initialMode: 'insert' });
    input.focused = true;
    vim.disposeAll();
    expect(writes).toEqual(['\x1b[2 q', CURSOR_RESET, '\x1b[6 q', CURSOR_RESET]);
  });

  test('reports an invalid project config once and uses defaults', () => {
    const configDir = join(isolated.cwd, '.pi', 'extensions', 'pi-vim-keys');
    const path = join(configDir, 'config.json');
    mkdirSync(configDir, { recursive: true });
    writeFileSync(path, '{');

    const { tui } = createFakeVimTui();
    const errors: string[] = [];
    const vim = createModalVim({ tui, theme: miniVimTestTheme, cwd: isolated.cwd, onConfigError: message => errors.push(message) });
    expect(errors).toEqual([expect.stringContaining(path)]);

    const editor = vim.createEditor({ initialMode: 'insert' });
    expect(editor.handleEscape()).toBe(true);
    expect(editor.getMode()).toBe('normal');
    vim.createInput();
    vim.disposeAll();
    expect(errors).toHaveLength(1);
  });
});
