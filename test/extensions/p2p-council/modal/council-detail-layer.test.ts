import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { KeybindingsManager } from '@earendil-works/pi-coding-agent';
import { type TUI, visibleWidth } from '@earendil-works/pi-tui';
import { CouncilDetailLayer } from '../../../../src/extensions/p2p-council/modal/council-detail-layer';
import { P2pCouncilState, type P2pCouncilStateDeps } from '../../../../src/extensions/p2p-council/p2p-council-state';
import { CouncilRegistry } from '../../../../src/extensions/p2p-council/registry.util';
import { createModalVim, type ModalVim } from '../../../../src/libs/mini-vim';
import { ModalDialog, type ModalLayer, VimNavigationScheme } from '../../../../src/libs/modal/index.ts';
import { PathUtil } from '../../../../src/utils/path.util';
import { createFakeVimTui, miniVimTestTheme, withIsolatedVimConfig } from '../../../libs/mini-vim-test-support';
import { waitFor } from '../test-support.ts';

function makeDeps(overrides: Partial<P2pCouncilStateDeps> & { name: string; registry: CouncilRegistry }): P2pCouncilStateDeps {
  return {
    identity: { name: overrides.name, cwd: `/tmp/${overrides.name}` },
    getModelId: () => 'gpt-5.6-sol',
    getContextSnapshot: () => ({ tokens: 45_000, contextWindow: 272_000 }),
    isIdle: () => true,
    deliverBatch: () => {},
    runRemotePrompt: () => {},
    notify: () => {},
    onChange: () => {},
    ...overrides,
  };
}

const ENTER = '\r';

/** Minimal stand-in for the dialog's per-tab layer stack. */
function makeTabContext() {
  const stack: ModalLayer[] = [];
  return {
    context: {
      pushLayer: (layer: ModalLayer) => {
        stack.push(layer);
      },
      popLayer: () => {
        stack.pop()?.dispose?.();
      },
    },
    top: () => stack[stack.length - 1],
    depth: () => stack.length,
  };
}

