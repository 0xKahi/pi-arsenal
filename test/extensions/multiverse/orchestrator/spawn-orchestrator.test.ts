import { describe, expect, it } from 'bun:test';
import type { Skill } from '@earendil-works/pi-coding-agent';
import type { SubagentDefinition } from '../../../../src/extensions/multiverse/agents/subagent-definition.ts';
import type { SpawnOrchestratorDependencies } from '../../../../src/extensions/multiverse/orchestrator/spawn-orchestrator.ts';
import { runSpawn } from '../../../../src/extensions/multiverse/orchestrator/spawn-orchestrator.ts';
import { ChildAdmissionRegistry } from '../../../../src/extensions/multiverse/runtime/child-admission.ts';
import type { ChildInteractionOutcome, ChildRuntime, RunChildInteractionInput } from '../../../../src/extensions/multiverse/runtime/child-runtime.ts';
import type { ChildSessionRepository } from '../../../../src/extensions/multiverse/runtime/child-session-repository.ts';
import type { TaskProgress } from '../../../../src/extensions/multiverse/tools/spawn/spawn-progress.ts';
import { childInteraction } from '../interaction-fixture.ts';

const definition: SubagentDefinition = {
  name: 'fixer',
  tools: ['read'],
  skills: [],
  metadata: ['Lane: test lane'],
  prompt: 'fixer prompt',
  filePath: '/tmp/fixer.md',
};
const model = { provider: 'anthropic', id: 'model' } as never;

const outcome = (overrides: Partial<ChildInteractionOutcome> = {}): ChildInteractionOutcome => ({
  status: 'success',
  text: 'child output',
  checkpointBefore: null,
  checkpointAfter: 'leaf',
  telemetry: { durationMs: 1, requests: 1, tokensInput: 1, tokensOutput: 1, cost: 0 },
  ...overrides,
});

interface Harness {
  created: string[];
  opened: string[];
  prompts: string[];
  peak: number;
}

const makeDependencies = (
  harness: Harness,
  overrides: Partial<SpawnOrchestratorDependencies> = {},
  hydrateImpl?: (input: RunChildInteractionInput) => Promise<ChildInteractionOutcome>,
): SpawnOrchestratorDependencies => {
  let active = 0;
  let nextChild = 0;
  const repository = {
    create: () => {
      const sessionId = `child-${++nextChild}`;
      harness.created.push(sessionId);
      return { sessionId, sessionFile: `/sessions/${sessionId}.jsonl`, sessionManager: { getEntry: () => ({}) } as never };
    },
    open: (_cwd: string, _parent: string, childSessionId: string) => {
      harness.opened.push(childSessionId);
      return { sessionId: childSessionId, sessionFile: `/sessions/${childSessionId}.jsonl`, sessionManager: { getEntry: () => ({}) } as never };
    },
  } as unknown as ChildSessionRepository;

  return {
    cwd: '/tmp/project',
    parentSessionId: 'parent-1',
    repository,
    admission: new ChildAdmissionRegistry(),
    maxConcurrency: 2,
    model,
    thinkingLevel: 'medium',
    registry: { find: () => model, getApiKeyAndHeaders: async () => ({ ok: true }) },
    subagentModel: () => undefined,
    subagentReasoning: () => undefined,
    getSubAgent: () => ({ enabled: true, agent: definition }),
    resolveContinuation: () => childInteraction({ checkpointAfter: 'prior-leaf' }),
    parentSkills: () => new Map(),
    // One stubbed ChildRuntime stands in for the whole SDK child interaction.
    runtime: {
      run: async (input: RunChildInteractionInput) => {
        active++;
        harness.peak = Math.max(harness.peak, active);
        harness.prompts.push(input.prompt);
        try {
          return hydrateImpl ? await hydrateImpl(input) : outcome();
        } finally {
          active--;
        }
      },
    } as unknown as ChildRuntime,
    ...overrides,
  };
};

const harness = (): Harness => ({ created: [], opened: [], prompts: [], peak: 0 });

