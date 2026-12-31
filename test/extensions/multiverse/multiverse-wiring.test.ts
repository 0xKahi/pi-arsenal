import { describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type {
  BeforeAgentStartEvent,
  ExtensionAPI,
  ExtensionContext,
  ExtensionToolContext,
  SessionEntry,
  Skill,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { ConfigProvider } from '../../../src/config/config-loader.ts';
import { SUBAGENT_IDENTITY_CUSTOM_TYPE } from '../../../src/extensions/multiverse/agents/session-identity.ts';
import { PI_VIM_CYCLE_PRESET_KEY_EVENT_ID, PI_VIM_KEY_EVENT_ID } from '../../../src/extensions/multiverse/constants.ts';
import { registerMultiverse } from '../../../src/extensions/multiverse/multiverse.extension.ts';
import { PARENT_AGENT_CUSTOM_TYPE } from '../../../src/extensions/multiverse/orchestrator/parent-agent.ts';
import { SPAWN_MANIFEST_CUSTOM_TYPE, type SpawnManifest } from '../../../src/extensions/multiverse/tools/spawn/spawn-manifest.ts';
import { SpawnProgress } from '../../../src/extensions/multiverse/tools/spawn/spawn-progress.ts';
import { MultiverseConfigSchema } from '../../../src/schemas/multiverse.config.schema.ts';
import { childInteraction } from './interaction-fixture.ts';

const customEntry = (customType: string, data: unknown): SessionEntry =>
  ({ type: 'custom', id: `${customType}-1`, parentId: null, timestamp: '2026-01-01T00:00:00.000Z', customType, data }) as SessionEntry;

const childIdentityEntry = customEntry(SUBAGENT_IDENTITY_CUSTOM_TYPE, { version: 1, agent: 'fixer', parentSessionId: 'parent-1' });

const setup = (initialEntries: SessionEntry[] = [], persona: 'default' | 'megamind' = 'default', definitionsDirectory?: string) => {
  // The session JSONL as pi would hold it: appended custom entries land here.
  const entries: SessionEntry[] = [...initialEntries];
  const handlers = new Map<string, Array<(event: never, ctx: ExtensionContext) => unknown>>();
  const tools: Array<ToolDefinition<never, never>> = [];
  let activeTools: string[] = ['read', 'bash'];
  const renderers: string[] = [];
  const vimHandlers = new Map<string, () => unknown>();

  const pi = {
    on: (eventName: string, handler: (event: never, ctx: ExtensionContext) => unknown) => {
      handlers.set(eventName, [...(handlers.get(eventName) ?? []), handler]);
    },
    registerFlag: () => {},
    getFlag: () => undefined,
    registerTool: (tool: ToolDefinition<never, never>) => tools.push(tool),
    registerCommand: () => {},
    registerCustomEntryRenderer: (customType: string) => renderers.push(customType),
    appendEntry: (customType: string, data: unknown) => entries.push(customEntry(customType, data)),
    setActiveTools: (names: string[]) => (activeTools = names),
    getActiveTools: () => activeTools,
    getAllTools: () => ['read', 'grep', 'find', 'ls', 'bash', 'edit', 'write', 'spawn'].map(name => ({ name })),
    getCommands: () => [],
    events: { emit: () => {}, on: (name: string, handler: () => unknown) => vimHandlers.set(name, handler) },
  } as unknown as ExtensionAPI;

  const config: ConfigProvider = {
    getP2pCouncil: () => ({
      enabled: false,
      layout: 'inline',
      widget: { default_view: 'full' },
      councilLayout: { layout: 'default', float: { width: 0.7, height: 0.7, layout: 'vertical' } },
      externalHarnesses: [],
      variants: { pi: {}, claude: {}, gemini: {}, codex: {} },
    }),
    getTmuxPopup: () => ({ enabled: false, width: 50, height: 50, fileCommand: 'nvim' }),
    getMultiverse: () => MultiverseConfigSchema.parse({ enabled: true, defaultAgent: persona }),
  };

  const notifications: string[] = [];
  const ctx = {
    isIdle: () => true,
    isProjectTrusted: () => false,
    cwd: '/tmp/project',
    model: { provider: 'anthropic', id: 'model' },
    modelRegistry: {},
    sessionManager: { getEntries: () => entries, getBranch: () => entries, getSessionId: () => 'parent-1' },
    ui: { notify: (message: string) => notifications.push(message) },
  } as unknown as ExtensionToolContext;

  const skillPools: ReadonlyMap<string, Skill>[] = [];
  const activation = registerMultiverse(pi, {
    config,
    definitionsDirectory,
    // Point discovery at absent directories so a developer's real agents folder cannot reach this test.
    projectAgentsDirectory: '/tmp/pi-arsenal-absent-project-agents',
    globalAgentsDirectory: '/tmp/pi-arsenal-absent-global-agents',
    // Only manifest/activation wiring is under test; no child is really dispatched.
    spawnRun: async (_input, dependencies) => {
      skillPools.push(dependencies.parentSkills());
      return { interactions: [childInteraction({ body: 'child output' })], progress: new SpawnProgress([]), aborted: false };
    },
  });
  handlers.get('session_start')?.[0]?.({ type: 'session_start', reason: 'startup' } as never, ctx);

  const beforeAgentStart = (systemPromptOptions: Pick<BeforeAgentStartEvent['systemPromptOptions'], 'skills' | 'sections'>) =>
    handlers.get('before_agent_start')?.[0]?.({ type: 'before_agent_start', systemPrompt: '', systemPromptOptions } as never, ctx);
  return {
    handlers,
    vimHandlers,
    activation,
    entries,
    ctx,
    tools,
    renderers,
    notifications,
    beforeAgentStart,
    skillPools,
    activeTools: () => activeTools,
  };
};

describe('preset key event wiring', () => {
  it('registers a dedicated cycle event alongside the existing modal event', async () => {
    const runtime = setup();
    // Let the asynchronous fresh-session initialization finish recording its baseline.
    await Promise.resolve();
    expect(PI_VIM_CYCLE_PRESET_KEY_EVENT_ID).toBe('pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset');
    expect(runtime.vimHandlers.has(PI_VIM_KEY_EVENT_ID)).toBe(true);
    expect(runtime.vimHandlers.has(PI_VIM_CYCLE_PRESET_KEY_EVENT_ID)).toBe(true);
    const before = runtime.entries.length;
    await runtime.vimHandlers.get(PI_VIM_CYCLE_PRESET_KEY_EVENT_ID)?.();
    expect(runtime.entries).toHaveLength(before);
  });
});

describe('spawn manifest persistence', () => {
  it('writes exactly one recoverable manifest entry per dispatched batch', async () => {
    const runtime = setup([], 'megamind');
    const tool = runtime.tools[0] as unknown as {
      execute: (id: string, params: unknown, signal: undefined, onUpdate: undefined, ctx: ExtensionToolContext) => Promise<unknown>;
    };

    await tool.execute(
      'call-1',
      { context: 'shared', tasks: [{ action: 'create', agent: 'fixer', task: 'implement' }] },
      undefined,
      undefined,
      runtime.ctx,
    );

    const manifests = runtime.entries.flatMap(entry =>
      entry.type === 'custom' && entry.customType === SPAWN_MANIFEST_CUSTOM_TYPE ? [entry.data as SpawnManifest] : [],
    );
    expect(manifests).toHaveLength(1);
    expect(manifests[0]?.outcome).toBe('completed');
    expect(manifests[0]?.tasks[0]?.childSessionId).toBe('child-1');
    // The manifest indexes children by reference; response bodies stay in the child session.
    expect(JSON.stringify(manifests[0])).not.toContain('body');
    expect(runtime.entries.filter(entry => entry.type === 'custom' && entry.customType === 'arsenal-spawn-manifest')).toHaveLength(1);
    // Custom entries stay out of LLM context, and no renderer is registered for them.
    expect(runtime.renderers).toEqual([]);
  });
});

describe('parent skill capture', () => {
  it('makes skills from the latest parent turn available to spawn by name', async () => {
    const runtime = setup([], 'megamind');
    const tool = runtime.tools[0];
    if (!tool) throw new Error('spawn was not registered');
    const skill: Skill = {
      name: 'review',
      description: 'Review changes',
      filePath: '/skills/review/SKILL.md',
      baseDir: '/skills/review',
      sourceInfo: { path: '/skills/review/SKILL.md', source: 'test', scope: 'project', origin: 'top-level' },
      disableModelInvocation: false,
    };
    const input = { context: 'shared', tasks: [{ action: 'create', agent: 'fixer', task: 'implement', skills: [skill.name] }] };

    runtime.beforeAgentStart({ sections: {}, skills: [skill] });
    await tool.execute('call-1', input as never, undefined, undefined, runtime.ctx);
    expect(runtime.skillPools[0]?.size).toBe(1);
    expect(runtime.skillPools[0]?.get('review')).toBe(skill);

    runtime.beforeAgentStart({ sections: {}, skills: [] });
    await expect(tool.execute('call-2', input as never, undefined, undefined, runtime.ctx)).rejects.toThrow('unknown skill "review"');
    expect(runtime.skillPools).toHaveLength(1);
  });

  it('does not read the skill pool on child turns', () => {
    const runtime = setup([childIdentityEntry], 'megamind');
    let reads = 0;
    runtime.beforeAgentStart({
      sections: {},
      get skills() {
        reads++;
        return [];
      },
    });

    expect(runtime.activation.roleState.get().kind).toBe('child');
    expect(reads).toBe(0);
  });
});

describe('unknown-tool warnings', () => {
  for (const extraTools of [['codemode', 'bogus'], ['codemode']]) {
    it(`treats codemode as known when the parent lacks it (${extraTools.join(', ')})`, () => {
      const directory = mkdtempSync(path.join(tmpdir(), 'arsenal-wiring-'));
      try {
        writeFileSync(
          path.join(directory, 'custom.md'),
          `---\nname: custom\ntools: ${JSON.stringify(['read', ...extraTools])}\nskills: []\nmetadata: ["Custom test agent"]\n---\nYou are a custom agent.\n`,
        );
        const runtime = setup([], 'default', directory);
        if (extraTools.includes('bogus')) {
          expect(runtime.notifications).toHaveLength(1);
          expect(runtime.notifications[0]).toContain('unknown tools: bogus.');
          expect(runtime.notifications[0]).not.toContain('codemode');
        } else {
          expect(runtime.notifications).toEqual([]);
        }
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    });
  }
});

describe('parent agent restoration', () => {
  it('restores a saved preference without appending another entry', () => {
    const selection = customEntry(PARENT_AGENT_CUSTOM_TYPE, { version: 1, agent: 'megamind' });
    const runtime = setup([selection]);
    expect(runtime.activation.parentAgentState.getActive()).toBe('megamind');
    expect(runtime.activeTools()).toContain('spawn');
    expect(runtime.entries).toEqual([selection]);
  });

  it('ignores parent-agent entries that exist inside a child session', () => {
    const runtime = setup([childIdentityEntry, customEntry(PARENT_AGENT_CUSTOM_TYPE, { version: 1, agent: 'megamind' })]);

    expect(runtime.activation.roleState.get().kind).toBe('child');
    expect(runtime.activation.parentAgentState.getActive()).toBe('default');
    expect(runtime.activeTools()).not.toContain('spawn');
  });
});

describe('session boundary cleanup', () => {
  it.each([
    ['session_shutdown', { type: 'session_shutdown', reason: 'new' }],
    ['session_tree', { type: 'session_tree' }],
    ['session_start', { type: 'session_start', reason: 'resume' }],
  ])('stops live spawn row timers on %s and never resurrects them', async (eventName, event) => {
    const runtime = setup([], 'megamind');
    const tool = runtime.tools[0];
    if (!tool?.renderResult) throw new Error('spawn renderer missing');
    let repaints = 0;
    const progress = new SpawnProgress([{ label: 'a', agent: 'fixer', action: 'create' }]);
    progress.start(0);
    const details = { version: 1, kind: 'spawn', interactions: [], progress: progress.snapshot() };
    const context = { args: undefined, invalidate: () => (repaints += 1), lastComponent: undefined as unknown };
    const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
    const render = () =>
      tool.renderResult?.({ content: [], details } as never, { expanded: false, isPartial: true } as never, theme as never, context as never);
    const component = render();
    await Bun.sleep(200);
    expect(repaints).toBeGreaterThan(0);

    for (const handler of runtime.handlers.get(eventName) ?? []) await handler(event as never, runtime.ctx);
    const stopped = repaints;
    // A stale host invalidation or late update must not restart the timer.
    (component as unknown as { invalidate(): void }).invalidate();
    context.lastComponent = component;
    render();
    await Bun.sleep(250);
    expect(repaints).toBe(stopped);
  });
});
