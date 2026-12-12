import type { Api, Model } from '@earendil-works/pi-ai';
import type { Skill } from '@earendil-works/pi-coding-agent';
import type { SubAgentRegistry } from '../agents/subagent-registry.ts';
import { CHILD_INTERACTION_VERSION } from '../constants.ts';
import { type ChildInteraction, capOutput, createInteractionId, resolveCheckpointAfter } from '../results/child-interaction.ts';
import type { ChildAdmissionRegistry } from '../runtime/child-admission.ts';
import { ChildRuntime, type ChildThinkingLevel, type ModelResolutionRegistry, type SubagentModelConfig } from '../runtime/child-runtime.ts';
import type { ChildSessionRepository } from '../runtime/child-session-repository.ts';
import { runWithGlobalConcurrency } from '../runtime/task-scheduler.ts';
import { buildChildPrompt, describeTask, type SpawnContinueTask, type SpawnInput, type SpawnTask } from '../tools/spawn/spawn.schema.ts';
import { SpawnProgress } from '../tools/spawn/spawn-progress.ts';
import { formatError } from '../ui/index.ts';

export interface SpawnOrchestratorDependencies {
  cwd: string;
  parentSessionId: string;
  repository: ChildSessionRepository;
  admission: ChildAdmissionRegistry;
  maxConcurrency: number;
  /** Parent model and reasoning, used whenever a subagent has no usable configured model. */
  model: Model<Api>;
  thinkingLevel: ChildThinkingLevel;
  registry: ModelResolutionRegistry;
  subagentModel: (name: string) => SubagentModelConfig | undefined;
  subagentReasoning: (name: string) => ChildThinkingLevel | undefined;
  getSubAgent: SubAgentRegistry['getSubAgent'];
  /** Resolves a continuation target from the active parent branch only. */
  resolveContinuation: (childSessionId: string) => ChildInteraction | undefined;
  /** Skills loaded in the parent session this turn, keyed by name. Source of grantable skills. */
  parentSkills: () => ReadonlyMap<string, Skill>;
  /** Injected so tests can substitute a whole child interaction without reaching into SDK internals. */
  runtime?: ChildRuntime;
}

export interface SpawnRunResult {
  interactions: ChildInteraction[];
  progress: SpawnProgress;
  aborted: boolean;
}

/**
 * Runs one blocking spawn call.
 *
 * All tasks share a single capacity pool, every task settles, failures are isolated, and
 * results are returned in input order regardless of completion order.
 */
export async function runSpawn(
  input: SpawnInput,
  dependencies: SpawnOrchestratorDependencies,
  options: { signal?: AbortSignal; onProgress?: (progress: SpawnProgress) => void } = {},
): Promise<SpawnRunResult> {
  const runtime = dependencies.runtime ?? new ChildRuntime();
  const progress = new SpawnProgress(
    input.tasks.map((task, index) => ({
      label: describeTask(task, index),
      // A continuation's subagent is unknown until its target resolves.
      agent: task.action === 'create' ? task.agent : undefined,
      action: task.action,
    })),
  );
  const publish = () => options.onProgress?.(progress);
  publish();

  const targets: Array<SpawnTarget | undefined> = [];
  const settled = await runWithGlobalConcurrency(
    input.tasks,
    dependencies.maxConcurrency,
    async (task, index) => {
      progress.start(index);
      publish();
      const target = resolveTarget(task, dependencies);
      targets[index] = target;
      const interaction = await runTask({ task, target, index, input, dependencies, runtime, signal: options.signal, progress, publish });
      progress.settle(index, interaction.status, interaction.error);
      publish();
      return interaction;
    },
    options.signal,
  );

  const interactions = settled.map((result, index) => {
    if (result.status === 'fulfilled') return result.value;
    const task = input.tasks[index] as SpawnTask;
    const status = result.status === 'aborted' ? 'aborted' : 'failure';
    progress.settle(index, status, result.status === 'rejected' ? formatError(result.error) : undefined);
    let target = targets[index];
    if (result.status === 'aborted' && task.action === 'continue') {
      try {
        target = resolveTarget(task, dependencies);
      } catch {
        // A resolver failure must not prevent other tasks from settling.
      }
    }
    return placeholderInteraction(task, index, status, result.status === 'rejected' ? formatError(result.error) : 'Aborted before dispatch.', target);
  });
  publish();

  return { interactions, progress, aborted: options.signal?.aborted === true };
}

interface SpawnTarget {
  agent: string;
  checkpoint?: string | null;
  grantedSkills?: string[];
}

interface RunTaskInput {
  task: SpawnTask;
  target?: SpawnTarget;
  index: number;
  input: SpawnInput;
  dependencies: SpawnOrchestratorDependencies;
  runtime: ChildRuntime;
  signal?: AbortSignal;
  progress: SpawnProgress;
  publish: () => void;
}

