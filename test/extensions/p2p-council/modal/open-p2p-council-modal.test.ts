import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { KeybindingsManager, Theme } from '@earendil-works/pi-coding-agent';
import { CURSOR_MARKER } from '@earendil-works/pi-tui';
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

function renderText(dialog: CouncilDialog): string {
  return Bun.stripANSI(dialog.render(60).join('\n').replaceAll(CURSOR_MARKER, ''));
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
    return { dialog, writes };
  }

  function spawn(name: string): P2pCouncilState {
    const state = new P2pCouncilState(makeDeps({ name, registry }));
    created.push(state);
    return state;
  }

  test('lists live councils plus a "create new" row, and shows disconnected in the title', () => {
    const state = spawn('agent-a');
    const entries: CouncilRegistryEntry[] = [
      { name: 'team-a', port: 1234, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' },
    ];
    const results: P2pCouncilModalResult[] = [];
    const factory = buildCouncilModalFactory(state, entries, { cwd: isolated.cwd });
    const { dialog } = makeDialog(factory, r => results.push(r));

    const rendered = dialog.render(60).join('\n');
    expect(rendered).toContain('Current Council: (none)');
    expect(rendered).toContain('team-a');
    expect(rendered).toContain('create new');
  });

  test('marks the currently connected council in the title and row', async () => {
    const state = spawn('agent-a');
    await state.createCouncil('team-b');
    const entry = registry.read('team-b');
    if (!entry) throw new Error('missing entry');

    const factory = buildCouncilModalFactory(state, [entry], { cwd: isolated.cwd });
    const { dialog } = makeDialog(factory);
    const rendered = dialog.render(60).join('\n');
    expect(rendered).toContain('Current Council: team-b (connected)');
    expect(rendered).toContain('team-b (connected)');
  });

  test('creates a council, reports connection, and closes the modal', async () => {
    const state = spawn('agent-a');
    const results: P2pCouncilModalResult[] = [];
    const connectionChanges: boolean[] = [];
    const factory = buildCouncilModalFactory(state, [], { cwd: isolated.cwd }, connected => connectionChanges.push(connected));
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
    await Bun.sleep(30);

    expect(results).toEqual([{ action: 'close' }]);
    expect(connectionChanges).toEqual([true]);
    expect(state.getCouncilName()).toBe('jkgq-council');
    expect(state.getSelfName()).toBe('agent-a');
  });

  test('create flow hosts under a member name edited at the second step', async () => {
    const state = spawn('agent-a');
    const factory = buildCouncilModalFactory(state, [], { cwd: isolated.cwd });
    const { dialog } = makeDialog(factory);
    dialog.focused = true;

    dialog.handleInput('\r');
    for (const char of 'named-council') dialog.handleInput(char);
    dialog.handleInput('\r');
    await Bun.sleep(30);

    for (const char of '-host') dialog.handleInput(char);
    dialog.handleInput('\r');
    await Bun.sleep(30);

    expect(state.getCouncilName()).toBe('named-council');
    expect(state.getSelfName()).toBe('agent-a-host');
    expect(state.getDefaultName()).toBe('agent-a');
  });

  test('two Esc presses from the member-name step return to a populated council-name field', async () => {
    const state = spawn('agent-a');
    const factory = buildCouncilModalFactory(state, [], { cwd: isolated.cwd });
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
    const factory = buildCouncilModalFactory(state, [entry], { cwd: isolated.cwd });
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
    const factory = buildCouncilModalFactory(state, [], { cwd: isolated.cwd });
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
    const factory = buildCouncilModalFactory(state, [], { cwd: isolated.cwd });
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
    const factory = buildCouncilModalFactory(state, entries, { cwd: isolated.cwd });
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
    const factory = buildCouncilModalFactory(state, [connected, other], { cwd: isolated.cwd });
    const { dialog } = makeDialog(factory, () => undefined, recordingTheme);

    const first = dialog.render(80).join('\n');
    expect(first).toContain('[accent]> [/accent][accent]team-a[/accent][success] (connected)[/success]');
    dialog.handleInput('j');
    const second = dialog.render(80).join('\n');
    expect(second).toContain('  team-a[success] (connected)[/success]');
    expect(second).toContain('[accent]> [/accent][accent]team-b[/accent]');
  });

  test('forwards inline and overlay layouts to modal presentation', async () => {
    const state = spawn('agent-a');
    const options: unknown[] = [];
    const ctx = {
      cwd: isolated.cwd,
      ui: {
        custom: (_factory: unknown, value: unknown) => {
          options.push(value);
          return Promise.resolve({ action: 'close' });
        },
      },
    };

    await openP2pCouncilModal(ctx as never, state, registry, 'inline');
    await openP2pCouncilModal(ctx as never, state, registry, 'overlay');
    expect(options[0]).toBeUndefined();
    expect(options[1]).toMatchObject({ overlay: true, overlayOptions: { anchor: 'center' } });
  });

  test('confirming a council row pushes a detail layer instead of closing the dialog', () => {
    const state = spawn('agent-a');
    const entries: CouncilRegistryEntry[] = [
      { name: 'team-a', port: 1, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' },
    ];
    const results: P2pCouncilModalResult[] = [];
    const factory = buildCouncilModalFactory(state, entries, { cwd: isolated.cwd });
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
