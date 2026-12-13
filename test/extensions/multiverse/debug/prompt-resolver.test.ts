import { describe, expect, it, mock } from 'bun:test';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Api, Model } from '@earendil-works/pi-ai';
import {
  createAgentSession,
  type DefaultResourceLoader,
  SessionManager,
} from '@earendil-works/pi-coding-agent';
import { loadSubagentDefinition, type SubagentDefinition } from '../../../../src/extensions/multiverse/agents/subagent-definition.ts';
import { SubagentIdentityHandler } from '../../../../src/extensions/multiverse/agents/session-identity.ts';
import { SUBAGENT_PROMPTS_DIRECTORY } from '../../../../src/extensions/multiverse/agents/subagent-paths.ts';
import {
  createPromptResolver,
  MEGAMIND_DEBUG_LABEL,
  resolveMegamindPrompt,
  resolveSubagentPrompt,
  type SubagentPromptOptions,
} from '../../../../src/extensions/multiverse/debug/prompt-resolver.ts';

const definition: SubagentDefinition = {
  name: 'test', tools: ['read'], skills: [], metadata: ['Test'], filePath: '/test.md',
  prompt: 'Test\n<pi-arsenal insert="pi-tools" />\n<pi-arsenal insert="pi-docs" />',
};
const megamind = { activeAgent: 'default' as const, hostSystemPrompt: 'Host', megamindSection: 'Manager' };

describe('resolveMegamindPrompt', () => {
  it('returns the live Megamind prompt verbatim', () => {
    const liveParentPrompt = 'Live\n<orchestrator_role>Existing</orchestrator_role>';
    expect(resolveMegamindPrompt({ ...megamind, activeAgent: 'megamind', liveParentPrompt })).toBe(liveParentPrompt);
  });
  it('appends the role to the live prompt while Default is active', () => {
    expect(resolveMegamindPrompt({ ...megamind, liveParentPrompt: 'Default live' }))
      .toBe('Default live\n\n<orchestrator_role>\nManager\n</orchestrator_role>');
  });
  it('adds the role after switching to Megamind before the next turn', () => {
    expect(resolveMegamindPrompt({ ...megamind, activeAgent: 'megamind', liveParentPrompt: 'Default live' }))
      .toBe('Default live\n\n<orchestrator_role>\nManager\n</orchestrator_role>');
  });
  it('avoids duplicate role wrappers', () => {
    const hostSystemPrompt = 'Host\n<orchestrator_role>Existing</orchestrator_role>';
    expect(resolveMegamindPrompt({ ...megamind, hostSystemPrompt })).toBe(hostSystemPrompt);
  });
  it('builds Megamind before turn one and handles empty bases cleanly', () => {
    expect(resolveMegamindPrompt({ ...megamind, activeAgent: 'megamind', liveParentPrompt: '' })).toStartWith('Host\n\n');
    expect(resolveMegamindPrompt({ ...megamind, hostSystemPrompt: '', liveParentPrompt: 'Fallback' })).toStartWith('Fallback\n\n');
    expect(resolveMegamindPrompt({ ...megamind, hostSystemPrompt: '' })).toBe('<orchestrator_role>\nManager\n</orchestrator_role>');
  });
});

