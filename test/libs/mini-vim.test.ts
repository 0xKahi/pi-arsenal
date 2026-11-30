import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createModalVim } from '../../src/libs/mini-vim';
import { createFakeVimTui, miniVimTestTheme, withIsolatedVimConfig } from './mini-vim-test-support';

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
