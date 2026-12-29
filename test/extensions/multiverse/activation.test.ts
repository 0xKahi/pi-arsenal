import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { JsonValue } from '@earendil-works/pi-ai';
import type { ExtensionAPI, ExtensionContext, SessionEntry } from '@earendil-works/pi-coding-agent';
import type { ConfigProvider } from '../../../src/config/config-loader.ts';
import * as promptResolver from '../../../src/extensions/multiverse/debug/prompt-resolver.ts';
import { PI_VIM_CYCLE_PRESET_KEY_EVENT_ID, PI_VIM_KEY_EVENT_ID } from '../../../src/extensions/multiverse/constants.ts';
import * as modal from '../../../src/extensions/multiverse/modal/open-multiverse-modal.ts';
import { registerMultiverse } from '../../../src/extensions/multiverse/multiverse.extension.ts';
import { runSpawn, type SpawnOrchestratorDependencies } from '../../../src/extensions/multiverse/orchestrator/spawn-orchestrator.ts';
import { SpawnProgress } from '../../../src/extensions/multiverse/tools/spawn/spawn-progress.ts';
import { MultiverseConfigSchema } from '../../../src/schemas/multiverse.config.schema.ts';
import { childInteraction } from './interaction-fixture.ts';

const source = (prompt: string) =>
  `---\nname: researcher\ntools: [read, missing, read]\nskills: [unknown]\nmetadata: ["Research lane"]\n---\n${prompt}`;
const userSource = (name: string, prompt: string, tools = '[read]', skills = '[]', metadata = '["user"]') =>
  `---\nname: ${name}\ntools: ${tools}\nskills: ${skills}\nmetadata: ${metadata}\n---\n${prompt}`;
const rosterNames = (prompt: string | undefined): string[] => {
  const section = prompt?.match(/<available_agents>([\s\S]*?)<\/available_agents>/)?.[1] ?? '';
  return [...section.matchAll(/<name>(.*?)<\/name>/g)].map(match => match[1] ?? '');
};
const identity = (agent = 'researcher', version = 1): SessionEntry => ({
  type: 'custom',
  id: 'identity',
  parentId: null,
  timestamp: '',
  customType: 'arsenal-subagent',
  data: { version, agent, parentSessionId: 'parent' },
});
/** Persisted spawn details are JSON; serialize the typed fixture so the entry carries a genuinely JSON-compatible value. */
const persistedJson = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value));

const reference = (interaction = childInteraction({ agent: 'researcher' })): SessionEntry => ({
  type: 'message',
  id: 'result',
  parentId: null,
  timestamp: '',
  message: {
    role: 'toolResult',
    toolName: 'spawn',
    toolCallId: 'call',
    content: [],
    isError: false,
    timestamp: 0,
    details: persistedJson({ version: 1, kind: 'spawn', interactions: [interaction] }),
  },
});

