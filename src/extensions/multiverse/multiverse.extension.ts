import { type ExtensionAPI, type ExtensionContext, parseArgs, type Skill } from '@earendil-works/pi-coding-agent';
import type { ConfigProvider } from '../../config/config-loader.ts';
import type { ModelConfig, ReasoningLevel } from '../../schemas/shared-config.schema.ts';
import { DebugLoggerUtil } from '../../utils/debug-logger.util.ts';
import { emitSetAgentNameEvent } from '../../utils/emit-set-agentName-event.util.ts';
import { PathUtil } from '../../utils/path.util.ts';
import { PiToolManager } from '../../utils/pi-tool-manager.util.ts';
import { isFreshSession, recordPresetSelection, restorePresetSelection } from './agents/preset-selection.ts';
import { PresetPromptCache } from './agents/preset-system-prompts.ts';
import { renderSubagentPrompt, validatePromptTags } from './agents/prompt-tags.ts';
import { SessionRoleState } from './agents/session-role-state.ts';
import type { SubagentDefinition } from './agents/subagent-definition.ts';
import { buildPresetSelections, nextPresetSelection, type PresetSelection, SubAgentModelResolver } from './agents/subagent-model-resolver.ts';
import { discoverOrderedSubagentPaths, SUBAGENT_PROMPTS_DIRECTORY } from './agents/subagent-paths.ts';
import { SubAgentRegistry } from './agents/subagent-registry.ts';
import { buildChildSessionSnapshots, type ChildSessionSnapshot } from './child-sessions/child-session-projection.ts';
import { AGENT_COLORS, COMMAND_NAME, MULTIVERSE_DEBUG, PI_VIM_CYCLE_PRESET_KEY_EVENT_ID, PI_VIM_KEY_EVENT_ID } from './constants.ts';
import { PromptCache } from './debug/prompt-cache.ts';
import { createPromptResolver, MEGAMIND_DEBUG_LABEL } from './debug/prompt-resolver.ts';
import { openMultiverseModal } from './modal/open-multiverse-modal.ts';
import { buildMegamindPrompt } from './orchestrator/orchestrator-prompts/megamind.ts';
import { type ParentAgent, ParentAgentState } from './orchestrator/parent-agent.ts';
import type { runSpawn } from './orchestrator/spawn-orchestrator.ts';
import { indexLatestInteractions } from './results/child-interaction.ts';
import { ChildAdmissionRegistry } from './runtime/child-admission.ts';
import { ChildRuntime } from './runtime/child-runtime.ts';
import { ChildSessionRepository } from './runtime/child-session-repository.ts';
import { createSpawnTool, SPAWN_TOOL_NAME, SpawnLiveRegistry } from './tools/spawn/spawn.tool.ts';
import { formatError } from './ui/index.ts';

const CODEMODE_TOOL_NAME = 'codemode';
const PRESET_STATUS_KEY = 'multiverse-preset';
/** Pi's built-in prompt section names; a preset prompt may never target them. */
const CORE_PROMPT_SECTIONS: ReadonlySet<string> = new Set([
  'preamble',
  'tools',
  'rules',
  'docs',
  'addendum',
  'project_context',
  'skills',
  'model',
  'cwd',
]);
const RESERVED_PROMPT_SECTIONS: ReadonlySet<string> = new Set(['orchestrator_role']);

export interface MultiverseDependencies {
  config: ConfigProvider;
  /** CLI arguments without the executable/script prefix; defaults to the current process. */
  argv?: string[];
  agentDir?: string;
  cachedPromptsRoot?: string;
  roleState?: SessionRoleState;
  parentAgentState?: ParentAgentState;
  definitionsDirectory?: string;
  projectAgentsDirectory?: string;
  globalAgentsDirectory?: string;
  projectSystemPromptsDirectory?: string;
  globalSystemPromptsDirectory?: string;
  repository?: ChildSessionRepository;
  spawnRun?: typeof runSpawn;
}

export interface MultiverseActivation {
  roleState: SessionRoleState;
  parentAgentState: ParentAgentState;
}

interface MultiverseRuntime {
  roleState: SessionRoleState;
  parentAgentState: ParentAgentState;
  subAgents: SubAgentRegistry;
  modelResolver: SubAgentModelResolver;
  parentSkills: ReadonlyMap<string, Skill>;
  registeredSubAgentSession?: SubagentDefinition;
  /** Set at activation; refreshed only by reloading the extension. */
  presetPrompts?: PresetPromptCache;
}

