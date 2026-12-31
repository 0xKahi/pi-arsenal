import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dye } from '@0xkahi/cli-dye';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { ConfigProvider } from '../../../src/config/config-loader.ts';
import * as p2pCouncilExtension from '../../../src/extensions/p2p-council/p2p-council.extension.ts';
import { resolveP2pCouncilService } from '../../../src/extensions/p2p-council/p2p-council-service.ts';
import { P2pCouncilState, type P2pCouncilStateDeps } from '../../../src/extensions/p2p-council/p2p-council-state.ts';
import { CouncilRegistry } from '../../../src/extensions/p2p-council/registry.util.ts';
import type { createP2pChatTool } from '../../../src/extensions/p2p-council/tools/p2p-chat.tool.ts';
import type { createP2pCouncilTool } from '../../../src/extensions/p2p-council/tools/p2p-council.tool.ts';
import type { createP2pCouncilCreateTool } from '../../../src/extensions/p2p-council/tools/p2p-council-create.tool.ts';
import type { createP2pLsTool } from '../../../src/extensions/p2p-council/tools/p2p-ls.tool.ts';
import type { ModalDialog } from '../../../src/libs/modal/index.ts';
import { PathUtil } from '../../../src/utils/path.util.ts';
import { createFakeVimTui, miniVimTestTheme, withIsolatedVimConfig } from '../../libs/mini-vim-test-support.ts';
import { waitFor } from './test-support.ts';

type Handler = (event: unknown, ctx: ExtensionContext) => void | Promise<void>;
type CouncilDialog = Pick<ModalDialog<unknown>, 'handleInput' | 'render'> & { dispose(): void };

function makePi(initialActiveTools: string[] = ['read', 'bash'], flags: Record<string, string | boolean> = {}) {
  const sessionStartHandlers: Handler[] = [];
  const sessionShutdownHandlers: Handler[] = [];
  const handlersByEvent = new Map<string, Handler[]>();
  const registerFlagCalls: { name: string; options: Parameters<ExtensionAPI['registerFlag']>[1] }[] = [];
  const registerToolCalls: unknown[] = [];
  const exposures = new Map<string, string>();
  const registerMessageRendererCalls: { customType: string; renderer: unknown }[] = [];
  const registerCommandCalls: { name: string; options: { handler: (args: string, ctx: ExtensionContext) => Promise<void> } }[] = [];
  const sendMessageCalls: { message: Record<string, unknown>; options?: Record<string, unknown> }[] = [];
  const eventBusHandlers = new Map<string, (() => void)[]>();

  let activeTools: string[] = [...initialActiveTools];

  const pi = {
    getActiveTools: () => [...activeTools],
    setActiveTools: (names: string[]) => {
      activeTools = [...names];
    },
    on: (event: string, handler: Handler) => {
      const handlers = handlersByEvent.get(event) ?? [];
      handlers.push(handler);
      handlersByEvent.set(event, handlers);
      if (event === 'session_start') sessionStartHandlers.push(handler);
      if (event === 'session_shutdown') sessionShutdownHandlers.push(handler);
    },
    registerFlag: (name: string, options: Parameters<ExtensionAPI['registerFlag']>[1]) => {
      registerFlagCalls.push({ name, options });
    },
    getFlag: (name: string) => (registerFlagCalls.some(call => call.name === name) ? flags[name] : undefined),
    registerTool: (tool: { name: string; exposure: string }) => {
      exposures.set(tool.name, tool.exposure);
      const index = registerToolCalls.findIndex(entry => (entry as { name: string }).name === tool.name);
      if (index < 0) registerToolCalls.push(tool);
      else registerToolCalls[index] = tool;
    },
    registerCommand: (name: string, options: { handler: (args: string, ctx: ExtensionContext) => Promise<void> }) => {
      registerCommandCalls.push({ name, options });
    },
    registerMessageRenderer: (customType: string, renderer: unknown) => {
      registerMessageRendererCalls.push({ customType, renderer });
    },
    sendMessage: (message: Record<string, unknown>, options?: Record<string, unknown>) => {
      sendMessageCalls.push({ message, options });
    },
    sendUserMessage: () => {
      throw new Error('remote prompts must use custom p2p messages');
    },
    events: {
      on: (channel: string, handler: () => void) => {
        const list = eventBusHandlers.get(channel) ?? [];
        list.push(handler);
        eventBusHandlers.set(channel, list);
        return () => {};
      },
      emit: () => {},
    },
  } as unknown as ExtensionAPI;

  return {
    pi,
    getActiveTools: () => [...activeTools],
    emitSessionStart: async (ctx: ExtensionContext, reason = 'startup') => {
      // Pi snapshots the handler list before dispatching, so a handler registered during
      // dispatch (e.g. activateP2pCouncil's session_start gate) must not receive this event.
      for (const handler of [...sessionStartHandlers]) await handler({ type: 'session_start', reason }, ctx);
    },
    registerFlagCalls,
    sessionStartHandlers,
    sessionShutdownHandlers,
    handlersByEvent,
    registerToolCalls,
    expectExposures(enabled: boolean, connected = false, mux = false) {
      expect(Object.fromEntries(exposures)).toEqual({
        p2p_chat: enabled && connected ? 'direct' : 'hidden',
        p2p_ls: 'hidden',
        p2p_council: 'hidden',
        p2p_council__create: enabled ? 'codemode' : 'hidden',
        p2p_council__ls: enabled ? 'codemode' : 'hidden',
        p2p_council__add: enabled && mux ? 'codemode' : 'hidden',
        p2p_council__kick: enabled && mux ? 'codemode' : 'hidden',
      });
    },
    registerMessageRendererCalls,
    registerCommandCalls,
    sendMessageCalls,
    eventBusHandlers,
  };
}

