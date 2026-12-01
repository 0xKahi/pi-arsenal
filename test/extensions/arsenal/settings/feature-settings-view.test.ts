import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { KeybindingsManager, Theme } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import { ConfigLoader } from '../../../../src/config/config-loader';
import { ArsenalConfigStore } from '../../../../src/extensions/arsenal/config-store';
import { ARSENAL_FEATURES, type ArsenalFeature } from '../../../../src/extensions/arsenal/features';
import { FeatureSettingsView, type ReloadNotice, renderReloadFooter } from '../../../../src/extensions/arsenal/settings/feature-settings-view';
import { ModalDialog, type ModalTabContext, VimNavigationScheme } from '../../../../src/libs/modal';
import { PathUtil } from '../../../../src/utils/path.util';

const theme = {
  fg: (color: string, text: string) => `[${color}]${text}`,
  bold: (text: string) => `[bold]${text}`,
} as Theme;
const tui = { terminal: { rows: 24 }, requestRender: () => undefined } as unknown as TUI;
const keybindings = { matches: () => false } as unknown as KeybindingsManager;
const [, , askUser, tmuxPopup] = ARSENAL_FEATURES;
const reloadFooter = '[warning]reload for changes to take effect';
const render = (view: FeatureSettingsView) => view.render(240, undefined).join('\n');
const actionRows = (view: FeatureSettingsView) => render(view)
  .split('\n')
  .filter(line => line.includes('saved to') || line.includes('use the global value'))
  .map(line => line.replace(/\[[a-z]+\]/g, '').trim().replace(/ {2,}/g, ' '));

