import type { AgentToolResult } from '@earendil-works/pi-agent-core';
import type { ExtensionContext, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Container, Text } from '@earendil-works/pi-tui';
import { CHILD_INTERACTION_VERSION, SPAWN_TOOL_NAME } from '../../constants.ts';
import type { SpawnOrchestratorDependencies, SpawnRunResult } from '../../orchestrator/spawn-orchestrator.ts';
import { runSpawn } from '../../orchestrator/spawn-orchestrator.ts';
import { isSpawnToolDetails, type SpawnToolDetails } from '../../results/child-interaction.ts';
import { buildResultEnvelope, createBoundaryNonce } from '../../results/result-envelope.ts';
import { describeTask, type SpawnInput, spawnParameters, validateSpawnInput } from './spawn.schema.ts';
import {
  type ManifestSink,
  SPAWN_MANIFEST_VERSION,
  type SpawnManifest,
  SpawnManifestWriter,
  summarizeTelemetry,
  toManifestTask,
} from './spawn-manifest.ts';
import { buildSpawnRows, SpawnResultComponent, type SpawnTimerLifecycle } from './spawn-result.component.ts';

export { SPAWN_TOOL_NAME };

/** Fixed model-facing text for every partial update; carries no per-task progress. */
const PARTIAL_RECEIPT = 'Spawn dispatched; waiting for every task to settle.';

class SpawnCallGate {
  private tail: Promise<void> = Promise.resolve();

  async acquire(signal?: AbortSignal): Promise<() => void> {
    const previous = this.tail;
    let releaseTurn!: () => void;
    const turn = new Promise<void>(resolve => {
      releaseTurn = resolve;
    });
    this.tail = previous.then(() => turn);

    if (signal?.aborted) {
      releaseTurn();
      throw new Error('Spawn aborted before dispatch.');
    }

    let onAbort: (() => void) | undefined;
    try {
      await (signal
        ? Promise.race([
            previous,
            new Promise<never>((_resolve, reject) => {
              onAbort = () => {
                releaseTurn();
                reject(new Error('Spawn aborted before dispatch.'));
              };
              signal.addEventListener('abort', onAbort, { once: true });
            }),
          ])
        : previous);
    } finally {
      if (onAbort) signal?.removeEventListener('abort', onAbort);
    }

    let released = false;
    return () => {
      if (released) return;
      released = true;
      releaseTurn();
    };
  }
}

/**
 * Tracks components that currently own a live timer. Pi discards in-flight tool rows on
 * `/new`, `/resume`, `/tree`, and reload without disposing them, so the extension calls
 * `disposeAll()` on session shutdown to stop every orphaned timer.
 */
export class SpawnLiveRegistry implements SpawnTimerLifecycle {
  private readonly live = new Set<SpawnResultComponent>();

  started = (component: SpawnResultComponent): void => {
    this.live.add(component);
  };

  stopped = (component: SpawnResultComponent): void => {
    this.live.delete(component);
  };

  get size(): number {
    return this.live.size;
  }

  disposeAll(): void {
    for (const component of [...this.live]) component.dispose();
    this.live.clear();
  }
}

export interface SpawnToolHost {
  /** Shared with the extension so session boundaries can stop live timers. */
  liveComponents?: SpawnLiveRegistry;
  /** The tool is only callable while this returns dependencies; Default parents and children return undefined. */
  getExecutionContext: (ctx: ExtensionContext) => SpawnOrchestratorDependencies | { error: string } | undefined;
  availableAgents: () => Iterable<string>;
  availableSkills: () => Iterable<string>;
  definitionSkills: (name: string) => readonly string[] | undefined;
  appendManifest?: ManifestSink;
  run?: typeof runSpawn;
}

