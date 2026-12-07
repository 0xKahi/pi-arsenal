import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { ConfigProvider } from '../../config/config-loader.ts';
import { PathUtil } from '../../utils/path.util.ts';
import {
  formatMembershipNotice,
  formatPeerBatch,
  formatPeerMessage,
  formatRemotePrompt,
  renderP2pCouncilMessage,
} from './communication-presentation.ts';
import { COMMAND_NAME, PI_VIM_KEY_EVENT_ID } from './constants.ts';
import { resolveP2pIdentity } from './identity.util.ts';
import { openP2pCouncilModal } from './modal/open-p2p-council-modal.ts';
import { clearP2pCouncilService, installP2pCouncilService, resolveP2pCouncilService } from './p2p-council-service.ts';
import { type P2pCouncilBindingToken, type P2pCouncilRuntimeBinding, P2pCouncilState } from './p2p-council-state.ts';
import { CouncilRegistry } from './registry.util.ts';
import { detectTerminalMux } from './terminal-mux.ts';
import { createP2pAskTool, P2pAskToolName } from './tools/p2p-ask.tool.ts';
import { createP2pCouncilTool, P2pCouncilToolName } from './tools/p2p-council.tool.ts';
import { createP2pLsTool, P2pLsToolName } from './tools/p2p-ls.tool.ts';
import { createP2pSendTool, P2pSendToolName } from './tools/p2p-send.tool.ts';
import { P2PWidgetController } from './widget/status-widget-controller.ts';

const P2P_CORE_TOOL_NAMES: readonly string[] = [P2pSendToolName, P2pAskToolName, P2pLsToolName];
const P2P_TOOL_NAMES = [...P2P_CORE_TOOL_NAMES, P2pCouncilToolName];
const AUTO_JOIN_FLAGS = {
  council: 'Council name to auto-join on startup',
  'council-member-name': 'Member name override for council auto-join',
  'council-member-role': 'Member role override for council auto-join',
  'council-lineage': 'JSON-encoded ancestor lineage for spawned council members',
  'council-pane-id': 'Multiplexer pane ID for spawned council members',
  'council-mux': 'Multiplexer type (rex or tmux) for spawned council members',
  'council-variant': 'Variant name for spawned council members',
};

// Extension modules can be reloaded, but CLI auto-join should not retry in the same process.
const AUTO_JOIN_ATTEMPTED = Symbol.for('pi-arsenal.p2p-council.auto-join-attempted');
const CONFIG_PROVIDERS = Symbol.for('pi-arsenal.p2p-council.config-providers');
const processState = globalThis as typeof globalThis & {
  [AUTO_JOIN_ATTEMPTED]?: boolean;
  [CONFIG_PROVIDERS]?: WeakMap<P2pCouncilState, ConfigProvider>;
};
// A hosted service survives /reload, but its config provider is replaced with the runtime.
processState[CONFIG_PROVIDERS] ??= new WeakMap();
const configProviders = processState[CONFIG_PROVIDERS];

function getStringFlag(pi: ExtensionAPI, name: keyof typeof AUTO_JOIN_FLAGS): string | undefined {
  const value = pi.getFlag?.(name);
  return typeof value === 'string' ? value : undefined;
}

function parseLineage(raw: string | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  const value: unknown = JSON.parse(raw);
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) throw new Error('Council lineage must be a JSON array of strings.');
  return value;
}

