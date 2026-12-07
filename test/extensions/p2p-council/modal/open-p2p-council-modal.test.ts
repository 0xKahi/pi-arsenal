import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ExtensionContext, KeybindingsManager, Theme } from '@earendil-works/pi-coding-agent';
import { CURSOR_MARKER } from '@earendil-works/pi-tui';
import { ArsenalConfigStore } from '../../../../src/extensions/arsenal/config-store';
import {
  buildCouncilModalFactory,
  openP2pCouncilModal,
  type P2pCouncilModalResult,
} from '../../../../src/extensions/p2p-council/modal/open-p2p-council-modal';
import { P2pCouncilState, type P2pCouncilStateDeps } from '../../../../src/extensions/p2p-council/p2p-council-state';
import { CouncilRegistry, type CouncilRegistryEntry } from '../../../../src/extensions/p2p-council/registry.util';
import type { ModalComponentFactory, ModalDialog } from '../../../../src/libs/modal';
import { PathUtil } from '../../../../src/utils/path.util';
import { createFakeVimTui, miniVimTestTheme, withIsolatedVimConfig } from '../../../libs/mini-vim-test-support';

type CouncilDialog = ModalDialog<P2pCouncilModalResult> & { dispose(): void };

const keybindings = {
  matches: (data: string, action: string) =>
    ({
      tab: 'tui.input.tab',
      up: 'tui.select.up',
      down: 'tui.select.down',
      enter: 'tui.select.confirm',
      esc: 'tui.select.cancel',
    })[data] === action,
} as unknown as KeybindingsManager;

function renderText(dialog: CouncilDialog, width = 60): string {
  return Bun.stripANSI(dialog.render(width).join('\n').replaceAll(CURSOR_MARKER, ''));
}

function makeDeps(overrides: Partial<P2pCouncilStateDeps> & { name: string; registry: CouncilRegistry }): P2pCouncilStateDeps {
  return {
    identity: { name: overrides.name, description: undefined, cwd: `/tmp/${overrides.name}` },
    getModelId: () => 'gpt-5.6-sol',
    getContextSnapshot: () => ({ tokens: 1000, contextWindow: 10000 }),
    isIdle: () => true,
    deliverBatch: () => {},
    deliverSteer: () => {},
    runRemotePrompt: () => {},
    notify: () => {},
    onChange: () => {},
    ...overrides,
  };
}

