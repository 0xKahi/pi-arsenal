import { describe, expect, it } from 'bun:test';
import path from 'node:path';
import type { Api, AssistantMessage, Model, ToolResultMessage, Usage } from '@earendil-works/pi-ai';
import {
  type AgentSessionEvent,
  type createAgentSession,
  type DefaultResourceLoader,
  SessionManager,
  type Skill,
} from '@earendil-works/pi-coding-agent';
import { loadSubagentDefinition, type SubagentDefinition } from '../../../../src/extensions/multiverse/agents/subagent-definition.ts';
import { SUBAGENT_PROMPTS_DIRECTORY } from '../../../../src/extensions/multiverse/agents/subagent-paths.ts';
import {
  ChildRuntime,
  type ModelResolutionRegistry,
  type RunChildInteractionInput,
} from '../../../../src/extensions/multiverse/runtime/child-runtime.ts';

const definition: SubagentDefinition = {
  name: 'explorer',
  tools: ['read'],
  skills: [],
  metadata: ['Lane: test lane'],
  prompt: 'child prompt',
  filePath: '/tmp/explorer.md',
};

const skill = (name: string) => ({ name }) as Skill;

// --- model resolution -------------------------------------------------

const model = (provider: string, id: string) => ({ provider, id, name: id }) as Model<Api>;

const registry = (
  models: Model<Api>[],
  auth: Record<string, { ok: true; apiKey?: string; headers?: Record<string, string> } | { ok: false; error: string }>,
): ModelResolutionRegistry => ({
  find: (provider, modelId) => models.find(item => item.provider === provider && item.id === modelId),
  getApiKeyAndHeaders: async candidate => auth[`${candidate.provider}/${candidate.id}`] ?? { ok: false, error: 'no auth' },
});

