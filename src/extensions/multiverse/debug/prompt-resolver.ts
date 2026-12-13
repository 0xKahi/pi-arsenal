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

export interface PresetPromptSection {
  section: string;
  body: string;
}

export interface MegamindPromptOptions {
  activeAgent: ParentAgent;
  liveParentPrompt?: string;
  hostSystemPrompt: string;
  megamindSection: string;
  presetSection?: PresetPromptSection;
  /** Stale owned block to strip from live text before composing. */
  previousPresetSection?: PresetPromptSection;
}

const taggedBlock = ({ section, body }: PresetPromptSection): string => `<${section}>\n${body}\n</${section}>`;

/** Remove only exact standalone occurrences of an owned tagged block. */
function removeStandaloneBlock(text: string, block: string): string {
  let result = text;
  let from = 0;
  for (;;) {
    const index = result.indexOf(block, from);
    if (index === -1) return result;
    const end = index + block.length;
    const startsClean = index === 0 || result.startsWith('\n\n', index - 2);
    const endsClean = end === result.length || result[end] === '\n';
    if (!startsClean || !endsClean) {
      from = index + 1;
      continue;
    }
    const before = index === 0 ? '' : result.slice(0, index - 2);
    const after = result.slice(end).replace(/^\n+/, '');
    result = before && after ? `${before}\n\n${after}` : before || after;
    from = 0;
  }
}

/** True when a section block starts on its own line and its closing tag ends a line. */
function hasStandaloneSection(text: string, section: string): boolean {
  return new RegExp(`^[ \\t]*<${section}>[\\s\\S]*?</${section}>[ \\t]*$`, 'm').test(text);
}

export function resolveMegamindPrompt(options: MegamindPromptOptions): string {
  const { liveParentPrompt, hostSystemPrompt, megamindSection, presetSection, previousPresetSection } = options;
  let base = liveParentPrompt?.trim() || hostSystemPrompt;
  if (previousPresetSection) base = removeStandaloneBlock(base, taggedBlock(previousPresetSection));
  const append = (text: string, section: string) => (text.trim() ? `${text}\n\n${section}` : section);
  let result = base;
  if (!(base.includes('<orchestrator_role>') && base.includes('</orchestrator_role>'))) {
    result = append(base, `<orchestrator_role>\n${megamindSection}\n</orchestrator_role>`);
  }
  if (presetSection && !hasStandaloneSection(result, presetSection.section)) {
    result = append(result, taggedBlock(presetSection));
  }
  return result;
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