describe('runSpawn', () => {
  it('creates children, passes shared context plus task text, and returns input order', async () => {
    const state = harness();

    const result = await runSpawn(
      {
        context: 'shared context',
        tasks: [
          { action: 'create', agent: 'fixer', task: 'first' },
          { action: 'create', agent: 'fixer', task: 'second' },
        ],
      },
      makeDependencies(state),
    );

    expect(state.created).toEqual(['child-1', 'child-2']);
    expect(state.prompts).toEqual(['shared context\n\nfirst', 'shared context\n\nsecond']);
    expect(result.interactions.map(interaction => interaction.taskIndex)).toEqual([0, 1]);
    expect(result.interactions.map(interaction => interaction.status)).toEqual(['success', 'success']);
    expect(result.interactions[0]?.body).toBe('child output');
  });

  it('continues an existing child from its latest branch checkpoint', async () => {
    const state = harness();
    const checkpoints: Array<string | null | undefined> = [];

    await runSpawn(
      { context: 'shared context', tasks: [{ action: 'continue', childSessionId: 'child-9', task: 'follow up' }] },
      makeDependencies(state, {}, async input => {
        checkpoints.push(input.checkpoint);
        return outcome();
      }),
    );

    expect(state.opened).toEqual(['child-9']);
    expect(checkpoints).toEqual(['prior-leaf']);
  });

  it('passes create grants to the runtime, records them, and publishes the model and display skills before running', async () => {
    const declared = { name: 'pdf' } as Skill;
    const extra = { name: 'notes' } as Skill;
    const parentSkills = new Map([
      ['pdf', declared],
      ['notes', extra],
    ]);
    const snapshots: TaskProgress[][] = [];
    const received: Skill[][] = [];

    const result = await runSpawn(
      { context: 'ctx', tasks: [{ action: 'create', agent: 'fixer', task: 'start', skills: ['pdf', 'notes'] }] },
      makeDependencies(
        harness(),
        { getSubAgent: () => ({ enabled: true, agent: { ...definition, skills: ['pdf'] } }), parentSkills: () => parentSkills },
        async input => {
          received.push(input.grantedSkills);
          expect(snapshots.at(-1)?.[0]).toMatchObject({
            phase: 'waiting',
            model: 'anthropic/model',
            thinkingLevel: 'off',
            grantedSkills: ['notes'],
          });
          return outcome();
        },
      ),
      { onProgress: progress => void snapshots.push(progress.snapshot()) },
    );

    expect(result.interactions[0]).toMatchObject({ status: 'success', grantedSkills: ['pdf', 'notes'] });
    expect(received).toEqual([[declared, extra]]);
    expect(received[0]?.[1]).toBe(extra);
  });

  it.each([
    { scenario: 'restores', requested: undefined, expected: ['pdf'] },
    { scenario: 'extends', requested: ['notes', 'pdf'], expected: ['pdf', 'notes'] },
  ])('$scenario grants on continue and keeps them on the next continue', async ({ requested, expected }) => {
    const parentSkills = new Map(['pdf', 'notes'].map(name => [name, { name } as Skill]));
    let previous = childInteraction({ grantedSkills: ['pdf'] });
    const received: string[][] = [];
    const dependencies = makeDependencies(harness(), { resolveContinuation: () => previous, parentSkills: () => parentSkills }, async input => {
      received.push(input.grantedSkills.map(skill => skill.name));
      return outcome();
    });
    const task = { action: 'continue' as const, childSessionId: 'child-9', task: 'resume' };

    const continued = await runSpawn({ context: 'ctx', tasks: [{ ...task, skills: requested ? [...requested] : undefined }] }, dependencies);
    expect(continued.interactions[0]).toMatchObject({ status: 'success', grantedSkills: expected });
    previous = continued.interactions[0] ?? previous;

    const next = await runSpawn({ context: 'ctx', tasks: [task] }, dependencies);
    expect(next.interactions[0]).toMatchObject({ status: 'success', grantedSkills: expected });
    expect(received).toEqual([[...expected], [...expected]]);
  });

  it('drops stale grants without failing and does not restore them even if available again', async () => {
    const parentSkills = new Map<string, Skill>();
    let previous = childInteraction({ grantedSkills: ['pdf'] });
    const received: Skill[][] = [];
    const dependencies = makeDependencies(harness(), { resolveContinuation: () => previous, parentSkills: () => parentSkills }, async input => {
      received.push(input.grantedSkills);
      return outcome();
    });
    const input = { context: 'ctx', tasks: [{ action: 'continue' as const, childSessionId: 'child-9', task: 'resume' }] };

    const continued = await runSpawn(input, dependencies);
    expect(continued.interactions[0]).toMatchObject({ status: 'success', droppedSkills: ['pdf'] });
    expect(continued.interactions[0]?.grantedSkills).toBeUndefined();
    expect(continued.progress.snapshot()[0]?.droppedSkills).toEqual(['pdf']);
    previous = continued.interactions[0] ?? previous;
    parentSkills.set('pdf', { name: 'pdf' } as Skill);

    const next = await runSpawn(input, dependencies);
    expect(next.interactions[0]?.status).toBe('success');
    expect(next.interactions[0]?.grantedSkills).toBeUndefined();
    expect(next.interactions[0]?.droppedSkills).toBeUndefined();
    expect(received).toEqual([[], []]);
  });

  it('preserves previous grants, not new requests, when a continue fails before dispatch', async () => {
    const state = harness();
    const result = await runSpawn(
      { context: 'ctx', tasks: [{ action: 'continue', childSessionId: 'child-9', task: 'resume', skills: ['notes'] }] },
      makeDependencies(state, {
        resolveContinuation: () => childInteraction({ grantedSkills: ['pdf'] }),
        parentSkills: () => new Map([['notes', { name: 'notes' } as Skill]]),
        getSubAgent: () => ({ enabled: false, agent: definition }),
      }),
    );

    expect(state.opened).toEqual([]);
    expect(result.interactions[0]).toMatchObject({ status: 'failure', grantedSkills: ['pdf'] });
    expect(result.interactions[0]?.droppedSkills).toBeUndefined();
  });

  it('fails a continuation that is unreachable on the active branch without creating a child', async () => {
    const state = harness();

    const result = await runSpawn(
      { context: 'shared context', tasks: [{ action: 'continue', childSessionId: 'child-9', task: 'follow up' }] },
      makeDependencies(state, { resolveContinuation: () => undefined }),
    );

    expect(state.created).toEqual([]);
    expect(state.opened).toEqual([]);
    expect(result.interactions[0]).toMatchObject({ status: 'failure' });
    expect(result.interactions[0]?.error).toContain('not reachable on this branch');
  });

  it('shares one capacity pool across create and continue tasks', async () => {
    const state = harness();

    await runSpawn(
      {
        context: 'shared context',
        tasks: [
          { action: 'create', agent: 'fixer', task: 'a' },
          { action: 'continue', childSessionId: 'child-a', task: 'b' },
          { action: 'create', agent: 'fixer', task: 'c' },
          { action: 'continue', childSessionId: 'child-b', task: 'd' },
        ],
      },
      makeDependencies(state, { maxConcurrency: 2 }, async () => {
        await new Promise(resolve => setTimeout(resolve, 2));
        return outcome();
      }),
    );

    expect(state.peak).toBeLessThanOrEqual(2);
  });

  it('isolates a failing task and still settles every other task', async () => {
    const state = harness();

    const result = await runSpawn(
      {
        context: 'shared context',
        tasks: [
          { action: 'create', agent: 'fixer', task: 'ok' },
          { action: 'create', agent: 'fixer', task: 'boom' },
          { action: 'create', agent: 'fixer', task: 'ok too' },
        ],
      },
      makeDependencies(state, {}, async input => {
        if (input.prompt.endsWith('boom')) throw new Error('child exploded');
        return outcome();
      }),
    );

    expect(result.interactions.map(interaction => interaction.status)).toEqual(['success', 'failure', 'success']);
    expect(result.interactions[1]?.error).toBe('child exploded');
  });

  it('reports a subagent that is disabled or invalid without dispatching it', async () => {
    const state = harness();

    const result = await runSpawn(
      { context: 'shared context', tasks: [{ action: 'create', agent: 'fixer', task: 'x' }] },
      makeDependencies(state, { getSubAgent: () => ({ enabled: false, agent: definition }) }),
    );

    expect(state.created).toEqual([]);
    expect(result.interactions[0]).toMatchObject({ status: 'failure', error: 'Subagent "fixer" is disabled.' });
  });

  it('fails a task whose model cannot be resolved instead of falling back silently', async () => {
    const state = harness();

    const result = await runSpawn(
      { context: 'shared context', tasks: [{ action: 'create', agent: 'fixer', task: 'x' }] },
      makeDependencies(state, {
        registry: { find: () => undefined, getApiKeyAndHeaders: async () => ({ ok: false, error: 'no key' }) },
      }),
    );

    expect(result.interactions[0]?.status).toBe('failure');
    expect(result.interactions[0]?.error).toContain('No usable model candidate');
  });

  it('aborts during model resolution before any child session is written', async () => {
    const state = harness();
    const controller = new AbortController();

    const result = await runSpawn(
      { context: 'shared context', tasks: [{ action: 'create', agent: 'fixer', task: 'x' }] },
      makeDependencies(state, {
        registry: {
          find: () => model,
          getApiKeyAndHeaders: async () => {
            controller.abort();
            return { ok: true };
          },
        },
      }),
      { signal: controller.signal },
    );

    expect(state.created).toEqual([]);
    expect(state.prompts).toEqual([]);
    expect(result.interactions[0]).toMatchObject({ status: 'aborted' });
  });

  it('attributes each task to its own resolved model in a mixed batch', async () => {
    const state = harness();
    const modelFor = (id: string) => ({ provider: 'p', id }) as never;
    const byAgent: Record<string, never> = { fixer: modelFor('one'), explorer: modelFor('two') };
    const seen: Array<string | undefined> = [];

    const result = await runSpawn(
      {
        context: 'c',
        tasks: [
          { action: 'create', agent: 'fixer', task: 'a' },
          { action: 'create', agent: 'explorer', task: 'b' },
        ],
      },
      makeDependencies(
        state,
        {
          subagentModel: name => ({ provider: 'p', modelId: name === 'fixer' ? 'one' : 'two' }),
          registry: { find: (_provider, id) => (id === 'one' ? byAgent.fixer : byAgent.explorer), getApiKeyAndHeaders: async () => ({ ok: true }) },
        },
        async input => {
          seen.push(`${input.model.provider}/${input.model.id}`);
          return outcome({
            telemetry: { durationMs: 1, requests: 1, tokensInput: 1, tokensOutput: 1, cost: 0, model: `${input.model.provider}/${input.model.id}` },
          });
        },
      ),
    );

    expect(seen.sort()).toEqual(['p/one', 'p/two']);
    expect(result.progress.snapshot().map(task => task.model)).toEqual(['p/one', 'p/two']);
    expect(result.interactions.map(item => item.telemetry.model)).toEqual(['p/one', 'p/two']);
  });

  it('forwards live context usage to progress and publishes only on change', async () => {
    const state = harness();
    let publishes = 0;
    let duringRun = 0;
    await runSpawn(
      { context: 'c', tasks: [{ action: 'create', agent: 'fixer', task: 'a' }] },
      makeDependencies(state, {}, async input => {
        const before = publishes;
        input.onContextUsage?.({ contextTokens: 10, contextWindow: 100 });
        const afterFirst = publishes;
        input.onContextUsage?.({ contextTokens: 10, contextWindow: 100 });
        duringRun = (afterFirst - before) * 10 + (publishes - afterFirst);
        return outcome();
      }),
      { onProgress: () => publishes++ },
    );
    // First update publishes once; the identical repeat publishes nothing.
    expect(duringRun).toBe(10);
  });

  it('sanitizes the error of a task that rejects', async () => {
    const state = harness();
    const result = await runSpawn(
      { context: 'c', tasks: [{ action: 'create', agent: 'fixer', task: 'a' }] },
      makeDependencies(state, {}, async () => {
        throw new Error('boom\u001b[31m red');
      }),
    );
    expect(result.interactions[0]?.status).toBe('failure');
    expect(result.interactions[0]?.error).not.toContain('\u001b');
  });

  it('preserves the resolved agent and grants on an aborted continuation placeholder', async () => {
    const state = harness();
    const controller = new AbortController();
    controller.abort();

    const result = await runSpawn(
      { context: 'shared context', tasks: [{ action: 'continue', childSessionId: 'child-9', task: 'follow up' }] },
      makeDependencies(state, {
        resolveContinuation: () => childInteraction({ agent: 'explorer', grantedSkills: ['pdf'] }),
      }),
      { signal: controller.signal },
    );

    expect(result.interactions[0]).toMatchObject({ agent: 'explorer', status: 'aborted', grantedSkills: ['pdf'] });
  });

  it('marks queued tasks aborted while preserving already completed entries', async () => {
    const state = harness();
    const controller = new AbortController();

    const result = await runSpawn(
      {
        context: 'shared context',
        tasks: [
          { action: 'create', agent: 'fixer', task: 'first' },
          { action: 'create', agent: 'fixer', task: 'second' },
          { action: 'create', agent: 'fixer', task: 'third' },
        ],
      },
      makeDependencies(state, { maxConcurrency: 1 }, async () => {
        controller.abort();
        return outcome();
      }),
      { signal: controller.signal },
    );

    expect(result.aborted).toBe(true);
    expect(result.interactions.map(interaction => interaction.status)).toEqual(['success', 'aborted', 'aborted']);
  });

  it('publishes progress transitions without child body content', async () => {
    const state = harness();
    const snapshots: string[] = [];

    await runSpawn({ context: 'shared context', tasks: [{ action: 'create', agent: 'fixer', task: 'x' }] }, makeDependencies(state), {
      onProgress: progress =>
        snapshots.push(
          progress
            .snapshot()
            .map(task => `${task.label}:${task.phase}`)
            .join(','),
        ),
    });

    expect(snapshots[0]).toBe('fixer task 1:queued');
    expect(snapshots).toContain('fixer task 1:waiting');
    expect(snapshots.at(-1)).toBe('fixer task 1:replied');
  });

  it('resolves a continuation target once and branches from that record', async () => {
    const state = harness();
    let lookups = 0;
    const checkpoints: Array<string | null | undefined> = [];

    const result = await runSpawn(
      { context: 'shared context', tasks: [{ action: 'continue', childSessionId: 'child-9', task: 'next' }] },
      makeDependencies(
        state,
        {
          resolveContinuation: () => {
            lookups++;
            return childInteraction({ agent: 'fixer', checkpointAfter: 'prior-leaf' });
          },
        },
        async input => {
          checkpoints.push(input.checkpoint);
          return outcome();
        },
      ),
    );

    expect(lookups).toBe(1);
    expect(checkpoints).toEqual(['prior-leaf']);
    expect(result.interactions[0]?.status).toBe('success');
  });

  it('does not publish progress for streamed token events', async () => {
    const state = harness();
    let published = 0;
    const token = { type: 'message_update', message: { role: 'assistant', content: [] } } as never;

    await runSpawn(
      { context: 'shared context', tasks: [{ action: 'create', agent: 'fixer', task: 'x' }] },
      makeDependencies(state, {}, async () => outcome()),
      { onProgress: () => void published++ },
    );
    const baseline = published;

    published = 0;
    await runSpawn(
      { context: 'shared context', tasks: [{ action: 'create', agent: 'fixer', task: 'x' }] },
      makeDependencies(state, {
        runtime: {
          run: async (input: RunChildInteractionInput) => {
            for (let i = 0; i < 100; i++) input.onEvent?.(token);
            input.onEvent?.({ type: 'tool_execution_start', toolCallId: '1', toolName: 'read', args: {} } as never);
            return outcome();
          },
        } as unknown as ChildRuntime,
      }),
      { onProgress: () => void published++ },
    );

    // 100 token events add nothing; only the tool start adds one publish.
    expect(published).toBe(baseline + 1);
  });

  it('allows only one managed writer per child within a call', async () => {
    const state = harness();
    const admission = new ChildAdmissionRegistry();

    const result = await runSpawn(
      {
        context: 'shared context',
        tasks: [
          { action: 'continue', childSessionId: 'child-9', task: 'a' },
          { action: 'continue', childSessionId: 'child-9', task: 'b' },
        ],
      },
      makeDependencies(state, { admission, maxConcurrency: 2 }, async () => {
        await new Promise(resolve => setTimeout(resolve, 2));
        return outcome();
      }),
    );

    const failures = result.interactions.filter(interaction => interaction.status === 'failure');
    expect(failures).toHaveLength(1);
    expect(failures[0]?.error).toContain('already has an active Multiverse writer');
  });
});