describe('resolveMegamindPrompt preset section', () => {
  const presetSection = { section: 'orchestrator_role_hint', body: 'Hint' };
  const hint = '<orchestrator_role_hint>\nHint\n</orchestrator_role_hint>';
  const role = '<orchestrator_role>\nManager\n</orchestrator_role>';
  it('appends the preset after a newly built role', () => {
    expect(resolveMegamindPrompt({ ...megamind, presetSection })).toBe(`Host\n\n${role}\n\n${hint}`);
  });
  it('appends the preset after an existing role, preserving other text', () => {
    const liveParentPrompt = 'Live\n<orchestrator_role>Existing</orchestrator_role>\nThird party';
    expect(resolveMegamindPrompt({ ...megamind, liveParentPrompt, presetSection })).toBe(`${liveParentPrompt}\n\n${hint}`);
  });
  it('does not duplicate or overwrite an occupied section', () => {
    const liveParentPrompt = 'Live\n<orchestrator_role_hint>Other</orchestrator_role_hint>';
    expect(resolveMegamindPrompt({ ...megamind, liveParentPrompt, presetSection })).toBe(`${liveParentPrompt}\n\n${role}`);
    const withHint = `Live\n\n${role}\n\n${hint}`;
    expect(resolveMegamindPrompt({ ...megamind, liveParentPrompt: withHint, presetSection: { ...presetSection, body: 'New' } })).toBe(withHint);
  });
  it('ignores inline tag mentions but respects standalone foreign blocks', () => {
    const inline = 'Use <orchestrator_role_hint> tags sparingly.';
    expect(resolveMegamindPrompt({ ...megamind, liveParentPrompt: inline, presetSection })).toBe(`${inline}\n\n${role}\n\n${hint}`);
    const multi = 'Live\n\n<orchestrator_role_hint>\nForeign\nlines\n</orchestrator_role_hint>\n\nTail';
    expect(resolveMegamindPrompt({ ...megamind, liveParentPrompt: multi, presetSection })).toBe(`${multi}\n\n${role}`);
  });
  it('removes only the exact standalone previous owned block', () => {
    const live = `Live\n\n${role}\n\n${hint}`;
    expect(resolveMegamindPrompt({ ...megamind, liveParentPrompt: live, previousPresetSection: presetSection })).toBe(`Live\n\n${role}`);
    expect(
      resolveMegamindPrompt({
        ...megamind,
        liveParentPrompt: live,
        previousPresetSection: presetSection,
        presetSection: { section: 'orchestrator_role_hint', body: 'New' },
      }),
    ).toBe(`Live\n\n${role}\n\n<orchestrator_role_hint>\nNew\n</orchestrator_role_hint>`);
    const inline = `Live ${hint} tail\n\n${role}`;
    expect(resolveMegamindPrompt({ ...megamind, liveParentPrompt: inline, previousPresetSection: presetSection })).toBe(inline);
  });
  it('leaves child prompts unaffected by preset options', async () => {
    const resolver = createPromptResolver({
      ...megamind,
      presetSection,
      definitions: [definition],
      cwd: '/work',
      createResourceLoader: () => ({ reload: async () => {} }) as never,
      createSession: (async () => {
        throw new Error('child path reached');
      }) as never,
    });
    await expect(resolver('test')).rejects.toThrow('child path reached');
  });
});

function fakeRuntime({ fail = false, fullPrompt = `${definition.prompt}\n<cwd>/work</cwd>`, hasRunner = true } = {}) {
  let bound = false;
  const reload = mock(async () => {});
  const dispose = mock(() => {});
  const prompt = mock(async () => {});
  const bindExtensions = mock(async () => {
    if (fail) throw new Error('bind failed');
    bound = true;
  });
  const session = {
    systemPrompt: fullPrompt, bindExtensions, dispose, prompt,
    extensionRunner: hasRunner ? {
      createCommandContext: () => {
        expect(bound).toBe(true);
        return {
          getSystemPromptOptions: () => ({ selectedTools: ['read'], toolSnippets: { read: 'Read a file' } }),
        };
      },
    } : undefined,
  };
  const createResourceLoader = mock((_options: ConstructorParameters<typeof DefaultResourceLoader>[0]) => {
    return { reload } as unknown as DefaultResourceLoader;
  });
  const createSession = mock(async (options: Parameters<typeof createAgentSession>[0]) => {
    expect(options?.sessionManager).toBeInstanceOf(SessionManager);
    expect(options?.sessionManager?.isPersisted()).toBe(false);
    expect(options?.sessionManager?.getSessionFile()).toBeUndefined();
    expect(options?.sessionManager?.getCwd()).toBe('/work');
    expect(reload).toHaveBeenCalledTimes(1);
    return { session } as unknown as Awaited<ReturnType<typeof createAgentSession>>;
  });
  const options: SubagentPromptOptions = { definition, cwd: '/work', agentDir: '/agent', createResourceLoader, createSession };
  return { options, createResourceLoader, createSession, reload, bindExtensions, dispose, prompt };
}