describe('CouncilDetailLayer', () => {
  let isolated: ReturnType<typeof withIsolatedVimConfig>;
  let tui: TUI;
  let vim: ModalVim;
  let renders: number;
  let dir: string;
  let registry: CouncilRegistry;
  const created: P2pCouncilState[] = [];

  beforeEach(() => {
    isolated = withIsolatedVimConfig();
    ({ tui } = createFakeVimTui());
    renders = 0;
    tui.requestRender = () => {
      renders++;
    };
    vim = createModalVim({ tui, theme: miniVimTestTheme, cwd: isolated.cwd });
    dir = mkdtempSync(join(tmpdir(), 'p2p-detail-'));
    registry = new CouncilRegistry(PathUtil.findFile(dir));
  });

  afterEach(() => {
    vim.disposeAll();
    isolated.restore();
    for (const state of created) state.dispose();
    created.length = 0;
    rmSync(dir, { recursive: true, force: true });
  });

  function spawn(name: string, overrides: Partial<P2pCouncilStateDeps> = {}): P2pCouncilState {
    const state = new P2pCouncilState(makeDeps({ name, registry, ...overrides }));
    created.push(state);
    return state;
  }

  test('peeks an unjoined council and renders host/client blocks without joining', async () => {
    const host = spawn('host-a');
    await host.createCouncil('detail-council', { harness: 'codex', variant: 'review' });
    const entry = registry.read('detail-council');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-a');
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    const viewer = spawn('viewer'); // not a member of the council
    const layer = new CouncilDetailLayer(miniVimTestTheme, tui, vim, entry, viewer, () => {});
    expect(layer.render(60, undefined).join('\n')).toContain('Loading...');

    await Bun.sleep(50);
    const rendered = layer.render(60, undefined).join('\n');
    expect(rendered).toContain('Council: detail-council');
    expect(rendered).toContain('host-a');
    expect(rendered).toContain('client-a');
    expect(rendered).toContain('→ [Join]');
    expect(rendered).toContain('model: gpt-5.6-sol');
    expect(rendered).toContain('harness: pi');
    expect(rendered).toContain('harness: codex');
    const live = new CouncilDetailLayer(miniVimTestTheme, tui, vim, entry, host, () => {});
    expect(live.render(60, undefined).join('\n')).toContain('harness: codex');
    live.dispose?.();
    expect(rendered).toContain('cwd: /tmp/host-a');
    expect(rendered).toContain('type: host');
    expect(rendered).toContain('type: client');
    expect(rendered).toContain('role: no role defined');

    // The viewer must not have joined as a member.
    expect(host.getRoster().map(r => r.identity.name)).not.toContain('viewer');
    expect(layer.hints()).toEqual([['Enter', 'Join']]);
  });

  test('shows the live roster and selected Leave action for the currently connected council', async () => {
    const host = spawn('host-a');
    await host.createCouncil('own-council');
    const entry = registry.read('own-council');
    if (!entry) throw new Error('missing entry');

    const layer = new CouncilDetailLayer(miniVimTestTheme, tui, vim, entry, host, () => {});
    await Bun.sleep(10);

    expect(layer.hints()).toEqual([['Enter', 'Leave']]);
    expect(layer.render(60, undefined).join('\n')).toContain('→ [Leave]');
    expect(layer.render(60, undefined).join('\n')).toContain('  [host-a]');
  });

  test('truncates the role preview to a single width-fitted line', async () => {
    const role = 'Coordinates detailed implementation work across multiple council members';
    const host = spawn('host-a');
    await host.createCouncil('wrapped-council', { memberRole: role });
    const entry = registry.read('wrapped-council');
    if (!entry) throw new Error('missing entry');

    const layer = new CouncilDetailLayer(miniVimTestTheme, tui, vim, entry, host, () => {});
    await Bun.sleep(10);

    const rendered = layer.render(28, undefined);
    expect(rendered.every(line => visibleWidth(line) <= 28)).toBe(true);
    expect(rendered.filter(line => line.includes('role:'))).toHaveLength(1);
    expect(rendered.join('\n')).toContain('role: Coordinates');
    expect(rendered.join('\n')).toContain('…');
    expect(rendered.join('\n')).not.toContain(role);
  });

  test('navigates between actions and members and opens full member details until Esc', async () => {
    const role = 'Coordinates detailed implementation work across multiple council members';
    const host = spawn('host-a');
    await host.createCouncil('selectable', { memberRole: role, harness: 'claude', variant: 'review', lineage: ['agent1', 'agent2'] });
    const entry = registry.read('selectable');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-a');
    await client.joinCouncil(entry);
    const keybindings = { matches: () => false } as unknown as KeybindingsManager;
    const theme = miniVimTestTheme;
    const dialog = new ModalDialog(tui, theme, keybindings, {
      tabs: [
        {
          label: 'Councils',
          attach: context => context.pushLayer(new CouncilDetailLayer(theme, tui, vim, entry, host, () => {}, undefined, context)),
          render: () => [],
          handleInput: () => {},
          handleNavigation: () => {},
          hints: () => [],
        },
      ],
      navigation: new VimNavigationScheme(),
      cancelValue: undefined,
      onComplete: () => {},
    });
    const render = () => Bun.stripANSI(dialog.render(120).join('\n'));
    expect(render()).toContain('→ [Leave]');
    dialog.handleInput('\x1b[B');
    expect(render()).toContain('→ [host-a]');
    expect(render()).toContain('harness: claude');
    expect(render()).toContain('role: Coordinates');
    dialog.handleInput('j');
    expect(render()).toContain('→ [client-a]');
    dialog.handleInput('\x1b[A');
    dialog.handleInput('k');
    expect(render()).toContain('→ [Leave]');
    dialog.handleInput('j');
    dialog.handleInput(ENTER);
    const detail = render();
    for (const text of [role, 'agent1 → agent2', 'Harness: claude', 'Variant: review', 'Model: gpt-5.6-sol', 'Type: host', 'Cwd: /tmp/host-a']) {
      expect(detail).toContain(text);
    }
    expect(detail).not.toContain('[Leave]');
    dialog.handleInput('\x1b');
    expect(render()).toContain('→ [host-a]');
    expect(host.isConnected()).toBe(true);
    dialog.handleInput(ENTER);
    expect(render()).not.toContain('kick');
    host.disconnect();
    expect(render()).not.toContain('kick');
    dialog.dispose();
  });

  test('connected detail updates live for joins, status changes, and leaves without reopening', async () => {
    const host = spawn('host-a');
    await host.createCouncil('live-council');
    const entry = registry.read('live-council');
    if (!entry) throw new Error('missing entry');
    const clientA = spawn('client-a');
    await clientA.joinCouncil(entry);

    const layer = new CouncilDetailLayer(miniVimTestTheme, tui, vim, entry, host, () => {});
    await Bun.sleep(10);
    expect(layer.render(60, undefined).join('\n')).toContain('[client-a]');
    const priorRenders = renders;

    const clientB = spawn('client-b');
    await clientB.joinCouncil(entry);
    expect(renders).toBeGreaterThan(priorRenders);
    layer.handleNavigation('last');
    expect(layer.render(60, 8).join('\n')).toContain('→ [client-b]');
    expect(layer.render(60, 8).join('\n')).toContain('type: client');

    clientB.setActiveTool('bash');
    await Bun.sleep(10);
    expect(layer.render(60, undefined).join('\n')).toContain('tool:bash');

    clientB.disconnect();
    await Bun.sleep(10);
    expect(layer.render(60, undefined).join('\n')).toContain('→ [client-a]');
    expect(layer.render(60, undefined).join('\n')).not.toContain('client-b');
    layer.dispose();
  });

  test('confirm connects to an unjoined council with authoritative grouping immediately', async () => {
    const host = spawn('host-a');
    await host.createCouncil('connect-council');
    const entry = registry.read('connect-council');
    if (!entry) throw new Error('missing entry');

    const client = spawn('client-a');
    const connectionChanges: boolean[] = [];
    const tabContext = makeTabContext();
    const layer = new CouncilDetailLayer(
      miniVimTestTheme,
      tui,
      vim,
      entry,
      client,
      () => {},
      connected => connectionChanges.push(connected),
      tabContext.context,
    );
    await Bun.sleep(10);
    expect(client.isConnected()).toBe(false);

    // Confirm pushes the member-name step; it must not join on its own.
    layer.handleNavigation('confirm');
    await Bun.sleep(10);
    expect(tabContext.depth()).toBe(1);
    expect(client.isConnected()).toBe(false);
    expect(tabContext.top()?.render(40, undefined).join('\n')).toContain('client-a');

    tabContext.top()?.handleInput(ENTER);
    expect(tabContext.depth()).toBe(2);
    expect(tabContext.top()?.render(60, undefined).join('\n')).toContain('Member Role (optional)');
    expect(client.isConnected()).toBe(false);
    tabContext.top()?.handleInput(ENTER);
    await Bun.sleep(30);

    expect(client.isConnected()).toBe(true);
    expect(tabContext.depth()).toBe(0);
    expect(connectionChanges).toEqual([true]);
    expect(client.getCouncilName()).toBe('connect-council');
    expect(layer.hints()).toEqual([['Enter', 'Leave']]);
    const rendered = layer.render(60, undefined).join('\n');
    expect(rendered).toContain('→ [Leave]');
    expect(rendered).toContain('[host-a]');
    expect(rendered).toContain('[client-a]');
    expect(rendered.indexOf('[host-a]')).toBeLessThan(rendered.indexOf('[client-a]'));
  });

  test('join prefills the role and preserves the edited name when cancelling the role step', async () => {
    const host = spawn('host-a');
    await host.createCouncil('named-join-council');
    const entry = registry.read('named-join-council');
    if (!entry) throw new Error('missing entry');

    const client = spawn('fixer');
    const tabContext = makeTabContext();
    const layer = new CouncilDetailLayer(
      miniVimTestTheme,
      tui,
      vim,
      entry,
      client,
      () => {},
      undefined,
      tabContext.context,
      () => 'review changes',
    );
    await Bun.sleep(10);

    layer.handleNavigation('confirm');
    await Bun.sleep(10);
    const step = tabContext.top();
    for (const char of ['-', 'u', 'i']) step?.handleInput(char);
    step?.handleInput(ENTER);
    await Bun.sleep(0);
    expect(tabContext.top()?.render(60, undefined).join('\n')).toContain('review changes');
    expect(tabContext.top()?.handleEscape?.()).toBe(true);
    expect(tabContext.depth()).toBe(2);
    expect(tabContext.top()?.handleEscape?.()).toBe(true);
    expect(tabContext.top()).toBe(step);
    expect(step?.render(60, undefined).join('\n')).toContain('fixer-ui');
    expect(client.isConnected()).toBe(false);

    step?.handleInput(ENTER);
    tabContext.top()?.handleInput(ENTER);
    await Bun.sleep(30);

    expect(client.getSelfName()).toBe('fixer-ui');
    expect(host.getRoster().find(member => member.identity.name === 'fixer-ui')?.identity.role).toBe('review changes');
    expect(client.getDefaultName()).toBe('fixer');
  });

  test('Esc-equivalent pop of the member-name step leaves the session unjoined', async () => {
    const host = spawn('host-a');
    await host.createCouncil('cancel-join-council');
    const entry = registry.read('cancel-join-council');
    if (!entry) throw new Error('missing entry');

    const client = spawn('client-a');
    const connectionChanges: boolean[] = [];
    const tabContext = makeTabContext();
    const layer = new CouncilDetailLayer(
      miniVimTestTheme,
      tui,
      vim,
      entry,
      client,
      () => {},
      connected => connectionChanges.push(connected),
      tabContext.context,
    );
    await Bun.sleep(10);

    layer.handleNavigation('confirm');
    await Bun.sleep(10);
    expect(tabContext.depth()).toBe(1);

    // The dialog shell pops the layer only when its Esc hook returns false.
    expect(tabContext.top()?.handleEscape?.()).toBe(true);
    expect(tabContext.depth()).toBe(1);
    expect(tabContext.top()?.handleEscape?.()).toBe(false);
    tabContext.context.popLayer();
    await Bun.sleep(20);

    expect(tabContext.depth()).toBe(0);
    expect(client.isConnected()).toBe(false);
    expect(connectionChanges).toEqual([]);
    expect(layer.render(60, undefined).join('\n')).toContain('Council: cancel-join-council');
  });

  test('confirm disconnects from the currently connected council', async () => {
    const host = spawn('host-a');
    await host.createCouncil('disconnect-council');
    const entry = registry.read('disconnect-council');
    if (!entry) throw new Error('missing entry');

    const connectionChanges: boolean[] = [];
    const tabContext = makeTabContext();
    const layer = new CouncilDetailLayer(
      miniVimTestTheme,
      tui,
      vim,
      entry,
      host,
      () => {},
      connected => connectionChanges.push(connected),
      tabContext.context,
    );
    await Bun.sleep(10);

    layer.handleNavigation('confirm');
    await Bun.sleep(30);

    // Disconnect is immediate: no member-name step is pushed.
    expect(tabContext.depth()).toBe(0);
    expect(host.isConnected()).toBe(false);
    expect(connectionChanges).toEqual([false]);
  });

  test('a failed join does not report a connection transition', async () => {
    const viewer = spawn('failed-join-viewer', { peekTimeoutMs: 50, welcomeTimeoutMs: 50 });
    const connectionChanges: boolean[] = [];
    const tabContext = makeTabContext();
    const layer = new CouncilDetailLayer(
      miniVimTestTheme,
      tui,
      vim,
      { name: 'missing-council', port: 1, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' },
      viewer,
      () => {},
      connected => connectionChanges.push(connected),
      tabContext.context,
    );
    await waitFor(() => layer.render(60, undefined).join('\n').includes('unreachable'));

    layer.handleNavigation('confirm');
    await waitFor(() => tabContext.depth() === 1);
    tabContext.top()?.handleInput(ENTER);
    await waitFor(() => tabContext.depth() === 2);
    tabContext.top()?.handleInput(ENTER);
    const joinError = /connection failed|connection closed before welcome|welcome handshake timed out/;
    await waitFor(
      () =>
        tabContext
          .top()
          ?.render(60, undefined)
          .some(line => joinError.test(line)) === true,
    );

    expect(viewer.isConnected()).toBe(false);
    expect(connectionChanges).toEqual([]);
    // The role step stays open with the failure surfaced rather than popping.
    expect(tabContext.depth()).toBe(2);
  });

  test('an unreachable council renders an error instead of hanging', async () => {
    const viewer = spawn('viewer', { peekTimeoutMs: 50 });
    const layer = new CouncilDetailLayer(
      miniVimTestTheme,
      tui,
      vim,
      { name: 'ghost-council', port: 1, hostPid: process.pid, createdAt: new Date().toISOString(), token: 'test-token' },
      viewer,
      () => {},
    );
    await waitFor(() => layer.render(60, undefined).join('\n').includes('unreachable'));
  });
});