async function autoJoinCouncil(pi: ExtensionAPI, ctx: ExtensionContext, state: P2pCouncilState, councilName: string): Promise<void> {
  try {
    // Match the modal's name restriction before using the name in a registry path.
    if (councilName.includes('/') || councilName.includes('\\') || councilName.includes('\0')) {
      throw new Error('Council name cannot contain path separators.');
    }
    const entry = new CouncilRegistry().read(councilName);
    if (!entry) throw new Error('Council not found.');
    const mux = getStringFlag(pi, 'council-mux') ?? process.env.PI_COUNCIL_MUX;
    if (mux !== undefined && mux !== 'rex' && mux !== 'tmux') throw new Error('Council multiplexer must be rex or tmux.');
    const paneId = getStringFlag(pi, 'council-pane-id') ?? process.env.PI_COUNCIL_PANE_ID;
    const detected = paneId === undefined ? detectTerminalMux() : undefined;
    const matchingMux = detected && (mux === undefined || detected.mux === mux) ? detected : undefined;
    const result = await state.joinCouncil(entry, {
      memberName: getStringFlag(pi, 'council-member-name'),
      memberRole: getStringFlag(pi, 'council-member-role'),
      lineage: parseLineage(getStringFlag(pi, 'council-lineage') ?? process.env.PI_COUNCIL_LINEAGE),
      paneId: paneId ?? matchingMux?.paneId,
      mux: mux ?? matchingMux?.mux,
      variant: getStringFlag(pi, 'council-variant') ?? process.env.PI_COUNCIL_VARIANT,
    });
    if (!result.success) throw new Error(result.error);
  } catch (error) {
    try {
      ctx.ui.notify(`(p2p-council) Could not auto-join "${councilName}": ${error instanceof Error ? error.message : String(error)}`, 'warning');
    } catch {
      // Auto-join failure is non-fatal even if the runtime has no UI.
    }
  }
}

/**
 * Tools are registered at load so restored history keeps its renderers, then activated or
 * deactivated here once `enabled` is known. Deactivating keeps the definitions resolvable for
 * rendering while removing them from the model's tool list.
 */
function setP2pToolsActive(pi: ExtensionAPI, active: boolean, hasMux = active && Boolean(detectTerminalMux())): void {
  try {
    const current = pi.getActiveTools();
    const eligible = active ? (hasMux ? P2P_TOOL_NAMES : P2P_CORE_TOOL_NAMES) : [];
    const next = [...new Set([...current.filter(name => !P2P_TOOL_NAMES.includes(name) || eligible.includes(name)), ...eligible])];
    if (next.length !== current.length || next.some((name, index) => name !== current[index])) pi.setActiveTools(next);
  } catch {
    // Tool activation is unavailable in this runtime (e.g. tests or non-interactive hosts).
  }
}

function clearWidget(ctx: ExtensionContext): void {
  try {
    P2PWidgetController.clearWidget(ctx.ui);
  } catch {
    // UI unavailable - nothing to clear.
  }
}

function disposePreservedService(ctx: ExtensionContext): void {
  const service = resolveP2pCouncilService();
  if (service) {
    clearP2pCouncilService(service);
    service.dispose();
  }
  clearWidget(ctx);
}