describe('resolveSubagentPrompt', () => {
  it('hydrates in memory, reads command-context tool options after binding and preserves the SDK suffix without prompting', async () => {
    const fake = fakeRuntime();
    const result = await resolveSubagentPrompt(fake.options);
    expect(result).toContain('<tools>\n- read: Read a file\n</tools>');
    expect(result).toContain('<docs>');
    expect(result).not.toContain('<pi-arsenal');
    expect(result).toEndWith('\n<cwd>/work</cwd>');
    expect(fake.bindExtensions).toHaveBeenCalledWith({ mode: 'print' });
    expect(fake.dispose).toHaveBeenCalledTimes(1);
    expect(fake.prompt).not.toHaveBeenCalled();
    expect(fake.createResourceLoader.mock.calls[0]?.[0]).toMatchObject({ cwd: '/work', agentDir: '/agent', noContextFiles: true });
    expect(fake.createSession.mock.calls[0]?.[0]?.tools).toEqual(['read']);
  });
  it.each([undefined, 'parent-session'])('marks the ephemeral session as a child before creation (parent=%s)', async parentSessionId => {
    const fake = fakeRuntime();
    await resolveSubagentPrompt({ ...fake.options, parentSessionId });
    const sessionManager = fake.createSession.mock.calls[0]?.[0]?.sessionManager;
    expect(SubagentIdentityHandler.parse(sessionManager!.getEntries())).toMatchObject({
      kind: 'child', identity: { agent: definition.name, parentSessionId: parentSessionId ?? 'debug-prompt-resolver' },
    });
  });
  it('disposes even when extension binding fails and never prompts', async () => {
    const fake = fakeRuntime({ fail: true });
    await expect(resolveSubagentPrompt(fake.options)).rejects.toThrow('bind failed');
    expect(fake.dispose).toHaveBeenCalledTimes(1);
    expect(fake.prompt).not.toHaveBeenCalled();
  });
  it('renders the whole SDK prompt when the original body is not its prefix', async () => {
    const fake = fakeRuntime({ fullPrompt: 'SDK\n<pi-arsenal insert="pi-tools" />' });
    expect(await resolveSubagentPrompt(fake.options)).toContain('SDK\n<tools>\n- read: Read a file');
    expect(fake.dispose).toHaveBeenCalledTimes(1);
  });
  it('uses an empty rendering context if the extension runner is unavailable', async () => {
    const fake = fakeRuntime({ hasRunner: false });
    const result = await resolveSubagentPrompt(fake.options);
    expect(result).not.toContain('<tools>');
    expect(result).toContain('<docs>');
    expect(result).not.toContain('<pi-arsenal');
  });
  it('hydrates the bundled explorer with the real SDK and writes no disk session', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'prompt-resolver-'));
    try {
      // The SDK contributes a codemode section for direct tools in "only" mode.
      await writeFile(path.join(root, 'settings.json'), JSON.stringify({ codemode: { mode: 'only' } }));
      const parsed = loadSubagentDefinition(path.join(SUBAGENT_PROMPTS_DIRECTORY, 'explorer.md'));
      if (parsed.status !== 'success') throw new Error(parsed.error);
      const result = await resolveSubagentPrompt({
        definition: parsed.data, cwd: root, agentDir: root,
        model: {
          id: 'debug-only', name: 'Debug only', provider: 'anthropic', api: 'anthropic-messages',
          baseUrl: 'https://example.invalid', reasoning: false, input: ['text'],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200000, maxTokens: 4096,
        } as Model<Api>,
      });
      expect(result).toContain('<tools>');
      expect(result).toContain('</tools>');
      expect(result).toContain('<docs>');
      expect(result).toContain('<rules>');
      expect(result).toContain('<cwd>');
      expect(result).toContain('<model>');
      expect(result).toContain('<codemode>');
      expect(result).toContain(root);
      expect(result).not.toContain('<pi-arsenal');
      const files = await readdir(root, { recursive: true });
      expect(files.filter(file => file.endsWith('.jsonl') || file === 'sessions' || file.startsWith(`sessions${path.sep}`))).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

it('resolves each subagent model and thinking level instead of inheriting the parent selection', async () => {
  const fake = fakeRuntime();
  const parent = { id: 'parent' } as Model<Api>;
  const child = { id: 'child' } as Model<Api>;
  const resolveModelForAgent = mock(async () => ({ model: child, thinkingLevel: 'high' as const }));
  const resolve = createPromptResolver({
    ...fake.options, ...megamind, definitions: [definition], model: parent, thinkingLevel: 'low', resolveModelForAgent,
  });
  await resolve(MEGAMIND_DEBUG_LABEL);
  expect(resolveModelForAgent).not.toHaveBeenCalled();
  await resolve('test');
  expect(resolveModelForAgent).toHaveBeenCalledWith('test');
  expect(fake.createSession.mock.calls[0]?.[0]).toMatchObject({ model: child, thinkingLevel: 'high' });
});

it('falls back to the parent model and thinking level when agent resolution omits them', async () => {
  const fake = fakeRuntime();
  const model = { id: 'parent' } as Model<Api>;
  const resolve = createPromptResolver({
    ...fake.options, ...megamind, definitions: [definition], model, thinkingLevel: 'low',
    resolveModelForAgent: async () => ({}),
  });
  await resolve('test');
  expect(fake.createSession.mock.calls[0]?.[0]).toMatchObject({ model, thinkingLevel: 'low' });
});

it('adapts debug labels and subagent names to an asynchronous resolver', async () => {
  const fake = fakeRuntime();
  const resolve = createPromptResolver({ ...fake.options, ...megamind, definitions: [definition] });
  expect(await resolve(MEGAMIND_DEBUG_LABEL)).toContain('<orchestrator_role>');
  expect(await resolve('test')).toContain('<tools>');
  await expect(resolve('missing')).rejects.toThrow('Unknown subagent: missing');
});
