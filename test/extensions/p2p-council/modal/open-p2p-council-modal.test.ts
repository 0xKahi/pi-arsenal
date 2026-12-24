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
import { P2pCouncilConfigSchema } from '../../../../src/schemas/p2p-council.config.schema';
import { PathUtil } from '../../../../src/utils/path.util';
import { createFakeVimTui, miniVimTestTheme, mouse, withIsolatedVimConfig } from '../../../libs/mini-vim-test-support';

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
    identity: { name: overrides.name, cwd: `/tmp/${overrides.name}` },
    getModelId: () => 'gpt-5.6-sol',
    getContextSnapshot: () => ({ tokens: 1000, contextWindow: 10000 }),
    isIdle: () => true,
    deliverBatch: () => {},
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
    const { dialog } = makeDialog(buildCouncilModalFactory(state, entries, modalOptions()));

    const rendered = renderText(dialog);
    expect(rendered).toContain('Current Council: (none)');
    expect(rendered).toContain('team-a');
    expect(rendered).toContain('create new');
    expect(dialog.activeTab.label).toBe('Councils');

    dialog.handleInput('\t');
    expect(dialog.activeTab.label).toBe('Setup');
    expect(renderText(dialog)).toContain('Allowed harnesses: pi');
    dialog.handleInput('\t');
    expect(dialog.activeTab.label).toBe('Settings');
    const settings = renderText(dialog);
    expect(settings).toContain('P2P Council');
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
    const warning = /\breload\b/i;
    const expectBottomWarning = (position: number) => {
      const lines = renderText(dialog, 100).split('\n');
      expect(lines.filter(line => warning.test(line))).toHaveLength(1);
      expect(lines.at(position)).toMatch(warning);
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
    expect(renderText(reopened)).not.toMatch(warning);
  });

  for (const [layout, frame] of [
    ['inline', 'inline'],
    ['overlay', 'bordered'],
  ] as const) {
    test(`clicking a council name through the ${layout} root places the caret`, () => {
      const factory = buildCouncilModalFactory(spawn('agent-a'), [], modalOptions());
      const { tui } = createFakeVimTui();
      const dialog = factory(tui, miniVimTestTheme, keybindings, () => {}, frame) as CouncilDialog;
      dialogs.push(dialog);
      dialog.focused = true;
      dialog.handleInput('\r');
      for (const key of 'fixer') dialog.handleInput(key);
      const lines = renderText(dialog, 80).split('\n');
      const y = lines.findIndex(line => line.includes('fixer'));
      const x = lines[y]?.indexOf('xer') ?? -1;
      expect(x).toBeGreaterThan(0);
      expect(dialog.handleMouse(mouse('press', x, y))).toMatchObject({ focus: true });
      dialog.handleMouse(mouse('release', x, y));
      dialog.handleMouse(mouse('click', x, y, 1));
      dialog.handleInput('-');
      expect(renderText(dialog, 80)).toContain('fi-xer');
    });
  }

  test('creates a council, reports connection, and closes the modal', async () => {
    const state = spawn('agent-a');
    const results: P2pCouncilModalResult[] = [];
    const connectionChanges: boolean[] = [];
    const factory = buildCouncilModalFactory(state, [], modalOptions(), connected => connectionChanges.push(connected));
    const { dialog } = makeDialog(factory, r => results.push(r));
    dialog.focused = true;

    dialog.handleInput('\r');
    expect(renderText(dialog)).toContain('Esc Normal');
    dialog.handleInput('j');
    for (const key of ['\t', '\x1b[Z']) {
      dialog.handleInput(key);
      expect(dialog.activeTab.label).toBe('Councils');
    }
    for (const char of 'kgq-council') dialog.handleInput(char);
    dialog.handleInput('\x1b');
    expect(renderText(dialog)).toContain('N jkgq-council');
    expect(renderText(dialog)).toContain('Esc Back');

    dialog.handleInput('q');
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

  test('tab strip is bracketed with active styling following the selection', () => {
    const state = spawn('agent-a');
    const theme = { ...miniVimTestTheme, bold: (t: string) => t, fg: (c: string, t: string) => (c === 'accent' ? `<<${t}>>` : t) } as Theme;
    for (const layout of ['inline', 'bordered'] as const) {
      const { tui } = createFakeVimTui();
      const dialog = buildCouncilModalFactory(state, [], modalOptions())(tui, theme, keybindings, () => {}, layout) as CouncilDialog;
      dialogs.push(dialog);
      const expectActive = (active: string) => {
        const text = renderText(dialog, 80);
        for (const l of ['Councils', 'Setup', 'Settings']) {
          expect(text).toContain(l === active ? `<<[${l}]>>` : `[${l}]`);
          if (l !== active) expect(text).not.toContain(`<<[${l}]>>`);
        }
        expect(dialog.activeTab.label).toBe(active);
      };
      expectActive('Councils');
      for (const label of ['Setup', 'Settings', 'Councils']) {
        dialog.handleInput('\t');
        expectActive(label);
      }
      dialog.handleInput('\x1b[Z');
      expectActive('Settings');
    }
  });

  for (const mode of ['insert', 'normal'] as const) {
    for (const blank of ['', '   ']) {
      test(`blank council name (${JSON.stringify(blank)}) in ${mode} mode generates a hex name used on creation`, async () => {
        const state = spawn('agent-a');
        const { dialog } = makeDialog(buildCouncilModalFactory(state, [], modalOptions()));
        dialog.focused = true;
        dialog.handleInput('\r');
        expect(renderText(dialog)).toContain('Leave blank for an automatic name');
        for (const char of blank) dialog.handleInput(char);
        if (mode === 'normal') dialog.handleInput('\x1b');
        dialog.handleInput('\r');
        await Bun.sleep(30);

        const match = /Create "([0-9a-f]{6})" as/.exec(renderText(dialog));
        expect(match).not.toBeNull();
        const name = match?.[1] ?? '';
        expect(state.isConnected()).toBe(false);
        dialog.handleInput('\r');
        await Bun.sleep(0);
        dialog.handleInput('\r');
        await Bun.sleep(30);
        expect(state.getCouncilName()).toBe(name);
      });
    }
  }

  test('generated name stays editable after back-navigation and clearing regenerates', async () => {
    const state = spawn('agent-a');
    const { dialog } = makeDialog(buildCouncilModalFactory(state, [], modalOptions()));
    dialog.focused = true;
    dialog.handleInput('\r');
    dialog.handleInput(' ');
    dialog.handleInput('\r');
    await Bun.sleep(30);
    const first = /Create "([0-9a-f]{6})" as/.exec(renderText(dialog))?.[1];
    expect(first).toBeDefined();

    dialog.handleInput('\x1b');
    dialog.handleInput('\x1b');
    expect(renderText(dialog)).toContain(`I ${first}`);
    expect(state.isConnected()).toBe(false);

    dialog.handleInput('x');
    dialog.handleInput('\r');
    await Bun.sleep(30);
    expect(renderText(dialog)).toContain(`Create "${first}x" as`);

    dialog.handleInput('\x1b');
    dialog.handleInput('\x1b');
    for (let i = 0; i < 10; i++) dialog.handleInput('\x7f');
    dialog.handleInput('\r');
    await Bun.sleep(30);
    expect(/Create "([0-9a-f]{6})" as/.test(renderText(dialog))).toBe(true);
  });

  test('generated names retry up to five conflicts then error without advancing', async () => {
    const state = spawn('agent-a');
    const candidates: string[] = [];
    let conflicts = 4;
    state.findLiveCouncilConflict = async name => {
      candidates.push(name);
      return conflicts-- > 0 ? 'taken' : undefined;
    };
    const { dialog } = makeDialog(buildCouncilModalFactory(state, [], modalOptions()));
    dialog.handleInput('\r');
    dialog.handleInput('\r');
    await Bun.sleep(30);
    expect(candidates).toHaveLength(5);
    for (const c of candidates) expect(c).toMatch(/^[0-9a-f]{6}$/);
    expect(renderText(dialog)).toContain(`Create "${candidates[4]}" as`);

    dialog.handleInput('\x1b');
    dialog.handleInput('\x1b');
    candidates.length = 0;
    conflicts = 5;
    for (let i = 0; i < 6; i++) dialog.handleInput('\x7f');
    dialog.handleInput('\r');
    await Bun.sleep(30);
    expect(candidates).toHaveLength(5);
    const rendered = renderText(dialog);
    expect(rendered).toContain('Could not generate a free council name');
    expect(rendered).toContain('Register Council Name');
    expect(state.isConnected()).toBe(false);
  });

  test('lookup errors while generating propagate immediately', async () => {
    const state = spawn('agent-a');
    let calls = 0;
    state.findLiveCouncilConflict = async () => {
      calls++;
      throw new Error('registry down');
    };
    const { dialog } = makeDialog(buildCouncilModalFactory(state, [], modalOptions()));
    dialog.handleInput('\r');
    dialog.handleInput('\r');
    await Bun.sleep(30);
    expect(calls).toBe(1);
    expect(renderText(dialog)).toContain('registry down');
  });

  test('manual names are validated and member name stays required', async () => {
    const state = spawn('agent-a');
    const { dialog } = makeDialog(buildCouncilModalFactory(state, [], modalOptions()));
    dialog.focused = true;
    dialog.handleInput('\r');
    for (const char of 'a/b') dialog.handleInput(char);
    dialog.handleInput('\r');
    await Bun.sleep(10);
    expect(renderText(dialog)).toContain('path separators');

    for (let i = 0; i < 3; i++) dialog.handleInput('\x7f');
    for (const char of 'ok') dialog.handleInput(char);
    dialog.handleInput('\r');
    await Bun.sleep(30);
    for (let i = 0; i < 20; i++) dialog.handleInput('\x7f');
    dialog.handleInput('\r');
    expect(renderText(dialog)).toContain('Member name is required.');
    expect(state.isConnected()).toBe(false);
  });

  test('a generated name taken while editing the role fails at final creation', async () => {
    const state = spawn('agent-a');
    const { dialog } = makeDialog(buildCouncilModalFactory(state, [], modalOptions()));
    dialog.handleInput('\r');
    dialog.handleInput('\r');
    await Bun.sleep(30);
    const name = /Create "([0-9a-f]{6})" as/.exec(renderText(dialog))?.[1] ?? '';
    dialog.handleInput('\r');
    await Bun.sleep(0);
    const other = spawn('host-b');
    await other.createCouncil(name);
    dialog.handleInput('\r');
    await Bun.sleep(30);
    expect(renderText(dialog)).toContain('already exists');
    expect(state.isConnected()).toBe(false);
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

    dialog.handleInput('\r');
    for (const char of 'taken-council') dialog.handleInput(char);
    dialog.handleInput('\r');
    await Bun.sleep(30);

    const rendered = dialog.render(60).join('\n');
    expect(rendered).toContain('already exists');
    expect(rendered).toContain('Register Council Name');
    expect(state.isConnected()).toBe(false);
  });

  test('a council-name check cannot advance after Esc pops the field', async () => {
    const state = spawn('agent-a');
    const pending = Promise.withResolvers<string | undefined>();
    state.findLiveCouncilConflict = () => pending.promise;
    const { dialog } = makeDialog(buildCouncilModalFactory(state, [], modalOptions()));

    dialog.handleInput('\r');
    dialog.handleInput('x');
    dialog.handleInput('\r');
    expect(renderText(dialog)).toContain('Checking council name...');
    dialog.handleInput('\x1b');
    dialog.handleInput('\x1b');
    expect(renderText(dialog)).toContain('create new');

    pending.resolve(undefined);
    await Bun.sleep(0);
    expect(renderText(dialog)).toContain('create new');
    expect(renderText(dialog)).not.toContain('Create "x" as');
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
    expect(renderText(dialog)).toContain('agent-a');
    // Cursor shape is a terminal protocol effect, not a render styling assertion.
    expect(writes.at(-1)).toBe('\x1b[6 q');

    const previous = writes.length;
    dialog.dispose();
    dialog.dispose();
    expect(writes.slice(previous)).toEqual(['\x1b[0 q']);
    expect(state.isConnected()).toBe(false);
  });

  test('connection transitions reorder aligned rows with one accent selection', async () => {
    const state = spawn('viewer');
    const entry = { name: 'alpha', port: 1, hostPid: process.pid, createdAt: '', token: '' };
    const theme = { ...miniVimTestTheme, fg: (c: string, t: string) => (c === 'accent' ? '\x1b[31m' + t + '\x1b[0m' : t) } as Theme;
    const { dialog } = makeDialog(buildCouncilModalFactory(state, [entry], modalOptions()), undefined, theme);
    const check = (first: string, second: string) => {
      const rows = dialog.render(80).filter(row => /alpha|create new/.test(row) && !row.includes('Current Council'));
      expect(rows[0]).toContain('\x1b[31m→ \x1b[0m\x1b[31m' + first);
      expect(Bun.stripANSI(rows[0]!).indexOf(first)).toBe(Bun.stripANSI(rows[1]!).indexOf(second));
    };
    check('create new', 'alpha');
    await state.createCouncil('alpha');
    check('alpha', 'create new');
    state.disconnect();
    check('create new', 'alpha');
  });

  function kickDialog(frame: 'inline' | 'bordered') {
    const state = spawn('me');
    const entry = { name: 'team', port: 123, hostPid: 1, createdAt: '', token: '' };
    state.isConnected = () => true;
    state.getCouncilName = () => entry.name;
    state.canManageMembers = () => true;
    const peer = {
      identity: { name: 'worker', lineage: ['me'], paneId: '%1', role: 'line\n'.repeat(100) + 'last role' },
      connectionType: 'client' as const,
      isSelf: false,
      status: undefined,
    };
    state.getRoster = () => [peer];
    let calls = 0;
    state.manageMembers = async () => {
      calls++;
      throw Error('unexpected');
    };
    const { tui } = createFakeVimTui({ rows: 22 });
    const theme = { ...miniVimTestTheme, fg: (c: string, t: string) => (c === 'warning' ? '[warning]' + t : t) } as Theme;
    const dialog = buildCouncilModalFactory(state, [entry], modalOptions())(tui, theme, keybindings, () => {}, frame) as CouncilDialog;
    dialogs.push(dialog);
    const keys = (...keys: string[]) => {
      for (const key of keys) dialog.handleInput(key);
    };
    keys('\r', 'j', '\r');
    return { state, peer, keys, dialog, tui, render: () => renderText(dialog, 100), calls: () => calls };
  }

  test.each(['inline', 'bordered'] as const)('member kick choices stay pinned and cancel safely in %s', frame => {
    const { keys, render, calls, state } = kickDialog(frame);
    expect(render()).toContain('→ [warning]kick');
    for (const cancel of [['j', '\r'], ['q'], ['\x1b']]) {
      keys('\r');
      expect(render()).toContain('[warning]  Are you sure you want to kick this agent?');
      expect(render()).toContain('→ Confirm');
      expect(render()).toContain('jk Choose');
      expect(render()).toContain('Enter Select');
      expect(render()).toContain('Ctrl+u/d Page');
      keys('G');
      expect(render()).toContain('last role');
      expect(render()).toContain('→ Confirm');
      keys('\x1b[B');
      expect(render()).toContain('→ Cancel');
      keys('k', 'j', '\x1b[A');
      expect(render()).toContain('→ Confirm');
      keys(...cancel);
      expect(render()).toContain('→ [warning]kick');
    }
    state.canManageMembers = () => false;
    keys('\r');
    expect(render()).not.toContain('Confirm');
    expect(calls()).toBe(0);
  });

  test('Enter cannot submit before confirmation is painted or when a tiny viewport hides the choices', () => {
    const { keys, calls, render, tui, dialog } = kickDialog('inline');
    keys('\r', '\r');
    expect(calls()).toBe(0);
    expect(render()).toContain('→ Confirm');
    renderText(dialog, 8);
    keys('\r');
    expect(calls()).toBe(0);
    Object.assign(tui.terminal, { rows: 9 });
    expect(render()).toContain('Resize to confirm');
    keys('\r');
    expect(calls()).toBe(0);
  });

  test('Confirm submits once and returns to the live roster', async () => {
    const { state, keys, render } = kickDialog('inline');
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof state.manageMembers>>>();
    const requests: unknown[] = [];
    state.manageMembers = request => {
      requests.push(request);
      return pending.promise;
    };
    keys('\r');
    expect(render()).toContain('→ Confirm');
    keys('\r', '\r', '\x1b', '\r');
    expect(requests).toEqual([{ action: 'kick', members: [{ name: 'worker' }] }]);
    state.getRoster = () => [];
    pending.resolve({ type: 'manage_response', id: '1', action: 'kick', results: [{ name: 'worker', ok: true }] });
    await pending.promise;
    expect(render()).toContain('[Leave]');
    expect(render()).not.toContain('worker');
  });

  test.each(['leave', 'replace', 'disconnect', 'permission', 'council'])('observed %s invalidates confirmation even after recovery', reason => {
    const { state, keys, render, calls, peer } = kickDialog('inline');
    keys('\r');
    expect(render()).toContain('→ Confirm');
    const saved = {
      getRoster: state.getRoster,
      isConnected: state.isConnected,
      canManageMembers: state.canManageMembers,
      getCouncilName: state.getCouncilName,
    };
    if (reason === 'leave') state.getRoster = () => [];
    if (reason === 'replace') state.getRoster = () => [{ ...peer, identity: { ...peer.identity, paneId: '%2' } }];
    if (reason === 'disconnect') state.isConnected = () => false;
    if (reason === 'permission') state.canManageMembers = () => false;
    if (reason === 'council') state.getCouncilName = () => 'other';
    for (const listener of (state as unknown as { changeListeners: Set<() => void> }).changeListeners) listener();
    Object.assign(state, saved);
    keys('\r');
    expect(render()).toContain('Member unavailable');
    expect(calls()).toBe(0);
  });

  test('host errors remain visible without changing the roster', async () => {
    const { state, keys, render } = kickDialog('inline');
    state.manageMembers = async () => ({
      type: 'manage_response',
      id: '1',
      action: 'kick',
      results: [{ name: 'worker', ok: false, error: 'host denied' }],
    });
    keys('\r');
    expect(render()).toContain('→ Confirm');
    keys('\r');
    await Promise.resolve();
    expect(render()).toContain('host denied');
    keys('q', 'q');
    expect(render()).toContain('[worker]');
  });

  test('j/k move selection independently from the connected marker, and q closes the list', async () => {
    const state = spawn('agent-a');
    await state.createCouncil('team-a');
    const connected = registry.read('team-a');
    if (!connected) throw new Error('missing entry');
    const other = { name: 'team-b', port: 2, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' };
    const results: P2pCouncilModalResult[] = [];
    const factory = buildCouncilModalFactory(state, [connected, other], modalOptions());
    const { dialog } = makeDialog(factory, result => results.push(result));

    const expectSelection = (name: string) => {
      const lines = renderText(dialog, 80).split('\n');
      const title = lines.find(line => line.includes('Current Council'));
      expect(title).toMatch(/team-a.*\bconnected\b/);
      const rows = lines.filter(line => line !== title);
      expect(rows.find(line => line.includes('team-a'))).toMatch(/\bconnected\b/);
      expect(rows.find(line => line.includes('team-b'))).not.toMatch(/\bconnected\b/);
      expect(rows.find(line => line.trimStart().startsWith('→'))).toContain(name);
    };
    expectSelection('team-a');
    dialog.handleInput('j');
    expectSelection('team-b');
    dialog.handleInput('k');
    expectSelection('team-a');
    dialog.handleInput('j');
    dialog.handleInput('j');
    expectSelection('create new');
    dialog.handleInput('\r');
    expect(results).toEqual([]);
    expect(renderText(dialog)).toContain('Register Council Name');

    const { dialog: list } = makeDialog(factory, result => results.push(result));
    list.handleInput('q');
    expect(results).toEqual([{ action: 'close' }]);
  });

  test('opens immediately and refreshes the same dialog once live councils are listed', async () => {
    const host = spawn('host-a');
    await host.createCouncil('live-council');
    const viewer = spawn('viewer');
    const mounted = Promise.withResolvers<CouncilDialog>();
    const updated = Promise.withResolvers<void>();
    let opened = false;
    const ctx = {
      cwd: isolated.cwd,
      isProjectTrusted: () => true,
      ui: {
        custom: (factory: Parameters<ExtensionContext['ui']['custom']>[0]) =>
          new Promise(resolve => {
            const { tui } = createFakeVimTui();
            tui.requestRender = () => updated.resolve();
            const dialog = factory(tui, miniVimTestTheme, keybindings, resolve) as CouncilDialog;
            dialogs.push(dialog);
            mounted.resolve(dialog);
            opened = true;
          }),
      },
    } as unknown as ExtensionContext;

    const result = openP2pCouncilModal(ctx, viewer, registry, 'inline', P2pCouncilConfigSchema.parse({}));
    expect(opened).toBe(true);
    const dialog = await mounted.promise;
    const initial = renderText(dialog);
    expect(initial).toContain('create new');
    expect(initial).toContain('Checking for live councils');
    expect(initial).not.toContain('live-council');

    await updated.promise;
    expect(renderText(dialog)).toContain('live-council');
    for (let i = 0; i < 50 && renderText(dialog).includes('Checking for live councils'); i++) await Bun.sleep(10);
    expect(renderText(dialog)).toContain('live-council');
    expect(renderText(dialog)).not.toContain('Checking for live councils');
    dialog.handleInput('\x1b');
    expect(await result).toEqual({ action: 'close' });
  });

  test.each(['closed', 'disposed'])('ignores late listing results after the modal is %s', async lifecycle => {
    const state = spawn('agent-a');
    const entries = Promise.withResolvers<CouncilRegistryEntry[]>();
    const started = Promise.withResolvers<void>();
    const factory = buildCouncilModalFactory(state, [], {
      ...modalOptions(),
      loadLiveCouncils: () => {
        started.resolve();
        return entries.promise;
      },
    });
    const { dialog, tui } = makeDialog(factory);
    await started.promise;
    if (lifecycle === 'closed') dialog.handleInput('\x1b');
    else dialog.dispose();

    let renders = 0;
    tui.requestRender = () => {
      renders++;
    };
    entries.resolve([{ name: 'late', port: 1, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' }]);
    await Bun.sleep(0);
    expect(renders).toBe(0);
    expect(renderText(dialog)).not.toContain('late');
  });

  test('paints live councils from phase 1 while still checking, then settles and keeps selection', async () => {
    const state = spawn('agent-a');
    const mk = (name: string): CouncilRegistryEntry => ({
      name,
      port: 1,
      hostPid: process.pid,
      createdAt: new Date().toISOString(),
      token: 'test-token',
    });
    const final = Promise.withResolvers<CouncilRegistryEntry[]>();
    const phaseOne = Promise.withResolvers<(entries: CouncilRegistryEntry[]) => void>();
    const factory = buildCouncilModalFactory(state, [], {
      ...modalOptions(),
      loadLiveCouncils: options => {
        phaseOne.resolve(options?.onLiveEntries ?? (() => {}));
        return final.promise;
      },
    });
    const { dialog } = makeDialog(factory);
    const onLive = await phaseOne.promise;

    onLive([mk('alpha'), mk('beta')]);
    let text = renderText(dialog);
    expect(text).toContain('→ create new');
    expect(text.indexOf('create new')).toBeLessThan(text.indexOf('alpha'));
    dialog.activeTab.applyFilter?.('a');
    dialog.handleInput('j');
    expect(text).toContain('Checking for live councils');

    dialog.handleInput('j');
    expect(
      renderText(dialog)
        .split('\n')
        .find(line => line.trimStart().startsWith('→')),
    ).toContain('beta');
    final.resolve([mk('promoted'), mk('alpha'), mk('beta')]);
    await Bun.sleep(0);
    text = renderText(dialog);
    expect(text).not.toContain('promoted');
    expect(text).not.toContain('Checking for live councils');
    expect(text.split('\n').find(line => line.trimStart().startsWith('→'))).toContain('beta');
  });

  test('closing the modal unsubscribes a pushed CouncilDetailLayer and repeated dispose is idempotent', () => {
    const state = spawn('agent-a');
    const entries: CouncilRegistryEntry[] = [
      { name: 'team-a', port: 1, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' },
    ];
    const listeners = () => (state as unknown as { changeListeners: Set<() => void> }).changeListeners;
    const before = listeners().size;
    const { dialog } = makeDialog(buildCouncilModalFactory(state, entries, modalOptions()));

    dialog.handleInput('j');
    dialog.handleInput('\r');
    expect(listeners().size).toBe(before + 2);
    dialog.dispose();
    expect(listeners().size).toBe(before);
    dialog.dispose();
    expect(listeners().size).toBe(before);
  });

  test('Setup and Settings keep the configured layout on the same dialog', async () => {
    const state = spawn('agent-a');
    const config = P2pCouncilConfigSchema.parse({ externalHarnesses: ['claude'] });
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

    expect(await openP2pCouncilModal(ctx, state, registry, 'inline', config)).toEqual({ action: 'close' });
    expect(await openP2pCouncilModal(ctx, state, registry, 'overlay', config)).toEqual({ action: 'close' });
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

    dialog.handleInput('j');
    dialog.handleInput('\r'); // confirm the first (and only) council row
    expect(results).toEqual([]); // dialog stayed open - a layer was pushed, not a close
    const rendered = dialog.render(60).join('\n');
    // The detail layer's peek is async and this entry has no real server behind
    // it, so it renders its loading state - proof a layer was pushed over the list.
    expect(rendered).toMatch(/loading/i);
    expect(rendered).not.toContain('create new');
  });
});
