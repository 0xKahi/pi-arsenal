import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { ConfigProvider } from '../../../src/config/config-loader.ts';
import { activateP2pCouncil, registerP2pCouncil } from '../../../src/extensions/p2p-council/p2p-council.extension.ts';
import { resetP2pCouncilService, resolveP2pCouncilService } from '../../../src/extensions/p2p-council/p2p-council-service.ts';
import { P2pCouncilState, type P2pCouncilStateDeps } from '../../../src/extensions/p2p-council/p2p-council-state.ts';
import { CouncilRegistry } from '../../../src/extensions/p2p-council/registry.util.ts';
import type { createP2pCouncilTool } from '../../../src/extensions/p2p-council/tools/p2p-council.tool.ts';
import type { createP2pLsTool } from '../../../src/extensions/p2p-council/tools/p2p-ls.tool.ts';
import { createFakeVimTui, miniVimTestTheme, withIsolatedVimConfig } from '../../libs/mini-vim-test-support.ts';

type Handler = (event: unknown, ctx: ExtensionContext) => void | Promise<void>;

function makePi(initialActiveTools: string[] = ['read', 'bash'], flags: Record<string, string | boolean> = {}) {
  const sessionStartHandlers: Handler[] = [];
  const sessionShutdownHandlers: Handler[] = [];
  const handlersByEvent = new Map<string, Handler[]>();
  const registerFlagCalls: { name: string; options: Parameters<ExtensionAPI['registerFlag']>[1] }[] = [];
  const registerToolCalls: unknown[] = [];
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
    registerTool: (tool: unknown) => {
      registerToolCalls.push(tool);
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
    getContextUsage: () => undefined,
    model: { id: 'gpt-5.6-sol', name: 'GPT-5.6 Sol' } as never,
    ui: {
      notify: (message: string, type?: string) => notifyCalls.push({ message, type }),
      setWidget: (...args: unknown[]) => setWidgetCalls.push(args),
      input: async () => undefined,
      custom: opts.custom,
    },
  } as unknown as ExtensionContext;
}

function makeStateDeps(name: string, registry: CouncilRegistry): P2pCouncilStateDeps {
  return {
    registry,
    identity: { name, description: undefined, cwd: `/tmp/${name}` },
    getModelId: () => 'test-model',
    getContextSnapshot: () => undefined,
    isIdle: () => true,
    deliverBatch: () => {},
    deliverSteer: () => {},
    runRemotePrompt: () => {},
    notify: () => {},
    onChange: () => {},
  };
}

