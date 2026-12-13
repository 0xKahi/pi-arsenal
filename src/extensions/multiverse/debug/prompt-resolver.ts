import type { Api, Model } from '@earendil-works/pi-ai';
import {
  createAgentSession,
  DefaultResourceLoader,
  type ExtensionFactory,
  getAgentDir,
  SessionManager,
  type Skill,
} from '@earendil-works/pi-coding-agent';
import { renderSubagentPrompt } from '../agents/prompt-tags.ts';
import { SubagentIdentityHandler } from '../agents/session-identity.ts';
import type { SubagentDefinition } from '../agents/subagent-definition.ts';
import type { ParentAgent } from '../orchestrator/parent-agent.ts';
import { ChildRuntime, type ChildRuntimeFactories, type ChildThinkingLevel } from '../runtime/child-runtime.ts';

export const MEGAMIND_DEBUG_LABEL = 'Megamind';

export interface MegamindPromptOptions {
  activeAgent: ParentAgent;
  liveParentPrompt?: string;
  hostSystemPrompt: string;
  megamindSection: string;
}

export function resolveMegamindPrompt(options: MegamindPromptOptions): string {
  const { liveParentPrompt, hostSystemPrompt, megamindSection } = options;
  const base = liveParentPrompt?.trim() || hostSystemPrompt;
  if (base.includes('<orchestrator_role>') && base.includes('</orchestrator_role>')) return base;
  const section = `<orchestrator_role>\n${megamindSection}\n</orchestrator_role>`;
  return base.trim() ? `${base}\n\n${section}` : section;
}

export interface SubagentPromptOptions extends ChildRuntimeFactories {
  definition: SubagentDefinition;
  cwd: string;
  model?: Model<Api>;
  thinkingLevel?: ChildThinkingLevel;
  grantedSkills?: readonly Skill[];
  parentSessionId?: string;
}

/** Hydrate the SDK prompt without sending a turn or persisting a session. */
export async function resolveSubagentPrompt(options: SubagentPromptOptions): Promise<string> {
  const { definition, cwd, model, thinkingLevel } = options;
  const agentDir = options.agentDir ?? getAgentDir();
  const sessionManager = SessionManager.inMemory(cwd);
  SubagentIdentityHandler.markSession(sessionManager, definition.name, options.parentSessionId ?? 'debug-prompt-resolver');
  const policy = ChildRuntime.resourcePolicy(definition, options.grantedSkills ?? []);
  let renderedPrompt: string | undefined;
  const finalizeExtension: ExtensionFactory = pi => {
    pi.on('session_start', () => pi.setActiveTools(definition.tools));
    pi.on('before_agent_start', event => {
      event.systemPromptOptions.customPrompt = renderSubagentPrompt(definition.prompt, event.systemPromptOptions);
      event.systemPromptOptions.appendSystemPrompt = '';
      event.systemPromptOptions.contextFiles = [];
      delete event.systemPromptOptions.sections.orchestrator_role;
      renderedPrompt = event.systemPrompt;
    });
  };
  policy.extensionFactories = [...(policy.extensionFactories ?? []), finalizeExtension];
  const resourceLoader = (options.createResourceLoader ?? (loaderOptions => new DefaultResourceLoader(loaderOptions)))({
    cwd,
    agentDir,
    ...policy,
  });
  await resourceLoader.reload();
  const { session } = await (options.createSession ?? createAgentSession)({
    cwd,
    agentDir,
    resourceLoader,
    sessionManager,
    model,
    thinkingLevel,
    tools: definition.tools,
  });
  try {
    await session.bindExtensions({ mode: 'print' });
    const baseOptions = session.extensionRunner?.createCommandContext?.().getSystemPromptOptions?.();
    if (baseOptions && typeof session.extensionRunner?.emitBeforeAgentStart === 'function') {
      await session.extensionRunner.emitBeforeAgentStart({ messageType: 'user', prompt: '' }, baseOptions);
    }
    if (renderedPrompt !== undefined) return renderedPrompt;
    const promptOptions = baseOptions ?? {};
    const fullPrompt = session.systemPrompt;
    const renderedBody = renderSubagentPrompt(definition.prompt, promptOptions);
    if (definition.prompt && fullPrompt.startsWith(definition.prompt)) {
      return renderedBody + fullPrompt.slice(definition.prompt.length);
    }
    return renderSubagentPrompt(fullPrompt, promptOptions);
  } finally {
    session.dispose();
  }
}

export interface PromptResolverOptions extends Omit<SubagentPromptOptions, 'definition'>, MegamindPromptOptions {
  definitions: readonly SubagentDefinition[];
  resolveModelForAgent?: (agent: string) => Promise<{ model?: Model<Api>; thinkingLevel?: ChildThinkingLevel }>;
}

/** Adapter for SystemPromptTab's agent-name callback. */
export function createPromptResolver(options: PromptResolverOptions): (agent: string) => Promise<string> {
  return async agent => {
    if (agent === MEGAMIND_DEBUG_LABEL) return resolveMegamindPrompt(options);
    const definition = options.definitions.find(candidate => candidate.name === agent);
    if (!definition) throw new Error(`Unknown subagent: ${agent}`);
    const resolved = await options.resolveModelForAgent?.(agent);
    return resolveSubagentPrompt({
      ...options,
      definition,
      model: resolved?.model ?? options.model,
      thinkingLevel: resolved?.thinkingLevel ?? options.thinkingLevel,
    });
  };
}