describe('FeatureSettingsView', () => {
  let root: string;
  let cwd: string;
  let agentDir: string;
  let globalPath: string;
  let projectPath: string;
  let trusted: boolean;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'pi-arsenal-settings-'));
    cwd = join(root, 'project');
    agentDir = join(root, 'agent');
    globalPath = PathUtil.extensionConfigPath({ type: 'global' }, agentDir);
    projectPath = PathUtil.extensionConfigPath({ type: 'project', cwd });
    trusted = true;
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const makeContext = () => ({ cwd, isProjectTrusted: () => trusted });
  const createView = (feature: ArsenalFeature = askUser, notice: ReloadNotice = { changed: false }) => {
    let nextRender = Promise.withResolvers<void>();
    const store = new ArsenalConfigStore(makeContext(), { agentDir });
    const view = new FeatureSettingsView(theme, { feature, store, notice, requestRender: () => nextRender.resolve() });
    const apply = async () => {
      nextRender = Promise.withResolvers();
      view.handleNavigation('confirm');
      await nextRender.promise;
    };
    return { view, apply, notice };
  };

  const writeConfig = (path: string, contents: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  };

  test('a trusted project without an override shows only the opposite action at both scopes', () => {
    const { view } = createView();
    const lines = view.render(240, undefined);
    expect(lines.slice(0, 4)).toEqual([
      '  [accent][bold]Ask User',
      `[muted]  global: ${globalPath}`,
      '[muted]  State: disabled',
      '',
    ]);
    expect(lines[4]).toMatch(/^\[accent\]→ \[accent\]\[bold\]Enable +\[accent\]\[bold\]saved to the global config\.json$/);
    expect(lines[5]).toMatch(/^  Enable in this project +\[muted\]saved to the project config\.json$/);
    expect(lines.slice(6)).toEqual(['', '  [dim]enter [muted]select[dim] • [dim]esc [muted]back']);
    expect(actionRows(view)).toEqual(['→ Enable saved to the global config.json', 'Enable in this project saved to the project config.json']);
  });

  test('embedded settings leave hints and reload warnings to the host', () => {
    const view = new FeatureSettingsView(theme, {
      feature: askUser,
      store: new ArsenalConfigStore(makeContext(), { agentDir }),
      notice: { changed: true },
      requestRender: () => {},
      embedded: true,
    });

    expect(view.rendersHints).toBe(false);
    expect(view.hints()).toEqual([['Enter', 'Select']]);
    const output = render(view);
    expect(output).toContain('State: disabled');
    expect(output).toContain('Enable in this project');
    expect(output).not.toContain('reload for changes');
    expect(output).not.toContain('[dim]esc');
    expect(view.render(100, 1).join('\n')).toContain('Enable');
  });

  test('a trusted false override offers only a project toggle and reset; toggling leaves the global file byte-identical', async () => {
    const global = '{"ask_user":{"enabled":false}}\n';
    writeConfig(globalPath, global);
    writeConfig(projectPath, '{"ask_user":{"enabled":false}}');
    const { view, apply } = createView();
    expect(render(view)).toContain(`project override: ${projectPath}`);
    expect(render(view)).toContain('State: disabled');
    expect(actionRows(view)).toEqual(['→ Enable saved to the project config.json', 'Reset project override use the global value']);
    await apply();
    expect(readFileSync(globalPath, 'utf8')).toBe(global);
    expect(JSON.parse(readFileSync(projectPath, 'utf8')).ask_user.enabled).toBe(true);
    expect(render(view)).toContain('State: enabled');
    expect(actionRows(view)).toEqual(['→ Disable saved to the project config.json', 'Reset project override use the global value']);
  });

  test('reset removes only the override and restores the global toggle and state', async () => {
    writeConfig(globalPath, '{"ask_user":{"enabled":true}}');
    writeConfig(projectPath, '{"ask_user":{"enabled":false,"extra":"kept"}}');
    const { view, apply } = createView();
    view.handleNavigation('last');
    await apply();
    expect(JSON.parse(readFileSync(projectPath, 'utf8'))).toEqual({ ask_user: { extra: 'kept' } });
    expect(render(view)).toContain('State: enabled');
    expect(render(view)).not.toContain('project override');
    expect(actionRows(view)).toEqual(['→ Disable saved to the global config.json', 'Disable in this project saved to the project config.json']);
  });

  test('a project action keeps unrelated config, updates the state, and adds Reset', async () => {
    const original = {
      $schema: 'example',
      p2p_council: { layout: 'overlay' },
      multiverse: { subagents: { fixer: { enabled: false } } },
    };
    writeConfig(globalPath, '{"p2p_council":{"enabled":true}}');
    writeConfig(projectPath, JSON.stringify(original));
    const { view, apply } = createView(ARSENAL_FEATURES[1]);
    expect(actionRows(view)).toEqual(['→ Disable saved to the global config.json', 'Disable in this project saved to the project config.json']);
    view.handleNavigation('step-forward');
    await apply();
    expect(JSON.parse(readFileSync(projectPath, 'utf8'))).toEqual({ ...original, p2p_council: { layout: 'overlay', enabled: false } });
    expect(render(view)).toContain('State: disabled');
    expect(actionRows(view)).toEqual(['→ Enable saved to the project config.json', 'Reset project override use the global value']);
  });

  test('an untrusted project offers only the global Disable action, ignoring on-disk project config', () => {
    writeConfig(globalPath, '{"ask_user":{"enabled":true}}');
    writeConfig(projectPath, '{"ask_user":{"enabled":false}}');
    trusted = false;
    const { view } = createView();
    expect(render(view)).toContain('State: enabled');
    expect(render(view)).not.toContain(projectPath);
    expect(actionRows(view)).toEqual(['→ Disable saved to the global config.json']);
  });

  test('a malformed project file shows an error and is not changed when confirming a project action', async () => {
    const contents = '{malformed\n';
    writeConfig(projectPath, contents);
    const { view, apply, notice } = createView();
    expect(render(view)).toContain(projectPath);
    view.handleNavigation('last');
    await apply();
    expect(render(view)).toContain(`[error]  Invalid configuration in ${projectPath}`);
    expect(readFileSync(projectPath, 'utf8')).toBe(contents);
    expect(notice.changed).toBe(false);
    expect(render(view)).not.toContain(reloadFooter);
  });

  test('applies changes on reload only, and a fresh modal does not inherit the warning footer', async () => {
    const resolver = {
      findExtensionConfig: (input: Parameters<typeof PathUtil.extensionConfigPath>[0]) =>
        PathUtil.findFile(PathUtil.extensionConfigPath(input, agentDir)),
    };
    const ctx = makeContext();
    const config = new ConfigLoader();
    expect(config.initializeConfig(ctx, resolver).success).toBe(true);
    const { view, apply, notice } = createView(tmuxPopup);

    expect(render(view)).not.toContain(reloadFooter);
    await apply();
    expect(render(view)).toContain('State: enabled');
    expect(JSON.parse(readFileSync(globalPath, 'utf8'))).toEqual({ tmux_popup: { enabled: true } });
    const compact = view.render(100, 4);
    expect(compact.at(-2)?.trim()).toBe(reloadFooter);
    expect(compact.at(-1)).toContain('esc [muted]back');
    expect(renderReloadFooter(theme, notice, 100)).toEqual([`  ${reloadFooter}`]);
    expect(config.getTmuxPopup().enabled).toBe(false);

    const reopened = createView(tmuxPopup);
    expect(render(reopened.view)).not.toContain(reloadFooter);
    expect(config.getTmuxPopup().enabled).toBe(false);

    const reloaded = new ConfigLoader();
    expect(reloaded.initializeConfig(ctx, resolver).success).toBe(true);
    expect(reloaded.getTmuxPopup().enabled).toBe(true);
  });

  test('the same view can be mounted as a Settings tab or pushed and dismissed as a layer', () => {
    let tabContext: ModalTabContext | undefined;
    let disposed = false;
    const store = new ArsenalConfigStore(makeContext(), { agentDir });
    const view = new FeatureSettingsView(theme, {
      feature: askUser,
      store,
      notice: { changed: false },
      requestRender: () => undefined,
    });
    const layer = new FeatureSettingsView(theme, {
      feature: tmuxPopup,
      store,
      notice: { changed: false },
      requestRender: () => undefined,
      onDispose: () => {
        disposed = true;
      },
    });
    const dialog = new ModalDialog(tui, theme, keybindings, {
      tabs: [
        {
          label: 'Arsenal',
          render: () => ['Feature list'],
          handleNavigation: () => {},
          handleInput: () => {},
          hints: () => [],
          attach: context => {
            tabContext = context;
          },
        },
        view,
      ],
      navigation: new VimNavigationScheme(),
      cancelValue: undefined,
      onComplete: () => {},
    });

    dialog.selectTab(1);
    expect(dialog.activeTab.label).toBe('Settings');
    expect(dialog.render(100)).toContain('  [accent][bold]Ask User');
    expect(dialog.render(240).join('\n')).toContain('State: disabled');
    dialog.selectTab(0);
    tabContext?.pushLayer(layer);
    expect(dialog.render(100)).toContain('  [accent][bold]Tmux Popup');
    dialog.handleInput('\x1b');
    expect(disposed).toBe(true);
    expect(dialog.render(100)).toContain('Feature list');
  });
});