let configEnabled = false;
const config: ConfigProvider = {
  getP2pCouncil: () => ({ enabled: configEnabled, layout: 'inline', externalHarnesses: [], variants: { pi: {}, claude: {} } }),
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
  let cwd: string;
  let isolated: ReturnType<typeof withIsolatedVimConfig>;
  const muxEnvKeys = ['REX_BLOCK', 'TMUX', 'TMUX_PANE'] as const;
  let previousMuxEnv: (string | undefined)[];

  beforeEach(() => {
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
    resetP2pCouncilService();
    Reflect.deleteProperty(globalThis, Symbol.for('pi-arsenal.p2p-council.auto-join-attempted'));
    isolated.restore();
  });

  it('registers all auto-join flags as strings at extension load', () => {
    const runtime = makePi();
    registerP2pCouncil(runtime.pi, { config });

    const flagNames = ['council', 'council-member-name', 'council-member-role', 'council-lineage', 'council-pane-id', 'council-mux', 'council-variant'];
    expect(runtime.registerFlagCalls).toEqual(flagNames.map(name => ({ name, options: { type: 'string', description: expect.any(String) } })));
  });

  it('auto-joins a live council with CLI overrides and environment fallbacks and activates its tools', async () => {
    mockConfig(true);
    const host = new P2pCouncilState(makeStateDeps('auto-join-host', new CouncilRegistry()));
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
      await runtime.emitSessionStart(makeCtx(cwd));

      expect(resolveP2pCouncilService()?.getCouncilName()).toBe('auto-join-council');
      expect(host.getRoster().find(entry => entry.identity.name === 'auto-join-member')?.identity).toMatchObject({
        role: memberRole,
        lineage: ['auto-join-host'],
        paneId: '%42',
        mux: 'tmux',
        variant: 'fast',
      });
      expect(runtime.getActiveTools()).toEqual(['read', 'bash', 'p2p_send', 'p2p_ask', 'p2p_ls', 'p2p_council']);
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
    const host = new P2pCouncilState(makeStateDeps('host', new CouncilRegistry()));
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
    const runtime = makePi(['read', 'bash', 'p2p_send'], { council: 'missing-council' });
    const notifyCalls: { message: string; type?: string }[] = [];
    const ctx = makeCtx(cwd, { notifyCalls });
    registerP2pCouncil(runtime.pi, { config });

    await runtime.emitSessionStart(ctx);
    expect(notifyCalls).toEqual([{ message: expect.stringContaining('Could not auto-join "missing-council"'), type: 'warning' }]);
    expect(resolveP2pCouncilService()?.isConnected()).toBe(false);
    expect(runtime.getActiveTools()).toEqual(['read', 'bash']);
    expect(runtime.registerCommandCalls.map(call => call.name)).toContain('p2p-council');

    runtime.sessionShutdownHandlers[0]?.({ type: 'session_shutdown', reason: 'reload' }, ctx);
    const replacement = makePi(['read', 'bash'], { council: 'missing-council' });
    registerP2pCouncil(replacement.pi, { config });
    await replacement.emitSessionStart(ctx, 'reload');
    expect(notifyCalls).toHaveLength(1);
  });

  it('deactivates its tools while disabled, keeping renderers for restored history', () => {
    mockConfig(false);
    const { pi, registerToolCalls, registerMessageRendererCalls, registerCommandCalls, eventBusHandlers, sessionStartHandlers, getActiveTools } =
      makePi(['read', 'bash', 'p2p_council']);

    registerP2pCouncil(pi, { config });
    expect(sessionStartHandlers).toHaveLength(1); // bootstrap listener only

    sessionStartHandlers[0]?.({ type: 'session_start', reason: 'startup' }, makeCtx(cwd));
    // Definitions and renderers stay registered so restored history renders correctly...
    expect(registerToolCalls).toHaveLength(4);
    const tool = (registerToolCalls as ReturnType<typeof createP2pCouncilTool>[]).find(tool => tool.name === 'p2p_council');
    const restored = tool?.renderResult?.(
      { content: [{ type: 'text', text: 'saved output' }], details: { action: 'kick', results: [{ name: 'former-peer', ok: true }] } },
      { expanded: false, isPartial: false },
      miniVimTestTheme,
      undefined as never,
    );
    expect(restored?.render(80)).toEqual(['p2p_council · kick · 1 succeeded / 0 failed', '└─ ✓ former-peer']);
    expect(registerMessageRendererCalls).toHaveLength(1);
    // ...but the model never sees the tools, and nothing is activated.
    expect(getActiveTools()).toEqual(['read', 'bash']);
    expect(registerCommandCalls).toHaveLength(0);
    expect(eventBusHandlers.size).toBe(0);
    expect(resolveP2pCouncilService()).toBeUndefined();
  });

  it('removes Pi-preactivated p2p tools inside rex without a connection', async () => {
    mockConfig(true);
    process.env.REX_BLOCK = 'block-1';
    const runtime = makePi(['read', 'bash', 'p2p_send', 'p2p_ask', 'p2p_ls', 'p2p_council']);
    registerP2pCouncil(runtime.pi, { config });

    await runtime.emitSessionStart(makeCtx(cwd));

    expect(runtime.getActiveTools()).toEqual(['read', 'bash']);
    expect(resolveP2pCouncilService()?.isConnected()).toBe(false);
  });

  it('activates p2p tools when session_start recovers a connected process service', async () => {
    mockConfig(true);
    const oldRuntime = makePi();
    const oldCtx = makeCtx(cwd);
    const oldActivation = activateP2pCouncil(oldRuntime.pi, oldCtx, { config });
    await oldActivation.state.createCouncil('reconcile-connected-council');
    oldRuntime.sessionShutdownHandlers[0]?.({ type: 'session_shutdown', reason: 'reload' }, oldCtx);

    // Reconcile a same-size swap: discard management outside a mux and add missing p2p_ls.
    const replacement = makePi(['read', 'bash', 'p2p_send', 'p2p_ask', 'p2p_council']);
    registerP2pCouncil(replacement.pi, { config });
    await replacement.emitSessionStart(makeCtx(cwd), 'reload');

    expect(replacement.getActiveTools()).toEqual(['read', 'bash', 'p2p_send', 'p2p_ask', 'p2p_ls']);
  });

  it.each(['rex', 'tmux'] as const)('activates management while connected inside %s', async mux => {
    mockConfig(true);
    const runtime = makePi();
    registerP2pCouncil(runtime.pi, { config });
    const ctx = makeCtx(cwd);
    await runtime.emitSessionStart(ctx);
    const state = resolveP2pCouncilService();
    if (!state) throw new Error('missing p2p service');
    await state.createCouncil('mux-council');

    if (mux === 'rex') process.env.REX_BLOCK = 'block-1';
    else Object.assign(process.env, { TMUX: 'mux-server', TMUX_PANE: '%42' });
    await runtime.emitSessionStart(ctx, 'resume');
    expect(runtime.getActiveTools()).toEqual(['read', 'bash', 'p2p_send', 'p2p_ask', 'p2p_ls', 'p2p_council']);

    for (const key of muxEnvKeys) delete process.env[key];
    await runtime.emitSessionStart(ctx, 'resume');
    expect(runtime.getActiveTools()).toEqual(['read', 'bash', 'p2p_send', 'p2p_ask', 'p2p_ls']);
  });

  it('uses the replacement config for p2p_ls and client-routed management on a preserved host', async () => {
    mockConfig(true);
    const runtime = makePi();
    const ctx = makeCtx(cwd);
    const host = activateP2pCouncil(runtime.pi, ctx, { config }).state;
    await host.createCouncil('live-config-council');
    runtime.sessionShutdownHandlers[0]?.({ type: 'session_shutdown', reason: 'reload' }, ctx);
    const registry = new CouncilRegistry();
    const entry = registry.read('live-config-council');
    if (!entry) throw new Error('missing council entry');

    const replacement = makePi();
    const replacementConfig: ConfigProvider = {
      ...config,
      getP2pCouncil: () => ({ ...config.getP2pCouncil(), externalHarnesses: ['claude'] }),
    };
    registerP2pCouncil(replacement.pi, { config: replacementConfig });
    await replacement.emitSessionStart(ctx, 'reload');

    const ls = (replacement.registerToolCalls as ReturnType<typeof createP2pLsTool>[]).find(tool => tool.name === 'p2p_ls');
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

  it('reconciles the connection gate on subsequent session_start events', async () => {
    mockConfig(true);
    const runtime = makePi(['read', 'bash', 'p2p_send', 'p2p_ask', 'p2p_ls']);
    registerP2pCouncil(runtime.pi, { config });

    // First startup is disconnected: the immediate reconcile strips Pi's preactivated tools.
    await runtime.emitSessionStart(makeCtx(cwd));
    expect(runtime.getActiveTools()).toEqual(['read', 'bash']);

    // The preserved service later connects; a subsequent event is handled by the gate
    // registered inside activateP2pCouncil, which must re-enable the tools.
    const state = resolveP2pCouncilService();
    if (!state) throw new Error('missing p2p service');
    await state.createCouncil('subsequent-startup-council');
    await runtime.emitSessionStart(makeCtx(cwd));
    expect(runtime.getActiveTools()).toEqual(['read', 'bash', 'p2p_send', 'p2p_ask', 'p2p_ls']);
  });

  it('deactivates Pi-preactivated tools while disabled even if a connected service exists', async () => {
    mockConfig(true);
    const oldRuntime = makePi();
    const activation = activateP2pCouncil(oldRuntime.pi, makeCtx(cwd), { config });
    await activation.state.createCouncil('disabled-connected-council');

    mockConfig(false);
    process.env.REX_BLOCK = 'block-1';
    const replacement = makePi(['read', 'bash', 'p2p_send', 'p2p_ask', 'p2p_ls', 'p2p_council']);
    registerP2pCouncil(replacement.pi, { config });
    await replacement.emitSessionStart(makeCtx(cwd));

    expect(replacement.getActiveTools()).toEqual(['read', 'bash']);
    expect(resolveP2pCouncilService()).toBeUndefined();
  });

  it('registers render surfaces without reading config, which loads only at session_start', () => {
    // ConfigLoader defaults to disabled until initializeConfig runs during session_start,
    // so gating registration on `enabled` at load time would register nothing at all.
    let configReads = 0;
    const countingConfig = {
      getP2pCouncil: () => {
        configReads++;
        return { enabled: false, layout: 'inline' as const };
      },
    } as unknown as ConfigProvider;
    const { pi, registerToolCalls, registerMessageRendererCalls } = makePi();

    registerP2pCouncil(pi, { config: countingConfig });
    expect(configReads).toBe(0);
    expect(registerToolCalls).toHaveLength(4);
    expect(registerMessageRendererCalls).toHaveLength(1);
  });

  it('registers render surfaces at load so resumed sessions keep custom rendering', () => {
    mockConfig(true);
    const { pi, registerToolCalls, registerMessageRendererCalls, registerCommandCalls, sessionStartHandlers, getActiveTools } = makePi();

    // Pi captures renderers per component when it replays history, so tools and the
    // message renderer must already exist once registerP2pCouncil returns.
    registerP2pCouncil(pi, { config });
    expect(registerToolCalls).toHaveLength(4); // p2p_send, p2p_ask, p2p_ls, p2p_council
    expect(registerMessageRendererCalls).toEqual([expect.objectContaining({ customType: 'p2p_council' })]);

    sessionStartHandlers[0]?.({ type: 'session_start', reason: 'resume' }, makeCtx(cwd));
    expect(registerCommandCalls).toHaveLength(1);
    expect(registerCommandCalls[0]?.name).toBe('p2p-council');
    expect(registerCommandCalls.some(call => call.name === 'p2p-hub')).toBe(false);
    expect(getActiveTools()).toEqual(['read', 'bash']);

    // A later session must not re-activate state or re-register surfaces.
    sessionStartHandlers[0]?.({ type: 'session_start', reason: 'startup' }, makeCtx(cwd));
    expect(registerToolCalls).toHaveLength(4);
    expect(registerCommandCalls).toHaveLength(1);
  });

  it('activates on modal create inside rex and deactivates on manual disconnect', async () => {
    mockConfig(true);
    process.env.REX_BLOCK = 'block-1';
    const runtime = makePi();
    let dialog: { handleInput(data: string): void; dispose(): void } | undefined;
    const { tui } = createFakeVimTui();
    const keybindings = {
      matches: (data: string, action: string) => ({ enter: 'tui.select.confirm', esc: 'tui.select.cancel' })[data as 'enter' | 'esc'] === action,
    };
    const ctx = makeCtx(cwd, {
      custom: factory =>
        new Promise(resolve => {
          dialog = (factory as (tui: unknown, theme: unknown, keybindings: unknown, done: (result: unknown) => void) => typeof dialog)(
            tui,
            miniVimTestTheme,
            keybindings,
            result => {
              dialog?.dispose();
              resolve(result);
            },
          );
        }),
    });
    activateP2pCouncil(runtime.pi, ctx, { config });
    const command = runtime.registerCommandCalls.find(call => call.name === 'p2p-council');
    if (!command) throw new Error('missing p2p-council command');

    const commandPromise = command.options.handler('', ctx);
    await Bun.sleep(20);
    if (!dialog) throw new Error('modal did not open');
    dialog.handleInput('\r');
    for (const char of 'transition-council') dialog.handleInput(char);
    dialog.handleInput('\r');
    await Bun.sleep(30);
    // Accept the prefilled member name and then confirm the optional role.
    dialog.handleInput('\r');
    await Bun.sleep(20);
    dialog.handleInput('\r');
    await Bun.sleep(30);
    expect(runtime.getActiveTools()).toEqual(['read', 'bash', 'p2p_send', 'p2p_ask', 'p2p_ls', 'p2p_council']);
    await commandPromise;

    // A successful create closes the modal. Reopen it before navigating into the
    // newly created council's detail layer and disconnecting.
    const disconnectPromise = command.options.handler('', ctx);
    await Bun.sleep(20);
    if (!dialog) throw new Error('modal did not reopen');
    dialog.handleInput('\r');
    await Bun.sleep(20);
    dialog.handleInput('\r');
    await Bun.sleep(30);
    expect(runtime.getActiveTools()).toEqual(['read', 'bash']);
    await disconnectPromise;
  });

  it('toggles tools without duplicate entries across repeated modal join/disconnect cycles', async () => {
    mockConfig(true);
    const registry = new CouncilRegistry();
    const host = new P2pCouncilState(makeStateDeps('cycle-host', registry));
    await host.createCouncil('cycle-council');

    const runtime = makePi();
    let dialog: { handleInput(data: string): void; dispose(): void } | undefined;
    const { tui } = createFakeVimTui();
    const keybindings = { matches: (data: string, action: string) => ({ enter: 'tui.select.confirm' })[data as 'enter'] === action };
    const ctx = makeCtx(cwd, {
      custom: factory =>
        new Promise(resolve => {
          dialog = (factory as (tui: unknown, theme: unknown, keybindings: unknown, done: (result: unknown) => void) => typeof dialog)(
            tui,
            miniVimTestTheme,
            keybindings,
            result => {
              dialog?.dispose();
              resolve(result);
            },
          );
        }),
    });
    activateP2pCouncil(runtime.pi, ctx, { config });
    const command = runtime.registerCommandCalls.find(call => call.name === 'p2p-council');
    if (!command) throw new Error('missing p2p-council command');

    try {
      for (let cycle = 0; cycle < 2; cycle++) {
        const joinPromise = command.options.handler('', ctx);
        await Bun.sleep(20);
        if (!dialog) throw new Error('modal did not open');
        dialog.handleInput('\r'); // Open council detail.
        await Bun.sleep(20);
        dialog.handleInput('\r'); // Connect and confirm the prefilled name and role.
        await Bun.sleep(20);
        dialog.handleInput('\r');
        await Bun.sleep(20);
        dialog.handleInput('\r');
        await joinPromise;
        expect(runtime.getActiveTools()).toEqual(['read', 'bash', 'p2p_send', 'p2p_ask', 'p2p_ls']);

        const disconnectPromise = command.options.handler('', ctx);
        await Bun.sleep(20);
        dialog.handleInput('\r');
        await Bun.sleep(20);
        dialog.handleInput('\r');
        await disconnectPromise;
        expect(runtime.getActiveTools()).toEqual(['read', 'bash']);
      }
    } finally {
      host.dispose();
    }
  });

  it('keeps tools active during automatic host-loss promotion churn', async () => {
    mockConfig(true);
    const registry = new CouncilRegistry();
    const host = new P2pCouncilState(makeStateDeps('promotion-host', registry));
    await host.createCouncil('promotion-council');
    const entry = registry.read('promotion-council');
    if (!entry) throw new Error('missing promotion council');

    const runtime = makePi();
    const activation = activateP2pCouncil(runtime.pi, makeCtx(cwd), { config });
    await activation.state.joinCouncil(entry);
    await runtime.emitSessionStart(makeCtx(cwd));
    expect(runtime.getActiveTools()).toContain('p2p_send');

    host.dispose();
    for (let i = 0; i < 20 && activation.state.getConnectionType() !== 'disconnected'; i++) await Bun.sleep(10);
    expect(activation.state.getConnectionType()).toBe('disconnected');
    expect(runtime.getActiveTools()).toEqual(['read', 'bash', 'p2p_send', 'p2p_ask', 'p2p_ls']);
  });

  it('delivers attributed custom steers, triggering batches, and remote prompts with correct turn behavior', async () => {
    mockConfig(true);
    const runtime = makePi();
    let idle = true;
    const activation = activateP2pCouncil(runtime.pi, makeCtx(cwd, { isIdle: () => idle }), { config });
    const councilName = `presentation-${Math.random().toString(36).slice(2)}`;
    await activation.state.createCouncil(councilName);
    const registry = new CouncilRegistry();
    const entry = registry.read(councilName);
    if (!entry) throw new Error('missing presentation council');
    const client = new P2pCouncilState(makeStateDeps('remote-peer', registry));

    try {
      await client.joinCouncil(entry);
      await Bun.sleep(20);

      activation.state.broadcastMembershipNotice({ event: 'joined', member: 'remote-peer', role: 'Researcher' });
      expect(runtime.sendMessageCalls.at(-1)).toMatchObject({
        message: {
          customType: 'p2p_council',
          content: '[Council notice] Member "remote-peer" joined (role: "Researcher")',
          details: { kind: 'membership_notice', delivery: 'steer', event: 'joined', member: 'remote-peer', role: 'Researcher' },
        },
        options: { triggerTurn: false, deliverAs: 'steer' },
      });

      client.sendChat(activation.state.getSelfName(), 'steer content', false);
      await Bun.sleep(20);
      expect(runtime.sendMessageCalls.at(-1)).toEqual({
        message: {
          customType: 'p2p_council',
          content: '[Peer message from "remote-peer"]\n\nsteer content',
          display: true,
          details: {
            kind: 'steer',
            delivery: 'steer',
            items: [{ from: 'remote-peer', content: 'steer content' }],
          },
        },
        options: { triggerTurn: false, deliverAs: 'steer' },
      });

      client.sendChat(activation.state.getSelfName(), 'turn content', true);
      await Bun.sleep(300);
      expect(runtime.sendMessageCalls.at(-1)).toEqual({
        message: {
          customType: 'p2p_council',
          content: '[Peer batch: 1 message]\n\n[Peer message from "remote-peer"]\n\nturn content',
          display: true,
          details: {
            kind: 'batch',
            delivery: 'trigger_when_idle',
            items: [{ from: 'remote-peer', content: 'turn content' }],
          },
        },
        options: { triggerTurn: true },
      });

      const replyPromise = client.askPrompt(activation.state.getSelfName(), 'remote work');
      await Bun.sleep(20);
      expect(runtime.sendMessageCalls.at(-1)).toEqual({
        message: {
          customType: 'p2p_council',
          content: '[Remote prompt from "remote-peer" — your final reply is returned automatically; do not use p2p_send to answer]\n\nremote work',
          display: true,
          details: {
            kind: 'remote_prompt',
            delivery: 'remote_prompt',
            items: [{ from: 'remote-peer', content: 'remote work' }],
          },
        },
        options: { triggerTurn: true },
      });
      expect(
        runtime.sendMessageCalls.filter(call => call.message.details && (call.message.details as { kind?: string }).kind === 'remote_prompt'),
      ).toHaveLength(1);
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
      expect(await client.askPrompt(activation.state.getSelfName(), 'should not inject')).toMatchObject({ error: 'Terminal is busy' });
      expect(runtime.sendMessageCalls).toHaveLength(countBeforeBusyAsk);
    } finally {
      client.dispose();
      activation.state.dispose();
    }
  });

  it('preserves one hosted service across reload and restores it through the replacement runtime', async () => {
    mockConfig(true);
    const oldRuntime = makePi();
    const oldWidgetCalls: unknown[] = [];
    const oldCtx = makeCtx(cwd, { setWidgetCalls: oldWidgetCalls });
    const oldActivation = activateP2pCouncil(oldRuntime.pi, oldCtx, { config });
    await oldActivation.state.createCouncil('reload-council');
    const entryBefore = new CouncilRegistry().read('reload-council');

    oldRuntime.sessionShutdownHandlers[0]?.({ type: 'session_shutdown', reason: 'reload' }, oldCtx);
    expect(oldActivation.state.isConnected()).toBe(true);
    expect(oldActivation.state.isRuntimeAttached()).toBe(false);

    const newRuntime = makePi();
    const newWidgetCalls: unknown[] = [];
    const newCtx = makeCtx(cwd, { setWidgetCalls: newWidgetCalls });
    const replacement = activateP2pCouncil(newRuntime.pi, newCtx, { config });
    const entryAfter = new CouncilRegistry().read('reload-council');

    expect(replacement.state).toBe(oldActivation.state);
    expect(resolveP2pCouncilService()).toBe(oldActivation.state);
    expect(replacement.state.getConnectionType()).toBe('host');
    expect(entryAfter?.port).toBe(entryBefore?.port);
    expect(oldWidgetCalls.some(call => Array.isArray(call) && call[1] === undefined)).toBe(true);
    expect(newWidgetCalls.some(call => Array.isArray(call) && call[1] !== undefined)).toBe(true);
  });

  it('preserves one client membership across new, resume, and fork runtime transitions', async () => {
    mockConfig(true);
    const registry = new CouncilRegistry();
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
      expect(replacement.state.getConnectionType()).toBe('client');
      expect(replacement.state.getSelfName()).toBe(assignedName);
      expect(host.getRoster().filter(member => member.identity.name === assignedName)).toHaveLength(1);

      runtime = replacementRuntime;
      ctx = replacementCtx;
      activation = replacement;
    }

    host.dispose();
  });

  it('a disabled replacement deliberately disposes a preserved service', async () => {
    mockConfig(true);
    const oldRuntime = makePi();
    const oldCtx = makeCtx(cwd);
    const activation = activateP2pCouncil(oldRuntime.pi, oldCtx, { config });
    await activation.state.createCouncil('disabled-replacement-council');
    oldRuntime.sessionShutdownHandlers[0]?.({ type: 'session_shutdown', reason: 'reload' }, oldCtx);

    mockConfig(false);
    const replacement = makePi();
    const widgetCalls: unknown[] = [];
    registerP2pCouncil(replacement.pi, { config });
    replacement.sessionStartHandlers[0]?.({ type: 'session_start', reason: 'startup' }, makeCtx(cwd, { setWidgetCalls: widgetCalls }));

    expect(activation.state.isConnected()).toBe(false);
    expect(resolveP2pCouncilService()).toBeUndefined();
    // Tools are registered at load regardless, but the disabled session never activates them.
    expect(replacement.registerCommandCalls).toHaveLength(0);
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

  it('a disabled replacement session disposes a live council and clears the widget', async () => {
    mockConfig(true);
    const { pi, sessionStartHandlers } = makePi();
    registerP2pCouncil(pi, { config });
    sessionStartHandlers[0]?.({ type: 'session_start', reason: 'startup' }, makeCtx(cwd));
    const state = resolveP2pCouncilService();
    if (!state) throw new Error('missing p2p service');

    await state.createCouncil('ext-test-council');
    expect(state.isConnected()).toBe(true);
    expect(state.getRoster()[0]?.identity.model).toBe('gpt-5.6-sol');
    expect(state.getRoster()[0]?.identity.model).not.toBe('GPT-5.6 Sol');

    mockConfig(false);
    const setWidgetCalls: unknown[] = [];
    const disabledCtx = makeCtx(cwd, { setWidgetCalls });
    sessionStartHandlers[0]?.({ type: 'session_start', reason: 'startup' }, disabledCtx);

    expect(state.isConnected()).toBe(false);
    expect(setWidgetCalls.some(call => Array.isArray(call) && call[1] === undefined)).toBe(true);
  });
});