function effectiveRoster({ subAgents, modelResolver }: MultiverseRuntime, selection = modelResolver.currentSelection()) {
  return subAgents.availableSubAgents.filter(agent => !modelResolver.isDisabledByPreset(agent.name, selection));
}

export function registerMultiverse(pi: ExtensionAPI, dependencies: MultiverseDependencies): MultiverseActivation {
  pi.registerFlag('multiversePreset', {
    type: 'string',
    description: 'Multiverse preset for each fresh parent (default selects the built-in baseline)',
  });
  const roleState = dependencies.roleState ?? new SessionRoleState();
  const parentAgentState = dependencies.parentAgentState ?? new ParentAgentState();
  const repository = dependencies.repository ?? new ChildSessionRepository();
  const admission = new ChildAdmissionRegistry();
  const subAgents = new SubAgentRegistry();
  // Selection is restored from the session record on each start; explicit switches append a record.
  const modelResolver = new SubAgentModelResolver(dependencies.config.getMultiverse());
  // Discovery and registration are deferred to activation so the project agents directory and trust
  // status can resolve against the session's working directory, which does not exist at factory load.
  const runtime: MultiverseRuntime = {
    roleState,
    parentAgentState,
    subAgents,
    modelResolver,
    parentSkills: new Map(),
  };

  const liveSpawnRows = new SpawnLiveRegistry();
  pi.registerTool(
    createSpawnTool({
      liveComponents: liveSpawnRows,
      // Reuse the registry, but read the current model, configuration, and parent branch for each call.
      getExecutionContext: ctx => {
        const settings = dependencies.config.getMultiverse();
        modelResolver.updateConfig(settings);
        if (!settings.enabled || roleState.get().kind !== 'parent' || parentAgentState.getActive() !== 'megamind') {
          return undefined;
        }
        if (!ctx.model) return { error: 'spawn requires a selected model.' };
        // Snapshot composed settings now, before this spawn call can queue any work. Later
        // preset changes must not alter queued continuations in this batch.
        const selection = modelResolver.currentSelection();
        const models = new Map<string, Partial<ModelConfig>>(
          effectiveRoster(runtime, selection).map(agent => [agent.name, modelResolver.resolveModel(agent.name, selection)]),
        );
        const agentModel = (name: string) => models.get(name);
        const parentSkills = runtime.parentSkills;
        return {
          cwd: ctx.cwd,
          parentSessionId: ctx.sessionManager.getSessionId(),
          repository,
          admission,
          maxConcurrency: settings.maxConcurrency,
          model: ctx.model,
          thinkingLevel: ctx.thinkingLevel ?? 'off',
          registry: ctx.modelRegistry,
          subagentModel: agentModel,
          subagentReasoning: name => agentModel(name)?.reasoning,
          getSubAgent: name => {
            const registered = subAgents.getSubAgent(name);
            return registered && { agent: registered.agent, enabled: models.has(name) };
          },
          parentSkills: () => parentSkills,
          // One pass over the branch as it is for this call, built lazily so later batches re-read it.
          resolveContinuation: (() => {
            let index: ReturnType<typeof indexLatestInteractions> | undefined;
            return (id: string) => {
              index ??= indexLatestInteractions(ctx.sessionManager.getBranch());
              return index.get(id);
            };
          })(),
        };
      },
      availableAgents: () => effectiveRoster(runtime).map(agent => agent.name),
      availableSkills: () => runtime.parentSkills.keys(),
      definitionSkills: name => subAgents.getSubAgent(name)?.agent.skills,
      appendManifest: (customType, manifest) => pi.appendEntry(customType, manifest),
      run: dependencies.spawnRun,
    }),
  );

  // Pi discards in-flight tool rows at session boundaries without disposing them; stop their timers.
  // `/tree` rebuilds the chat without a shutdown, so session_tree (and, defensively, session_start) also dispose.
  const disposeLiveRows = () => liveSpawnRows.disposeAll();
  pi.on('session_shutdown', disposeLiveRows);
  pi.on('session_tree', disposeLiveRows);

  // Discovery, command, key, and prompt hooks are installed once; per-session state is rebuilt on every start.
  let startSession: ((reason: string | undefined, ctx: ExtensionContext) => Promise<void>) | undefined;
  pi.on('session_start', async (event, ctx) => {
    liveSpawnRows.disposeAll();
    const settings = dependencies.config.getMultiverse();
    if (!settings.enabled && !startSession) {
      modelResolver.reset(settings);
      PiToolManager.removeActive(pi, [SPAWN_TOOL_NAME]);
      ctx.ui.setStatus?.(PRESET_STATUS_KEY, undefined);
      return;
    }
    startSession ??= activateMultiverse(pi, dependencies, runtime, ctx);
    await startSession(event.reason, ctx);
  });

  return { roleState, parentAgentState };
}