/** @internal exported only so tests can drive `state` and lifecycle hooks directly. */
export function activateP2pCouncil(
  pi: ExtensionAPI,
  initialCtx: ExtensionContext,
  deps: { config: ConfigProvider },
): { state: P2pCouncilState; bindingToken: P2pCouncilBindingToken } {
  let latestCtx: ExtensionContext = initialCtx;
  const registry = new CouncilRegistry();
  let state!: P2pCouncilState;

  const runtime: P2pCouncilRuntimeBinding = {
    getModelId: () => latestCtx.model?.id,
    getContextSnapshot: () => {
      const usage = latestCtx.getContextUsage();
      if (!usage || usage.contextWindow <= 0) return undefined;
      return { tokens: usage.tokens, contextWindow: usage.contextWindow };
    },
    isIdle: () => {
      try {
        return latestCtx.isIdle();
      } catch {
        return false;
      }
    },
    deliverBatch: items => {
      pi.sendMessage(
        {
          customType: 'p2p_council',
          content: formatPeerBatch(items),
          display: true,
          details: { kind: 'batch', delivery: 'trigger_when_idle', items },
        },
        { triggerTurn: true },
      );
    },
    deliverSteer: (content, from) => {
      const item = { from, content };
      pi.sendMessage(
        {
          customType: 'p2p_council',
          content: formatPeerMessage(item),
          display: true,
          details: { kind: 'steer', delivery: 'steer', items: [item] },
        },
        { triggerTurn: false, deliverAs: 'steer' },
      );
    },
    deliverMembershipNotice: notice => {
      pi.sendMessage(
        { customType: 'p2p_council', content: formatMembershipNotice(notice), display: true, details: notice },
        { triggerTurn: false, deliverAs: 'steer' },
      );
    },
    runRemotePrompt: (from, prompt) => {
      const item = { from, content: prompt };
      pi.sendMessage(
        {
          customType: 'p2p_council',
          content: formatRemotePrompt(item),
          display: true,
          details: { kind: 'remote_prompt', delivery: 'remote_prompt', items: [item] },
        },
        { triggerTurn: true },
      );
    },
    notify: (message, level) => {
      try {
        latestCtx.ui.notify(`(p2p-council) ${message}`, level);
      } catch {
        // UI unavailable (e.g. non-interactive mode) - drop silently.
      }
    },
    onChange: () => {
      try {
        if (latestCtx.mode === 'tui') P2PWidgetController.renderWidget(latestCtx.ui, state);
      } catch {
        // UI unavailable - nothing to update.
      }
    },
  };

  const existing = resolveP2pCouncilService();
  if (existing) {
    state = existing;
  } else {
    const identity = resolveP2pIdentity(initialCtx.cwd);
    state = installP2pCouncilService(
      new P2pCouncilState({
        registry,
        identity: { name: identity.name, description: identity.description, cwd: initialCtx.cwd },
        getConfig: () => (configProviders.get(state) ?? deps.config).getP2pCouncil(),
        ...runtime,
      }),
    );
  }
  configProviders.set(state, deps.config);
  const bindingToken = state.attachRuntime(runtime);
  const updateP2pTools = (connected: boolean) => {
    // No idle gate is needed: the agent loop snapshots its context per run and uses that
    // same snapshot both to build the payload and dispatch calls, so a tool call can only
    // be emitted from a payload that contained the tool.
    setP2pToolsActive(pi, deps.config.getP2pCouncil().enabled && connected);
  };

  pi.on('session_start', (_event, ctx) => {
    latestCtx = ctx;
    state.refreshRuntime(bindingToken);
    // Pi force-activates every extension tool in `_buildRuntime` at startup and `/reload`
    // through `_refreshToolRegistry({ includeAllExtensionTools: true })` before emitting
    // `session_start`. This reconcile re-establishes the connection gate; it is not redundant.
    updateP2pTools(state.isConnected());
  });

  pi.on('resources_discover', (_event, ctx) => {
    const promptPath = PathUtil.findPromptFolder('p2p_council');
    if (!promptPath.exists) {
      ctx.ui.notify(`pi-arsenal: Prompt folder not found for p2p_council: ${promptPath.path}`, 'error');
      return {};
    }

    return {
      promptPaths: [promptPath.path],
    };
  });

  pi.on('session_shutdown', (event, ctx) => {
    clearWidget(ctx);

    if (event.reason === 'quit') {
      clearP2pCouncilService(state);
      state.dispose();
    }

    if (['reload', 'new', 'resume', 'fork'].includes(event.reason)) {
      state.detachRuntime(bindingToken);
    }
  });

  pi.on('agent_start', () => {
    state.setAgentRunning(true, bindingToken);
  });

  pi.on('agent_end', (event, _ctx) => {
    state.setAgentRunning(false, bindingToken);
    state.wakeInboxFlush(bindingToken);

    let responseText = '';
    for (let i = event.messages.length - 1; i >= 0; i--) {
      const message = event.messages[i];
      if (message?.role === 'assistant') {
        responseText = message.content
          .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
          .map(c => c.text)
          .join('\n');
        break;
      }
    }
    state.resolveRemotePrompt(responseText, bindingToken);
  });

  pi.on('tool_execution_start', event => {
    state.setActiveTool(event.toolName, bindingToken);
  });

  pi.on('tool_execution_end', () => {
    state.setActiveTool(null, bindingToken);
  });

  const openModal = async (ctx: ExtensionContext) => {
    if (ctx.mode !== 'tui') {
      ctx.ui.notify(`/${COMMAND_NAME} requires TUI mode.`, 'warning');
      return;
    }
    const p2pCouncilConfig = deps.config.getP2pCouncil();
    await openP2pCouncilModal(ctx, state, registry, p2pCouncilConfig.layout, updateP2pTools, p2pCouncilConfig);
  };

  pi.registerCommand(COMMAND_NAME, {
    description: 'Connect to, browse, or create p2p-council networks',
    handler: async (args, ctx) => {
      latestCtx = ctx;
      if (args.trim()) {
        ctx.ui.notify(`/${COMMAND_NAME} accepts no arguments.`, 'error');
        return;
      }
      await openModal(ctx);
    },
  });

  pi.events.on(PI_VIM_KEY_EVENT_ID, () => {
    if (latestCtx.mode !== 'tui') return;
    void openModal(latestCtx).catch(error => {
      latestCtx.ui.notify(`p2p-council: failed to open modal: ${error instanceof Error ? error.message : String(error)}`, 'error');
    });
  });

  return { state, bindingToken };
}