async function runTask(context: RunTaskInput): Promise<ChildInteraction> {
  const { task, target, index, dependencies } = context;
  if (!target) return placeholderInteraction(task, index, 'failure', unreachableChild((task as SpawnContinueTask).childSessionId));
  const { agent, checkpoint } = target;
  context.progress.resolveAgent(index, agent);

  const resolved = dependencies.getSubAgent(agent);
  if (!resolved?.enabled) {
    return placeholderInteraction(task, index, 'failure', `Subagent "${agent}" is ${resolved ? 'disabled' : 'not registered'}.`, target);
  }

  const model = await ChildRuntime.resolveModel({
    configured: dependencies.subagentModel(agent),
    parentModel: dependencies.model,
    registry: dependencies.registry,
  });
  // Model resolution is async: honour an abort that arrived meanwhile before any child is written.
  if (context.signal?.aborted) return placeholderInteraction(task, index, 'aborted', 'Aborted before dispatch.', target);
  if (!model.success) return placeholderInteraction(task, index, 'failure', model.error, target);
  const thinkingLevel = ChildRuntime.resolveReasoning(model.model, dependencies.subagentReasoning(agent), dependencies.thinkingLevel);
  context.progress.resolveModel(index, `${model.model.provider}/${model.model.id}`, thinkingLevel);

  const requested = new Set([...(target.grantedSkills ?? []), ...(task.skills ?? [])]);
  const parentSkills = dependencies.parentSkills();
  const grantedSkills: Skill[] = [];
  const droppedSkills: string[] = [];
  for (const name of requested) {
    const skill = parentSkills.get(name);
    if (skill) grantedSkills.push(skill);
    else droppedSkills.push(name);
  }
  const grantedNames = grantedSkills.map(skill => skill.name);
  context.progress.resolveSkills(
    index,
    grantedNames.filter(name => !resolved.agent.skills.includes(name)),
    droppedSkills,
  );
  context.publish();

  const handle =
    task.action === 'create'
      ? dependencies.repository.create(dependencies.cwd, dependencies.parentSessionId, agent)
      : dependencies.repository.open(dependencies.cwd, dependencies.parentSessionId, task.childSessionId);

  // One managed writer per child for the whole interaction.
  const release = dependencies.admission.acquire(handle.sessionId);
  try {
    const outcome = await context.runtime.run({
      cwd: dependencies.cwd,
      definition: resolved.agent,
      grantedSkills,
      sessionManager: handle.sessionManager,
      model: model.model,
      thinkingLevel,
      prompt: buildChildPrompt(context.input.context, task),
      checkpoint,
      signal: context.signal,
      onEvent: event => {
        // Skip no-op events (notably per-token `message_update`) so streaming stays cheap.
        if (context.progress.observe(index, event)) context.publish();
      },
      onContextUsage: usage => {
        if (context.progress.updateContext(index, usage)) context.publish();
      },
    });

    const capped = capOutput(outcome.text);
    return {
      version: CHILD_INTERACTION_VERSION,
      interactionId: createInteractionId(index),
      taskIndex: index,
      agent,
      status: outcome.status,
      childSessionId: handle.sessionId,
      childSessionFile: handle.sessionFile,
      checkpointBefore: outcome.checkpointBefore,
      checkpointAfter: resolveCheckpointAfter(outcome.checkpointBefore, outcome.checkpointAfter, id => Boolean(handle.sessionManager.getEntry(id))),
      body: capped.content,
      error: outcome.error,
      truncation: capped.reference,
      telemetry: outcome.telemetry,
      ...(grantedNames.length > 0 ? { grantedSkills: grantedNames } : {}),
      ...(droppedSkills.length > 0 ? { droppedSkills } : {}),
    };
  } finally {
    release();
  }
}

/**
 * Resolves who runs a task and where it branches from, reading a continuation target once so the
 * agent, checkpoint, and grants come from the same record. A create keeps the new child's leaf.
 */
function resolveTarget(task: SpawnTask, dependencies: SpawnOrchestratorDependencies): SpawnTarget | undefined {
  if (task.action === 'create') return { agent: task.agent };
  const previous = dependencies.resolveContinuation(task.childSessionId);
  return previous?.agent ? { agent: previous.agent, checkpoint: previous.checkpointAfter, grantedSkills: previous.grantedSkills } : undefined;
}

function unreachableChild(childSessionId: string): string {
  return `Child "${childSessionId}" is not reachable on this branch; no usable reference exists here.`;
}

function placeholderInteraction(
  task: SpawnTask,
  index: number,
  status: 'failure' | 'aborted',
  error?: string,
  target?: SpawnTarget,
): ChildInteraction {
  return {
    version: CHILD_INTERACTION_VERSION,
    interactionId: createInteractionId(index),
    taskIndex: index,
    agent: task.action === 'create' ? task.agent : (target?.agent ?? 'unknown'),
    status,
    childSessionId: task.action === 'continue' ? task.childSessionId : '',
    childSessionFile: '',
    checkpointBefore: null,
    checkpointAfter: null,
    body: '',
    error,
    telemetry: { durationMs: 0, requests: 0, tokensInput: 0, tokensOutput: 0, cost: 0 },
    ...(target?.grantedSkills?.length ? { grantedSkills: [...target.grantedSkills] } : {}),
  };
}