describe('ChildRuntime.resolveModel', () => {
  it('prefers an authenticated configured model', async () => {
    const configured = model('configured-provider', 'configured-model');
    const parent = model('parent-provider', 'parent-model');

    const result = await ChildRuntime.resolveModel({
      configured: { provider: configured.provider, modelId: configured.id },
      parentModel: parent,
      registry: registry([configured], {
        'configured-provider/configured-model': { ok: true, apiKey: 'secret' },
        'parent-provider/parent-model': { ok: true, apiKey: 'parent' },
      }),
    });

    expect(result).toMatchObject({ success: true, model: configured, failures: [] });
  });

  it('accepts header-authenticated and keyless configured providers', async () => {
    const headerModel = model('header-provider', 'header-model');
    const headerResult = await ChildRuntime.resolveModel({
      configured: { provider: headerModel.provider, modelId: headerModel.id },
      registry: registry([headerModel], { 'header-provider/header-model': { ok: true, headers: { Authorization: 'signed' } } }),
    });
    expect(headerResult.success).toBe(true);

    const keylessModel = model('local', 'keyless');
    const keylessResult = await ChildRuntime.resolveModel({
      configured: { provider: keylessModel.provider, modelId: keylessModel.id },
      registry: registry([keylessModel], { 'local/keyless': { ok: true } }),
    });
    expect(keylessResult.success).toBe(true);
  });

  it('falls back to the parent model after configured lookup or authentication failure', async () => {
    const configured = model('configured', 'broken');
    const parent = model('parent', 'working');
    const result = await ChildRuntime.resolveModel({
      configured: { provider: configured.provider, modelId: configured.id },
      parentModel: parent,
      registry: registry([configured], {
        'configured/broken': { ok: false, error: 'expired token' },
        'parent/working': { ok: true, apiKey: 'parent-key' },
      }),
    });

    expect(result).toMatchObject({ success: true, model: parent });
    if (result.success) expect(result.failures.join('\n')).toContain('expired token');
  });

  it('inherits omitted configured fields from the parent model', async () => {
    const configured = model('parent-provider', 'alternate');
    const parent = model('parent-provider', 'parent-model');
    const result = await ChildRuntime.resolveModel({
      configured: { modelId: 'alternate' },
      parentModel: parent,
      registry: registry([configured], { 'parent-provider/alternate': { ok: true } }),
    });

    expect(result).toMatchObject({ success: true, model: configured });
  });

  it('inherits provider and modelId from the parent when a user agent settings model supplies only reasoning, clamping that reasoning', async () => {
    const parent = {
      ...model('parent-provider', 'parent-model'),
      reasoning: true,
      thinkingLevelMap: { high: null, xhigh: null, max: null },
    } as Model<Api>;
    const result = await ChildRuntime.resolveModel({
      configured: { reasoning: 'max' },
      parentModel: parent,
      registry: registry([parent], { 'parent-provider/parent-model': { ok: true, apiKey: 'parent' } }),
    });

    expect(result).toMatchObject({ success: true, model: parent });
    if (result.success) expect(ChildRuntime.resolveReasoning(result.model, 'max', undefined)).toBe('medium');
  });

  it('returns accumulated reasons when no candidate works', async () => {
    const parent = model('parent', 'broken');
    const result = await ChildRuntime.resolveModel({
      configured: { provider: 'missing', modelId: 'unknown' },
      parentModel: parent,
      registry: registry([], { 'parent/broken': { ok: false, error: 'missing credential' } }),
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toContain('missing/unknown was not found');
      expect(result.error).toContain('parent/broken authentication failed');
      expect(result.error).toContain('missing credential');
    }
  });
});

// --- reasoning resolution ---------------------------------------------

const reasoningModel = (reasoning: boolean, thinkingLevelMap?: Model<Api>['thinkingLevelMap']) => ({ reasoning, thinkingLevelMap }) as Model<Api>;

describe('ChildRuntime.resolveReasoning', () => {
  it('prefers configured reasoning over the parent level', () => {
    expect(ChildRuntime.resolveReasoning(reasoningModel(true), 'low', 'high')).toBe('low');
  });

  it('inherits the parent level when no subagent reasoning is configured', () => {
    expect(ChildRuntime.resolveReasoning(reasoningModel(true), undefined, 'high')).toBe('high');
  });

  it('clamps an unsupported high request instead of failing', () => {
    const selected = reasoningModel(true, { high: null, xhigh: null, max: null });
    expect(ChildRuntime.resolveReasoning(selected, 'max', undefined)).toBe('medium');
  });

  it('uses off for a model without reasoning support', () => {
    expect(ChildRuntime.resolveReasoning(reasoningModel(false), 'max', 'high')).toBe('off');
  });
});

// --- one interaction ---------------------------------------------------

interface RuntimeState {
  listeners: Array<(event: AgentSessionEvent) => void>;
  disposed: boolean;
  aborted: boolean;
  events: AgentSessionEvent[];
  promptText: string[];
  leafAtCreation?: string | null;
  onPrompt?: () => void | Promise<void>;
  getContextUsage?: Awaited<ReturnType<typeof createAgentSession>>['session']['getContextUsage'];
}

type LoaderOptions = ConstructorParameters<typeof DefaultResourceLoader>[0];
type SessionOptions = NonNullable<Parameters<typeof createAgentSession>[0]>;

const usage = (input: number, output: number, total: number): Usage => ({
  input,
  output,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: input + output,
  cost: { input: total / 2, output: total / 2, cacheRead: 0, cacheWrite: 0, total },
});

const assistantMessage = (text: string, messageUsage: Usage): AssistantMessage => ({
  role: 'assistant',
  content: [{ type: 'text', text }],
  api: 'openai-completions',
  provider: 'openai',
  model: 'model',
  usage: messageUsage,
  stopReason: 'stop',
  timestamp: Date.now(),
});

const agentEnd = (texts: string[], details: { stopReason?: string; errorMessage?: string } = {}): AgentSessionEvent =>
  ({
    type: 'agent_end',
    messages: [{ role: 'assistant', content: texts.map(text => ({ type: 'text', text })), ...details }],
  }) as unknown as AgentSessionEvent;

/** Builds a ChildRuntime whose SDK seams are stubbed, plus the records those seams captured. */
const stubbedRuntime = (state: RuntimeState, sessionManager: SessionManager, agentDir = '/tmp/agent') => {
  const trace: string[] = [];
  const loaderOptions: LoaderOptions[] = [];
  const loaders: DefaultResourceLoader[] = [];
  const sessionOptions: SessionOptions[] = [];

  const runtime = new ChildRuntime({
    agentDir,
    createResourceLoader: options => {
      const index = loaderOptions.length;
      loaderOptions.push(options);
      const loader = {
        reload: async () => {
          trace.push(`reload-${index}`);
        },
      } as DefaultResourceLoader;
      loaders.push(loader);
      return loader;
    },
    createSession: (async options => {
      sessionOptions.push(options ?? ({} as SessionOptions));
      trace.push(`create-${sessionOptions.length - 1}`);
      // Recorded at construction time to prove the checkpoint is selected first.
      state.leafAtCreation = sessionManager.getLeafId();
      return {
        session: {
          subscribe(listener: (event: AgentSessionEvent) => void) {
            state.listeners.push(listener);
            return () => {
              state.listeners = state.listeners.filter(candidate => candidate !== listener);
            };
          },
          prompt: async (text: string) => {
            state.promptText.push(text);
            await state.onPrompt?.();
            for (const event of state.events) for (const listener of [...state.listeners]) listener(event);
          },
          abort: async () => {
            state.aborted = true;
          },
          ...(state.getContextUsage ? { getContextUsage: state.getContextUsage } : {}),
          dispose: () => {
            state.disposed = true;
          },
        } as never,
        extensionsResult: {},
      } as unknown as Awaited<ReturnType<typeof createAgentSession>>;
    }) as typeof createAgentSession,
  });

  return { runtime, trace, loaderOptions, loaders, sessionOptions };
};

const scenario = (priorUsage = usage(0, 0, 0)) => {
  const sessionManager = SessionManager.inMemory('/tmp/project');
  const firstEntry = sessionManager.appendMessage({ role: 'user', content: 'prior', timestamp: Date.now() });
  sessionManager.appendMessage(assistantMessage('prior answer', priorUsage));
  const state: RuntimeState = { listeners: [], disposed: false, aborted: false, promptText: [], events: [agentEnd(['first', 'second'])] };
  const input: RunChildInteractionInput = {
    cwd: '/tmp/project',
    definition,
    grantedSkills: [],
    sessionManager,
    model: { provider: 'provider', id: 'model' } as never,
    thinkingLevel: 'medium',
    prompt: 'follow up',
  };
  return { input, state, sessionManager, firstEntry };
};

describe('ChildRuntime construction', () => {
  it('creates and reloads a fresh resource loader and SDK session per interaction', async () => {
    const runner = scenario();
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    await stub.runtime.run(runner.input);
    await stub.runtime.run(runner.input);

    expect(stub.trace).toEqual(['reload-0', 'create-0', 'reload-1', 'create-1']);
    expect(stub.loaders[0]).not.toBe(stub.loaders[1]);
    expect(stub.sessionOptions[0]?.resourceLoader).toBe(stub.loaders[0]);
    expect(stub.sessionOptions[1]?.resourceLoader).toBe(stub.loaders[1]);
    expect(stub.sessionOptions[0]).toMatchObject({
      cwd: '/tmp/project',
      agentDir: '/tmp/agent',
      sessionManager: runner.sessionManager,
      thinkingLevel: 'medium',
      tools: ['read'],
    });
    expect(stub.sessionOptions[0]?.model).toBe(runner.input.model);
    expect(stub.loaderOptions[0]?.noExtensions).not.toBe(true);
  });

  it('loads a non-builtin, replaceable codemode factory when declared', async () => {
    const runner = scenario();
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    await stub.runtime.run({ ...runner.input, definition: { ...definition, tools: ['read', 'codemode'] } });

    const factories = stub.loaderOptions[0]?.extensionFactories;
    expect(factories).toHaveLength(1);
    expect(factories?.[0]).toMatchObject({ name: 'codemode', replaceable: true, factory: expect.any(Function) });
    expect(factories?.[0]).not.toHaveProperty('builtin');
  });

  it('loads no codemode factory when undeclared', async () => {
    const runner = scenario();
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    await stub.runtime.run(runner.input);

    expect(stub.loaderOptions[0]?.extensionFactories).toEqual([]);
  });

  it('fully replaces the host prompt and filters ambient skills to the declared subset', async () => {
    const runner = scenario();
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    await stub.runtime.run({ ...runner.input, definition: { ...definition, skills: ['pdf'] } });

    const policy = stub.loaderOptions[0];
    expect(policy?.systemPromptOverride?.('host prompt')).toBe('child prompt');
    expect(policy?.appendSystemPromptOverride?.(['project', 'cli'])).toEqual([]);
    expect(policy?.noContextFiles).toBe(true);
    expect(policy?.skillsOverride?.({ skills: [skill('search'), skill('pdf')], diagnostics: [] })?.skills.map(item => item.name)).toEqual(['pdf']);
    expect(policy?.skillsOverride?.({ skills: [skill('search')], diagnostics: [] })?.skills).toEqual([]);
  });

  it('loads declared and granted skills once by name, preferring the declared copy', async () => {
    const runner = scenario();
    const stub = stubbedRuntime(runner.state, runner.sessionManager);
    const declared = skill('pdf');
    const parentOnly = skill('notes');

    await stub.runtime.run({
      ...runner.input,
      definition: { ...definition, skills: ['pdf'] },
      grantedSkills: [skill('pdf'), parentOnly, skill('notes')],
    });

    const loaded = stub.loaderOptions[0]?.skillsOverride?.({ skills: [skill('search'), declared, skill('pdf')], diagnostics: [] });
    expect(loaded?.skills.map(item => item.name)).toEqual(['pdf', 'notes']);
    expect(loaded?.skills[0]).toBe(declared);
    expect(loaded?.skills[1]).toBe(parentOnly);
  });

  it('filters out all ambient skills for a bundled definition without grants', async () => {
    const runner = scenario();
    const stub = stubbedRuntime(runner.state, runner.sessionManager);
    const bundled = loadSubagentDefinition(path.join(SUBAGENT_PROMPTS_DIRECTORY, 'explorer.md'));
    if (bundled.status === 'error') throw new Error(bundled.error);

    await stub.runtime.run({ ...runner.input, definition: bundled.data });

    expect(stub.loaderOptions[0]?.skillsOverride?.({ skills: [skill('search'), skill('pdf')], diagnostics: [] })?.skills).toEqual([]);
  });
});

describe('ChildRuntime.run', () => {
  it('subscribes, prompts, records checkpoints and telemetry, unsubscribes, and disposes', async () => {
    const runner = scenario();
    const earlier = assistantMessage('earlier response', usage(4, 2, 0.125));
    const final = assistantMessage('first', usage(7, 5, 0.375));
    final.content.push({ type: 'text', text: 'second' });
    runner.state.events = [
      { type: 'message_end', message: earlier },
      { type: 'message_end', message: final },
      { type: 'agent_end', messages: [earlier, final], willRetry: false },
    ];
    runner.state.getContextUsage = () => {
      if (runner.state.disposed || runner.state.promptText.length === 0) return undefined;
      return { tokens: 49_500, contextWindow: 500_000, percent: 9.9 };
    };
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run(runner.input);

    expect(result.status).toBe('success');
    expect(result.text).toBe('first\nsecond');
    expect(result.checkpointAfter).toBe(runner.sessionManager.getLeafId() ?? 'fallback');
    expect(result.telemetry).toMatchObject({
      requests: 2,
      tokensInput: 11,
      tokensOutput: 7,
      cost: 0.5,
      model: 'provider/model',
      thinkingLevel: 'medium',
      contextTokens: 49_500,
      contextWindow: 500_000,
    });
    expect(runner.state.disposed).toBe(true);
    expect(runner.state.listeners).toEqual([]);
  });

  it('preserves null context tokens when the window is known', async () => {
    const runner = scenario();
    runner.state.getContextUsage = () => ({ tokens: null, contextWindow: 500_000, percent: null });
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run(runner.input);

    expect(result.telemetry).toMatchObject({ contextTokens: null, contextWindow: 500_000 });
  });

  it.each([
    { reason: 'returns undefined', getContextUsage: () => undefined },
    {
      reason: 'throws',
      getContextUsage: () => {
        throw new Error('context usage unavailable');
      },
    },
    { reason: 'is missing', getContextUsage: undefined },
    { reason: 'returns a non-positive window', getContextUsage: () => ({ tokens: 42, contextWindow: 0, percent: null }) },
  ])('omits context usage when getContextUsage $reason', async ({ getContextUsage }) => {
    const runner = scenario();
    runner.state.getContextUsage = getContextUsage;
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run(runner.input);

    expect(result.status).toBe('success');
    expect(result.telemetry).not.toHaveProperty('contextTokens');
    expect(result.telemetry).not.toHaveProperty('contextWindow');
    expect(runner.state.disposed).toBe(true);
  });

  it('counts only current interaction usage when continuing a child', async () => {
    const runner = scenario(usage(1200, 800, 24));
    const message = assistantMessage('continued answer', usage(6, 3, 0.125));
    runner.state.events = [
      { type: 'message_end', message },
      { type: 'agent_end', messages: [message], willRetry: false },
    ];
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run(runner.input);

    expect(result.status).toBe('success');
    expect(result.telemetry).toMatchObject({ requests: 1, tokensInput: 6, tokensOutput: 3, cost: 0.125 });
  });

  it('excludes abandoned usage when rewinding a child', async () => {
    const runner = scenario(usage(900, 700, 16));
    const message = assistantMessage('rewound answer', usage(8, 4, 0.25));
    runner.state.events = [
      { type: 'message_end', message },
      { type: 'agent_end', messages: [message], willRetry: false },
    ];
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run({ ...runner.input, checkpoint: runner.firstEntry });

    expect(result.status).toBe('success');
    expect(runner.state.leafAtCreation).toBe(runner.firstEntry);
    expect(result.telemetry).toMatchObject({ requests: 1, tokensInput: 8, tokensOutput: 4, cost: 0.25 });
  });

  it('reports finished message usage when aborted before agent_end', async () => {
    const runner = scenario();
    const controller = new AbortController();
    runner.state.events = [{ type: 'message_end', message: assistantMessage('finished response', usage(9, 2, 0.375)) }];
    runner.state.getContextUsage = () => ({ tokens: 25_000, contextWindow: 500_000, percent: 5 });
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run({ ...runner.input, signal: controller.signal, onEvent: () => controller.abort() });

    expect(runner.state.aborted).toBe(true);
    expect(result.status).toBe('aborted');
    expect(result.telemetry).toMatchObject({
      requests: 1,
      tokensInput: 9,
      tokensOutput: 2,
      cost: 0.375,
      contextTokens: 25_000,
      contextWindow: 500_000,
    });
  });

  it('includes tool-result usage without counting it as a request', async () => {
    const runner = scenario();
    const assistant = assistantMessage('reading the file', usage(5, 3, 0.125));
    assistant.content.push({ type: 'toolCall', id: 'read-1', name: 'read', arguments: { path: 'notes.md' } });
    assistant.stopReason = 'toolUse';
    const toolResult: ToolResultMessage = {
      role: 'toolResult',
      toolCallId: 'read-1',
      toolName: 'read',
      content: [{ type: 'text', text: 'file contents' }],
      usage: usage(2, 4, 0.25),
      isError: false,
      timestamp: Date.now(),
    };
    runner.state.events = [
      { type: 'message_end', message: assistant },
      { type: 'message_end', message: toolResult },
      { type: 'agent_end', messages: [assistant, toolResult], willRetry: false },
    ];
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run(runner.input);

    expect(result.status).toBe('success');
    expect(result.telemetry).toMatchObject({ requests: 1, tokensInput: 7, tokensOutput: 7, cost: 0.375 });
  });

  it('reports provider errors from the final assistant message as failures', async () => {
    const runner = scenario();
    runner.state.events = [agentEnd(['partial response'], { stopReason: 'error', errorMessage: 'rate limited' })];
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run(runner.input);

    expect(result.status).toBe('failure');
    expect(result.error).toBe('The child model request failed: rate limited');
    expect(result.text).toBe('partial response');
  });

  it('reports an aborted final assistant message as aborted', async () => {
    const runner = scenario();
    runner.state.events = [agentEnd(['partial response'], { stopReason: 'aborted' })];
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run(runner.input);

    expect(result.status).toBe('aborted');
    expect(result.text).toBe('partial response');
  });

  it('uses the final agent_end when a provider retry succeeds', async () => {
    const runner = scenario();
    runner.state.events = [agentEnd([], { stopReason: 'error', errorMessage: 'rate limited' }), agentEnd(['recovered'], { stopReason: 'stop' })];
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run(runner.input);

    expect(result.status).toBe('success');
    expect(result.text).toBe('recovered');
  });

  it('selects the requested checkpoint before the runtime is constructed', async () => {
    const runner = scenario();
    const stub = stubbedRuntime(runner.state, runner.sessionManager);
    const result = await stub.runtime.run({ ...runner.input, checkpoint: runner.firstEntry });

    expect(runner.state.leafAtCreation).toBe(runner.firstEntry);
    expect(result.checkpointBefore).toBe(runner.firstEntry);
  });

  it('rejects a checkpoint that does not exist without creating a runtime', async () => {
    const runner = scenario();
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    await expect(stub.runtime.run({ ...runner.input, checkpoint: 'missing' })).rejects.toThrow('does not exist');
    expect(runner.state.leafAtCreation).toBeUndefined();
    expect(stub.trace).toEqual([]);
  });

  it('reports a failed turn as a terminal failure instead of empty success', async () => {
    const runner = scenario();
    runner.state.onPrompt = () => {
      throw new Error('prompt failed');
    };
    runner.state.getContextUsage = () => ({ tokens: 10_000, contextWindow: 500_000, percent: 2 });
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run(runner.input);

    expect(result.status).toBe('failure');
    expect(result.error).toBe('prompt failed');
    expect(result.telemetry).toMatchObject({ contextTokens: 10_000, contextWindow: 500_000 });
    expect(runner.state.disposed).toBe(true);
    expect(runner.state.listeners).toEqual([]);
  });

  it('uses the explicit abort reason when the prompt throws after abort', async () => {
    const runner = scenario();
    const controller = new AbortController();
    runner.state.onPrompt = () => {
      controller.abort();
      throw new Error('socket hang up');
    };
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run({ ...runner.input, signal: controller.signal });

    expect(result.status).toBe('aborted');
    expect(result.error).toBe('The child interaction was aborted.');
  });

  it('reports provider errors without stack frames', async () => {
    const runner = scenario();
    runner.state.events = [agentEnd([], { stopReason: 'error', errorMessage: 'overloaded\n    at fetch (file.ts:1:1)' })];
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run(runner.input);

    expect(result.error).toBe('The child model request failed: overloaded');
  });

  it('propagates abort to the running child and reports the aborted state', async () => {
    const runner = scenario();
    const controller = new AbortController();
    runner.state.onPrompt = async () => {
      controller.abort();
      await new Promise(resolve => setTimeout(resolve, 0));
    };
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run({ ...runner.input, signal: controller.signal });

    expect(runner.state.aborted).toBe(true);
    expect(result.status).toBe('aborted');
    expect(result.checkpointAfter).not.toBeUndefined();
    expect(runner.state.disposed).toBe(true);
  });

  it('never prompts when the signal is already aborted', async () => {
    const runner = scenario();
    const controller = new AbortController();
    controller.abort();
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run({ ...runner.input, signal: controller.signal });

    expect(runner.state.promptText).toEqual([]);
    expect(result.status).toBe('aborted');
    expect(stub.trace).toEqual([]);
    expect(stub.loaderOptions).toEqual([]);
    expect(runner.state.listeners).toEqual([]);
  });

  it('treats an empty branch reading of zero tokens as unknown, never 0%', async () => {
    const runner = scenario();
    runner.state.getContextUsage = () => ({ tokens: 0, contextWindow: 128_000, percent: 0 });
    const seen: unknown[] = [];
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run({ ...runner.input, onContextUsage: usageUpdate => seen.push(usageUpdate) });

    expect(seen).toEqual([{ contextTokens: null, contextWindow: 128_000 }]);
    expect(result.telemetry).toMatchObject({ contextTokens: null, contextWindow: 128_000 });
  });

  it('cancels without creating a session when the signal aborts during loader reload', async () => {
    const runner = scenario();
    const controller = new AbortController();
    const run = new ChildRuntime({
      agentDir: '/tmp/agent',
      createResourceLoader: () =>
        ({
          reload: async () => {
            controller.abort();
          },
        }) as unknown as DefaultResourceLoader,
      createSession: (async () => {
        throw new Error('session must not be created');
      }) as unknown as typeof createAgentSession,
    });

    const result = await run.run({ ...runner.input, signal: controller.signal });

    expect(result.status).toBe('aborted');
    expect(result.error).toBe('The child interaction was aborted.');
    expect(runner.state.promptText).toEqual([]);
  });

  it('sanitizes provider authentication errors in model resolution failures', async () => {
    const parent = model('p', 'm');
    const result = await ChildRuntime.resolveModel({
      parentModel: parent,
      registry: registry([parent], { 'p/m': { ok: false, error: 'bad\u001b[31m key\nsecond line' } }),
    });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result)).not.toContain('\\u001b');
    if (!result.success) expect(result.error).toContain('authentication failed: bad');
  });

  it('prompts literally without template, skill, or command expansion', async () => {
    const runner = scenario();
    const options: unknown[] = [];
    runner.state.onPrompt = undefined;
    const stub = stubbedRuntime(runner.state, runner.sessionManager);
    const original = stub.runtime as unknown as { factories: { createSession: typeof createAgentSession } };
    const create = original.factories.createSession;
    original.factories.createSession = (async o => {
      const result = await create(o);
      const prompt = result.session.prompt.bind(result.session);
      result.session.prompt = (async (text: string, opts: unknown) => {
        options.push(opts);
        return prompt(text);
      }) as never;
      return result;
    }) as typeof createAgentSession;

    await stub.runtime.run({ ...runner.input, prompt: '/skill:x @file.md $1' });

    expect(runner.state.promptText).toEqual(['/skill:x @file.md $1']);
    expect(options).toEqual([{ expandPromptTemplates: false, source: 'extension' }]);
  });

  it('skips themes, prompt templates and context files while keeping extensions', async () => {
    const runner = scenario();
    const stub = stubbedRuntime(runner.state, runner.sessionManager);
    await stub.runtime.run(runner.input);
    expect(stub.loaderOptions[0]).toMatchObject({ noThemes: true, noPromptTemplates: true, noContextFiles: true });
    expect(stub.loaderOptions[0]?.noExtensions).not.toBe(true);
    expect(stub.loaderOptions[0]?.noSkills).not.toBe(true);
  });

  it('sanitizes error reasons and dedupes repeated message_end events', async () => {
    const runner = scenario();
    const message = assistantMessage('x', usage(3, 2, 0.5));
    runner.state.events = [
      { type: 'message_end', message },
      { type: 'message_end', message },
      agentEnd(['partial'], { stopReason: 'error', errorMessage: 'bad\u001b[31m thing\nsecond' }),
    ];
    const stub = stubbedRuntime(runner.state, runner.sessionManager);
    const result = await stub.runtime.run(runner.input);
    expect(result.error).toBe('The child model request failed: bad thing second');
    expect(result.telemetry).toMatchObject({ requests: 1, tokensInput: 3 });
  });

  it('reports live context usage: baseline, message usage, coalesced tool-round reads, compaction, settle', async () => {
    const runner = scenario();
    let reads = 0;
    runner.state.getContextUsage = () => {
      reads++;
      return { tokens: 1000 + reads, contextWindow: 100_000, percent: null };
    };
    const first = assistantMessage('a', usage(30, 20, 0.1));
    const failed = { ...assistantMessage('b', usage(500, 500, 0.1)), stopReason: 'error' } as AssistantMessage;
    runner.state.events = [
      { type: 'message_update' } as never,
      { type: 'message_end', message: first },
      { type: 'message_end', message: failed },
      { type: 'tool_execution_end' } as never,
      { type: 'tool_execution_end' } as never,
      { type: 'turn_end' } as never,
      { type: 'turn_end' } as never,
      { type: 'compaction_end', result: undefined, aborted: true, willRetry: false } as never,
      { type: 'compaction_end', result: {}, aborted: false, willRetry: false } as never,
      agentEnd(['done']),
    ];
    const seen: unknown[] = [];
    const stub = stubbedRuntime(runner.state, runner.sessionManager);

    const result = await stub.runtime.run({ ...runner.input, onContextUsage: usageUpdate => seen.push(usageUpdate) });

    expect(seen).toEqual([
      { contextTokens: 1001, contextWindow: 100_000 },
      { contextTokens: 50, contextWindow: 100_000 },
      { contextTokens: 1002, contextWindow: 100_000 },
      { contextTokens: null, contextWindow: 100_000 },
      { contextTokens: 1003, contextWindow: 100_000 },
    ]);
    // baseline + one tool round + settle
    expect(reads).toBe(3);
    expect(result.telemetry).toMatchObject({ contextTokens: 1003, contextWindow: 100_000 });
  });
});
