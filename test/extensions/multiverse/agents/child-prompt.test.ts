import { describe, expect, it } from 'bun:test';
import { tmpdir } from 'node:os';
import type { ExtensionAPI, ExtensionContext, SessionEntry } from '@earendil-works/pi-coding-agent';
import type { ConfigProvider } from '../../../../src/config/config-loader.ts';
import { SUBAGENT_IDENTITY_CUSTOM_TYPE, SubagentIdentityHandler } from '../../../../src/extensions/multiverse/agents/session-identity.ts';
import { registerMultiverse } from '../../../../src/extensions/multiverse/multiverse.extension.ts';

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
  getMultiverse: () => ({
    enabled: true,
    defaultAgent: 'default',
    maxConcurrency: 5,
    subagents: { explorer: { enabled: true }, fixer: { enabled: true }, visualizer: { enabled: true } },
  }),
};

const childEntry = (): SessionEntry => ({
  type: 'custom',
  id: 'marker',
  parentId: null,
  timestamp: '2026-01-01T00:00:00.000Z',
  customType: SUBAGENT_IDENTITY_CUSTOM_TYPE,
  data: SubagentIdentityHandler.create('explorer', 'parent'),
});

describe('child prompt policy', () => {
  const setup = (entries: SessionEntry[]) => {
    const handlers = new Map<string, Array<(event: unknown, ctx: ExtensionContext) => unknown>>();
    const activeToolSelections: string[][] = [];
    const pi = {
      on: (eventName: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) => {
        const eventHandlers = handlers.get(eventName) ?? [];
        eventHandlers.push(handler);
        handlers.set(eventName, eventHandlers);
      },
      registerFlag: () => {},
      getFlag: () => undefined,
      registerTool: () => {},
      registerCommand: () => {},
      getActiveTools: () => [],
      appendEntry: () => {},
      getAllTools: () => ['read', 'grep', 'find', 'ls', 'bash', 'edit', 'write', 'spawn'].map(name => ({ name })),
      setActiveTools: (names: string[]) => activeToolSelections.push(names),
      events: { emit: () => {}, on: () => {} },
    } as unknown as ExtensionAPI;
    const notifications: string[] = [];
    const ctx = {
      sessionManager: { getEntries: () => entries },
      cwd: tmpdir(),
      isProjectTrusted: () => true,
      ui: { notify: (message: string) => notifications.push(message) },
    } as unknown as ExtensionContext;
    registerMultiverse(pi, { config });
    const start = async (reason: 'startup' | 'reload') => {
      for (const handler of [...(handlers.get('session_start') ?? [])]) await handler({ type: 'session_start', reason }, ctx);
    };
    return { handlers, ctx, notifications, activeToolSelections, start };
  };

  it('fully replaces host, appended, command-line, and parent persona prompt content', async () => {
    const { handlers, ctx, notifications, activeToolSelections, start } = setup([childEntry()]);
    await start('startup');

    const event = {
      systemPrompt: 'HOST\nPROJECT APPEND\nCLI APPEND\nMEGAMIND',
      systemPromptOptions: { customPrompt: '', appendSystemPrompt: 'CLI APPEND', contextFiles: [{ path: 'AGENTS.md', content: 'PROJECT APPEND' }], sections: { orchestrator_role: 'MEGAMIND' } as Record<string, string> },
    };
    const result = handlers.get('before_agent_start')?.[0]?.(event as never, ctx) as { systemPrompt?: string } | undefined;

    expect(notifications).toEqual([]);
    expect(activeToolSelections).toEqual([['read', 'grep', 'find', 'ls', 'bash']]);
    expect(activeToolSelections[0]).not.toContain('spawn');
    expect(result).toBeUndefined();
    expect(event.systemPromptOptions.customPrompt).toStartWith('You are Explorer');
    expect(event.systemPromptOptions.customPrompt).not.toContain('<pi-arsenal');
    expect(event.systemPromptOptions.appendSystemPrompt).toBe('');
    expect(event.systemPromptOptions.contextFiles).toEqual([]);
    expect(event.systemPromptOptions.sections.orchestrator_role).toBeUndefined();

    handlers.get('before_agent_start')?.[0]?.({ systemPrompt: 'HOST AGAIN', systemPromptOptions: { sections: {} } } as never, ctx);
    expect(activeToolSelections).toEqual([['read', 'grep', 'find', 'ls', 'bash']]);
  });

  it('does not replace the prompt for an ordinary parent session', async () => {
    const { handlers, ctx, activeToolSelections, start } = setup([]);
    await start('startup');

    const event = { systemPrompt: 'HOST', systemPromptOptions: { sections: { orchestrator_role: 'STALE' } as Record<string, string> } };
    const result = handlers.get('before_agent_start')?.[0]?.(event as never, ctx);

    expect(result).toBeUndefined();
    // A Default parent owns no Megamind section and must clear any stale contribution.
    expect(event.systemPromptOptions.sections.orchestrator_role).toBeUndefined();
    // A Default parent keeps its own tools and never receives the spawn tool.
    expect(activeToolSelections.every(selection => !selection.includes('spawn'))).toBe(true);
    expect(handlers.has('tool_call')).toBe(false);
  });
});