describe('buildCouncilModalFactory', () => {
  let isolated: ReturnType<typeof withIsolatedVimConfig>;
  const dialogs: CouncilDialog[] = [];
  let dir: string;
  let registry: CouncilRegistry;
  const created: P2pCouncilState[] = [];

  beforeEach(() => {
    isolated = withIsolatedVimConfig();
    dir = mkdtempSync(join(tmpdir(), 'p2p-modal-'));
    registry = new CouncilRegistry(PathUtil.findFile(dir));
  });

  afterEach(() => {
    for (const dialog of dialogs.splice(0)) dialog.dispose();
    isolated.restore();
    for (const state of created) state.dispose();
    created.length = 0;
    rmSync(dir, { recursive: true, force: true });
  });

  function makeDialog(
    factory: ModalComponentFactory<P2pCouncilModalResult>,
    done: (result: P2pCouncilModalResult) => void = () => {},
    theme: Theme = miniVimTestTheme,
  ) {
    const { tui, writes } = createFakeVimTui();
    const dialog = factory(tui, theme, keybindings, done, 'inline') as CouncilDialog;
    dialogs.push(dialog);
    return { dialog, tui, writes };
  }

  function modalOptions() {
    const ctx = { cwd: isolated.cwd, isProjectTrusted: () => true };
    return { cwd: ctx.cwd, store: new ArsenalConfigStore(ctx, { agentDir: join(dir, 'agent') }) };
  }

  function spawn(name: string): P2pCouncilState {
    const state = new P2pCouncilState(makeDeps({ name, registry }));
    created.push(state);
    return state;
  }

  test('opens on Councils and cycles through Setup and Settings in both directions', () => {
    const state = spawn('agent-a');
    const entries: CouncilRegistryEntry[] = [
      { name: 'team-a', port: 1234, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' },
    ];
    const results: P2pCouncilModalResult[] = [];
    const factory = buildCouncilModalFactory(state, entries, modalOptions());
    const { dialog } = makeDialog(factory, r => results.push(r));

    const rendered = dialog.render(60).join('\n');
    expect(rendered).toContain('Current Council: (none)');
    expect(rendered).toContain('team-a');
    expect(rendered).toContain('create new');
    expect(dialog.activeIndex).toBe(0);
    expect(dialog.activeTab.label).toBe('Councils');
    expect(rendered).toContain('Councils  Setup  Settings');

    dialog.handleInput('\t');
    expect(dialog.activeTab.label).toBe('Setup');
    expect(renderText(dialog)).toContain('Allowed harnesses: pi');
    dialog.handleInput('\t');
    expect(dialog.activeTab.label).toBe('Settings');
    const settings = renderText(dialog);
    expect(settings).toContain('  P2P Council\n');
    expect(settings).toContain('State: disabled');
    expect(settings).toContain('→ Enable');
    expect(settings).toContain('Enable in this project');
    expect(settings).not.toContain('Disable');
    expect(settings).not.toContain('Reset project override');
    for (const label of ['Multiverse', 'Ask User', 'Tmux Popup', 'create new']) expect(settings).not.toContain(label);

    dialog.handleInput('\t');
    expect(dialog.activeTab.label).toBe('Councils');
    for (const label of ['Settings', 'Setup', 'Councils']) {
      dialog.handleInput('\x1b[Z');
      expect(dialog.activeTab.label).toBe(label);
    }
  });

  test('tab keys go to the focused create-name view rather than switching tabs', () => {
    const { dialog } = makeDialog(buildCouncilModalFactory(spawn('agent-a'), [], modalOptions()));
    dialog.focused = true;
    dialog.handleInput('\r');
    dialog.handleInput('a');

    for (const key of ['\t', '\x1b[Z']) {
      dialog.handleInput(key);
      expect(dialog.activeTab.label).toBe('Councils');
      expect(renderText(dialog)).toContain('Register Council Name');
      expect(renderText(dialog)).toContain('Esc Normal');
    }
    dialog.handleInput('b');
    expect(renderText(dialog)).toContain('I ab');
  });

  test('disabling for the trusted project persists without disconnecting and warns until close', async () => {
    const state = spawn('agent-a');
    await state.createCouncil('team-a');
    const entry = registry.read('team-a');
    if (!entry) throw new Error('missing entry');
    const options = modalOptions();
    await options.store.setEnabled('p2p_council', 'global', true);
    const connectionChanges: boolean[] = [];
    const factory = buildCouncilModalFactory(state, [entry], options, connected => connectionChanges.push(connected));
    const theme = { ...miniVimTestTheme, fg: (color: string, text: string) => (color === 'warning' ? `[warning]${text}` : text) } as Theme;
    const { dialog, tui } = makeDialog(factory, undefined, theme);

    dialog.selectTab(2);
    expect(renderText(dialog)).toContain('State: enabled');
    expect(renderText(dialog)).not.toContain('project override:');
    dialog.handleInput('j');
    expect(renderText(dialog)).toContain('→ Disable in this project');
    dialog.handleInput('\r');
    const rendered = Promise.withResolvers<void>();
    tui.requestRender = () => rendered.resolve();
    await rendered.promise;

    const path = PathUtil.extensionConfigPath({ type: 'project', cwd: options.cwd });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ p2p_council: { enabled: false } });
    expect(state.isConnected()).toBe(true);
    expect(state.getCouncilName()).toBe('team-a');
    expect(connectionChanges).toEqual([]);
    const settings = renderText(dialog);
    expect(settings).toContain('State: disabled');
    expect(settings).toContain('project override:');
    expect(settings).toContain('→ Enable');
    expect(settings).toContain('Reset project override');
    expect(settings).not.toContain('Enable in this project');
    const warning = 'reload for changes to take effect';
    const expectBottomWarning = (position: number) => {
      const lines = renderText(dialog, 100).split('\n');
      expect(lines.filter(line => line.includes(warning))).toHaveLength(1);
      expect(lines.at(position)).toContain(warning);
      expect(lines.at(position)).toContain('[warning]');
    };
    expectBottomWarning(-3);
    dialog.handleInput('\x1b[Z');
    expect(dialog.activeTab.label).toBe('Setup');
    expectBottomWarning(-3);
    dialog.handleInput('\x1b[Z');
    expect(dialog.activeTab.label).toBe('Councils');
    expectBottomWarning(-3);
    dialog.handleInput('j');
    dialog.handleInput('\r');
    expect(renderText(dialog)).toContain('Register Council Name');
    expectBottomWarning(-2);

    dialog.dispose();
    const { dialog: reopened } = makeDialog(factory, undefined, theme);
    reopened.selectTab(2);
    expect(renderText(reopened)).not.toContain(warning);
  });

  test('marks the currently connected council in the title and row', async () => {
    const state = spawn('agent-a');
    await state.createCouncil('team-b');
    const entry = registry.read('team-b');
    if (!entry) throw new Error('missing entry');

    const factory = buildCouncilModalFactory(state, [entry], modalOptions());
    const { dialog } = makeDialog(factory);
    const rendered = dialog.render(60).join('\n');
    expect(rendered).toContain('Current Council: team-b (connected)');
    expect(rendered).toContain('team-b (connected)');
  });

  test('creates a council, reports connection, and closes the modal', async () => {
    const state = spawn('agent-a');
    const results: P2pCouncilModalResult[] = [];
    const connectionChanges: boolean[] = [];
    const factory = buildCouncilModalFactory(state, [], modalOptions(), connected => connectionChanges.push(connected));
    const { dialog } = makeDialog(factory, r => results.push(r));
    dialog.focused = true;

    dialog.handleInput('\r');
    expect(renderText(dialog)).toContain('Esc Normal');
    for (const char of 'jkgq-council') dialog.handleInput(char);
    dialog.handleInput('\x1b');
    const normal = renderText(dialog);
    expect(normal).toContain('N jkgq-council');
    expect(normal).toContain('Esc Back');
    expect(normal).not.toContain('Esc Normal');

    dialog.handleInput('q');
    expect(renderText(dialog)).toContain('N jkgq-council');
    expect(results).toEqual([]);
    dialog.handleInput('\r');
    await Bun.sleep(30);

    // The council name alone advances to the member-name step; nothing is created yet.
    expect(state.isConnected()).toBe(false);
    expect(results).toEqual([]);
    expect(dialog.render(60).join('\n')).toContain('agent-a');

    dialog.handleInput('\r');
    await Bun.sleep(0);
    expect(renderText(dialog)).toContain('Member Role (optional)');
    expect(state.isConnected()).toBe(false);
    expect(results).toEqual([]);

    dialog.handleInput('\r');
    await Bun.sleep(30);

    expect(results).toEqual([{ action: 'close' }]);
    expect(connectionChanges).toEqual([true]);
    expect(state.getCouncilName()).toBe('jkgq-council');
    expect(state.getSelfName()).toBe('agent-a');
  });

  test('create prefills the role and Esc returns to the edited member name before hosting', async () => {
    const rolePath = join(isolated.cwd, '.arsenal', 'p2p-role.yml');
    mkdirSync(dirname(rolePath), { recursive: true });
    writeFileSync(rolePath, 'role: inspect regressions\n');
    const state = spawn('agent-a');
    const factory = buildCouncilModalFactory(state, [], modalOptions());
    const { dialog } = makeDialog(factory);
    dialog.focused = true;

    dialog.handleInput('\r');
    for (const char of 'named-council') dialog.handleInput(char);
    dialog.handleInput('\r');
    await Bun.sleep(30);

    for (const char of '-host') dialog.handleInput(char);
    dialog.handleInput('\r');
    await Bun.sleep(0);
    expect(renderText(dialog)).toContain('inspect regressions');
    expect(state.isConnected()).toBe(false);
    for (const key of ['\t', '\x1b[Z']) {
      dialog.handleInput(key);
      expect(dialog.activeTab.label).toBe('Councils');
      expect(renderText(dialog)).toContain('Member Role (optional)');
    }
    dialog.handleInput('\x1b');
    expect(renderText(dialog)).toContain('Esc Back');
    dialog.handleInput('\x1b');
    expect(renderText(dialog)).toContain('I agent-a-host');
    expect(state.isConnected()).toBe(false);

    dialog.handleInput('\r');
    dialog.handleInput('\r');
    await Bun.sleep(30);

    expect(state.getCouncilName()).toBe('named-council');
    expect(state.getSelfName()).toBe('agent-a-host');
    expect(state.getRoster().find(member => member.isSelf)?.identity.role).toBe('inspect regressions');
    expect(state.getDefaultName()).toBe('agent-a');
  });

  test('two Esc presses from the member-name step return to a populated council-name field', async () => {
    const state = spawn('agent-a');
    const factory = buildCouncilModalFactory(state, [], modalOptions());
    const { dialog } = makeDialog(factory);
    dialog.focused = true;

    dialog.handleInput('\r');
    for (const char of 'kept-council') dialog.handleInput(char);
    dialog.handleInput('\r');
    await Bun.sleep(30);

    expect(renderText(dialog)).toContain('I agent-a');
    dialog.handleInput('\x1b');
    expect(renderText(dialog)).toContain('N agent-a');
    expect(state.isConnected()).toBe(false);

    dialog.handleInput('\x1b');

    expect(state.isConnected()).toBe(false);
    const rendered = dialog.render(60).join('\n');
    expect(rendered).toContain('kept-council');
    expect(rendered).toContain('Register Council Name');
  });

  test('a duplicate council name never reaches the member-name step', async () => {
    const host = spawn('host-a');
    await host.createCouncil('taken-council');
    const entry = registry.read('taken-council');
    if (!entry) throw new Error('missing entry');

    const state = spawn('agent-a');
    const factory = buildCouncilModalFactory(state, [entry], modalOptions());
    const { dialog } = makeDialog(factory);
    dialog.focused = true;

    dialog.handleInput('j');
    dialog.handleInput('\r');
    for (const char of 'taken-council') dialog.handleInput(char);
    dialog.handleInput('\r');
    await Bun.sleep(30);

    const rendered = dialog.render(60).join('\n');
    expect(rendered).toContain('already exists');
    expect(rendered).toContain('Register Council Name');
    expect(state.isConnected()).toBe(false);
  });

  test('Esc cancels create only once the input is in normal mode', () => {
    const state = spawn('agent-a');
    const results: P2pCouncilModalResult[] = [];
    const factory = buildCouncilModalFactory(state, [], modalOptions());
    const { dialog } = makeDialog(factory, r => results.push(r));

    dialog.handleInput('\r');
    dialog.handleInput('x');
    dialog.handleInput('\x1b');
    expect(renderText(dialog)).toContain('N x');

    dialog.handleInput('\x1b');
    expect(state.isConnected()).toBe(false);
    expect(dialog.render(60).join('\n')).toContain('create new');
    expect(results).toEqual([]);

    dialog.handleInput('\x1b');
    expect(results).toEqual([{ action: 'close' }]);
  });

  test('host disposal restores the cursor while a name input is open', async () => {
    const state = spawn('agent-a');
    const factory = buildCouncilModalFactory(state, [], modalOptions());
    const { dialog, writes } = makeDialog(factory);
    dialog.focused = true;
    dialog.handleInput('\r');
    dialog.handleInput('x');
    dialog.handleInput('\r');
    await Bun.sleep(30);
    expect(dialog.render(60).join('\n')).toContain('Create "x" as');
    expect(writes.at(-1)).toBe('\x1b[6 q');

    const previous = writes.length;
    dialog.dispose();
    dialog.dispose();
    expect(writes.slice(previous)).toEqual(['\x1b[0 q']);
    expect(state.isConnected()).toBe(false);
  });

  test('vim navigation moves selection with j/k and q closes with {action: "close"}', () => {
    const state = spawn('agent-a');
    const entries: CouncilRegistryEntry[] = [
      { name: 'team-a', port: 1, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' },
      { name: 'team-b', port: 2, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' },
    ];
    const results: P2pCouncilModalResult[] = [];
    const factory = buildCouncilModalFactory(state, entries, modalOptions());
    const { dialog } = makeDialog(factory, r => results.push(r));

    dialog.handleInput('j');
    dialog.handleInput('j');
    // Cursor should now be on "create new" (3rd row); confirm pushes its layer.
    dialog.handleInput('\r');
    expect(results).toEqual([]);
    expect(dialog.render(60).join('\n')).toContain('Register Council Name');

    const { dialog: dialog2 } = makeDialog(factory, r => results.push(r));
    dialog2.handleInput('q');
    expect(results.at(-1)).toEqual({ action: 'close' });
  });

  test('selected styling moves independently from the connected marker', async () => {
    const state = spawn('agent-a');
    await state.createCouncil('team-a');
    const connected = registry.read('team-a');
    if (!connected) throw new Error('missing entry');
    const other = { name: 'team-b', port: 2, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' };
    const recordingTheme = {
      fg: (color: string, text: string) => `[${color}]${text}[/${color}]`,
      bold: (text: string) => text,
    } as Theme;
    const factory = buildCouncilModalFactory(state, [connected, other], modalOptions());
    const { dialog } = makeDialog(factory, () => undefined, recordingTheme);

    const first = dialog.render(80).join('\n');
    expect(first).toContain('[accent]> [/accent][accent]team-a[/accent][success] (connected)[/success]');
    dialog.handleInput('j');
    const second = dialog.render(80).join('\n');
    expect(second).toContain('  team-a[success] (connected)[/success]');
    expect(second).toContain('[accent]> [/accent][accent]team-b[/accent]');
  });

  test('Setup and Settings keep the configured layout on the same dialog', async () => {
    const state = spawn('agent-a');
    const path = PathUtil.extensionConfigPath({ type: 'project', cwd: isolated.cwd });
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ p2p_council: { externalHarnesses: ['claude'] } }));
    const options: unknown[] = [];
    const ctx = {
      cwd: isolated.cwd,
      isProjectTrusted: () => true,
      ui: {
        custom: (factory: Parameters<ExtensionContext['ui']['custom']>[0], value: unknown) => {
          options.push(value);
          const { tui } = createFakeVimTui();
          return new Promise(resolve => {
            const dialog = factory(tui, miniVimTestTheme, keybindings, resolve) as CouncilDialog;
            dialogs.push(dialog);
            const border = options.length === 1 ? '─' : '╭';
            expect(dialog.activeTab.label).toBe('Councils');
            expect(renderText(dialog).startsWith(border)).toBe(true);
            dialog.handleInput('\t');
            expect(dialog.activeTab.label).toBe('Setup');
            const setup = renderText(dialog, 100);
            expect(setup.startsWith(border)).toBe(true);
            expect(setup).toContain('Allowed harnesses: pi, claude');
            dialog.handleInput('\t');
            expect(dialog.activeTab.label).toBe('Settings');
            const settings = renderText(dialog, 100);
            expect(settings.startsWith(border)).toBe(true);
            expect(settings).toContain('  P2P Council');
            expect(settings).not.toContain('enter select • esc back');
            for (const hint of ['Navigate', 'Enter Select', 'Tab Switch', 'Esc Close']) expect(settings).toContain(hint);
            dialog.handleInput('\x1b');
          });
        },
      },
    } as unknown as ExtensionContext;

    expect(await openP2pCouncilModal(ctx, state, registry, 'inline')).toEqual({ action: 'close' });
    expect(await openP2pCouncilModal(ctx, state, registry, 'overlay')).toEqual({ action: 'close' });
    expect(options).toEqual([undefined, { overlay: true, overlayOptions: { anchor: 'center', width: '85%', margin: 1 } }]);
  });

  test('confirming a council row pushes a detail layer instead of closing the dialog', () => {
    const state = spawn('agent-a');
    const entries: CouncilRegistryEntry[] = [
      { name: 'team-a', port: 1, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' },
    ];
    const results: P2pCouncilModalResult[] = [];
    const factory = buildCouncilModalFactory(state, entries, modalOptions());
    const { dialog } = makeDialog(factory, r => results.push(r));

    dialog.handleInput('\r'); // confirm the first (and only) council row
    expect(results).toEqual([]); // dialog stayed open - a layer was pushed, not a close
    const rendered = dialog.render(60).join('\n');
    // The detail layer's peek is async and this entry has no real server behind
    // it, so it renders its loading state - proof a layer was pushed over the list.
    expect(rendered).toContain('Loading...');
    expect(rendered).not.toContain('create new');
  });
});