describe('Multiverse activation lifecycle', () => {
  let directory: string;
  let globalDirectory: string;
  let projectDirectory: string;
  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'arsenal-activation-'));
    globalDirectory = mkdtempSync(path.join(tmpdir(), 'arsenal-global-'));
    projectDirectory = mkdtempSync(path.join(tmpdir(), 'arsenal-project-'));
    writeFileSync(path.join(directory, 'different-name.md'), source('original child prompt'));
  });
  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
    rmSync(globalDirectory, { recursive: true, force: true });
    rmSync(projectDirectory, { recursive: true, force: true });
  });

  const setup = (
    entries: SessionEntry[] = [],
    enabled = true,
    defaultAgent: 'default' | 'megamind' = 'megamind',
    options: {
      trusted?: boolean;
      projectAgentsDirectory?: string;
      globalAgentsDirectory?: string;
      projectSystemPromptsDirectory?: string;
      globalSystemPromptsDirectory?: string;
      argv?: string[];
      selector?: string;
    } = {},
  ) => {
    let config = MultiverseConfigSchema.parse({ enabled, defaultAgent });
    let active = ['read', 'external', 'spawn'];
    let branch: SessionEntry[] = [];
    let bound = false;
    const selections: string[][] = [];
    const notifications: string[] = [];
    const statuses = new Map<string, string>();
    const statusCalls: [string, string | undefined][] = [];
    const agentNameEvents: string[] = [];
    const executions: SpawnOrchestratorDependencies[] = [];
    const handlers = new Map<string, (event: never, ctx: ExtensionContext) => unknown>();
    const vimHandlers = new Map<string, () => unknown>();
    let command: { handler: (args: string, ctx: ExtensionContext) => Promise<void> } | undefined;
    let modalResult: unknown = { action: 'close' };
    let modalOpenCount = 0;
    let tool: { execute: (id: string, input: never, signal: undefined, update: undefined, ctx: ExtensionContext) => Promise<unknown> };
    const host = {
      calls: [] as string[],
      level: 'low',
      model: { provider: 'one', id: 'model' },
      refuse: false,
      waitForModel: undefined as Promise<void> | undefined,
      clamp: undefined as ((level: string) => string) | undefined,
    };
    const flags: { name: string; options: unknown }[] = [];
    const pi = {
      registerFlag: (name: string, options: unknown) => flags.push({ name, options }),
      getFlag: (name: string) => (name === 'multiversePreset' ? options.selector : undefined),
      on: (name: string, handler: (event: never, ctx: ExtensionContext) => unknown) => handlers.set(name, handler),
      registerCommand: (_name: string, value: typeof command) => {
        command = value;
      },
      registerTool: (value: typeof tool) => {
        tool = value;
      },
      getAllTools: () => {
        if (!bound) throw new Error('runtime API called during factory load');
        return ['read', 'external', 'spawn'].map(name => ({ name }));
      },
      getThinkingLevel: () => host.level,
      setThinkingLevel: (level: string) => {
        host.calls.push(`level:${level}`);
        host.level = host.clamp?.(level) ?? level;
      },
      setModel: async (model: { provider: string; id: string }) => {
        host.calls.push(`model:${model.provider}/${model.id}`);
        if (host.waitForModel) await host.waitForModel;
        if (host.refuse) return false;
        host.model = model;
        host.level = 'off'; // Pi resets reasoning on a model switch.
        return true;
      },
      getActiveTools: () => active,
      setActiveTools: (names: string[]) => {
        active = names;
        selections.push(names);
      },
      appendEntry: (customType: string, data: unknown) =>
        entries.push({ type: 'custom', id: `entry-${entries.length}`, parentId: null, timestamp: '', customType, data } as SessionEntry),
      events: {
        emit: (_name: string, payload: { agentName: string }) => agentNameEvents.push(payload.agentName),
        on: (name: string, handler: () => unknown) => vimHandlers.set(name, handler),
      },
    } as unknown as ExtensionAPI;
    const ctx = {
      mode: 'tui',
      hasUI: true,
      cwd: '/tmp/project',
      getSystemPrompt: () => 'HOST',
      get model() {
        return host.model;
      },
      set model(value) {
        host.model = value;
      },
      get thinkingLevel() {
        return host.level;
      },
      set thinkingLevel(value) {
        host.level = value;
      },
      modelRegistry: {
        find: (provider: string, id: string) => (provider === 'two' || id === 'model' ? { provider, id } : undefined),
      },
      isProjectTrusted: () => options.trusted ?? true,
      sessionManager: { getEntries: () => entries, getBranch: () => branch, getSessionId: () => 'parent' },
      ui: {
        notify: (message: string) => notifications.push(message),
        setStatus: (key: string, text: string | undefined) => {
          statusCalls.push([key, text]);
          if (text === undefined) statuses.delete(key);
          else statuses.set(key, text);
        },
        custom: () => {
          modalOpenCount++;
          return Promise.resolve(modalResult);
        },
      },
    } as unknown as ExtensionContext;
    const activation = registerMultiverse(pi, {
      config: { getMultiverse: () => config } as ConfigProvider,
      argv: options.argv ?? [],
      definitionsDirectory: directory,
      // Inject absent paths by default so the real global/project directories never leak into a test.
      projectAgentsDirectory: options.projectAgentsDirectory ?? path.join(directory, 'no-project-agents'),
      globalAgentsDirectory: options.globalAgentsDirectory ?? path.join(directory, 'no-global-agents'),
      projectSystemPromptsDirectory: options.projectSystemPromptsDirectory ?? path.join(directory, 'no-project-prompts'),
      globalSystemPromptsDirectory: options.globalSystemPromptsDirectory ?? path.join(directory, 'no-global-prompts'),
      spawnRun: async (_input, execution) => {
        executions.push(execution);
        return { interactions: [], progress: new SpawnProgress([]), aborted: false };
      },
    });
    bound = true;
    /** Fire session_start with a reason (absent by default, which is never fresh) against the given context. */
    const start = (reason?: string, target: ExtensionContext = ctx) =>
      handlers.get('session_start')?.({ type: 'session_start', reason } as never, target) as Promise<void> | undefined;
    const turn = (sections: Record<string, string> = {}, shared?: Record<string, string>) => {
      const event = {
        systemPrompt: 'HOST',
        systemPromptOptions: {
          customPrompt: undefined as string | undefined,
          appendSystemPrompt: 'APPEND',
          contextFiles: [{ path: 'AGENTS.md', content: 'PROJECT' }],
          sections: shared ?? { ...sections },
        },
      };
      const result = handlers.get('before_agent_start')?.(event as never, ctx) as { systemPrompt?: string } | undefined;
      return {
        result,
        options: event.systemPromptOptions,
        contribution: event.systemPromptOptions.sections.orchestrator_role,
        sections: event.systemPromptOptions.sections,
      };
    };
    const spawn = (agent = 'researcher') =>
      tool.execute('call', { context: 'shared', tasks: [{ action: 'create', agent, task: 'work' }] } as never, undefined, undefined, ctx);
    return {
      activation,
      flags,
      ctx,
      selections,
      notifications,
      statuses,
      statusCalls,
      host,
      agentNameEvents,
      executions,
      entries,
      start,
      turn,
      spawn,
      resume: () =>
        tool.execute(
          'call',
          { context: 'shared', tasks: [{ action: 'continue', childSessionId: 'child-1', task: 'resume' }] } as never,
          undefined,
          undefined,
          ctx,
        ),
      command: () => command,
      hasHandler: (name: string) => handlers.has(name),
      vimHandlers,
      modalOpenCount: () => modalOpenCount,
      setModalResult: (result: unknown) => {
        modalResult = result;
      },
      active: () => active,
      setConfig: (next: typeof config) => {
        config = next;
      },
      setBranch: (next: SessionEntry[]) => {
        branch = next;
      },
    };
  };

  it('registers without runtime API calls and resolves availability after config initialization', async () => {
    const runtime = setup([], false);
    runtime.setConfig(MultiverseConfigSchema.parse({ enabled: true, defaultAgent: 'megamind', maxConcurrency: 2 }));
    runtime.start();
    expect(runtime.activation.parentAgentState.getActive()).toBe('megamind');
    expect(runtime.turn().contribution).toContain('<name>researcher</name>');
    await Bun.sleep(20);
    expect(runtime.agentNameEvents).toEqual(['MEGAMIND']);
  });

  it.each([
    '<pi-arsenal insert="unknown" />',
    '<pi-arsenal insert="pi-tools" broken />',
    '<pi-arsenal insert="unknown" wrap=yes foo="bar">',
  ])('warns once at activation and strips invalid tag %s without disabling the agent', tag => {
    writeFileSync(path.join(directory, 'different-name.md'), source(`before\n${tag}\nafter`));
    const runtime = setup([identity()]);
    runtime.start();
    const warnings = () =>
      runtime.notifications.filter(message => message.includes('Agent remains available.') && !message.includes('unknown tools'));
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toContain(tag);
    expect(warnings().every(message => message.includes('different-name.md'))).toBe(true);
    const count = warnings().length;
    expect(runtime.turn().options.customPrompt).toBe('before\nafter');
    expect(runtime.active()).toEqual(['read']);
    runtime.turn();
    runtime.start();
    expect(warnings()).toHaveLength(count);
  });

  it('warns once about unknown tools, ignores unknown skills, and reuses definitions for turns/spawn', async () => {
    const runtime = setup();
    runtime.start();
    expect(runtime.notifications).toHaveLength(1);
    expect(runtime.notifications[0]).toContain('unknown tools: missing');
    expect(runtime.notifications[0]).toContain('different-name.md');
    writeFileSync(path.join(directory, 'different-name.md'), 'now invalid');
    const mutations = runtime.selections.length;
    const first = runtime.turn();
    expect(first.contribution).toContain('<name>researcher</name>');
    expect(first.contribution).toContain('<tools>read, missing</tools>');
    expect(runtime.turn()).toEqual(first);
    await runtime.spawn();
    expect(runtime.executions[0]?.getSubAgent('researcher')?.agent.prompt).toBe('original child prompt');
    expect(runtime.selections).toHaveLength(mutations);
    expect(runtime.notifications).toHaveLength(1);
  });

  it('resolves available names independently in each fresh instance', () => {
    const available = setup();
    available.start();
    expect(available.activation.parentAgentState.getActive()).toBe('megamind');

    const unavailable = setup();
    unavailable.setConfig(MultiverseConfigSchema.parse({ enabled: true, defaultAgent: 'megamind', subagents: { researcher: { enabled: false } } }));
    unavailable.start();
    expect(unavailable.activation.parentAgentState.getActive()).toBe('default');
    expect(unavailable.active()).not.toContain('spawn');
    expect(unavailable.notifications.join(' ')).toContain('No enabled valid Multiverse subagent is available; using Default.');
  });

  it('uses the registered child prompt and tool subset without per-turn mutation', () => {
    const runtime = setup([identity()]);
    runtime.start();
    expect(runtime.active()).toEqual(['read']);
    const turn = runtime.turn({ orchestrator_role: 'MEGAMIND' });
    expect(turn.result).toBeUndefined();
    expect(turn.options.customPrompt).toBe('original child prompt');
    expect(turn.options.appendSystemPrompt).toBe('');
    expect(turn.options.contextFiles).toEqual([]);
    expect(turn.sections.orchestrator_role).toBeUndefined();
    expect(runtime.selections).toHaveLength(1);
  });

  it('adopts updated files in a fresh child instance', () => {
    const old = setup([identity()]);
    old.start();
    writeFileSync(path.join(directory, 'different-name.md'), source('updated child prompt'));
    expect(old.turn().options.customPrompt).toBe('original child prompt');
    const fresh = setup([identity()]);
    fresh.start();
    expect(fresh.turn().options.customPrompt).toBe('updated child prompt');
  });

  it.each([identity(), identity('missing-agent'), identity('researcher', 2)])('ignores persisted child identity while disabled', async marker => {
    const entries = [marker];
    const runtime = setup(entries, false);
    runtime.start();
    expect(runtime.active()).toEqual(['read', 'external']);
    expect(runtime.turn().result).toBeUndefined();
    expect(runtime.notifications).toEqual([]);
    expect(entries).toEqual([marker]);
    await expect(runtime.spawn()).rejects.toThrow('eligible Megamind parent');
    expect(runtime.executions).toEqual([]);
  });

  it('restores child behavior in a fresh enabled instance', () => {
    const marker = identity();
    const disabled = setup([marker], false);
    disabled.start();
    expect(disabled.turn().result).toBeUndefined();

    const enabled = setup([marker], true);
    enabled.start();
    expect(enabled.active()).toEqual(['read']);
    expect(enabled.turn().options.customPrompt).toBe('original child prompt');
  });

  it.each([identity('unregistered'), identity('researcher', 2)])('reports invalid/unavailable children during activation', marker => {
    const runtime = setup([marker]);
    runtime.start();
    expect(runtime.active()).toEqual([]);
    const notifications = runtime.notifications.length;
    expect(notifications).toBeGreaterThan(1);
    runtime.turn();
    expect(runtime.notifications).toHaveLength(notifications);
  });

  it('rejects disabled registered children without activating parent behavior', () => {
    const runtime = setup([identity()]);
    runtime.setConfig(MultiverseConfigSchema.parse({ enabled: true, subagents: { researcher: { enabled: false } } }));
    runtime.start();
    expect(runtime.active()).toEqual([]);
    expect(runtime.notifications.join('\n')).toContain('disabled');
    expect(runtime.turn().result).toBeUndefined();
  });

  it('refuses spawn from Default parents and enabled children', async () => {
    for (const runtime of [setup([], true, 'default'), setup([identity()])]) {
      runtime.start();
      await expect(runtime.spawn()).rejects.toThrow('eligible Megamind parent');
      expect(runtime.executions).toEqual([]);
    }
  });

  it('reads current config/model/reasoning and active branch at execution, not activation', async () => {
    const runtime = setup([reference()]);
    runtime.start();
    Object.assign(runtime.ctx, { model: { provider: 'two', id: 'changed' }, thinkingLevel: 'high' });
    runtime.setConfig(
      MultiverseConfigSchema.parse({ enabled: true, maxConcurrency: 3, subagents: { researcher: { model: { modelId: 'custom' } } } }),
    );
    await runtime.spawn();
    const execution = runtime.executions[0]!;
    expect(execution.model.provider).toBe('two');
    expect(execution.thinkingLevel).toBe('high');
    expect(execution.maxConcurrency).toBe(3);
    expect(execution.subagentModel('researcher')?.modelId).toBe('custom');
    expect(execution.resolveContinuation('child-1')).toBeUndefined();
    runtime.setBranch([reference()]);
    await runtime.spawn();
    expect(runtime.executions[1]?.resolveContinuation('child-1')?.agent).toBe('researcher');
  });

  it('registers command and Vim event only after enabled session activation', () => {
    const disabled = setup([], false);
    disabled.start();
    expect(disabled.command()).toBeUndefined();
    expect(disabled.hasHandler('before_agent_start')).toBe(false);
    expect(disabled.vimHandlers.has(PI_VIM_KEY_EVENT_ID)).toBe(false);

    const enabled = setup([], true, 'default');
    expect(enabled.command()).toBeUndefined();
    expect(enabled.hasHandler('before_agent_start')).toBe(false);
    enabled.start();
    expect(enabled.command()).toBeDefined();
    expect(enabled.hasHandler('before_agent_start')).toBe(true);
    expect(enabled.vimHandlers.has(PI_VIM_KEY_EVENT_ID)).toBe(true);
  });

  it('opens the same modal from the command and Vim key event', async () => {
    const runtime = setup([], true, 'default');
    runtime.start();
    await runtime.command()?.handler('', runtime.ctx);
    runtime.vimHandlers.get(PI_VIM_KEY_EVENT_ID)?.();
    await Bun.sleep(0);
    expect(runtime.modalOpenCount()).toBe(2);
  });

  it('applies a modal persona selection immediately for the next turn and persists it', async () => {
    const runtime = setup([], true, 'default');
    runtime.start();
    runtime.setModalResult({ action: 'select', agent: 'megamind' });
    await runtime.command()?.handler('', runtime.ctx);

    expect(runtime.activation.parentAgentState.getActive()).toBe('megamind');
    expect(runtime.active()).toContain('spawn');
    expect(runtime.turn().contribution).toContain('<name>researcher</name>');
    expect(runtime.entries.at(-1)).toMatchObject({
      customType: 'arsenal-parent-agent',
      data: { version: 1, agent: 'megamind' },
    });
    expect(runtime.agentNameEvents.at(-1)).toBe('MEGAMIND');

    runtime.setModalResult({ action: 'select', agent: 'default' });
    await runtime.command()?.handler('', runtime.ctx);
    expect(runtime.activation.parentAgentState.getActive()).toBe('default');
    expect(runtime.active()).not.toContain('spawn');
    const defaultTurn = runtime.turn({ orchestrator_role: 'STALE' });
    expect(defaultTurn.result).toBeUndefined();
    expect(defaultTurn.sections.orchestrator_role).toBeUndefined();
  });

  const soloConfig = (defaultPreset?: string) =>
    MultiverseConfigSchema.parse({
      enabled: true,
      defaultAgent: 'megamind',
      defaultPreset,
      maxConcurrency: 1,
      presets: { solo: { researcher: { enabled: false } } },
    });

  it.each(['switch', 'defaultPreset'])('keeps Megamind and spawn active when %s empties the roster', async mode => {
    const runtime = setup();
    runtime.setConfig(soloConfig(mode === 'switch' ? undefined : 'solo'));
    await runtime.start('startup');
    if (mode === 'switch') {
      runtime.setModalResult({ action: 'select-preset', selection: { kind: 'named', name: 'solo' } });
      await runtime.command()?.handler('', runtime.ctx);
    }
    expect(runtime.activation.parentAgentState.getActive()).toBe('megamind');
    expect(runtime.active()).toContain('spawn');
    expect(runtime.turn().contribution).toContain('No subagents are available');
    expect(runtime.notifications.join(' ')).not.toContain('using Default');
    await expect(runtime.spawn()).rejects.toThrow('unavailable agent "researcher"');
  });

  it('filters Debug and its last-turn preview but keeps Megamind selectable and all preset rows', async () => {
    const runtime = setup();
    runtime.setConfig(soloConfig());
    await runtime.start();
    const previous = runtime.turn().contribution;
    runtime.ctx.getSystemPrompt = () => `HOST\n<orchestrator_role>\n${previous}\n</orchestrator_role>`;
    runtime.setModalResult({ action: 'select-preset', selection: { kind: 'named', name: 'solo' } });
    await runtime.command()?.handler('', runtime.ctx);
    const spy = spyOn(modal, 'openMultiverseModal');
    try {
      runtime.setModalResult({ action: 'close' });
      await runtime.command()?.handler('', runtime.ctx);
      const state = spy.mock.calls[0]?.[1];
      expect(state?.megamindAvailable).toBe(true);
      expect(state?.debug?.agents).toEqual(['Megamind']);
      const preview = await state?.debug?.resolvePrompt('Megamind');
      expect(preview).toContain('No subagents are available');
      expect(preview).not.toContain('<name>researcher</name>');
      expect(state?.presets?.options.map(option => option.agents[0]?.disabled)).toEqual([false, true]);
    } finally {
      spy.mockRestore();
    }
  });

  it('does not rewrite a new session’s host prompt based on the previous session’s turn', async () => {
    const runtime = setup();
    await runtime.start();
    const host = `HOST\n<orchestrator_role>\n${runtime.turn().contribution}\n</orchestrator_role>`;
    runtime.entries.length = 0;
    runtime.setConfig(soloConfig('solo'));
    await runtime.start('new');
    runtime.ctx.getSystemPrompt = () => host;
    const spy = spyOn(modal, 'openMultiverseModal');
    try {
      await runtime.command()?.handler('', runtime.ctx);
      expect(await spy.mock.calls[0]?.[1].debug?.resolvePrompt('Megamind')).toBe(host);
    } finally {
      spy.mockRestore();
    }
  });

  it('ignores defaultPreset availability when opening a child', async () => {
    const runtime = setup([identity()]);
    runtime.setConfig(soloConfig('solo'));
    await runtime.start();
    expect(runtime.turn().options.customPrompt).toBe('original child prompt');
    expect(runtime.active()).toEqual(['read']);
  });

  it('keeps queued work eligible but blocks later creates and continuations until switching back', async () => {
    const runtime = setup();
    runtime.setConfig(soloConfig());
    runtime.setBranch([reference()]);
    await runtime.start();
    await runtime.spawn();
    const captured = runtime.executions[0]!;
    let created = 0;
    const task = { action: 'create' as const, agent: 'researcher', task: 'work' };
    const batch = await runSpawn(
      { context: 'shared', tasks: [task, task] },
      {
        ...captured,
        registry: { find: () => captured.model, getApiKeyAndHeaders: async () => ({ ok: true }) },
        repository: {
          create: () => ({ sessionId: String(++created), sessionFile: 'child.jsonl', sessionManager: { getEntry: () => ({}) } }),
        } as unknown as SpawnOrchestratorDependencies['repository'],
        runtime: {
          run: async () => {
            if (created === 1) {
              runtime.setModalResult({ action: 'select-preset', selection: { kind: 'named', name: 'solo' } });
              await runtime.command()?.handler('', runtime.ctx);
            }
            return { ...childInteraction(), text: 'done' };
          },
        } as unknown as SpawnOrchestratorDependencies['runtime'],
      },
    );
    expect(batch.interactions.map(item => item.status)).toEqual(['success', 'success']);
    await expect(runtime.spawn()).rejects.toThrow('unavailable agent "researcher"');
    expect(runtime.executions).toHaveLength(1);

    await runtime.resume();
    const input = { context: 'shared', tasks: [{ action: 'continue' as const, childSessionId: 'child-1', task: 'resume' }] };
    const failed = await runSpawn(input, runtime.executions[1]!);
    expect(failed.interactions[0]).toMatchObject({ status: 'failure', error: 'Subagent "researcher" is disabled.', childSessionFile: '' });
    runtime.setBranch([reference(), reference(failed.interactions[0])]);
    runtime.setModalResult({ action: 'select-preset', selection: { kind: 'baseline' } });
    await runtime.command()?.handler('', runtime.ctx);
    await runtime.spawn();
    expect(runtime.executions[2]?.getSubAgent('researcher')?.enabled).toBe(true);
    expect(runtime.executions[2]?.resolveContinuation('child-1')?.checkpointAfter).toBe('leaf');
  });

  it('updates the next Megamind roster without enabling agents disabled in subagents', async () => {
    writeFileSync(path.join(directory, 'helper.md'), userSource('helper', 'help'));
    writeFileSync(path.join(directory, 'hidden.md'), userSource('hidden', 'hidden'));
    const runtime = setup();
    runtime.setConfig(
      MultiverseConfigSchema.parse({
        enabled: true,
        defaultAgent: 'megamind',
        subagents: { hidden: { enabled: false } },
        presets: { limited: { researcher: { enabled: false }, hidden: { enabled: true } } },
      }),
    );
    await runtime.start();
    expect(rosterNames(runtime.turn().contribution).sort()).toEqual(['helper', 'researcher']);
    runtime.setModalResult({ action: 'select-preset', selection: { kind: 'named', name: 'limited' } });
    await runtime.command()?.handler('', runtime.ctx);
    expect(rosterNames(runtime.turn().contribution)).toEqual(['helper']);
    runtime.setModalResult({ action: 'select-preset', selection: { kind: 'baseline' } });
    await runtime.command()?.handler('', runtime.ctx);
    expect(rosterNames(runtime.turn().contribution).sort()).toEqual(['helper', 'researcher']);
  });

  it('selects presets independently of persona, snapshots them per spawn call, and restores the record on session start', async () => {
    const runtime = setup([], true, 'megamind');
    const settings = MultiverseConfigSchema.parse({
      enabled: true,
      defaultAgent: 'megamind',
      subagents: { researcher: { model: { provider: 'base', modelId: 'base-model', reasoning: 'low' } } },
    });
    Object.assign(settings, {
      defaultPreset: 'smart',
      presets: { smart: { researcher: { modelId: 'smart-model', reasoning: 'high' } } },
    });
    runtime.setConfig(settings);
    runtime.start();

    await runtime.spawn();
    expect(runtime.executions[0]?.subagentModel('researcher')).toEqual({ provider: 'base', modelId: 'smart-model', reasoning: 'high' });

    const entriesBefore = runtime.entries.length;
    runtime.setModalResult({ action: 'select-preset', selection: { kind: 'baseline' } });
    await runtime.command()?.handler('', runtime.ctx);
    expect(runtime.activation.parentAgentState.getActive()).toBe('megamind');
    expect(runtime.entries).toHaveLength(entriesBefore + 1);
    expect(runtime.entries.at(-1)).toMatchObject({
      customType: 'arsenal-multiverse-preset',
      data: { version: 1, selection: { kind: 'baseline' } },
    });
    await runtime.spawn();
    expect(runtime.executions[1]?.subagentModel('researcher')).toEqual({ provider: 'base', modelId: 'base-model', reasoning: 'low' });
    // The first call retains its composed settings after the selection changes.
    expect(runtime.executions[0]?.subagentModel('researcher')?.modelId).toBe('smart-model');

    // The recorded baseline survives a reload instead of re-reading defaultPreset.
    await runtime.start('reload');
    await runtime.spawn();
    expect(runtime.executions[2]?.subagentModel('researcher')?.modelId).toBe('base-model');

    // A selection whose configured entry disappears resolves to baseline, not defaultPreset.
    Object.assign(settings, {
      presets: {
        smart: { researcher: { modelId: 'smart-model', reasoning: 'high' } },
        fast: { researcher: { modelId: 'fast-model' } },
      },
    });
    runtime.setModalResult({ action: 'select-preset', selection: { kind: 'named', name: 'fast' } });
    await runtime.command()?.handler('', runtime.ctx);
    Object.assign(settings, { presets: { smart: { researcher: { modelId: 'smart-model', reasoning: 'high' } } } });
    await runtime.spawn();
    expect(runtime.executions[3]?.subagentModel('researcher')).toEqual({ provider: 'base', modelId: 'base-model', reasoning: 'low' });
  });

  describe('explicit parent model action', () => {
    const configured = async (
      runtime: ReturnType<typeof setup>,
      presets: Record<string, unknown>,
      defaultAgent: 'default' | 'megamind' = 'megamind',
    ) => {
      const settings = MultiverseConfigSchema.parse({ enabled: true, defaultAgent });
      Object.assign(settings, { presets });
      runtime.setConfig(settings);
      await runtime.start();
    };
    const confirm = async (runtime: ReturnType<typeof setup>, name: string) => {
      runtime.setModalResult({ action: 'select-preset', selection: { kind: 'named', name } });
      await runtime.command()?.handler('', runtime.ctx);
    };

    for (const persona of ['default', 'megamind'] as const) {
      it(`switches model before reasoning in the ${persona} persona and retains prior reasoning`, async () => {
        const runtime = setup([], true, persona);
        await configured(runtime, { smart: { megamind: { provider: 'two', modelId: 'big' }, fixer: { modelId: 'x' } } }, persona);
        await confirm(runtime, 'smart');
        expect(runtime.host.calls).toEqual(['model:two/big', 'level:low']);
        expect(runtime.host.level).toBe('low');
        expect(runtime.activation.parentAgentState.getActive()).toBe(persona);
      });
    }

    it('applies explicit reasoning after the model and clamps via the host', async () => {
      const runtime = setup();
      runtime.host.clamp = () => 'medium';
      await configured(runtime, { smart: { megamind: { provider: 'two', modelId: 'big', reasoning: 'xhigh' } } });
      await confirm(runtime, 'smart');
      expect(runtime.host.calls).toEqual(['model:two/big', 'level:xhigh']);
      expect(runtime.host.level).toBe('medium');
    });

    it('applies reasoning alone without a model lookup or switch', async () => {
      const runtime = setup();
      await configured(runtime, { smart: { megamind: { reasoning: 'high' } } });
      await confirm(runtime, 'smart');
      expect(runtime.host.calls).toEqual(['level:high']);
    });

    it('fills a missing provider from the live model', async () => {
      const runtime = setup();
      await configured(runtime, { smart: { megamind: { modelId: 'model' } } });
      await confirm(runtime, 'smart');
      expect(runtime.host.calls).toEqual(['model:one/model', 'level:low']);
    });

    it('reports lookup failure without touching the host or lineup', async () => {
      const runtime = setup();
      await configured(runtime, { smart: { megamind: { provider: 'nope', modelId: 'missing', reasoning: 'high' } } });
      await confirm(runtime, 'smart');
      expect(runtime.host.calls).toEqual([]);
      expect(runtime.entries.filter(item => item.type === 'custom' && item.customType === 'arsenal-multiverse-preset')).toEqual([]);
      expect(runtime.notifications.join('\n')).toContain('nope/missing');
      expect(runtime.turn().contribution).toBeDefined();
      runtime.setModalResult({ action: 'close' });
    });

    it('reports host refusal or missing authorization before reasoning or lineup', async () => {
      const runtime = setup();
      runtime.host.refuse = true;
      await configured(runtime, { smart: { researcher: { modelId: 'x' }, megamind: { provider: 'two', modelId: 'big', reasoning: 'high' } } });
      await confirm(runtime, 'smart');
      expect(runtime.host.calls).toEqual(['model:two/big']);
      expect(runtime.host.level).toBe('low');
      expect(runtime.notifications.join('\n')).toContain('missing authorization or refused');
      await runtime.spawn('researcher');
      expect(runtime.executions[0]?.subagentModel('researcher')?.modelId).toBeUndefined();
    });

    it('leaves the host untouched for baseline and entries without parent fields', async () => {
      const runtime = setup();
      await configured(runtime, { smart: { fixer: { modelId: 'x' } }, blank: { megamind: {} } });
      await confirm(runtime, 'smart');
      await confirm(runtime, 'blank');
      runtime.setModalResult({ action: 'select-preset', selection: { kind: 'baseline' } });
      await runtime.command()?.handler('', runtime.ctx);
      expect(runtime.host.calls).toEqual([]);
    });

    it('reapplies on explicit reconfirmation of the already active preset', async () => {
      const runtime = setup();
      await configured(runtime, { smart: { megamind: { reasoning: 'high' } } });
      await confirm(runtime, 'smart');
      await confirm(runtime, 'smart');
      expect(runtime.host.calls).toEqual(['level:high', 'level:high']);
    });
  });

  describe('parent action lifecycle', () => {
    const withPresets = (runtime: ReturnType<typeof setup>, presets: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
      const settings = MultiverseConfigSchema.parse({ enabled: true, defaultAgent: 'megamind' });
      Object.assign(settings, { presets }, extra);
      runtime.setConfig(settings);
    };
    const confirmNamed = async (runtime: ReturnType<typeof setup>, name: string) => {
      runtime.setModalResult({ action: 'select-preset', selection: { kind: 'named', name } });
      await runtime.command()?.handler('', runtime.ctx);
    };
    const presets = { smart: { megamind: { provider: 'two', modelId: 'big', reasoning: 'high' } } };

    it('does not call host setters for existing sessions with defaultPreset, but does on explicit reconfirmation', async () => {
      const runtime = setup();
      withPresets(runtime, presets, { defaultPreset: 'smart' });
      await runtime.start();
      await runtime.start('reload');
      expect(runtime.host.calls).toEqual([]);
      await confirmNamed(runtime, 'smart');
      expect(runtime.host.calls).toEqual(['model:two/big', 'level:high']);
    });

    it('leaves host settings untouched on persona switches, cancellation, and baseline selection', async () => {
      const runtime = setup([], true, 'default');
      withPresets(runtime, presets, { defaultPreset: 'smart' });
      await runtime.start();
      for (const result of [{ action: 'select', agent: 'megamind' }, { action: 'select', agent: 'default' }, { action: 'close' }]) {
        runtime.setModalResult(result);
        await runtime.command()?.handler('', runtime.ctx);
      }
      runtime.setModalResult({ action: 'select-preset', selection: { kind: 'baseline' } });
      await runtime.command()?.handler('', runtime.ctx);
      expect(runtime.host.calls).toEqual([]);
    });

    it('ignores a synthetic confirmation in a child session, including after reload', async () => {
      const runtime = setup([identity()]);
      withPresets(runtime, presets);
      await runtime.start();
      await confirmNamed(runtime, 'smart');
      await runtime.start();
      await confirmNamed(runtime, 'smart');
      expect(runtime.host.calls).toEqual([]);
      expect(runtime.host.level).toBe('low');
      expect(runtime.entries).toHaveLength(1);
    });

    it('gives later spawns the new fallback model and reasoning while fixer and a custom megamind child resolve normally', async () => {
      for (const name of ['fixer', 'megamind']) writeFileSync(path.join(globalDirectory, `${name}.md`), userSource(name, `${name} prompt`));
      const runtime = setup([], true, 'megamind', { globalAgentsDirectory: globalDirectory });
      withPresets(runtime, {
        smart: {
          megamind: { provider: 'two', modelId: 'big', reasoning: 'high' },
          fixer: { provider: 'fix', modelId: 'fix-model', reasoning: 'low' },
        },
      });
      await runtime.start();
      await runtime.spawn('researcher');
      expect(runtime.executions[0]?.model.id).toBe('model');
      expect(runtime.executions[0]?.thinkingLevel).toBe('low');

      runtime.setModalResult({ action: 'select-preset', selection: { kind: 'named', name: 'smart' } });
      await runtime.command()?.handler('', runtime.ctx);
      await runtime.spawn('researcher');
      const next = runtime.executions[1];
      expect(`${next?.model.provider}/${next?.model.id}`).toBe('two/big');
      expect(next?.thinkingLevel).toBe('high');
      expect(next?.subagentModel('researcher')).toEqual({});
      expect(next?.subagentModel('fixer')).toEqual({ provider: 'fix', modelId: 'fix-model', reasoning: 'low' });
      // The custom child shares the key and keeps ordinary child resolution from the same entry.
      expect(next?.subagentModel('megamind')).toEqual({ provider: 'two', modelId: 'big', reasoning: 'high' });
      // The earlier snapshot is unchanged.
      expect(runtime.executions[0]?.subagentModel('fixer')).toEqual({});
    });
  });

  describe('preset selection persistence', () => {
    const TYPE = 'arsenal-multiverse-preset';
    const presets = {
      smart: { researcher: { modelId: 'smart-model' }, megamind: { provider: 'two', modelId: 'big', reasoning: 'high' } },
      fast: { researcher: { modelId: 'fast-model' } },
      plain: { researcher: { modelId: 'plain-model' }, megamind: {} },
      default: { researcher: { modelId: 'literal-default-model' } },
    };
    const entry = (id: string, fields: object) => ({ id, parentId: null, timestamp: '', ...fields }) as SessionEntry;
    const record = (selection: unknown, version = 1) => entry('r', { type: 'custom', customType: TYPE, data: { version, selection } });
    const named = (name: string) => record({ kind: 'named', name });
    const message = entry('m', { type: 'message', message: { role: 'user', content: 'hi', timestamp: 0 } });
    const metadata = [
      entry('a', { type: 'model_change', provider: 'one', modelId: 'model' }),
      entry('b', { type: 'thinking_level_change', thinkingLevel: 'low' }),
      entry('c', { type: 'session_info', name: 'seeded' }),
    ];
    const withDefault = (runtime: ReturnType<typeof setup>, defaultPreset?: string) => {
      const settings = MultiverseConfigSchema.parse({ enabled: true, defaultAgent: 'megamind' });
      Object.assign(settings, { presets, defaultPreset });
      runtime.setConfig(settings);
    };
    const records = (runtime: ReturnType<typeof setup>) =>
      runtime.entries.filter(item => item.type === 'custom' && item.customType === TYPE).map(item => (item as { data: unknown }).data);
    const researcherModel = async (runtime: ReturnType<typeof setup>) => {
      await runtime.spawn();
      return runtime.executions.at(-1)?.subagentModel('researcher')?.modelId;
    };
    const confirm = async (runtime: ReturnType<typeof setup>, selection: unknown) => {
      runtime.setModalResult({ action: 'select-preset', selection });
      await runtime.command()?.handler('', runtime.ctx);
    };

    it('registers the string selector at load even when disabled, without consuming it', async () => {
      const runtime = setup([], false, 'default', { selector: 'unknown', argv: ['--model', 'one/model'] });
      expect(runtime.flags).toEqual([
        {
          name: 'multiversePreset',
          options: {
            type: 'string',
            description: 'Multiverse preset for each fresh parent (default selects the built-in baseline)',
          },
        },
      ]);
      await runtime.start('startup');
      expect(runtime.entries).toEqual([]);
      expect(runtime.notifications).toEqual([]);
      expect(runtime.host.calls).toEqual([]);
    });

    it.each([
      [undefined, 'smart', { kind: 'named', name: 'smart' }, false],
      ['fast', 'smart', { kind: 'named', name: 'fast' }, false],
      [undefined, 'default', { kind: 'named', name: 'default' }, false],
      ['default', 'smart', { kind: 'baseline' }, false],
      ['', 'smart', { kind: 'baseline' }, true],
      ['  ', 'smart', { kind: 'baseline' }, true],
      ['missing', 'smart', { kind: 'baseline' }, true],
      ['constructor', 'smart', { kind: 'baseline' }, true],
      ['__proto__', 'smart', { kind: 'baseline' }, true],
    ])('resolves selector %j against configured default %j', async (selector, defaultPreset, selection, warning) => {
      const runtime = setup([], true, 'megamind', { selector });
      withDefault(runtime, defaultPreset);
      await runtime.start('startup');
      await runtime.start('startup');
      expect(records(runtime)).toEqual([{ version: 1, selection }]);
      expect(runtime.notifications.filter(text => text.includes('unknown or blank preset'))).toHaveLength(warning ? 1 : 0);
      expect(runtime.host.calls).toEqual(selector === undefined && defaultPreset === 'smart' ? ['model:two/big', 'level:high'] : []);
    });

    it.each([
      [['--model', 'one/model'], true],
      [['--model', 'one/model:high'], true],
      [['--model', 'one/model:high', '--thinking', 'low'], true],
      [['--models', 'one/*'], false],
      [['please use --model one/model'], false],
      [['--', '--model', 'one/model'], false],
      [['--append-system-prompt', '--model'], false],
    ] as [string[], boolean][])('uses Pi parsing for explicit model precedence: %j', async (argv, explicit) => {
      const runtime = setup([...metadata], true, 'megamind', { argv, selector: 'smart' });
      withDefault(runtime, 'fast');
      await runtime.start('startup');
      expect(runtime.host.calls).toEqual(explicit ? [] : ['model:two/big', 'level:high']);
      expect(runtime.host.level).toBe(explicit ? 'low' : 'high');
      expect(records(runtime)).toEqual([{ version: 1, selection: { kind: 'named', name: 'smart' } }]);
      expect(await researcherModel(runtime)).toBe('smart-model');
      // A child without its own fields inherits the preserved CLI host settings.
      expect(runtime.executions.at(-1)?.model).toMatchObject(explicit ? { provider: 'one', id: 'model' } : { provider: 'two', id: 'big' });
      await confirm(runtime, { kind: 'named', name: 'smart' });
      expect(runtime.host.calls.slice(-2)).toEqual(['model:two/big', 'level:high']);
    });

    it('preserves an explicit model with only a configured default, including reasoning-only presets', async () => {
      for (const megamind of [{ provider: 'two', modelId: 'big', reasoning: 'high' }, { reasoning: 'high' }]) {
        const runtime = setup([], true, 'megamind', { argv: ['--model', 'one/model:low'] });
        runtime.setConfig(
          MultiverseConfigSchema.parse({
            enabled: true,
            defaultAgent: 'megamind',
            defaultPreset: 'smart',
            presets: {
              smart: { researcher: { modelId: 'smart-model' }, megamind },
            },
          }),
        );
        for (const reason of ['startup', 'new']) {
          runtime.entries.splice(0);
          await runtime.start(reason);
          expect(runtime.host.calls).toEqual([]);
          expect(runtime.host.level).toBe('low');
          expect(records(runtime)).toEqual([{ version: 1, selection: { kind: 'named', name: 'smart' } }]);
          expect(await researcherModel(runtime)).toBe('smart-model');
        }
      }
    });

    it.each([{ argv: [] }, { argv: ['--model', 'one/model:high', '--thinking', 'low'] }])('re-resolves both flags on /new with argv %j', async ({
      argv,
    }) => {
      const runtime = setup([], true, 'megamind', { argv: [...argv], selector: 'smart' });
      withDefault(runtime, 'fast');
      await runtime.start('startup');
      await confirm(runtime, { kind: 'named', name: 'fast' });
      runtime.entries.splice(0);
      runtime.host.calls.splice(0);
      runtime.host.level = 'low';
      // Each fresh session resolves against its current config, not a cached selection/action.
      const settings = MultiverseConfigSchema.parse({
        enabled: true,
        defaultAgent: 'megamind',
        defaultPreset: 'fast',
        presets: {
          ...presets,
          smart: { researcher: { modelId: 'local-smart' }, megamind: { reasoning: 'medium' } },
        },
      });
      runtime.setConfig(settings);
      await runtime.start('new');
      expect(records(runtime)).toEqual([{ version: 1, selection: { kind: 'named', name: 'smart' } }]);
      expect(runtime.host.calls).toEqual(argv.length ? [] : ['level:medium']);
      expect(await researcherModel(runtime)).toBe('local-smart');
    });

    it.each(['resume', 'reload', 'fork', 'startup'])('ignores conflicting selectors on existing %s sessions', async reason => {
      for (const seeded of [[named('fast')], [message]]) {
        const runtime = setup([...seeded], true, 'megamind', { selector: 'missing', argv: ['--model', 'one/model'] });
        withDefault(runtime, 'plain');
        await runtime.start(reason);
        expect(await researcherModel(runtime)).toBe(seeded[0]?.type === 'message' ? 'plain-model' : 'fast-model');
        expect(runtime.host.calls).toEqual([]);
        expect(runtime.notifications.join('\n')).not.toContain('unknown or blank preset');
        expect(records(runtime)).toHaveLength(seeded[0]?.type === 'message' ? 0 : 1);
      }
    });

    it('ignores both flags in children and never changes their inherited host settings', async () => {
      const runtime = setup([identity()], true, 'megamind', { selector: 'missing', argv: ['--model', 'one/model:high'] });
      withDefault(runtime, 'smart');
      await runtime.start('startup');
      await runtime.start('new');
      expect(records(runtime)).toEqual([]);
      expect(runtime.host.calls).toEqual([]);
      expect(runtime.notifications.join('\n')).not.toContain('unknown or blank preset');
    });

    it('applies the configured parent action once for a fresh session and records it', async () => {
      const runtime = setup([...metadata]);
      withDefault(runtime, 'smart');
      await runtime.start('new');
      expect(runtime.host.calls).toEqual(['model:two/big', 'level:high']);
      expect(records(runtime)).toEqual([{ version: 1, selection: { kind: 'named', name: 'smart' } }]);
      expect(await researcherModel(runtime)).toBe('smart-model');

      await runtime.start('startup');
      await runtime.start('reload');
      expect(runtime.host.calls).toEqual(['model:two/big', 'level:high']);
      expect(records(runtime)).toHaveLength(1);
    });

    it('keeps the lineup and still records when the fresh parent action fails', async () => {
      const runtime = setup();
      runtime.host.refuse = true;
      withDefault(runtime, 'smart');
      await runtime.start('startup');
      expect(runtime.host.calls).toEqual(['model:two/big']);
      expect(runtime.host.level).toBe('low');
      expect(runtime.notifications.join('\n')).toContain('missing authorization or refused');
      expect(records(runtime)).toEqual([{ version: 1, selection: { kind: 'named', name: 'smart' } }]);
      expect(await researcherModel(runtime)).toBe('smart-model');

      // The record prevents a retry on the next start.
      await runtime.start('startup');
      expect(runtime.host.calls).toEqual(['model:two/big']);
      expect(records(runtime)).toHaveLength(1);
    });

    it.each([
      ['no defaultPreset', undefined, { kind: 'baseline' }],
      ['unknown defaultPreset', 'nope', { kind: 'baseline' }],
      ['preset without parent fields', 'plain', { kind: 'named', name: 'plain' }],
    ])('records the initial selection without a host action: %s', async (_label, defaultPreset, selection) => {
      const runtime = setup();
      withDefault(runtime, defaultPreset);
      await runtime.start('startup');
      expect(runtime.host.calls).toEqual([]);
      expect(records(runtime)).toEqual([{ version: 1, selection }]);
    });

    it.each([
      ['reload', 'reload', []],
      ['resume', 'resume', []],
      ['fork', 'fork', []],
      ['startup resuming messages', 'startup', [message]],
    ])('never auto-applies or records for a legacy session: %s', async (_label, reason, seeded) => {
      const runtime = setup([...seeded]);
      withDefault(runtime, 'smart');
      await runtime.start(reason);
      expect(runtime.host.calls).toEqual([]);
      expect(records(runtime)).toEqual([]);
      expect(await researcherModel(runtime)).toBe('smart-model');
    });

    it('restores the latest well-formed record over config without acting or writing', async () => {
      const seeded = [named('smart'), named('fast'), record({ kind: 'named', name: '' }), record({ kind: 'baseline' }, 2)];
      const runtime = setup(seeded);
      withDefault(runtime, 'smart');
      await runtime.start('startup');
      expect(await researcherModel(runtime)).toBe('fast-model');
      expect(runtime.host.calls).toEqual([]);
      expect(records(runtime)).toHaveLength(4);
    });

    it('restores a recorded baseline distinctly from the configured default, and falls back for a removed preset', async () => {
      const baseline = setup([record({ kind: 'baseline' })]);
      withDefault(baseline, 'default');
      await baseline.start('resume');
      expect(await researcherModel(baseline)).toBeUndefined();

      const removed = setup([named('gone')]);
      withDefault(removed, 'smart');
      await removed.start('resume');
      expect(await researcherModel(removed)).toBeUndefined();
      expect(records(removed)).toHaveLength(1);
    });

    it('ignores malformed-only records and initializes from config', async () => {
      const runtime = setup([record({ kind: 'named' }), record({ kind: 'baseline' }, 2)]);
      withDefault(runtime, 'fast');
      await runtime.start('resume');
      expect(await researcherModel(runtime)).toBe('fast-model');
      expect(records(runtime)).toHaveLength(2);
    });

    it('does not read, write, or apply anything for child or disabled sessions', async () => {
      const child = setup([identity()]);
      withDefault(child, 'smart');
      await child.start('startup');
      expect(child.host.calls).toEqual([]);
      expect(records(child)).toEqual([]);

      const disabled = setup([], false);
      const settings = MultiverseConfigSchema.parse({ enabled: false });
      Object.assign(settings, { presets, defaultPreset: 'smart' });
      disabled.setConfig(settings);
      await disabled.start('startup');
      expect(disabled.host.calls).toEqual([]);
      expect(disabled.entries).toEqual([]);
    });

    it('records a manual switch only after success and nothing on failure or cancel', async () => {
      const runtime = setup();
      withDefault(runtime);
      await runtime.start('resume');
      runtime.setModalResult({ action: 'close' });
      await runtime.command()?.handler('', runtime.ctx);
      expect(records(runtime)).toEqual([]);

      await confirm(runtime, { kind: 'named', name: 'smart' });
      expect(records(runtime)).toEqual([{ version: 1, selection: { kind: 'named', name: 'smart' } }]);

      await confirm(runtime, { kind: 'named', name: 'fast' });
      expect(records(runtime)).toHaveLength(2);

      runtime.host.refuse = true;
      await confirm(runtime, { kind: 'named', name: 'smart' });
      expect(records(runtime)).toHaveLength(2);
      expect(await researcherModel(runtime)).toBe('fast-model');

      await confirm(runtime, { kind: 'baseline' });
      expect(records(runtime).at(-1)).toEqual({ version: 1, selection: { kind: 'baseline' } });
    });

    it('refreshes the hotkey context and does not leak selection between sessions', async () => {
      const runtime = setup([named('smart')]);
      withDefault(runtime, 'fast');
      await runtime.start('startup');
      expect(await researcherModel(runtime)).toBe('smart-model');

      let opened = 0;
      const second = Object.create(runtime.ctx, {
        sessionManager: { value: { getEntries: () => [], getBranch: () => [], getSessionId: () => 'second' } },
        ui: {
          value: {
            notify: () => {},
            setStatus: () => {},
            custom: () => {
              opened++;
              return Promise.resolve({ action: 'close' });
            },
          },
        },
      }) as ExtensionContext;
      await runtime.start('resume', second);
      runtime.vimHandlers.get(PI_VIM_KEY_EVENT_ID)?.();
      await Bun.sleep(0);
      expect(opened).toBe(1);
      expect(runtime.modalOpenCount()).toBe(0);
      // The second session has no record, so it initializes from config instead of inheriting smart.
      expect(await researcherModel(runtime)).toBe('fast-model');
    });
  });

  it('uses the provider directly for the spawn execution guard', async () => {
    const runtime = setup();
    runtime.start();
    runtime.setConfig(MultiverseConfigSchema.parse({ enabled: false }));
    await expect(runtime.spawn()).rejects.toThrow('eligible Megamind parent');
  });

  it('registers a definition discovered in the global agents directory', async () => {
    writeFileSync(path.join(globalDirectory, 'reviewer.md'), userSource('reviewer', 'GLOBAL REVIEWER PROMPT'));
    const runtime = setup([], true, 'megamind', { globalAgentsDirectory: globalDirectory });
    runtime.start();

    expect(rosterNames(runtime.turn().contribution)).toContain('reviewer');
    await runtime.spawn('reviewer');
    expect(runtime.executions[0]?.getSubAgent('reviewer')?.agent.prompt).toBe('GLOBAL REVIEWER PROMPT');
  });

  it('registers a project definition only when the project is trusted', () => {
    writeFileSync(path.join(projectDirectory, 'projector.md'), userSource('projector', 'PROJECT PROMPT'));

    const trusted = setup([], true, 'megamind', { trusted: true, projectAgentsDirectory: projectDirectory });
    trusted.start();
    expect(rosterNames(trusted.turn().contribution)).toContain('projector');

    const untrusted = setup([], true, 'megamind', { trusted: false, projectAgentsDirectory: projectDirectory });
    untrusted.start();
    expect(rosterNames(untrusted.turn().contribution)).not.toContain('projector');
  });

  it('registers global agents while an untrusted project contributes nothing', () => {
    writeFileSync(path.join(globalDirectory, 'reviewer.md'), userSource('reviewer', 'GLOBAL PROMPT'));
    writeFileSync(path.join(projectDirectory, 'projector.md'), userSource('projector', 'PROJECT PROMPT'));
    const runtime = setup([], true, 'megamind', {
      trusted: false,
      projectAgentsDirectory: projectDirectory,
      globalAgentsDirectory: globalDirectory,
    });
    runtime.start();

    const names = rosterNames(runtime.turn().contribution);
    expect(names).toContain('reviewer');
    expect(names).not.toContain('projector');
  });

  it('registers exactly the bundled roster with no warning when both user directories are absent', () => {
    const runtime = setup();
    runtime.start();
    expect(rosterNames(runtime.turn().contribution)).toEqual(['researcher']);
    // The only diagnostic is the bundled definition's unknown tool; absent directories stay silent.
    expect(runtime.notifications.join('\n')).not.toContain('unable to discover');
  });

  it('reports a discovery problem once and never repeats it per turn or spawn call', async () => {
    writeFileSync(path.join(globalDirectory, 'broken.md'), 'not a definition');
    const runtime = setup([], true, 'megamind', { globalAgentsDirectory: globalDirectory });
    runtime.start();
    const problems = () => runtime.notifications.filter(message => message.includes('broken.md'));
    expect(problems()).toHaveLength(1);

    runtime.turn();
    runtime.turn();
    await runtime.spawn('researcher');
    // A later session_start reuses the already-activated instance and must not re-report either.
    runtime.start();
    runtime.turn();
    expect(problems()).toHaveLength(1);
  });

  it('offers a registered global agent to the parent roster and to spawn validation', async () => {
    writeFileSync(
      path.join(globalDirectory, 'reviewer.md'),
      userSource('reviewer', 'REVIEWER PROMPT', '[read, external]', '[review]', '["Lane: review", "Reviews diffs"]'),
    );
    const runtime = setup([], true, 'megamind', { globalAgentsDirectory: globalDirectory });
    runtime.start();

    const prompt = runtime.turn().contribution ?? '';
    expect(prompt).toContain('<name>reviewer</name>');
    expect(prompt).toContain('     - Lane: review');
    expect(prompt).toContain('     - Reviews diffs');
    expect(prompt).toContain('<tools>read, external</tools>');
    expect(prompt).toContain('<skills>review</skills>');

    await runtime.spawn('reviewer');
    expect(runtime.executions[0]?.getSubAgent('reviewer')?.agent.prompt).toBe('REVIEWER PROMPT');
    // The roster, not a hardcoded enum, gates creation.
    await expect(runtime.spawn('ghost')).rejects.toThrow('unavailable agent');
  });

  it('governs a user agent through the settings map without deleting its file', () => {
    const reviewerFile = path.join(globalDirectory, 'reviewer.md');
    writeFileSync(reviewerFile, userSource('reviewer', 'REVIEWER PROMPT'));
    const runtime = setup([], true, 'megamind', { globalAgentsDirectory: globalDirectory });
    runtime.setConfig(MultiverseConfigSchema.parse({ enabled: true, defaultAgent: 'megamind', subagents: { reviewer: { enabled: false } } }));
    runtime.start();

    const names = rosterNames(runtime.turn().contribution);
    expect(names).toContain('researcher');
    expect(names).not.toContain('reviewer');
    expect(existsSync(reviewerFile)).toBe(true);
  });

  describe('preset cycling key event', () => {
    const cycle = (runtime: ReturnType<typeof setup>) => runtime.vimHandlers.get(PI_VIM_CYCLE_PRESET_KEY_EVENT_ID)?.();
    const configure = (runtime: ReturnType<typeof setup>, persona: 'default' | 'megamind' = 'megamind') =>
      runtime.setConfig(
        MultiverseConfigSchema.parse({
          enabled: true,
          defaultAgent: persona,
          presets: { fast: {}, smart: { megamind: { provider: 'two', modelId: 'big', reasoning: 'high' } } },
        }),
      );

    it.each(['megamind', 'default'] as const)('cycles forward and wraps with footer and toast feedback under %s', async persona => {
      const runtime = setup([], true, persona);
      configure(runtime, persona);
      await runtime.start('resume');
      for (const label of ['fast', 'smart', '[default]']) {
        await cycle(runtime);
        expect(runtime.notifications.at(-1)).toBe(`multiverse: preset -> ${label}`);
        expect(runtime.statuses.get('multiverse-preset')).toBe(label === '[default]' ? undefined : `🧠 ${label}`);
        expect(runtime.activation.parentAgentState.getActive()).toBe(persona);
      }
      expect(runtime.entries.map(entry => (entry.type === 'custom' ? entry.customType : ''))).toEqual(Array(3).fill('arsenal-multiverse-preset'));
      expect(runtime.host.calls).toEqual(['model:two/big', 'level:high']);
    });

    it('preserves the previous preset on failure and retries without skipping ahead', async () => {
      const runtime = setup();
      configure(runtime);
      await runtime.start('resume');
      await cycle(runtime);
      runtime.host.refuse = true;
      await cycle(runtime);
      await cycle(runtime);
      expect(runtime.entries).toHaveLength(1);
      expect(runtime.statuses.get('multiverse-preset')).toBe('🧠 fast');
      expect(runtime.host.calls).toEqual(['model:two/big', 'model:two/big']);
      expect(runtime.notifications.at(-1)).toContain('missing authorization or refused');
      runtime.host.refuse = false;
      await cycle(runtime);
      expect(runtime.entries).toHaveLength(2);
      expect(runtime.statuses.get('multiverse-preset')).toBe('🧠 smart');
    });

    it('notices empty presets without recording', async () => {
      const runtime = setup();
      await runtime.start('resume');
      await cycle(runtime);
      expect(runtime.entries).toEqual([]);
      expect(runtime.notifications.at(-1)).toBe('multiverse: no named presets configured.');
    });

    it('suppresses re-entrant events until the parent action completes', async () => {
      const runtime = setup();
      configure(runtime);
      await runtime.start('resume');
      await cycle(runtime);
      let release!: () => void;
      runtime.host.waitForModel = new Promise<void>(resolve => {
        release = resolve;
      });
      const pending = cycle(runtime);
      await cycle(runtime);
      expect(runtime.host.calls).toEqual(['model:two/big']);
      expect(runtime.entries).toHaveLength(1);
      release();
      await pending;
      expect(runtime.entries).toHaveLength(2);
      await cycle(runtime);
      expect(runtime.statuses.has('multiverse-preset')).toBe(false);
    });

    it.each(['child', 'disabled', 'non-TUI', 'no UI'] as const)('does nothing for %s sessions', async kind => {
      const runtime = setup(kind === 'child' ? [identity()] : []);
      configure(runtime);
      await runtime.start('resume');
      if (kind === 'disabled') runtime.setConfig(MultiverseConfigSchema.parse({ enabled: false }));
      if (kind === 'non-TUI') Object.assign(runtime.ctx, { mode: 'rpc' });
      if (kind === 'no UI') Object.assign(runtime.ctx, { hasUI: false });
      const before = runtime.entries.length;
      const notices = runtime.notifications.length;
      await cycle(runtime);
      expect(runtime.entries).toHaveLength(before);
      expect(runtime.host.calls).toEqual([]);
      expect(runtime.notifications).toHaveLength(notices);
    });

    it('clears preset status and ignores cycling when a later session starts disabled', async () => {
      const runtime = setup();
      configure(runtime);
      await runtime.start('resume');
      await cycle(runtime);
      expect(runtime.statuses.get('multiverse-preset')).toBe('🧠 fast');
      runtime.setConfig(MultiverseConfigSchema.parse({ enabled: false }));
      await runtime.start('resume');
      const notices = runtime.notifications.length;
      await cycle(runtime);
      expect(runtime.statuses.has('multiverse-preset')).toBe(false);
      expect(runtime.entries).toHaveLength(1);
      expect(runtime.host.calls).toEqual([]);
      expect(runtime.notifications).toHaveLength(notices);
    });

    it('normalizes a removed live selection to baseline before advancing', async () => {
      const runtime = setup();
      configure(runtime);
      await runtime.start('resume');
      await cycle(runtime);
      runtime.setConfig(MultiverseConfigSchema.parse({ enabled: true, presets: { replacement: {}, last: {} } }));
      await cycle(runtime);
      expect(runtime.statuses.get('multiverse-preset')).toBe('🧠 replacement');
      expect(runtime.notifications.at(-1)).toBe('multiverse: preset -> replacement');
      expect(runtime.entries).toHaveLength(2);
    });

    it.each(['modal', 'cycle'] as const)('excludes concurrent modal and cycle switches while %s is pending', async source => {
      const runtime = setup();
      configure(runtime);
      await runtime.start('resume');
      await cycle(runtime);
      let release!: () => void;
      runtime.host.waitForModel = new Promise<void>(resolve => {
        release = resolve;
      });
      runtime.setModalResult({ action: 'select-preset', selection: { kind: 'named', name: 'smart' } });
      const pending = source === 'modal' ? runtime.command()?.handler('', runtime.ctx) : cycle(runtime);
      await Promise.resolve();
      if (source === 'modal') await cycle(runtime);
      else await runtime.command()?.handler('', runtime.ctx);
      expect(runtime.host.calls).toEqual(['model:two/big']);
      expect(runtime.entries).toHaveLength(1);
      release();
      await pending;
      expect(runtime.entries).toHaveLength(2);
    });

    it('allows a new command context in the same session while cycling is in flight', async () => {
      const runtime = setup();
      configure(runtime);
      await runtime.start('resume');
      await cycle(runtime);
      let release!: () => void;
      runtime.host.waitForModel = new Promise<void>(resolve => {
        release = resolve;
      });
      const pending = cycle(runtime);
      const commandCtx = Object.create(runtime.ctx) as ExtensionContext;
      await runtime.command()?.handler('', commandCtx);
      release();
      await pending;
      expect(runtime.host.calls).toEqual(['model:two/big', 'level:high']);
      expect(runtime.statuses.get('multiverse-preset')).toBe('🧠 smart');
      expect(runtime.entries).toHaveLength(2);
    });

    it('discards an in-flight stale switch and uses the new session context', async () => {
      const runtime = setup();
      configure(runtime);
      await runtime.start('resume');
      await cycle(runtime);
      let release!: () => void;
      runtime.host.waitForModel = new Promise<void>(resolve => {
        release = resolve;
      });
      const pending = cycle(runtime);
      const notices: string[] = [];
      const statuses: (string | undefined)[] = [];
      const second = Object.create(runtime.ctx, {
        sessionManager: { value: { getEntries: () => [], getBranch: () => [], getSessionId: () => 'second' } },
        ui: {
          value: { notify: (message: string) => notices.push(message), setStatus: (_key: string, value: string | undefined) => statuses.push(value) },
        },
      }) as ExtensionContext;
      runtime.setConfig(MultiverseConfigSchema.parse({ enabled: true, presets: { secondOnly: {}, another: {} } }));
      await runtime.start('resume', second);
      release();
      await pending;
      expect(runtime.host.calls).not.toContain('level:high');
      expect(runtime.entries).toHaveLength(1);
      expect(notices).toEqual([]);
      expect(statuses).toEqual([undefined]);
      await cycle(runtime);
      expect(notices).toEqual(['multiverse: preset -> secondOnly']);
      expect(statuses.at(-1)).toBe('🧠 secondOnly');
    });
  });

  describe('preset system prompts and footer', () => {
    const prompt = (body = 'Body', enabled = 'true', section = 'orchestrator_role_hint') =>
      `---\nsection: ${section}\nenabled: ${enabled}\n---\n${body}`;
    const pdirs = () => ({ projectSystemPromptsDirectory: projectDirectory, globalSystemPromptsDirectory: globalDirectory });
    const withPresets = (runtime: ReturnType<typeof setup>, enabled = true) => {
      const settings = MultiverseConfigSchema.parse({ enabled, defaultAgent: 'megamind' });
      Object.assign(settings, { presets: { smart: {}, other: {}, default: {}, plain: {} }, defaultPreset: 'smart' });
      runtime.setConfig(settings);
    };
    const prefixed = (runtime: ReturnType<typeof setup>) =>
      runtime.notifications.filter(message => message.includes('system prompt') || message.includes('section'));
    const choose = async (runtime: ReturnType<typeof setup>, selection: unknown) => {
      runtime.setModalResult({ action: 'select-preset', selection });
      await runtime.command()?.handler('', runtime.ctx);
    };

    it('warns once about an invalid file at activation, not on later sessions, and ignores unconfigured names', async () => {
      writeFileSync(path.join(globalDirectory, 'smart.md'), 'broken');
      writeFileSync(path.join(globalDirectory, 'unconfigured.md'), 'broken');
      const runtime = setup([], true, 'megamind', pdirs());
      withPresets(runtime);
      await runtime.start();
      await runtime.start();
      const warnings = runtime.notifications.filter(message => message.includes('invalid preset system prompt'));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toStartWith('pi-arsenal: ');
      expect(warnings[0]).toContain('smart.md');
    });

    it('isolates an invalid file from valid ones', async () => {
      writeFileSync(path.join(globalDirectory, 'smart.md'), 'broken');
      writeFileSync(path.join(globalDirectory, 'other.md'), prompt('Other'));
      const runtime = setup([], true, 'megamind', pdirs());
      withPresets(runtime);
      await runtime.start();
      expect(prefixed(runtime)).toHaveLength(1);
      await choose(runtime, { kind: 'named', name: 'other' });
      expect(runtime.turn().sections.orchestrator_role_hint).toBe('Other');
    });

    it('isolates an unreadable file and lets it shadow global', async () => {
      if (process.getuid?.() === 0) return;
      writeFileSync(path.join(globalDirectory, 'smart.md'), prompt('Global'));
      writeFileSync(path.join(projectDirectory, 'smart.md'), prompt('Project'));
      writeFileSync(path.join(globalDirectory, 'other.md'), prompt('Other'));
      chmodSync(path.join(projectDirectory, 'smart.md'), 0o000);
      try {
        const runtime = setup([], true, 'megamind', pdirs());
        withPresets(runtime);
        await runtime.start();
        expect(runtime.turn().sections.orchestrator_role_hint).toBeUndefined();
        expect(prefixed(runtime)).toHaveLength(1);
        await choose(runtime, { kind: 'named', name: 'other' });
        expect(runtime.turn().sections.orchestrator_role_hint).toBe('Other');
      } finally {
        chmodSync(path.join(projectDirectory, 'smart.md'), 0o600);
      }
    });

    it('does not read an untrusted project directory but reads global', async () => {
      writeFileSync(path.join(projectDirectory, 'smart.md'), prompt('Project'));
      writeFileSync(path.join(globalDirectory, 'smart.md'), prompt('Global'));
      const runtime = setup([], true, 'megamind', { ...pdirs(), trusted: false });
      withPresets(runtime);
      await runtime.start();
      expect(runtime.turn().sections.orchestrator_role_hint).toBe('Global');
    });

    it('project shadows global when valid, disabled or invalid', async () => {
      writeFileSync(path.join(globalDirectory, 'smart.md'), prompt('Global'));
      for (const [source, expected, warnings] of [
        [prompt('Project'), 'Project', 0],
        [prompt('Project', 'false'), undefined, 0],
        ['broken', undefined, 1],
      ] as const) {
        writeFileSync(path.join(projectDirectory, 'smart.md'), source);
        const runtime = setup([], true, 'megamind', pdirs());
        withPresets(runtime);
        await runtime.start();
        expect(runtime.turn().sections.orchestrator_role_hint).toBe(expected);
        expect(prefixed(runtime)).toHaveLength(warnings);
      }
    });

    it('uses refreshed body only after a fresh activation', async () => {
      const file = path.join(globalDirectory, 'smart.md');
      writeFileSync(file, prompt('One'));
      const first = setup([], true, 'megamind', pdirs());
      withPresets(first);
      await first.start();
      writeFileSync(file, prompt('Two'));
      await first.start();
      expect(first.turn().sections.orchestrator_role_hint).toBe('One');
      const second = setup([], true, 'megamind', pdirs());
      withPresets(second);
      await second.start();
      expect(second.turn().sections.orchestrator_role_hint).toBe('Two');
    });

    it('adds the body only for Megamind with a named preset, across repeated turns and switches', async () => {
      writeFileSync(path.join(globalDirectory, 'smart.md'), prompt('Smart body'));
      writeFileSync(path.join(globalDirectory, 'default.md'), prompt('Default body'));
      const runtime = setup([], true, 'megamind', pdirs());
      withPresets(runtime);
      await runtime.start();
      const shared: Record<string, string> = {};
      for (let i = 0; i < 3; i++) {
        const { sections, contribution } = runtime.turn({}, shared);
        expect(sections.orchestrator_role_hint).toBe('Smart body');
        expect(contribution).toContain('<available_agents>');
      }
      await choose(runtime, { kind: 'named', name: 'default' });
      expect(runtime.turn({}, shared).sections.orchestrator_role_hint).toBe('Default body');
      await choose(runtime, { kind: 'named', name: 'plain' });
      expect(runtime.turn({}, shared).sections.orchestrator_role_hint).toBeUndefined();
      await choose(runtime, { kind: 'baseline' });
      expect(runtime.turn({}, shared).sections.orchestrator_role_hint).toBeUndefined();
      expect(prefixed(runtime)).toEqual([]);
    });

    it('omits the body for Default persona, disabled Multiverse and children', async () => {
      writeFileSync(path.join(globalDirectory, 'smart.md'), prompt());
      const baseline = setup([], true, 'megamind', pdirs());
      withPresets(baseline);
      await baseline.start();
      baseline.turn();
      const withoutFiles = setup([], true, 'megamind');
      withPresets(withoutFiles);
      await withoutFiles.start();
      expect(Object.keys(withoutFiles.turn().sections)).toEqual(['orchestrator_role']);
      expect(Object.keys(baseline.turn().sections).sort()).toEqual(['orchestrator_role', 'orchestrator_role_hint']);

      const persona = setup([], true, 'default', pdirs());
      withPresets(persona);
      await persona.start();
      persona.activation.parentAgentState.setActive('default');
      expect(persona.turn().sections.orchestrator_role_hint).toBeUndefined();
      const shared: Record<string, string> = {};
      baseline.turn({}, shared);
      await baseline.start();
      baseline.activation.parentAgentState.setActive('default');
      expect(baseline.turn({}, shared).sections.orchestrator_role_hint).toBeUndefined();

      const child = setup([identity()], true, 'megamind', pdirs());
      withPresets(child);
      await child.start();
      expect(child.turn().sections).toEqual({});

      const disabled = setup([], true, 'megamind', pdirs());
      withPresets(disabled);
      await disabled.start();
      withPresets(disabled, false);
      expect(disabled.turn().sections.orchestrator_role_hint).toBeUndefined();
    });

    it.each([
      'tools',
      'preamble',
      'orchestrator_role',
      'other_ext',
    ])('skips a protected target %s without modification and warns once', async section => {
      writeFileSync(path.join(globalDirectory, 'smart.md'), prompt('Preset', 'true', section));
      const runtime = setup([], true, 'megamind', pdirs());
      withPresets(runtime);
      await runtime.start();
      const shared: Record<string, string> = { tools: 'core', preamble: 'pre', other_ext: 'third party' };
      const original = { ...shared };
      const first = runtime.turn({}, shared);
      runtime.turn({}, shared);
      for (const [key, value] of Object.entries(original)) expect(first.sections[key]).toBe(value);
      if (section === 'orchestrator_role') expect(first.sections.orchestrator_role).toContain('<available_agents>');
      expect(Object.values(first.sections)).not.toContain('Preset');
      expect(prefixed(runtime)).toHaveLength(1);
      expect(prefixed(runtime)[0]).toContain('smart.md');
    });

    it('sends a delayed collision warning to the current session rather than the activating one', async () => {
      writeFileSync(path.join(globalDirectory, 'smart.md'), prompt('Preset', 'true', 'tools'));
      const runtime = setup([], true, 'megamind', pdirs());
      withPresets(runtime);
      await runtime.start();
      const second: string[] = [];
      const secondCtx = Object.create(runtime.ctx, {
        ui: { value: { notify: (message: string) => second.push(message), setStatus: () => {}, custom: () => Promise.resolve({ action: 'close' }) } },
      }) as ExtensionContext;
      await runtime.start('resume', secondCtx);
      const before = runtime.notifications.length;
      runtime.turn({ tools: 'core' });
      expect(runtime.notifications).toHaveLength(before);
      expect(second).toHaveLength(1);
      expect(second[0]).toStartWith('pi-arsenal: ');
      expect(second[0]).toContain('smart.md');
    });

    it('removes an owned preset from reused sections when a registered child starts, keeping foreign sections', async () => {
      writeFileSync(path.join(globalDirectory, 'smart.md'), prompt('Smart body'));
      const runtime = setup([], true, 'megamind', pdirs());
      withPresets(runtime);
      await runtime.start();
      const shared: Record<string, string> = { other_ext: 'third party' };
      runtime.turn({}, shared);
      expect(shared.orchestrator_role_hint).toBe('Smart body');
      runtime.entries.push(identity());
      await runtime.start();
      const { sections } = runtime.turn({}, shared);
      expect(sections.orchestrator_role_hint).toBeUndefined();
      expect(sections.orchestrator_role).toBeUndefined();
      expect(sections.other_ext).toBe('third party');
    });

    it('does not remove a foreign section that replaced the owned preset body', async () => {
      writeFileSync(path.join(globalDirectory, 'smart.md'), prompt('Smart body'));
      const runtime = setup([], true, 'megamind', pdirs());
      withPresets(runtime);
      await runtime.start();
      const shared: Record<string, string> = {};
      runtime.turn({}, shared);
      shared.orchestrator_role_hint = 'foreign';
      runtime.entries.push(identity());
      await runtime.start();
      expect(runtime.turn({}, shared).sections.orchestrator_role_hint).toBe('foreign');
    });

    describe('debug prompt preview', () => {
      const preview = async (runtime: ReturnType<typeof setup>, live?: Record<string, string>) => {
        const spy = spyOn(promptResolver, 'createPromptResolver');
        const ctx = live
          ? (Object.create(runtime.ctx, { getSystemPromptOptions: { value: () => ({ sections: live }) } }) as ExtensionContext)
          : runtime.ctx;
        try {
          runtime.setModalResult({ action: 'close' });
          await runtime.command()?.handler('', ctx);
          return (spy.mock.calls[0]?.[0] as { presetSection?: unknown } | undefined)?.presetSection;
        } finally {
          spy.mockRestore();
        }
      };

      const previewOptions = async (runtime: ReturnType<typeof setup>, live: Record<string, string>) => {
        const spy = spyOn(promptResolver, 'createPromptResolver');
        try {
          const ctx = Object.create(runtime.ctx, { getSystemPromptOptions: { value: () => ({ sections: live }) } }) as ExtensionContext;
          runtime.setModalResult({ action: 'close' });
          await runtime.command()?.handler('', ctx);
          return spy.mock.calls[0]?.[0] as { presetSection?: unknown; previousPresetSection?: unknown };
        } finally {
          spy.mockRestore();
        }
      };

      it("passes this session's applied section as previous even when the base sections lack it", async () => {
        writeFileSync(path.join(globalDirectory, 'smart.md'), prompt('Smart body'));
        const runtime = setup([], true, 'megamind', pdirs());
        withPresets(runtime);
        await runtime.start();
        runtime.turn({}, {});
        const options = await previewOptions(runtime, {});
        expect(options.previousPresetSection).toEqual({ section: 'orchestrator_role_hint', body: 'Smart body' });
        expect(options.presetSection).toEqual({ section: 'orchestrator_role_hint', body: 'Smart body' });
        const foreign = await previewOptions(runtime, { orchestrator_role_hint: 'Smart body' });
        expect(foreign.previousPresetSection).toBeUndefined();
        expect(foreign.presetSection).toBeUndefined();
      });

      it("does not treat a previous session's ownership as owning a later live prompt", async () => {
        writeFileSync(path.join(globalDirectory, 'smart.md'), prompt('Smart body'));
        const runtime = setup([], true, 'megamind', pdirs());
        withPresets(runtime);
        await runtime.start();
        runtime.turn({}, {});
        await runtime.start();
        const options = await previewOptions(runtime, { orchestrator_role_hint: 'Smart body' });
        expect(options.previousPresetSection).toBeUndefined();
        expect(options.presetSection).toBeUndefined();
      });

      it('passes the named preset for Megamind even from a Default parent, without warning', async () => {
        writeFileSync(path.join(globalDirectory, 'smart.md'), prompt('Smart body'));
        const runtime = setup([], true, 'megamind', pdirs());
        withPresets(runtime);
        await runtime.start();
        runtime.activation.parentAgentState.setActive('default');
        expect(await preview(runtime)).toEqual({ section: 'orchestrator_role_hint', body: 'Smart body' });
        await choose(runtime, { kind: 'baseline' });
        expect(await preview(runtime)).toBeUndefined();
      });

      it('omits protected, occupied and invalid targets silently but ignores a stale owned section', async () => {
        writeFileSync(path.join(globalDirectory, 'smart.md'), prompt('Smart body'));
        writeFileSync(path.join(globalDirectory, 'other.md'), prompt('Other', 'true', 'orchestrator_role'));
        writeFileSync(path.join(globalDirectory, 'plain.md'), 'broken');
        const runtime = setup([], true, 'megamind', pdirs());
        withPresets(runtime);
        await runtime.start();
        const notices = runtime.notifications.length;
        // Live turn applied the section; later switch leaves it stale in live options.
        const live = runtime.turn().sections;
        expect(await preview(runtime, live)).toEqual({ section: 'orchestrator_role_hint', body: 'Smart body' });
        expect(await preview(runtime, { orchestrator_role_hint: 'third party' })).toBeUndefined();
        await choose(runtime, { kind: 'named', name: 'other' });
        expect(await preview(runtime)).toBeUndefined();
        await choose(runtime, { kind: 'named', name: 'plain' });
        expect(await preview(runtime)).toBeUndefined();
        expect(runtime.notifications).toHaveLength(notices);
        expect(live.orchestrator_role_hint).toBe('Smart body');
      });
    });

    it('shows the named preset footer for either persona, with or without a file', async () => {
      writeFileSync(path.join(globalDirectory, 'other.md'), prompt());
      for (const persona of ['megamind', 'default'] as const) {
        const runtime = setup([], true, persona, pdirs());
        withPresets(runtime);
        await runtime.start();
        expect(runtime.statuses.get('multiverse-preset')).toBe('🧠 smart');
        runtime.activation.parentAgentState.setActive(persona === 'megamind' ? 'default' : 'megamind');
        expect(runtime.statuses.get('multiverse-preset')).toBe('🧠 smart');
      }
    });

    it('shows CLI and restored selections at start and sanitizes the name', async () => {
      const cli = setup([], true, 'megamind', { selector: 'other', ...pdirs() });
      withPresets(cli);
      await cli.start('startup');
      expect(cli.statuses.get('multiverse-preset')).toBe('🧠 other');

      const restored = setup(
        [
          {
            type: 'custom',
            id: 'r',
            parentId: null,
            timestamp: '',
            customType: 'arsenal-multiverse-preset',
            data: { version: 1, selection: { kind: 'named', name: 'other' } },
          } as SessionEntry,
        ],
        true,
        'default',
      );
      withPresets(restored);
      await restored.start('resume');
      expect(restored.statuses.get('multiverse-preset')).toBe('🧠 other');

      const odd = setup([], true, 'megamind');
      Object.assign(odd, {});
      odd.setConfig(
        Object.assign(MultiverseConfigSchema.parse({ enabled: true }), { presets: { 'a\nb\u001b[31m': {} }, defaultPreset: 'a\nb\u001b[31m' }),
      );
      await odd.start();
      expect(odd.statuses.get('multiverse-preset')).toBe('🧠 a b [31m');
    });

    it('replaces on confirmed switch, ignores cancellation and persona changes, and preserves other keys', async () => {
      const runtime = setup([], true, 'megamind', pdirs());
      withPresets(runtime);
      runtime.statuses.set('other-ext', 'keep');
      await runtime.start();
      runtime.setModalResult({ action: 'close' });
      await runtime.command()?.handler('', runtime.ctx);
      expect(runtime.statuses.get('multiverse-preset')).toBe('🧠 smart');
      await choose(runtime, { kind: 'named', name: 'other' });
      expect([...runtime.statuses.entries()].sort()).toEqual([
        ['multiverse-preset', '🧠 other'],
        ['other-ext', 'keep'],
      ]);
      runtime.setModalResult({ action: 'select', agent: 'default' });
      await runtime.command()?.handler('', runtime.ctx);
      expect(runtime.statuses.get('multiverse-preset')).toBe('🧠 other');
      await choose(runtime, { kind: 'baseline' });
      expect([...runtime.statuses.entries()]).toEqual([['other-ext', 'keep']]);
    });

    it('clears for a removed preset, children and disabled Multiverse', async () => {
      const entries = [
        {
          type: 'custom',
          id: 'r',
          parentId: null,
          timestamp: '',
          customType: 'arsenal-multiverse-preset',
          data: { version: 1, selection: { kind: 'named', name: 'gone' } },
        } as SessionEntry,
      ];
      const removed = setup(entries, true, 'megamind');
      withPresets(removed);
      removed.statuses.set('other-ext', 'keep');
      await removed.start('resume');
      expect(removed.statuses.has('multiverse-preset')).toBe(false);
      expect(removed.statuses.get('other-ext')).toBe('keep');

      const child = setup([identity()]);
      withPresets(child);
      child.statuses.set('multiverse-preset', 'stale');
      await child.start();
      expect(child.statuses.has('multiverse-preset')).toBe(false);

      const disabled = setup([], false);
      withPresets(disabled, false);
      disabled.statuses.set('multiverse-preset', 'stale');
      await disabled.start();
      expect(disabled.statuses.has('multiverse-preset')).toBe(false);
    });
  });
});