export function createSpawnTool(host: SpawnToolHost): ToolDefinition<typeof spawnParameters, SpawnToolDetails> {
  // Inputs each live component was last updated from; identical inputs skip row rebuilding on timer-driven repaints.
  const sources = new WeakMap<SpawnResultComponent, { details: unknown; args: unknown; isPartial: boolean }>();
  const liveComponents = host.liveComponents ?? new SpawnLiveRegistry();
  // Keep spawn calls serialized without making unrelated tools in the assistant turn sequential.
  const gate = new SpawnCallGate();
  return {
    name: SPAWN_TOOL_NAME,
    label: 'spawn',
    description:
      'concurrently assign task(s) to one or more subagents and wait for their reply.' +
      'each task can either be assigned to a named subagent allocating a new child session for that agent ' +
      'or use a previously spawned subagent childSessionId, to continue on its exsting session context.',
    promptSnippet: 'spawn({context, tasks[]}): run subagent tasks concurrently, wait for replies, and optionally grant skills via tasks[].skills',
    promptGuidelines: [
      'Use spawn for delegating tasks to subagents. Parallelize multiple agents in a single spawn call.',
      'Each spawn.tasks[] entry is an agent with its own context that will either be new with action: "create" or build upon their existing context with action: "continue" and its childSessionId.',
      'Use spawn.context to share context across all tasks in the same spawn call',
      'Use tasks[].skills to grant skills the agent does not declare, by name from <available_skills>. Grants persist on continue.',
    ],
    parameters: spawnParameters,
    async execute(_toolCallId, params, signal, onUpdate, ctx): Promise<AgentToolResult<SpawnToolDetails>> {
      const execution = host.getExecutionContext(ctx);
      if (!execution) throw new Error('spawn is only available to an eligible Megamind parent session.');
      if ('error' in execution) throw new Error(execution.error);

      // Preflight: reject before dispatch so a bad call leaves no children and no manifest.
      const input: SpawnInput = validateSpawnInput(params, {
        availableAgents: host.availableAgents(),
        availableSkills: host.availableSkills(),
      });

      const release = await gate.acquire(signal);
      try {
        const boundaryNonce = createBoundaryNonce();
        const writer = new SpawnManifestWriter();
        const startedAt = Date.now();
        writer.markDispatched();

        let run: SpawnRunResult;
        try {
          run = await (host.run ?? runSpawn)(input, execution, {
            signal,
            // Partial updates land in model context, so `content` stays a fixed receipt and all
            // live per-task progress goes to `details`, which the model never sees.
            onProgress: progress =>
              onUpdate?.({
                content: [{ type: 'text', text: PARTIAL_RECEIPT }],
                details: { version: CHILD_INTERACTION_VERSION, kind: 'spawn', boundaryNonce, interactions: [], progress: progress.snapshot() },
              }),
          });
        } catch (error) {
          writeManifest(host, writer, buildManifest(input, [], 'aborted', Date.now() - startedAt));
          throw error;
        }

        // The capped progress trail is persisted so the settled row can still be expanded.
        const details: SpawnToolDetails = {
          version: CHILD_INTERACTION_VERSION,
          kind: 'spawn',
          boundaryNonce,
          interactions: run.interactions,
          progress: run.progress.snapshot(),
        };
        writeManifest(host, writer, buildManifest(input, run.interactions, run.aborted ? 'aborted' : 'completed', Date.now() - startedAt));

        return {
          content: [{ type: 'text', text: buildResultEnvelope(run.interactions, boundaryNonce).content }],
          details,
        };
      } finally {
        release();
      }
    },
    renderCall() {
      return new Container();
    },
    renderResult(result, { expanded, isPartial }, theme, context) {
      const details = isSpawnToolDetails(result.details) ? result.details : undefined;
      // Reuse the live component across renders so spinner and timer state survive.
      const prior = context?.lastComponent;
      const component =
        prior instanceof SpawnResultComponent ? prior : new SpawnResultComponent(theme, context?.invalidate ?? (() => {}), Date.now, liveComponents);
      component.setTheme(theme);
      if (!details && !isPartial) {
        component.dispose();
        return new Text(
          result.content
            .filter(item => item.type === 'text')
            .map(item => item.text)
            .join('\n'),
          0,
          0,
        );
      }
      const source = sources.get(component);
      if (source && source.details === details && source.args === context?.args && source.isPartial === isPartial) {
        component.setExpanded(expanded);
        return component;
      }
      sources.set(component, { details, args: context?.args, isPartial });
      component.update({
        rows: buildSpawnRows({ args: context?.args, details, definitionSkills: host.definitionSkills }),
        expanded,
        boundaryNonce: details?.boundaryNonce,
        sharedContext: context?.args?.context,
        live: isPartial,
      });
      return component;
    },
  };
}

function buildManifest(
  input: SpawnInput,
  interactions: SpawnRunResult['interactions'],
  outcome: SpawnManifest['outcome'],
  durationMs: number,
): SpawnManifest {
  return {
    version: SPAWN_MANIFEST_VERSION,
    outcome,
    context: input.context,
    // References only: a child's response body lives in that child's own session (D15).
    tasks: input.tasks.map((task, index) => toManifestTask(task, interactions[index])),
    telemetry: summarizeTelemetry(interactions, durationMs),
    counts: {
      total: input.tasks.length,
      succeeded: interactions.filter(interaction => interaction.status === 'success').length,
      failed: interactions.filter(interaction => interaction.status === 'failure').length,
      aborted: interactions.filter(interaction => interaction.status === 'aborted').length,
    },
  };
}

function writeManifest(host: SpawnToolHost, writer: SpawnManifestWriter, manifest: SpawnManifest): void {
  if (!host.appendManifest) return;
  try {
    writer.appendOnce(host.appendManifest, manifest);
  } catch {
    // A manifest write failure must never mask the batch outcome.
  }
}

export { describeTask };