/**
 * Registers render surfaces eagerly and council state lazily.
 *
 * Rendering must be registered during extension load: when Pi replays persisted history it
 * captures the custom-message renderer and the tool definition once per component, at
 * construction time. Registering them from a `session_start` handler leaves every restored
 * `p2p_council` message and p2p tool call stuck on Pi's fallback rendering for the life of the
 * session.
 *
 * Registration is deliberately unconditional: config is only loaded during `session_start`
 * (see `index.ts`) and project-local config must not be read before trust is resolved, so
 * `enabled` is not knowable at load time and gating here would register nothing at all.
 * Availability is handled separately once config and connection state are known, so tools are
 * active only for an enabled, connected council without losing renderers for restored history.
 * Council state stays lazy because it needs a session context.
 */
export function registerP2pCouncil(pi: ExtensionAPI, deps: { config: ConfigProvider }): void {
  let activation: { state: P2pCouncilState; bindingToken: P2pCouncilBindingToken } | undefined;
  const currentState = () => activation?.state;

  for (const [name, description] of Object.entries(AUTO_JOIN_FLAGS)) {
    pi.registerFlag?.(name, { type: 'string', description });
  }
  pi.registerMessageRenderer('p2p_council', renderP2pCouncilMessage);
  pi.registerTool(createP2pSendTool(currentState));
  pi.registerTool(createP2pAskTool(currentState));
  const getConfig = () => deps.config.getP2pCouncil();
  pi.registerTool(createP2pLsTool(currentState, getConfig));
  pi.registerTool(createP2pCouncilTool(() => resolveP2pCouncilService(), { getConfig, detectMux: detectTerminalMux }));

  pi.on('session_start', async (_event, ctx) => {
    const enabled = deps.config.getP2pCouncil().enabled;
    if (!enabled) {
      setP2pToolsActive(pi, false);
      disposePreservedService(ctx);
      return;
    }
    if (activation) return;
    const created = activateP2pCouncil(pi, ctx, deps);
    activation = created;
    // Pi snapshots its event-handler list before dispatching each event, so the
    // `session_start` gate registered inside `activateP2pCouncil` does not receive this first
    // event. Reconcile here so a disconnected first startup still strips the p2p tools that Pi
    // force-activates before `session_start`. `activateP2pCouncil`'s own listener refreshes on
    // later `session_start` events (restored connections, `/reload`).
    const connected = created.state.isConnected();
    setP2pToolsActive(pi, connected);
    if (connected || processState[AUTO_JOIN_ATTEMPTED]) return;

    const councilName = getStringFlag(pi, 'council')?.trim();
    if (!councilName) return;
    processState[AUTO_JOIN_ATTEMPTED] = true;
    await autoJoinCouncil(pi, ctx, created.state, councilName);
    setP2pToolsActive(pi, deps.config.getP2pCouncil().enabled && created.state.isConnected());
  });
}