/** Install enabled-only command, key-event, prompt, and activation behavior. */
function activateMultiverse(
  pi: ExtensionAPI,
  dependencies: MultiverseDependencies,
  runtime: MultiverseRuntime,
  initialCtx: ExtensionContext,
): (reason: string | undefined, ctx: ExtensionContext) => Promise<void> {
  const { roleState, parentAgentState, subAgents } = runtime;
  let latestCtx = initialCtx;
  let sessionGeneration = 0;
  let presetSwitchInFlight = false;

  //--- Internal Session Logic START ---
  const config = dependencies.config.getMultiverse();
  // Registration order is what encodes precedence: the registry's first-registration-wins dedupe
  // makes a bundled definition beat a project file, which in turn beats a global file.
  // isProjectTrusted() is advisory to extensions rather than an enforced filesystem sandbox, and
  // discovery runs outside ConfigLoader, so the extension must apply the project trust gate itself.
  const trusted = initialCtx.isProjectTrusted();
  const discovered = discoverOrderedSubagentPaths({
    bundledDirectory: dependencies.definitionsDirectory ?? SUBAGENT_PROMPTS_DIRECTORY,
    projectDirectory: trusted
      ? (dependencies.projectAgentsDirectory ?? PathUtil.getAgentsDirectory({ type: 'project', cwd: initialCtx.cwd }))
      : undefined,
    globalDirectory: dependencies.globalAgentsDirectory ?? PathUtil.getAgentsDirectory({ type: 'global' }),
  });
  const definitionErrors = [...discovered.errors, ...subAgents.register(discovered.paths).map(failure => failure.message)];
  subAgents.resolveAvailability(config);
  for (const error of definitionErrors) initialCtx.ui.notify(`pi-arsenal: ${error}`, 'error');
  runtime.presetPrompts = PresetPromptCache.load({
    presetNames: Object.keys(config.presets ?? {}),
    projectDirectory: trusted
      ? (dependencies.projectSystemPromptsDirectory ?? PathUtil.getSystemPromptsDirectory({ type: 'project', cwd: initialCtx.cwd }))
      : undefined,
    globalDirectory: dependencies.globalSystemPromptsDirectory ?? PathUtil.getSystemPromptsDirectory({ type: 'global' }),
    // Delayed collision warnings must reach the current session, not the one that activated.
    warn: message => latestCtx.ui.notify(`pi-arsenal: ${message}`, 'warning'),
  });
  const roster = subAgents.availableSubAgents;
  const tools = new Set(pi.getAllTools().map(tool => tool.name));
  tools.add(CODEMODE_TOOL_NAME);
  for (const agent of roster) {
    for (const warning of validatePromptTags(agent.prompt, agent.filePath)) {
      initialCtx.ui.notify(
        `pi-arsenal: ${warning.filePath}: invalid prompt tag ${warning.raw} (${warning.reason}). Agent remains available.`,
        'warning',
      );
    }
    const unknown = agent.tools.filter(name => !tools.has(name));
    if (unknown.length) {
      initialCtx.ui.notify(`pi-arsenal: ${agent.filePath}: unknown tools: ${unknown.join(', ')}. Agent remains available.`, 'warning');
    }
  }

  //--- Internal Session Logic END ---

  // Pi's setModel resets reasoning, so capture the prior level first and reapply it afterwards.
  const applyParentAction = async (
    ctx: ExtensionContext,
    override: ReturnType<SubAgentModelResolver['presetOverride']>,
    generation = sessionGeneration,
  ): Promise<boolean> => {
    if (!override) return true;
    const prior = pi.getThinkingLevel();
    if (override.provider !== undefined || override.modelId !== undefined) {
      // Fill a missing half of the pair from the live host.
      const provider = override.provider ?? ctx.model?.provider;
      const modelId = override.modelId ?? ctx.model?.id;
      let target: ReturnType<ExtensionContext['modelRegistry']['find']>;
      try {
        target = provider && modelId ? ctx.modelRegistry.find(provider, modelId) : undefined;
      } catch {
        target = undefined;
      }
      if (!target) {
        ctx.ui.notify(`multiverse: parent model ${provider ?? '?'}/${modelId ?? '?'} was not found; parent settings unchanged.`, 'error');
        return false;
      }
      let switched = false;
      try {
        switched = await pi.setModel(target);
      } catch {}
      if (sessionGeneration !== generation) return false;
      if (!switched) {
        ctx.ui.notify(
          `multiverse: could not switch parent to ${provider}/${modelId} (missing authorization or refused); parent settings unchanged.`,
          'error',
        );
        return false;
      }
    }
    // Pi clamps the level to what the current model supports.
    const switchedModel = override.provider !== undefined || override.modelId !== undefined;
    const level = override.reasoning ?? (switchedModel ? prior : undefined);
    if (level !== undefined) pi.setThinkingLevel(level as ReturnType<ExtensionAPI['getThinkingLevel']>);
    return true;
  };

  const recordSelection = (selection: PresetSelection): void => {
    recordPresetSelection(selection, (customType, data) => pi.appendEntry(customType, data));
  };

  /** Show the normalized named selection for enabled parent sessions; clear it otherwise. */
  const refreshPresetStatus = (ctx: ExtensionContext): void => {
    const selection = runtime.modelResolver.currentSelection();
    const enabled = dependencies.config.getMultiverse().enabled;
    if (!enabled || roleState.get().kind !== 'parent' || selection.kind !== 'named') {
      ctx.ui.setStatus?.(PRESET_STATUS_KEY, undefined);
      return;
    }
    const name = selection.name
      .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    ctx.ui.setStatus?.(PRESET_STATUS_KEY, name ? `🧠 ${name}` : undefined);
  };

  const applyPresetSelection = async (ctx: ExtensionContext, selection: PresetSelection): Promise<boolean> => {
    if (presetSwitchInFlight) return false;
    presetSwitchInFlight = true;
    const generation = sessionGeneration;
    try {
      if (!(await applyParentAction(ctx, runtime.modelResolver.presetOverride('megamind', selection), generation))) return false;
      if (sessionGeneration !== generation || !dependencies.config.getMultiverse().enabled || roleState.get().kind !== 'parent') return false;
      runtime.modelResolver.select(selection);
      recordSelection(selection);
      refreshPresetStatus(ctx);
      return true;
    } finally {
      presetSwitchInFlight = false;
    }
  };

  const startSession = async (reason: string | undefined, ctx: ExtensionContext): Promise<void> => {
    sessionGeneration += 1;
    const generation = sessionGeneration;
    latestCtx = ctx;
    // Clean our entry from the sections we mutated before ownership is dropped.
    releasePresetSection();
    lastMegamindPrompt = undefined;
    runtime.registeredSubAgentSession = undefined;
    const settings = dependencies.config.getMultiverse();
    if (!settings.enabled) {
      runtime.modelResolver.reset(settings);
      PiToolManager.removeActive(pi, [SPAWN_TOOL_NAME]);
      refreshPresetStatus(ctx);
      return;
    }
    const entries = ctx.sessionManager.getEntries();
    const role = roleState.classify(entries);
    if (role.kind !== 'parent') {
      let childError: string | undefined;
      if (role.kind === 'invalid-child') childError = role.error;
      else {
        const registered = subAgents.getSubAgent(role.identity.agent);
        if (registered?.enabled) {
          runtime.registeredSubAgentSession = registered.agent;
          emitSetAgentNameEvent(pi, {
            name: registered.agent.name,
            color: registered.agent.color,
            delay: 10,
          }); //delay as not to conflict with pi-qol own session_start event
        } else {
          childError = `Subagent "${role.identity.agent}" is ${registered ? 'disabled' : 'not registered'}.`;
        }
      }
      PiToolManager.overrideActive(pi, runtime.registeredSubAgentSession?.tools ?? []);
      if (childError) ctx.ui.notify(`pi-arsenal: ${childError}`, 'error');
      runtime.modelResolver.reset(settings);
      refreshPresetStatus(ctx);
      return;
    }
    const preferred = parentAgentState.restore(entries, settings.defaultAgent);
    const active = preferred === 'megamind' && roster.length > 0 ? 'megamind' : 'default';

    parentAgentState.setActive(active);
    if (active === 'megamind') PiToolManager.addActive(pi, [SPAWN_TOOL_NAME]);
    else PiToolManager.removeActive(pi, [SPAWN_TOOL_NAME]);
    if (!roster.length) ctx.ui.notify('pi-arsenal: No enabled valid Multiverse subagent is available; using Default.', 'warning');
    emitSetAgentNameEvent(pi, {
      name: active,
      color: active === 'megamind' ? AGENT_COLORS.megamind : undefined,
      delay: 10,
    }); //delay as not to conflict with pi-qol own session_start event
    const restored = restorePresetSelection(entries);
    runtime.modelResolver.reset(settings, restored);
    if (!restored && isFreshSession(reason, entries)) {
      const selector = pi.getFlag('multiversePreset');
      if (typeof selector === 'string') {
        if (selector === 'default') runtime.modelResolver.select({ kind: 'baseline' });
        else if (selector.trim() && Object.hasOwn(settings.presets ?? {}, selector)) {
          runtime.modelResolver.select({ kind: 'named', name: selector });
        } else {
          ctx.ui.notify(`multiverse: unknown or blank preset ${JSON.stringify(selector)}; using built-in default.`, 'warning');
          runtime.modelResolver.select({ kind: 'baseline' });
        }
      }
      const selection = runtime.modelResolver.currentSelection();
      // Pi reuses CLI options across runtime replacements, including /new. Suppress the entire
      // automatic action (reasoning too), not manual confirmation or the selected child lineup.
      if (parseArgs(dependencies.argv ?? process.argv.slice(2)).model === undefined) {
        await applyParentAction(ctx, runtime.modelResolver.presetOverride('megamind', selection), generation);
      }
      if (sessionGeneration !== generation) return;
      recordSelection(selection);
    }
    refreshPresetStatus(ctx);
  };

  // Pi keeps the base prompt options across runs, so remember what this hook added and remove it first.
  let lastMegamindPrompt: string | undefined;
  let appliedPresetSection: { sections: Record<string, string>; name: string; body: string } | undefined;
  /** Remove only the entry this hook added, leaving a foreign section of the same name untouched. */
  const releasePresetSection = (): void => {
    const owned = appliedPresetSection;
    appliedPresetSection = undefined;
    if (owned && owned.sections[owned.name] === owned.body) delete owned.sections[owned.name];
  };
  /** Shared eligibility and collision checks; `warn` is omitted for read-only previews. */
  const resolvePresetContribution = (sections: Readonly<Record<string, string>>, warn: boolean): { section: string; body: string } | undefined => {
    const selection = runtime.modelResolver.currentSelection();
    if (!dependencies.config.getMultiverse().enabled || selection.kind !== 'named') return undefined;
    const prompt = runtime.presetPrompts?.get(selection.name);
    if (!prompt) return undefined;
    const reason = CORE_PROMPT_SECTIONS.has(prompt.section)
      ? 'core'
      : RESERVED_PROMPT_SECTIONS.has(prompt.section)
        ? 'reserved'
        : Object.hasOwn(sections, prompt.section)
          ? 'occupied'
          : undefined;
    if (reason) {
      if (warn)
        runtime.presetPrompts?.warnOnce(
          prompt.filePath,
          reason,
          `${prompt.filePath}: section "${prompt.section}" is ${reason}; preset system prompt skipped.`,
        );
      return undefined;
    }
    return { section: prompt.section, body: prompt.body };
  };

  const applyPresetPrompt = (sections: Record<string, string>, eligible: boolean): void => {
    releasePresetSection();
    if (!eligible) return;
    const contribution = resolvePresetContribution(sections, true);
    if (!contribution) return;
    sections[contribution.section] = contribution.body;
    appliedPresetSection = { sections, name: contribution.section, body: contribution.body };
  };

  /** Debug preview: always Megamind, never mutates live state or warns. */
  const previewPresetSections = (ctx: ExtensionContext) => {
    if (roleState.get().kind !== 'parent') return {};
    const previewCtx = ctx as ExtensionContext & {
      getSystemPromptOptions?: () => { sections?: Record<string, string> };
    };
    const live = previewCtx.getSystemPromptOptions?.()?.sections;
    const sections = { ...live };
    // Pi clones base sections for each turn. A matching key in a different base belongs to the host.
    const owned = appliedPresetSection;
    if (owned && owned.sections === live && sections[owned.name] === owned.body) delete sections[owned.name];
    return {
      presetSection: resolvePresetContribution(sections, false),
      previousPresetSection: owned && !Object.hasOwn(sections, owned.name) ? { section: owned.name, body: owned.body } : undefined,
    };
  };

  pi.on('before_agent_start', event => {
    if (runtime.registeredSubAgentSession) {
      const renderedPrompt = renderSubagentPrompt(runtime.registeredSubAgentSession.prompt, event.systemPromptOptions);
      event.systemPromptOptions.customPrompt = renderedPrompt;
      event.systemPromptOptions.appendSystemPrompt = '';
      event.systemPromptOptions.contextFiles = [];
      delete event.systemPromptOptions.sections.orchestrator_role;
      releasePresetSection();
      if (MULTIVERSE_DEBUG) {
        DebugLoggerUtil.logToMarkdown(runtime.registeredSubAgentSession.name, {
          header: 'System Prompt',
          contents: [event.systemPrompt, '', 'Expected Subagent Prompt:', '', renderedPrompt],
        });
      }

      return;
    }

    if (roleState.get().kind === 'parent') {
      runtime.parentSkills = new Map((event.systemPromptOptions.skills ?? []).map(skill => [skill.name, skill]));
    }

    // Megamind is additive content, so contribute it as a named section rather than replacing
    // the whole prompt. This keeps the host prompt and lets Pi diff/append only the changed
    // section, and lets us delete it again when the parent returns to Default.
    if (roleState.get().kind !== 'parent' || parentAgentState.getActive() !== 'megamind') {
      delete event.systemPromptOptions.sections.orchestrator_role;
      applyPresetPrompt(event.systemPromptOptions.sections, false);
      return;
    }

    const config = dependencies.config.getMultiverse();
    runtime.modelResolver.updateConfig(config);
    const megamindPrompt = buildMegamindPrompt(effectiveRoster(runtime), config.maxConcurrency);
    lastMegamindPrompt = megamindPrompt;
    event.systemPromptOptions.sections.orchestrator_role = megamindPrompt;
    applyPresetPrompt(event.systemPromptOptions.sections, true);

    if (MULTIVERSE_DEBUG)
      DebugLoggerUtil.logToMarkdown(parentAgentState.getActive(), {
        header: 'System Prompt',
        contents: [event.systemPrompt],
      });
  });

  const selectParentAgent = (agent: ParentAgent): void => {
    parentAgentState.select(agent, (customType, selection) => pi.appendEntry(customType, selection));
    parentAgentState.setActive(agent);
    if (agent === 'megamind') PiToolManager.addActive(pi, [SPAWN_TOOL_NAME]);
    else PiToolManager.removeActive(pi, [SPAWN_TOOL_NAME]);
    emitSetAgentNameEvent(pi, {
      name: agent,
      color: agent === 'megamind' ? AGENT_COLORS.megamind : undefined,
    });
  };

  const openModal = async (ctx: ExtensionContext): Promise<void> => {
    if (ctx.mode !== 'tui') {
      ctx.ui.notify(`/${COMMAND_NAME} requires TUI mode.`, 'warning');
      return;
    }
    const settings = dependencies.config.getMultiverse();
    runtime.modelResolver.updateConfig(settings);

    const buildPresetTabState = (
      resolver: SubAgentModelResolver,
      config: ReturnType<ConfigProvider['getMultiverse']>,
      agentNames: readonly string[],
      ctx: ExtensionContext,
    ) => {
      const selections = buildPresetSelections(config);
      return {
        selection: resolver.currentSelection(),
        options: selections.map(selection => ({
          selection,
          agents: agentNames.map(name => ({
            name,
            disabled: resolver.isDisabledByPreset(name, selection),
            model: resolver.resolveModel(name, selection),
          })),
          parentOverride: resolver.presetOverride('megamind', selection),
        })),
        parentModel: ctx.model ? { provider: ctx.model.provider, id: ctx.model.id } : undefined,
        parentReasoning: ctx.thinkingLevel as ReasoningLevel | undefined,
      };
    };

    // Snapshots load lazily, once, when the Child sessions tab is first activated.
    const childSessions = (): ChildSessionSnapshot[] =>
      buildChildSessionSnapshots(ctx.sessionManager.getBranch(), {
        findContextWindow: (provider, model) => ctx.modelRegistry.find(provider, model)?.contextWindow,
        definitionSkills: name => subAgents.getSubAgent(name)?.agent.skills,
      });
    const debugRoster = roleState.get().kind === 'parent' ? effectiveRoster(runtime) : subAgents.availableSubAgents;
    const megamindSection = buildMegamindPrompt(debugRoster, settings.maxConcurrency);
    const hostPrompt = ctx.getSystemPrompt?.() ?? '';
    // A switch can precede the next turn. Refresh only our own previous contribution.
    const hostSystemPrompt =
      lastMegamindPrompt && lastMegamindPrompt !== megamindSection
        ? hostPrompt.replace(
            `<orchestrator_role>\n${lastMegamindPrompt}\n</orchestrator_role>`,
            () => `<orchestrator_role>\n${megamindSection}\n</orchestrator_role>`,
          )
        : hostPrompt;
    const result = await openMultiverseModal(
      ctx,
      {
        childSessions,
        activeAgent: parentAgentState.getActive(),
        role: roleState.get(),
        megamindAvailable: subAgents.availableSubAgents.length > 0,
        debug: {
          agents: [MEGAMIND_DEBUG_LABEL, ...debugRoster.map(agent => agent.name)],
          cache: new PromptCache(dependencies.cachedPromptsRoot),
          resolvePrompt: createPromptResolver({
            activeAgent: parentAgentState.getActive(),
            hostSystemPrompt,
            ...previewPresetSections(ctx),
            megamindSection,
            definitions: debugRoster,
            cwd: ctx.cwd,
            agentDir: dependencies.agentDir,
            model: ctx.model,
            thinkingLevel: pi.getThinkingLevel(),
            parentSessionId: ctx.sessionManager?.getSessionId?.(),
            resolveModelForAgent: async agent => {
              const configured = runtime.modelResolver.resolveModel(agent, runtime.modelResolver.currentSelection());
              const resolution = ctx.modelRegistry
                ? await ChildRuntime.resolveModel({
                    configured,
                    parentModel: ctx.model,
                    registry: ctx.modelRegistry,
                  })
                : undefined;
              const model = resolution?.success ? resolution.model : ctx.model;
              return {
                model,
                thinkingLevel: model ? ChildRuntime.resolveReasoning(model, configured?.reasoning, pi.getThinkingLevel?.()) : pi.getThinkingLevel?.(),
              };
            },
          }),
        },
        presets: buildPresetTabState(
          runtime.modelResolver,
          settings,
          subAgents.availableSubAgents.map(agent => agent.name),
          ctx,
        ),
      },
      { agentDir: dependencies.agentDir },
    );

    if (result.action === 'select') selectParentAgent(result.agent);
    // Keep preset selection parent-only even if a stale or synthetic modal result is returned.
    if (result.action === 'select-preset' && roleState.get().kind === 'parent') {
      await applyPresetSelection(ctx, result.selection);
    }
  };

  pi.registerCommand(COMMAND_NAME, {
    description: 'Switch Multiverse personas, browse child sessions, or select model presets',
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
      latestCtx.ui.notify(`multiverse: failed to open modal: ${formatError(error)}`, 'error');
    });
  });

  pi.events.on(PI_VIM_CYCLE_PRESET_KEY_EVENT_ID, async () => {
    const ctx = latestCtx;
    const settings = dependencies.config.getMultiverse();
    if (presetSwitchInFlight || !settings.enabled || roleState.get().kind !== 'parent' || !ctx.hasUI || ctx.mode !== 'tui') return;
    const selections = buildPresetSelections(settings);
    if (selections.length === 1) {
      ctx.ui.notify('multiverse: no named presets configured.', 'info');
      return;
    }
    const generation = sessionGeneration;
    try {
      runtime.modelResolver.updateConfig(settings);
      const selection = nextPresetSelection(selections, runtime.modelResolver.currentSelection());
      if ((await applyPresetSelection(ctx, selection)) && sessionGeneration === generation) {
        ctx.ui.notify(`multiverse: preset -> ${selection.kind === 'named' ? selection.name : '[default]'}`, 'info');
      }
    } catch (error) {
      if (sessionGeneration === generation) ctx.ui.notify(`multiverse: failed to cycle preset: ${formatError(error)}`, 'error');
    }
  });

  return startSession;
}