function makeCtx(
  cwd: string,
  opts: {
    notifyCalls?: { message: string; type?: string }[];
    setWidgetCalls?: unknown[];
    getContextUsage?: ExtensionContext['getContextUsage'];
    custom?: (...args: unknown[]) => Promise<unknown>;
    isIdle?: () => boolean;
  } = {},
): ExtensionContext {
  const notifyCalls = opts.notifyCalls ?? [];
  const setWidgetCalls = opts.setWidgetCalls ?? [];
  return {
    cwd,
    mode: 'tui',
    isProjectTrusted: () => true,
    isIdle: opts.isIdle ?? (() => true),
    getContextUsage: opts.getContextUsage ?? (() => undefined),
    model: { id: 'gpt-5.6-sol', name: 'GPT-5.6 Sol' } as never,
    ui: {
      notify: (message: string, type?: string) => notifyCalls.push({ message, type }),
      setWidget: (...args: unknown[]) => setWidgetCalls.push(args),
      input: async () => undefined,
      custom: opts.custom,
    },
  } as unknown as ExtensionContext;
}

function makeModalCtx(cwd: string) {
  const setWidgetCalls: unknown[] = [];
  let openings = 0;
  let dialog: CouncilDialog | undefined;
  const { tui } = createFakeVimTui();
  const keybindings = { matches: (data: string, action: string) => data === 'enter' && action === 'tui.select.confirm' };
  const ctx = makeCtx(cwd, {
    setWidgetCalls,
    custom: factory =>
      new Promise(resolve => {
        openings++;
        dialog = (factory as (tui: unknown, theme: unknown, keybindings: unknown, done: (result: unknown) => void) => CouncilDialog)(
          tui,
          miniVimTestTheme,
          keybindings,
          result => {
            dialog?.dispose();
            dialog = undefined;
            resolve(result);
          },
        );
      }),
  });
  const find = async (visibleText: string) => {
    await waitFor(() => dialog?.render(100).some(line => dye.strip(line).includes(visibleText)) === true);
    if (!dialog) throw new Error('modal did not open');
    return dialog;
  };
  const confirm = async (visibleText: string) => (await find(visibleText)).handleInput('\r');
  return { ctx, find, confirm, setWidgetCalls, openings: () => openings, current: () => dialog };
}

function makeStateDeps(name: string, registry: CouncilRegistry): P2pCouncilStateDeps {
  return {
    registry,
    identity: { name, cwd: `/tmp/${name}` },
    getModelId: () => 'test-model',
    getContextSnapshot: () => undefined,
    isIdle: () => true,
    deliverBatch: () => {},
    runRemotePrompt: () => {},
    notify: () => {},
    onChange: () => {},
  };
}

let configEnabled = false;
const config: ConfigProvider = {
  getP2pCouncil: () => ({
    enabled: configEnabled,
    layout: 'inline',
    widget: { default_view: 'full' },
    councilLayout: { layout: 'default', float: { width: 0.7, height: 0.7, layout: 'vertical' } },
    externalHarnesses: [],
    variants: { pi: {}, claude: {}, gemini: {}, codex: {} },
  }),
  getTmuxPopup: () => ({ enabled: false, width: 50, height: 50, fileCommand: 'nvim' }),
  getMultiverse: () => ({
    enabled: false,
    defaultAgent: 'default',
    maxConcurrency: 5,
    subagents: { explorer: { enabled: true }, fixer: { enabled: true }, visualizer: { enabled: true } },
  }),
};

function mockConfig(enabled: boolean) {
  configEnabled = enabled;
}

