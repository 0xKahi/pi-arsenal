import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { KeybindingsManager, Theme } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import { ArsenalConfigStore } from '../../../../src/extensions/arsenal/config-store';
import { type ArsenalModalResult, buildArsenalModalFactory } from '../../../../src/extensions/arsenal/modal/open-arsenal-modal';
import { PathUtil } from '../../../../src/utils/path.util';

const theme = {
  fg: (color: string, text: string) => `[${color}]${text}`,
  bold: (text: string) => `[bold]${text}`,
} as Theme;
const keybindings = { matches: () => false } as unknown as KeybindingsManager;
const visibleText = (lines: readonly string[]) => lines.join('\n').replace(/\[[A-Za-z]+\]/g, '');

describe('Arsenal modal', () => {
  let root: string;
  let globalPath: string;
  let projectPath: string;
  let store: ArsenalConfigStore;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'pi-arsenal-modal-'));
    const agentDir = join(root, 'agent');
    const cwd = join(root, 'project');
    globalPath = PathUtil.extensionConfigPath({ type: 'global' }, agentDir);
    projectPath = PathUtil.extensionConfigPath({ type: 'project', cwd });
    store = new ArsenalConfigStore({ cwd, isProjectTrusted: () => true }, { agentDir });
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const writeConfig = (filePath: string, contents: string) => {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, contents);
  };

  const open = (factory = buildArsenalModalFactory({ store, isActive: () => false })) => {
    const completed: ArsenalModalResult[] = [];
    let nextRender: (() => void) | undefined;
    const tui = { requestRender: () => nextRender?.() } as unknown as TUI;
    const dialog = factory(tui, theme, keybindings, result => completed.push(result), 'inline');
    const input = (...keys: string[]) => {
      for (const key of keys) dialog.handleInput?.(key);
    };
    const confirmWrite = async () => {
      const rendered = Promise.withResolvers<void>();
      // The first render is for Enter; the second follows the async settings write.
      let frames = 0;
      nextRender = () => {
        if (++frames === 2) rendered.resolve();
      };
      input('\r');
      await rendered.promise;
      nextRender = undefined;
    };
    return { completed, input, confirmWrite, render: () => dialog.render(240) };
  };

  test('renders the MCP-style frame and the ordered feature rows with aligned status and scope', () => {
    writeConfig(globalPath, '{"multiverse":{"enabled":true},"p2p_council":{"enabled":true}}');
    writeConfig(projectPath, '{"multiverse":{"enabled":false},"ask_user":{"enabled":true}}');
    const lines = open().render();
    const rule = `[accent]${'─'.repeat(240)}`;
    expect(lines.slice(0, 3)).toEqual([rule, '  [accent][bold]Arsenal', '']);
    expect(lines[3]).toMatch(/^\[accent\]→ \[mdHeading\]1\. \[accent\]\[bold\]Multiverse +\[accent\]\[bold\]disabled · global, project override$/);
    expect(lines[4]).toMatch(/^  \[mdHeading\]2\. P2P Council +\[muted\]enabled · global$/);
    expect(lines[5]).toMatch(/^  \[mdHeading\]3\. Ask User +\[muted\]enabled · default, project override$/);
    expect(lines[6]).toMatch(/^  \[mdHeading\]4\. Tmux Popup +\[muted\]disabled · default$/);
    const statusColumns = visibleText(lines.slice(3, 7)).split('\n').map(line => line.search(/(?:enabled|disabled) · /));
    expect(new Set(statusColumns).size).toBe(1);
    expect(lines.slice(7)).toEqual(['', '  [dim]enter [muted]manage[dim] • [dim]esc [muted]close', rule]);
  });

  test('reports broken config at the feature list and ignores that layer', () => {
    writeConfig(projectPath, '{broken');
    const lines = open().render();
    expect(lines.join('\n')).toContain(`[error]  Invalid configuration in ${projectPath}`);
    expect(visibleText(lines)).toMatch(/Multiverse +disabled · default/);
  });

  test.each(['\x1b', 'q'])('navigates with Vim keys and uses %j to pop settings before closing', dismiss => {
    const modal = open();
    modal.input('j', 'j', '\r');
    expect(modal.render().join('\n')).toContain('[bold]Ask User');
    expect(visibleText(modal.render())).toMatch(/→ Enable +saved to the global config\.json/);
    expect(visibleText(modal.render())).toContain('enter select • esc back');
    modal.input(dismiss);
    expect(modal.completed).toEqual([]);
    expect(visibleText(modal.render())).toMatch(/→ 3\. Ask User +disabled · default/);
    modal.input('k');
    expect(visibleText(modal.render())).toMatch(/→ 2\. P2P Council +disabled · default/);
    modal.input('\x1b[B');
    expect(visibleText(modal.render())).toMatch(/→ 3\. Ask User +disabled · default/);
    modal.input('\x1b[A');
    expect(visibleText(modal.render())).toMatch(/→ 2\. P2P Council +disabled · default/);
    modal.input(dismiss);
    expect(modal.completed).toEqual([{ action: 'close' }]);
  });

  test('re-reads config when settings closes even when no action was taken', () => {
    const modal = open();
    modal.input('\r');
    writeConfig(globalPath, '{"multiverse":{"enabled":true}}');
    modal.input('q');
    expect(visibleText(modal.render())).toMatch(/→ 1\. Multiverse +enabled · global/);
    expect(modal.render().join('\n')).not.toContain('reload for changes to take effect');
  });

  test('retains a warning footer on return from settings, but not on a new open', async () => {
    const factory = buildArsenalModalFactory({ store, isActive: () => false });
    const modal = open(factory);
    modal.input('j', 'j', 'j', '\r');
    await modal.confirmWrite();
    const footer = '  [warning]reload for changes to take effect';
    expect(modal.render()).toContain(footer);

    modal.input('q');
    const list = modal.render();
    expect(visibleText(list)).toMatch(/→ 4\. Tmux Popup +enabled · global/);
    expect(list.at(-3)).toBe(footer);
    expect(visibleText(list.slice(-2, -1))).toBe('  enter manage • esc close');

    modal.input('q');
    expect(modal.completed).toEqual([{ action: 'close' }]);
    const reopened = open(factory).render();
    expect(visibleText(reopened)).toMatch(/  4\. Tmux Popup +enabled · global/);
    expect(reopened).not.toContain(footer);
  });

  test('toggling an overridden feature updates the list with the project override still present', async () => {
    writeConfig(globalPath, '{"ask_user":{"enabled":false}}');
    writeConfig(projectPath, '{"ask_user":{"enabled":false}}');
    const modal = open();
    modal.input('j', 'j', '\r');
    await modal.confirmWrite();
    modal.input('q');
    expect(visibleText(modal.render())).toMatch(/→ 3\. Ask User +enabled · global, project override/);
  });

  test('digit shortcuts activate rows like Enter from any cursor position', () => {
    const modal = open(buildArsenalModalFactory({ store, isActive: id => id !== 'p2p_council' }));
    modal.input('j', 'j', '2');
    expect(modal.completed).toEqual([]);
    expect(visibleText(modal.render())).toContain('Enable');
    modal.input('q');
    expect(visibleText(modal.render())).toMatch(/→ 2\. P2P Council/);

    const active = open(buildArsenalModalFactory({ store, isActive: () => true }));
    active.input('j', 'j', 'j', '2');
    expect(active.completed).toEqual([{ action: 'open-feature', id: 'p2p_council' }]);
  });

  test('shortcut 1 opens Multiverse when active and settings for 3 and 4', () => {
    const active = open(buildArsenalModalFactory({ store, isActive: () => true }));
    active.input('1');
    expect(active.completed).toEqual([{ action: 'open-feature', id: 'multiverse' }]);
    for (const [key, name] of [['3', 'Ask User'], ['4', 'Tmux Popup']] as const) {
      const modal = open();
      modal.input(key);
      expect(modal.completed).toEqual([]);
      expect(visibleText(modal.render())).toContain('Enable');
      modal.input('q');
      expect(visibleText(modal.render())).toMatch(new RegExp(`→ ${key}\\. ${name}`));
    }
  });

  test('a pending g is reset by a shortcut and does not turn the next g into gg', () => {
    const modal = open();
    modal.input('j', 'j', 'g', '4', 'q', 'g');
    expect(visibleText(modal.render())).toMatch(/→ 4\. Tmux Popup/);
    modal.input('g');
    expect(visibleText(modal.render())).toMatch(/→ 1\. Multiverse/);
  });

  test('ignores unmapped digits and digits inside settings', () => {
    const modal = open();
    modal.input('0', '5', '9');
    expect(visibleText(modal.render())).toMatch(/→ 1\. Multiverse/);
    modal.input('\r', '3', '4');
    expect(modal.completed).toEqual([]);
    expect(visibleText(modal.render())).toMatch(/→ Enable/);
    modal.input('q');
    expect(visibleText(modal.render())).toMatch(/→ 1\. Multiverse/);
  });
});