describe('registerP2pCouncil lazy activation', () => {
  const selectionKey = Symbol.for('pi-arsenal.p2p-council.widget-selection');
  let cwd: string;
  let registryDir: string;
  let registry: CouncilRegistry;
  let isolated: ReturnType<typeof withIsolatedVimConfig>;
  const muxEnvKeys = ['REX_BLOCK', 'TMUX', 'TMUX_PANE'] as const;
  let previousMuxEnv: (string | undefined)[];

  // Bun's os.homedir() does not follow changes to process.env.HOME on macOS.
  const registerP2pCouncil = (pi: ExtensionAPI, deps: { config: ConfigProvider }) =>
    p2pCouncilExtension.registerP2pCouncil(pi, { ...deps, registry });
  const activateP2pCouncil = (pi: ExtensionAPI, ctx: ExtensionContext, deps: { config: ConfigProvider }) =>
    p2pCouncilExtension.activateP2pCouncil(pi, ctx, { ...deps, registry });

  beforeEach(() => {
    registryDir = mkdtempSync(join(tmpdir(), 'p2p-extension-'));
    registry = new CouncilRegistry(PathUtil.findFile(registryDir));
    isolated = withIsolatedVimConfig();
    cwd = join(isolated.cwd, `p2p-ext-${Math.random().toString(36).slice(2)}`);
    configEnabled = false;
    previousMuxEnv = muxEnvKeys.map(key => process.env[key]);
    for (const key of muxEnvKeys) delete process.env[key];
  });

  afterEach(() => {
    muxEnvKeys.forEach((key, index) => {
      const value = previousMuxEnv[index];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
    resolveP2pCouncilService()?.dispose();
    Reflect.deleteProperty(globalThis, Symbol.for('pi-arsenal.p2p-council.auto-join-attempted'));
    Reflect.deleteProperty(globalThis, selectionKey);
    isolated.restore();
    rmSync(registryDir, { recursive: true, force: true });
  });

  it('auto-joins a live council with CLI overrides and environment fallbacks and activates its tools', async () => {
    mockConfig(true);
    const host = new P2pCouncilState(makeStateDeps('auto-join-host', registry));
    const spawnEnv = {
      PI_COUNCIL_LINEAGE: '["env-ancestor"]',
      PI_COUNCIL_PANE_ID: '%42',
      PI_COUNCIL_MUX: 'rex',
      PI_COUNCIL_VARIANT: 'fast',
    };
    const previousEnv = Object.keys(spawnEnv).map(name => [name, process.env[name]] as const);
    Object.assign(process.env, spawnEnv, { TMUX: 'mux-server', TMUX_PANE: '%42' });
    try {
      expect(await host.createCouncil('auto-join-council')).toEqual({ success: true });
      const memberRole = 'Researcher\nRead-only';
      const runtime = makePi(['read', 'bash'], {
        council: 'auto-join-council',
        'council-member-name': 'auto-join-member',
        'council-member-role': memberRole,
        'council-lineage': '["auto-join-host"]',
        'council-mux': 'tmux',
      });
      registerP2pCouncil(runtime.pi, { config });
      const flagNames = [
        'council',
        'council-member-name',
        'council-member-role',
        'council-lineage',
        'council-pane-id',
        'council-mux',
        'council-variant',
      ];
      expect(runtime.registerFlagCalls.map(({ name, options }) => [name, options.type])).toEqual(flagNames.map(name => [name, 'string']));
      await runtime.emitSessionStart(makeCtx(cwd));

      expect(resolveP2pCouncilService()?.getCouncilName()).toBe('auto-join-council');
      expect(host.getRoster().find(entry => entry.identity.name === 'auto-join-member')?.identity).toMatchObject({
        role: memberRole,
        lineage: ['auto-join-host'],
        paneId: '%42',
        mux: 'tmux',
        variant: 'fast',
      });
      expect(runtime.getActiveTools()).toEqual(['read', 'bash', 'p2p_chat']);
      runtime.expectExposures(true, true, true);
    } finally {
      host.dispose();
      for (const [name, value] of previousEnv) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it.each([undefined, 'tmux', 'rex'])('auto-join uses a detected pane only for the matching mux (configured: %s)', async mux => {
    mockConfig(true);
    const host = new P2pCouncilState(makeStateDeps('host', registry));
    const paneEnv = process.env.PI_COUNCIL_PANE_ID;
    const muxEnv = process.env.PI_COUNCIL_MUX;
    delete process.env.PI_COUNCIL_PANE_ID;
    delete process.env.PI_COUNCIL_MUX;
    Object.assign(process.env, { TMUX: 'mux-server', TMUX_PANE: '%42' });
    try {
      expect(await host.createCouncil('detected-pane')).toEqual({ success: true });
      const runtime = makePi([], { council: 'detected-pane', 'council-member-name': 'worker', ...(mux ? { 'council-mux': mux } : {}) });
      registerP2pCouncil(runtime.pi, { config });
      await runtime.emitSessionStart(makeCtx(cwd));
      const worker = host.getRoster().find(entry => entry.identity.name === 'worker');
      expect(worker?.identity.mux).toBe(mux ?? 'tmux');
      expect(worker?.identity.paneId).toBe(mux === 'rex' ? undefined : '%42');
    } finally {
      host.dispose();
      if (paneEnv !== undefined) process.env.PI_COUNCIL_PANE_ID = paneEnv;
      if (muxEnv !== undefined) process.env.PI_COUNCIL_MUX = muxEnv;
    }
  });

  it('warns for a missing auto-join council and does not retry after reload', async () => {
    mockConfig(true);
    const runtime = makePi(['read', 'bash', 'p2p_chat'], { council: 'missing-council' });
    const notifyCalls: { message: string; type?: string }[] = [];
    const ctx = makeCtx(cwd, { notifyCalls });
    registerP2pCouncil(runtime.pi, { config });

    await runtime.emitSessionStart(ctx);
    expect(notifyCalls).toEqual([{ message: expect.stringContaining('missing-council'), type: 'warning' }]);
    expect(resolveP2pCouncilService()?.isConnected()).toBe(false);
    expect(runtime.getActiveTools()).toEqual(['read', 'bash']);
    expect(runtime.registerCommandCalls.map(call => call.name)).toContain('p2p-council');

    runtime.sessionShutdownHandlers[0]?.({ type: 'session_shutdown', reason: 'reload' }, ctx);
    const replacement = makePi(['read', 'bash'], { council: 'missing-council' });
    registerP2pCouncil(replacement.pi, { config });
    await replacement.emitSessionStart(ctx, 'reload');
    expect(notifyCalls).toHaveLength(1);
  });

  it('registers history renderers before reading config and keeps them when disabled', async () => {
    let configReads = 0;
    const countingConfig: ConfigProvider = {
      ...config,
      getP2pCouncil: () => {
        configReads++;
        return config.getP2pCouncil();
      },
    };
    const runtime = makePi(['read', 'bash', 'p2p_council']);
    const { registerToolCalls, registerMessageRendererCalls, registerCommandCalls, eventBusHandlers } = runtime;

    registerP2pCouncil(runtime.pi, { config: countingConfig });
    expect(configReads).toBe(0);
    runtime.expectExposures(false);
    expect(registerMessageRendererCalls).toEqual([{ customType: 'p2p_council', renderer: expect.any(Function) }]);

    await runtime.emitSessionStart(makeCtx(cwd), 'resume');
    expect(configReads).toBeGreaterThan(0);
    runtime.expectExposures(false);
    const council = (registerToolCalls as ReturnType<typeof createP2pCouncilTool>[]).find(tool => tool.name === 'p2p_council');
    const restoredCouncil = council?.renderResult?.(
      { content: [{ type: 'text', text: 'saved output' }], details: { action: 'kick', results: [{ name: 'former-peer', ok: true }] } },
      { expanded: false, isPartial: false },
      miniVimTestTheme,
      undefined as never,
    );
    const councilText = dye.strip(restoredCouncil?.render(80).join('\n') ?? '');
    expect(councilText).toContain('kick');
    expect(councilText).toContain('former-peer');
    const chat = (registerToolCalls as ReturnType<typeof createP2pChatTool>[]).find(tool => tool.name === 'p2p_chat');
    const restoredChat = chat?.renderResult?.(
      {
        content: [{ type: 'text', text: 'saved output' }],
        details: { kind: 'batch', entries: [{ to: 'former-peer', state: 'success', wait: false, harness: 'pi', delivery: 'sent' }], omitted: 0 },
      },
      { expanded: false, isPartial: false },
      miniVimTestTheme,
      undefined as never,
    );
    const chatText = dye.strip(restoredChat?.render(80).join('\n') ?? '');
    expect(chatText).toContain('former-peer');
    expect(chatText).toContain('sent');
    expect(runtime.getActiveTools()).toEqual(['read', 'bash']);
    expect(registerCommandCalls).toHaveLength(0);
    expect(eventBusHandlers.size).toBe(0);
    expect(resolveP2pCouncilService()).toBeUndefined();
  });

  it.each(['rex', 'tmux'] as const)('gates tools by connection and enables management only inside %s', async mux => {
    mockConfig(true);
    if (mux === 'rex') process.env.REX_BLOCK = 'block-1';
    else Object.assign(process.env, { TMUX: 'mux-server', TMUX_PANE: '%42' });

    const runtime = makePi(['read', 'bash', 'p2p_chat', 'p2p_ls', 'p2p_council']);
    registerP2pCouncil(runtime.pi, { config });
    const ctx = makeCtx(cwd);
    await runtime.emitSessionStart(ctx);
    expect(runtime.getActiveTools()).toEqual(['read', 'bash']);

    const state = resolveP2pCouncilService();
    if (!state) throw new Error('missing p2p service');
    expect(state.isConnected()).toBe(false);
    runtime.expectExposures(true, false, true);
    const create = (runtime.registerToolCalls as ReturnType<typeof createP2pCouncilCreateTool>[]).find(tool => tool.name === 'p2p_council__create');
    const result = await create?.execute('id', {}, undefined, undefined, undefined as never);
    expect(result?.structuredContent).toMatchObject({ ok: true });
    runtime.expectExposures(true, true, true);
    expect(runtime.getActiveTools()).toEqual(['read', 'bash', 'p2p_chat']);

    await runtime.emitSessionStart(ctx, 'resume');
    expect(runtime.getActiveTools()).toEqual(['read', 'bash', 'p2p_chat']);
    runtime.expectExposures(true, true, true);

    for (const key of muxEnvKeys) delete process.env[key];
    await runtime.emitSessionStart(ctx, 'resume');
    expect(runtime.getActiveTools()).toEqual(['read', 'bash', 'p2p_chat']);
    runtime.expectExposures(true, true, false);
    expect(runtime.registerCommandCalls.map(call => call.name)).toEqual(['p2p-council']);
    expect(runtime.registerToolCalls).toHaveLength(7);
  });

  it('uses the replacement config for p2p_council__ls and client-routed management on a preserved host', async () => {
    mockConfig(true);
    const runtime = makePi();
    const ctx = makeCtx(cwd);
    const host = activateP2pCouncil(runtime.pi, ctx, { config }).state;
    await host.createCouncil('live-config-council');
    runtime.sessionShutdownHandlers[0]?.({ type: 'session_shutdown', reason: 'reload' }, ctx);
    const entry = registry.read('live-config-council');
    if (!entry) throw new Error('missing council entry');

    const replacement = makePi();
    const replacementConfig: ConfigProvider = {
      ...config,
      getP2pCouncil: () => ({ ...config.getP2pCouncil(), externalHarnesses: ['claude'] }),
    };
    registerP2pCouncil(replacement.pi, { config: replacementConfig });
    await replacement.emitSessionStart(ctx, 'reload');

    const ls = (replacement.registerToolCalls as ReturnType<typeof createP2pLsTool>[]).find(tool => tool.name === 'p2p_council__ls');
    const roster = await ls?.execute('id', {}, undefined, undefined, undefined as never);
    expect(roster?.details.allowedHarnesses).toEqual(['pi', 'claude']);

    const client = new P2pCouncilState(makeStateDeps('live-config-client', registry));
    try {
      expect(await client.joinCouncil(entry)).toMatchObject({ success: true });
      // The invalid variant fails after the replacement config allows Claude, without spawning.
      const response = await client.manageMembers({ action: 'add', members: [{ name: 'peer', harness: 'claude', variant: 'unknown' }] });
      expect(response.results).toEqual([{ name: 'peer', ok: false, error: expect.stringContaining('Unknown claude variant') }]);
    } finally {
      client.dispose();
    }
  });

  it('activates on modal create inside rex and deactivates on manual disconnect', async () => {
    mockConfig(true);
    process.env.REX_BLOCK = 'block-1';
    const runtime = makePi();
    const { ctx, find, confirm } = makeModalCtx(cwd);
    registerP2pCouncil(runtime.pi, { config });
    await runtime.emitSessionStart(ctx);
    const command = runtime.registerCommandCalls.find(call => call.name === 'p2p-council');
    if (!command) throw new Error('missing p2p-council command');

    const commandPromise = command.options.handler('', ctx);
    await confirm('create new');
    const nameDialog = await find('Council Name');
    for (const char of 'transition-council') nameDialog.handleInput(char);
    nameDialog.handleInput('\r');
    await confirm('Create "transition-council"');
    await confirm('Member Role');
    await commandPromise;
    expect(runtime.getActiveTools()).toEqual(['read', 'bash', 'p2p_chat']);
    runtime.expectExposures(true, true, true);

    const disconnectPromise = command.options.handler('', ctx);
    await confirm('→ transition-council');
    await confirm('[Leave]');
    await disconnectPromise;
    expect(runtime.getActiveTools()).toEqual(['read', 'bash']);
    runtime.expectExposures(true, false, true);
  });

  it('toggles tools without duplicate entries across repeated modal join/disconnect cycles', async () => {
    mockConfig(true);
    const host = new P2pCouncilState(makeStateDeps('cycle-host', registry));
    await host.createCouncil('cycle-council');

    const runtime = makePi();
    const { ctx, confirm, find } = makeModalCtx(cwd);
    registerP2pCouncil(runtime.pi, { config });
    await runtime.emitSessionStart(ctx);
    const command = runtime.registerCommandCalls.find(call => call.name === 'p2p-council');
    if (!command) throw new Error('missing p2p-council command');

    try {
      for (let cycle = 0; cycle < 2; cycle++) {
        const joinPromise = command.options.handler('', ctx);
        (await find('cycle-council')).handleInput('j');
        await confirm('→ cycle-council');
        await confirm('[Join]');
        await confirm('Join "cycle-council"');
        await confirm('Member Role');
        await joinPromise;
        expect(runtime.getActiveTools()).toEqual(['read', 'bash', 'p2p_chat']);
        runtime.expectExposures(true, true, false);

        const disconnectPromise = command.options.handler('', ctx);
        await confirm('→ cycle-council');
        await confirm('[Leave]');
        await disconnectPromise;
        expect(runtime.getActiveTools()).toEqual(['read', 'bash']);
        runtime.expectExposures(true, false, false);
      }
    } finally {
      host.dispose();
    }
  });

  it('still registers codemode tools when active tool selection is unavailable', async () => {
    mockConfig(true);
    const runtime = makePi();
    runtime.pi.getActiveTools = () => {
      throw new Error('unavailable');
    };
    registerP2pCouncil(runtime.pi, { config });
    await runtime.emitSessionStart(makeCtx(cwd));
    runtime.expectExposures(true);
  });

  it('keeps tools active during automatic host-loss promotion churn', async () => {
    mockConfig(true);
    const host = new P2pCouncilState(makeStateDeps('promotion-host', registry));
    await host.createCouncil('promotion-council');
    const entry = registry.read('promotion-council');
    if (!entry) throw new Error('missing promotion council');

    const runtime = makePi();
    registerP2pCouncil(runtime.pi, { config });
    await runtime.emitSessionStart(makeCtx(cwd));
    const state = resolveP2pCouncilService();
    if (!state) throw new Error('missing service');
    await state.joinCouncil(entry);
    await runtime.emitSessionStart(makeCtx(cwd));
    expect(runtime.getActiveTools()).toContain('p2p_chat');

    host.dispose();
    await waitFor(() => !state.isConnected());
    const create = (runtime.registerToolCalls as ReturnType<typeof createP2pCouncilCreateTool>[]).find(tool => tool.name === 'p2p_council__create');
    const result = await create?.execute('id', {}, undefined, undefined, undefined as never);
    expect(result?.structuredContent).toEqual({ ok: false, error: 'already_connected' });
    expect(state.hasCouncilMembership()).toBe(true);
    await runtime.emitSessionStart(makeCtx(cwd), 'resume');
    expect(runtime.getActiveTools()).toEqual(['read', 'bash', 'p2p_chat']);
    runtime.expectExposures(true, true, false);
  });

  it('delivers attributed triggering batches and remote prompts without membership notices', async () => {
    mockConfig(true);
    const runtime = makePi();
    let idle = true;
    const activation = activateP2pCouncil(runtime.pi, makeCtx(cwd, { isIdle: () => idle }), { config });
    const councilName = `presentation-${Math.random().toString(36).slice(2)}`;
    await activation.state.createCouncil(councilName);
    const entry = registry.read(councilName);
    if (!entry) throw new Error('missing presentation council');
    const client = new P2pCouncilState(makeStateDeps('remote-peer', registry));

    try {
      expect(await client.joinCouncil(entry)).toMatchObject({ success: true });
      expect(runtime.sendMessageCalls).toHaveLength(0);

      client.sendChat(activation.state.getSelfName(), 'turn content');
      await waitFor(() => runtime.sendMessageCalls.length >= 1);
      expect(runtime.sendMessageCalls).toHaveLength(1);
      expect(runtime.sendMessageCalls[0]).toEqual({
        message: {
          customType: 'p2p_council',
          content: expect.stringContaining('turn content'),
          display: true,
          details: {
            kind: 'batch',
            delivery: 'trigger_when_idle',
            items: [{ from: 'remote-peer', content: 'turn content' }],
          },
        },
        options: { triggerTurn: true },
      });
      expect(runtime.sendMessageCalls[0]?.message.content).toContain('remote-peer');

      const replyPromise = client.askPrompt(activation.state.getSelfName(), 'remote work');
      await waitFor(() => runtime.sendMessageCalls.length >= 2);
      expect(runtime.sendMessageCalls).toHaveLength(2);
      expect(runtime.sendMessageCalls[1]).toEqual({
        message: {
          customType: 'p2p_council',
          content: expect.stringContaining('remote work'),
          display: true,
          details: {
            kind: 'remote_prompt',
            delivery: 'remote_prompt',
            items: [{ from: 'remote-peer', content: 'remote work' }],
          },
        },
        options: { triggerTurn: true },
      });
      expect(runtime.sendMessageCalls[1]?.message.content).toContain('remote-peer');
      runtime.handlersByEvent.get('agent_end')?.[0]?.(
        {
          messages: [
            { role: 'assistant', content: [{ type: 'text', text: 'draft' }] },
            { role: 'assistant', content: [{ type: 'text', text: 'final response' }] },
          ],
        },
        makeCtx(cwd),
      );
      expect(await replyPromise).toMatchObject({ response: 'final response', from: activation.state.getSelfName() });

      idle = false;
      const countBeforeBusyAsk = runtime.sendMessageCalls.length;
      expect(await client.askPrompt(activation.state.getSelfName(), 'should not inject')).toMatchObject({ error: expect.stringMatching(/busy/i) });
      expect(runtime.sendMessageCalls).toHaveLength(countBeforeBusyAsk);
    } finally {
      client.dispose();
      activation.state.dispose();
    }
  });

  it('opens one inline confirmation from the widget and returns to the editor on cancel and success', async () => {
    mockConfig(true);
    process.env.REX_BLOCK = 'block-1';
    const runtime = makePi();
    const { ctx, find, setWidgetCalls, openings, current } = makeModalCtx(cwd);
    const { state } = activateP2pCouncil(runtime.pi, ctx, { config });
    await state.createCouncil('widget-kick');
    const self = state.getRoster()[0]!;
    let roster = [self, { ...self, isSelf: false, identity: { name: 'worker', lineage: [state.getSelfName()] } }];
    state.getRoster = () => roster;
    let requests = 0;
    state.manageMembers = async () => {
      requests++;
      roster = [self];
      state.setActiveTool('changed');
      return { type: 'manage_response', action: 'kick', id: '1', results: [{ name: 'worker', ok: true }] };
    };
    const factory = (setWidgetCalls[0] as unknown[])[1] as (
      t: unknown,
      theme: unknown,
    ) => { render: (width: number) => string[]; handleMouse: (event: unknown) => void };
    const widget = factory(createFakeVimTui().tui, { ...miniVimTestTheme, underline: (text: string) => text });
    const esc = String.fromCharCode(27);
    const kittySlot = new RegExp(`${esc}_G[^${esc}]*${esc}\\\\${esc}\\[2C`, 'g');
    const click = () =>
      widget.handleMouse({
        type: 'click',
        button: 'left',
        width: 120,
        x: Bun.stringWidth(widget.render(120)[2]!.replace(kittySlot, '  ').split('kick')[0]!),
        y: 2,
      });
    click();
    click();
    expect(openings()).toBe(1);
    const dialog = await find('→ Confirm');
    expect(dialog.render(100)[0]).toStartWith('─');
    expect(requests).toBe(0);
    dialog.handleInput('q');
    await Bun.sleep(0);
    expect(current()).toBeUndefined();
    expect(requests).toBe(0);
    click();
    expect(openings()).toBe(2);
    (await find('→ Confirm')).handleInput('\r');
    await Bun.sleep(0);
    expect(requests).toBe(1);
    expect(current()).toBeUndefined();
    expect(widget.render(120).join('')).not.toContain('worker');
  });

  it('keeps a clicked view on reconnect and reload without changing the configured default', async () => {
    mockConfig(true);
    const setWidgetCalls: unknown[] = [];
    const ctx = makeCtx(cwd, { setWidgetCalls });
    const settings = config.getP2pCouncil();
    Object.freeze(settings.widget);
    const deps = { config: { ...config, getP2pCouncil: () => settings } };
    const { state } = activateP2pCouncil(makePi().pi, ctx, deps);
    const mount = () => {
      const factory = (setWidgetCalls.at(-1) as unknown[])[1] as (
        tui: unknown,
        theme: unknown,
      ) => {
        render: (width: number) => string[];
        handleMouse: (event: unknown) => void;
      };
      return factory(createFakeVimTui().tui, miniVimTestTheme);
    };
    await state.createCouncil('first');
    const widget = mount();
    expect(widget.render(100)).toHaveLength(3);
    widget.handleMouse({ type: 'click', button: 'left', x: 4, y: 0, width: 100 });
    expect(widget.render(100)).toHaveLength(1);
    state.disconnect();
    await state.createCouncil('second');
    expect(mount().render(100)).toHaveLength(1);
    activateP2pCouncil(makePi().pi, makeCtx(cwd, { setWidgetCalls }), deps);
    expect(mount().render(100)).toHaveLength(1);
    expect(settings.widget.default_view).toBe('full');
  });

  it('initializes the configured selection when a non-TUI runtime first enters TUI mode', async () => {
    mockConfig(true);
    const runtime = makePi();
    const initial: ConfigProvider = {
      ...config,
      getP2pCouncil: () => ({ ...config.getP2pCouncil(), widget: { default_view: 'compact' } }),
    };
    const { state } = activateP2pCouncil(runtime.pi, { ...makeCtx(cwd), mode: 'rpc' }, { config: initial });
    await state.createCouncil('first');
    expect(Reflect.has(globalThis, selectionKey)).toBe(false);
    await runtime.emitSessionStart(makeCtx(cwd));
    expect(Reflect.get(globalThis, selectionKey)).toEqual({ view: 'compact' });
  });

  it.each(['compact', 'full'] as const)('initializes %s once across reconnect and runtime replacement', async view => {
    mockConfig(true);
    const initial: ConfigProvider = {
      ...config,
      getP2pCouncil: () => ({ ...config.getP2pCouncil(), widget: { default_view: view } }),
    };
    const { state } = activateP2pCouncil(makePi().pi, makeCtx(cwd), { config: initial });
    const selection = Reflect.get(globalThis, selectionKey);
    expect(selection).toEqual({ view });
    await state.createCouncil('first');
    state.disconnect();
    await state.createCouncil('second');
    activateP2pCouncil(makePi().pi, makeCtx(cwd), { config });
    expect(Reflect.get(globalThis, selectionKey)).toBe(selection);
    expect(selection.view).toBe(view);
  });

  it('registers the widget once per connection and uses the latest pushed context snapshot', async () => {
    mockConfig(true);
    const runtime = makePi();
    const setWidgetCalls: unknown[] = [];
    let contextReads = 0;
    let tokens = 10;
    const ctx = makeCtx(cwd, {
      setWidgetCalls,
      getContextUsage: () => {
        contextReads++;
        return { tokens, contextWindow: 100, percent: tokens };
      },
    });
    const { state } = activateP2pCouncil(runtime.pi, ctx, { config });
    expect(setWidgetCalls).toHaveLength(0);

    expect(await state.createCouncil('widget-first')).toEqual({ success: true });
    expect(state.getRoster()[0]?.identity.context?.tokens).toBe(10);
    expect(contextReads).toBe(1);

    tokens = 25;
    state.setActiveTool('build');
    expect(state.getRoster()[0]?.identity.context?.tokens).toBe(25);
    expect(contextReads).toBe(2);
    expect(setWidgetCalls).toHaveLength(1);

    state.disconnect();
    expect(await state.createCouncil('widget-second')).toEqual({ success: true });
    expect(setWidgetCalls).toHaveLength(3);
    const contents = setWidgetCalls.map(call => (call as unknown[])[1]);
    expect(typeof contents[0]).toBe('function');
    expect(contents[1]).toBeUndefined();
    expect(typeof contents[2]).toBe('function');
    expect(contents[2]).not.toBe(contents[0]);
  });

  it('preserves one hosted service across reload and restores it through the replacement runtime', async () => {
    mockConfig(true);
    const oldRuntime = makePi();
    const oldWidgetCalls: unknown[] = [];
    const oldCtx = makeCtx(cwd, { setWidgetCalls: oldWidgetCalls });
    const oldActivation = activateP2pCouncil(oldRuntime.pi, oldCtx, { config });
    await oldActivation.state.createCouncil('reload-council');
    const entryBefore = registry.read('reload-council');

    oldRuntime.sessionShutdownHandlers[0]?.({ type: 'session_shutdown', reason: 'reload' }, oldCtx);
    expect(oldActivation.state.isConnected()).toBe(true);
    expect(oldActivation.state.getRoster().find(row => row.isSelf)?.identity.model).toBeUndefined();

    // On reload Pi may preactivate the wrong same-sized set: outside a mux, swap management for ls.
    const newRuntime = makePi(['read', 'bash', 'p2p_chat', 'p2p_council']);
    const newWidgetCalls: unknown[] = [];
    const newCtx = makeCtx(cwd, { setWidgetCalls: newWidgetCalls });
    registerP2pCouncil(newRuntime.pi, { config });
    await newRuntime.emitSessionStart(newCtx, 'reload');
    const entryAfter = registry.read('reload-council');

    expect(newRuntime.getActiveTools()).toEqual(['read', 'bash', 'p2p_chat']);
    newRuntime.expectExposures(true, true, false);
    expect(resolveP2pCouncilService()).toBe(oldActivation.state);
    expect(oldActivation.state.getRoster().find(row => row.isSelf)?.connectionType).toBe('host');
    expect(entryAfter?.port).toBe(entryBefore?.port);
    expect(oldWidgetCalls.some(call => Array.isArray(call) && call[1] === undefined)).toBe(true);
    expect(newWidgetCalls.some(call => Array.isArray(call) && call[1] !== undefined)).toBe(true);
  });

  it('preserves one client membership across new, resume, and fork runtime transitions', async () => {
    mockConfig(true);
    const host = new P2pCouncilState(makeStateDeps('transition-host', registry));
    await host.createCouncil('transition-council');
    const entry = registry.read('transition-council');
    if (!entry) throw new Error('missing transition council');

    let runtime = makePi();
    let ctx = makeCtx(cwd);
    let activation = activateP2pCouncil(runtime.pi, ctx, { config });
    await activation.state.joinCouncil(entry);
    const assignedName = activation.state.getSelfName();

    for (const reason of ['new', 'resume', 'fork']) {
      runtime.sessionShutdownHandlers[0]?.({ type: 'session_shutdown', reason }, ctx);
      const replacementRuntime = makePi();
      const replacementCtx = makeCtx(cwd);
      const replacement = activateP2pCouncil(replacementRuntime.pi, replacementCtx, { config });

      expect(replacement.state).toBe(activation.state);
      expect(replacement.state.getRoster().find(row => row.isSelf)?.connectionType).toBe('client');
      expect(replacement.state.getSelfName()).toBe(assignedName);
      expect(host.getRoster().filter(member => member.identity.name === assignedName)).toHaveLength(1);

      runtime = replacementRuntime;
      ctx = replacementCtx;
      activation = replacement;
    }

    host.dispose();
  });

  it.each(['reload', 'resume'])('disables preactivated tools, disposes the service, and clears the widget on %s', async reason => {
    mockConfig(true);
    const oldRuntime = makePi();
    const oldCtx = makeCtx(cwd);
    registerP2pCouncil(oldRuntime.pi, { config });
    await oldRuntime.emitSessionStart(oldCtx);
    const state = resolveP2pCouncilService();
    if (!state) throw new Error('missing p2p service');
    await state.createCouncil('disable-council');
    expect(state.getRoster()[0]?.identity.model).toBe('gpt-5.6-sol');

    const runtime = reason === 'reload' ? makePi() : oldRuntime;
    if (runtime !== oldRuntime) {
      oldRuntime.sessionShutdownHandlers[0]?.({ type: 'session_shutdown', reason }, oldCtx);
      registerP2pCouncil(runtime.pi, { config });
    }
    mockConfig(false);
    process.env.REX_BLOCK = 'block-1';
    runtime.pi.setActiveTools(['read', 'bash', 'p2p_chat', 'p2p_ls', 'p2p_council']);
    const widgetCalls: unknown[] = [];
    await runtime.emitSessionStart(makeCtx(cwd, { setWidgetCalls: widgetCalls }), reason);

    expect(state.isConnected()).toBe(false);
    expect(resolveP2pCouncilService()).toBeUndefined();
    expect(runtime.getActiveTools()).toEqual(['read', 'bash']);
    expect(runtime.registerCommandCalls).toHaveLength(reason === 'reload' ? 0 : 1);
    expect(widgetCalls.some(call => Array.isArray(call) && call[1] === undefined)).toBe(true);
  });

  it('final quit disposes the process service immediately', async () => {
    mockConfig(true);
    const runtime = makePi();
    const ctx = makeCtx(cwd);
    const activation = activateP2pCouncil(runtime.pi, ctx, { config });
    await activation.state.createCouncil('quit-council');

    runtime.sessionShutdownHandlers[0]?.({ type: 'session_shutdown', reason: 'quit' }, ctx);

    expect(activation.state.isConnected()).toBe(false);
    expect(resolveP2pCouncilService()).toBeUndefined();
  });
});
