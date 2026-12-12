import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DefaultResourceLoader, type Skill } from '@earendil-works/pi-coding-agent';
import type { SubagentDefinition } from '../../../../src/extensions/multiverse/agents/subagent-definition.ts';
import { ChildRuntime } from '../../../../src/extensions/multiverse/runtime/child-runtime.ts';
import { ChildSessionRepository } from '../../../../src/extensions/multiverse/runtime/child-session-repository.ts';
import { type FakeModelServer, startFakeModelServer } from './fake-model-server.ts';

const definition: SubagentDefinition = {
  name: 'explorer',
  tools: ['read'],
  skills: [],
  metadata: ['Lane: integration'],
  prompt: 'You are the explorer child.',
  filePath: '/tmp/explorer.md',
};

describe('ChildRuntime against a real AgentSession', () => {
  let server: FakeModelServer;
  let root: string;
  let cwd: string;

  beforeAll(async () => {
    server = await startFakeModelServer();
    root = mkdtempSync(path.join(tmpdir(), 'arsenal-children-'));
    cwd = mkdtempSync(path.join(tmpdir(), 'arsenal-cwd-'));
  });

  afterAll(async () => {
    await server.close();
    rmSync(root, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
    rmSync(server.agentDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    server.requests.length = 0;
  });

  const runtime = () => new ChildRuntime({ agentDir: server.agentDir });
  const repository = () => new ChildSessionRepository({ root });

  it('creates a child, runs one interaction, and persists it after disposal', async () => {
    server.script({ text: 'explored the repository' });
    const handle = repository().create(cwd, 'parent-a', 'explorer');

    const outcome = await runtime().run({
      cwd,
      definition,
      grantedSkills: [],
      sessionManager: handle.sessionManager,
      model: server.model,
      thinkingLevel: 'off',
      prompt: 'look around',
      checkpoint: null,
    });

    expect(outcome.status).toBe('success');
    expect(outcome.text).toBe('explored the repository');
    expect(outcome.checkpointAfter).not.toBeNull();

    // The child prompt fully replaces the host system prompt.
    const request = server.requests.at(-1);
    expect(request?.system).toContain('You are the explorer child.');

    // Only the definition's tools reach the model.
    expect(request?.toolNames).toEqual(['read']);

    // Reopening from disk after the runtime is gone must recover the transcript.
    const reopened = repository().open(cwd, 'parent-a', handle.sessionId);
    expect(reopened.sessionManager.getEntry(outcome.checkpointAfter as string)).toBeDefined();
  });

  it('lists a parent-only grant in the child system prompt', async () => {
    server.script({ text: 'used the granted skill' });
    const handle = repository().create(cwd, 'parent-only-skill', 'explorer');
    const filePath = path.join(root, 'parent-only.md');
    const granted: Skill = {
      name: 'parent-only',
      description: 'A skill loaded only by the parent',
      filePath,
      baseDir: root,
      sourceInfo: { path: filePath, source: 'parent-extension', scope: 'temporary', origin: 'top-level' },
      disableModelInvocation: false,
    };
    writeFileSync(filePath, `---\nname: ${granted.name}\ndescription: ${granted.description}\n---\nParent-only instructions.`);

    const outcome = await runtime().run({
      cwd,
      definition,
      grantedSkills: [granted],
      sessionManager: handle.sessionManager,
      model: server.model,
      thinkingLevel: 'off',
      prompt: 'use the granted skill',
    });

    expect(outcome.status).toBe('success');
    const skillsSection = server.requests.at(-1)?.system.match(/<available_skills>([\s\S]*?)<\/available_skills>/)?.[1];
    expect(skillsSection).toContain('<name>parent-only</name>');
    expect(skillsSection).toContain(`<location>${filePath}</location>`);
  });

  it('continues a child from its checkpoint in a later runtime', async () => {
    server.script({ text: 'first answer' }, { text: 'second answer' });
    const handle = repository().create(cwd, 'parent-b', 'explorer');

    const first = await runtime().run({
      cwd,
      definition,
      grantedSkills: [],
      sessionManager: handle.sessionManager,
      model: server.model,
      thinkingLevel: 'off',
      prompt: 'first',
      checkpoint: null,
    });

    const reopened = repository().open(cwd, 'parent-b', handle.sessionId);
    const second = await runtime().run({
      cwd,
      definition,
      grantedSkills: [],
      sessionManager: reopened.sessionManager,
      model: server.model,
      thinkingLevel: 'off',
      prompt: 'second',
      checkpoint: first.checkpointAfter,
    });

    expect(second.status).toBe('success');
    expect(second.text).toBe('second answer');
    // Continuation carries prior context: the earlier turn is replayed upstream.
    const replayed = JSON.stringify(server.requests.at(-1)?.messages);
    expect(replayed).toContain('first');
    expect(replayed).toContain('first answer');
  });

  it('keeps branches from one checkpoint independent', async () => {
    server.script({ text: 'root answer' }, { text: 'branch A answer' }, { text: 'branch B answer' });
    const handle = repository().create(cwd, 'parent-c', 'explorer');

    const base = await runtime().run({
      cwd,
      definition,
      grantedSkills: [],
      sessionManager: handle.sessionManager,
      model: server.model,
      thinkingLevel: 'off',
      prompt: 'root question',
      checkpoint: null,
    });

    const branchA = await runtime().run({
      cwd,
      definition,
      grantedSkills: [],
      sessionManager: repository().open(cwd, 'parent-c', handle.sessionId).sessionManager,
      model: server.model,
      thinkingLevel: 'off',
      prompt: 'branch A question',
      checkpoint: base.checkpointAfter,
    });

    const branchB = await runtime().run({
      cwd,
      definition,
      grantedSkills: [],
      sessionManager: repository().open(cwd, 'parent-c', handle.sessionId).sessionManager,
      model: server.model,
      thinkingLevel: 'off',
      prompt: 'branch B question',
      // Same starting point as branch A: the two must not see each other.
      checkpoint: base.checkpointAfter,
    });

    expect(branchA.checkpointAfter).not.toBe(branchB.checkpointAfter);
    const contextB = JSON.stringify(server.requests.at(-1)?.messages);
    expect(contextB).toContain('root question');
    expect(contextB).not.toContain('branch A question');
  });

  it('delivers command-like prompts literally and reports live context usage', async () => {
    const agentDir = server.agentDir;
    const skillFile = path.join(agentDir, 'skills', 'literal-skill', 'SKILL.md');
    const extensionFile = path.join(agentDir, 'extensions', 'literal-command.ts');
    const marker = path.join(cwd, 'command-ran.txt');
    const target = path.join(cwd, 'literal.txt');
    mkdirSync(path.dirname(skillFile), { recursive: true });
    mkdirSync(path.dirname(extensionFile), { recursive: true });
    writeFileSync(skillFile, '---\nname: literal-skill\ndescription: A real skill\n---\nSKILL-BODY-EXPANDED');
    writeFileSync(
      extensionFile,
      `import { writeFileSync } from 'node:fs';
export default function (pi) {
  pi.registerCommand('literal-cmd', { description: 'marker', handler: async () => { writeFileSync(${JSON.stringify(marker)}, 'ran'); } });
  pi.on('input', async (event) => (event.source === 'interactive' ? { action: 'handled' } : { action: 'continue' }));
}
`,
    );
    writeFileSync(target, 'SECRET-FILE-BODY');
    const usages: Array<{ contextTokens?: number | null; contextWindow?: number }> = [];
    try {
      for (const text of ['/skill:literal-skill do it', `/literal-cmd @${target} {{name}}`]) {
        server.script({ text: 'ok' });
        const handle = repository().create(cwd, 'parent-literal', 'explorer');
        const outcome = await runtime().run({
          cwd,
          definition: { ...definition, skills: ['literal-skill'] },
          grantedSkills: [],
          sessionManager: handle.sessionManager,
          model: server.model,
          thinkingLevel: 'off',
          prompt: text,
          checkpoint: null,
          onContextUsage: usage => usages.push(usage),
        });

        expect(outcome.status).toBe('success');
        const users = server.requests.at(-1)?.messages.filter(message => message.role === 'user') ?? [];
        const sent = JSON.stringify(users);
        // The exact literal text is what the model sees; nothing was expanded or consumed.
        expect(sent).toContain(JSON.stringify(text).slice(1, -1));
        expect(sent).not.toContain('SKILL-BODY-EXPANDED');
        expect(sent).not.toContain('SECRET-FILE-BODY');
        expect(outcome.telemetry.contextWindow).toBeGreaterThan(0);
      }
      expect(existsSync(marker)).toBe(false);
      // A fresh child never reports a fabricated 0% before its first response.
      expect(usages.length).toBeGreaterThan(0);
      expect(usages.every(usage => usage.contextTokens !== 0)).toBe(true);
      expect(usages[0]?.contextTokens).toBeNull();
    } finally {
      rmSync(path.join(agentDir, 'skills'), { recursive: true, force: true });
      rmSync(path.join(agentDir, 'extensions'), { recursive: true, force: true });
      rmSync(marker, { force: true });
    }
  });

  it('shows a resumed child starting occupancy and unknown occupancy right after compaction', async () => {
    const handle = repository().create(cwd, 'parent-resume', 'explorer');
    const user = handle.sessionManager.appendMessage({ role: 'user', content: 'earlier', timestamp: Date.now() });
    handle.sessionManager.appendMessage({
      role: 'assistant',
      content: [{ type: 'text', text: 'earlier answer' }],
      api: 'openai-completions',
      provider: server.model.provider,
      model: server.model.id,
      usage: {
        input: 5000,
        output: 100,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 5100,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: 'stop',
      timestamp: Date.now(),
    });

    const first: Array<number | null | undefined> = [];
    server.script({ text: 'continued' });
    await runtime().run({
      cwd,
      definition,
      grantedSkills: [],
      sessionManager: handle.sessionManager,
      model: server.model,
      thinkingLevel: 'off',
      prompt: 'continue',
      onContextUsage: usage => first.push(usage.contextTokens),
    });
    expect(first[0]).toBeGreaterThanOrEqual(5100);

    // A compaction with no later assistant usage leaves occupancy unknown, not stale.
    handle.sessionManager.appendCompaction('summary', user, 5100);
    const afterCompaction: Array<number | null | undefined> = [];
    server.script({ text: 'after compaction' });
    const outcome = await runtime().run({
      cwd,
      definition,
      grantedSkills: [],
      sessionManager: handle.sessionManager,
      model: server.model,
      thinkingLevel: 'off',
      prompt: 'after compaction',
      onContextUsage: usage => afterCompaction.push(usage.contextTokens),
    });
    expect(outcome.status).toBe('success');
    expect(afterCompaction[0]).toBeNull();
    expect(afterCompaction.at(-1)).toBeGreaterThan(0);
  });

  it('does not discover themes, prompt templates or context files, unlike an unrestricted loader', async () => {
    const agentDir = server.agentDir;
    const themeSource = path.join(
      path.dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent'))),
      'modes',
      'interactive',
      'theme',
      'dark.json',
    );
    const themeJson = JSON.parse(readFileSync(themeSource, 'utf8')) as { name: string };
    mkdirSync(path.join(agentDir, 'themes'), { recursive: true });
    mkdirSync(path.join(agentDir, 'prompts'), { recursive: true });
    writeFileSync(path.join(agentDir, 'themes', 'fixture.json'), JSON.stringify({ ...themeJson, name: 'fixture-theme' }));
    writeFileSync(path.join(agentDir, 'prompts', 'fixture-template.md'), '---\ndescription: fixture\n---\nTemplate body');
    writeFileSync(path.join(cwd, 'AGENTS.md'), 'CONTEXT-FILE-MARKER');
    const loaders: DefaultResourceLoader[] = [];
    try {
      const control = new DefaultResourceLoader({ cwd, agentDir });
      await control.reload();
      // The fixtures are discoverable, so an empty child result is meaningful.
      expect(control.getThemes().themes.map(theme => theme.name)).toContain('fixture-theme');
      expect(control.getPrompts().prompts.map(prompt => prompt.name)).toContain('fixture-template');
      expect(control.getAgentsFiles().agentsFiles.length).toBeGreaterThan(0);

      server.script({ text: 'ok' });
      const handle = repository().create(cwd, 'parent-discovery', 'explorer');
      const childRuntime = new ChildRuntime({
        agentDir,
        createResourceLoader: options => {
          const loader = new DefaultResourceLoader(options);
          loaders.push(loader);
          return loader;
        },
      });
      const outcome = await childRuntime.run({
        cwd,
        definition,
        grantedSkills: [],
        sessionManager: handle.sessionManager,
        model: server.model,
        thinkingLevel: 'off',
        prompt: 'hello',
        checkpoint: null,
      });
      expect(outcome.status).toBe('success');
      expect(loaders[0]?.getThemes().themes).toEqual([]);
      expect(loaders[0]?.getPrompts().prompts).toEqual([]);
      expect(loaders[0]?.getAgentsFiles().agentsFiles).toEqual([]);
    } finally {
      rmSync(path.join(agentDir, 'themes'), { recursive: true, force: true });
      rmSync(path.join(agentDir, 'prompts'), { recursive: true, force: true });
      rmSync(path.join(cwd, 'AGENTS.md'), { force: true });
    }
  });

  it('keeps extension tools and declared skills while skipping themes, templates and context files', async () => {
    const agentDir = server.agentDir;
    const extensionFile = path.join(agentDir, 'extensions', 'ping.ts');
    const skillFile = path.join(agentDir, 'skills', 'declared-skill', 'SKILL.md');
    mkdirSync(path.dirname(extensionFile), { recursive: true });
    mkdirSync(path.dirname(skillFile), { recursive: true });
    writeFileSync(
      extensionFile,
      `export default function (pi) {
  pi.registerTool({
    name: 'ping',
    label: 'Ping',
    description: 'Ping tool',
    parameters: { type: 'object', properties: {} },
    async execute() { return { content: [{ type: 'text', text: 'PONG-FROM-EXTENSION' }], details: {} }; },
  });
}
`,
    );
    writeFileSync(skillFile, '---\nname: declared-skill\ndescription: A declared skill\n---\nBody.');
    writeFileSync(path.join(cwd, 'AGENTS.md'), 'CONTEXT-FILE-MARKER');
    try {
      server.script({ toolCalls: [{ name: 'ping', arguments: {} }] }, { text: 'pinged' });
      const handle = repository().create(cwd, 'parent-ext', 'explorer');
      const outcome = await runtime().run({
        cwd,
        definition: { ...definition, tools: ['read', 'ping'], skills: ['declared-skill'] },
        grantedSkills: [],
        sessionManager: handle.sessionManager,
        model: server.model,
        thinkingLevel: 'off',
        prompt: 'ping',
        checkpoint: null,
      });

      expect(outcome.status).toBe('success');
      const first = server.requests.at(-2);
      expect(first?.toolNames).toContain('ping');
      expect(first?.system).toContain('<name>declared-skill</name>');
      expect(first?.system).not.toContain('CONTEXT-FILE-MARKER');
      expect(JSON.stringify(server.requests.at(-1)?.messages)).toContain('PONG-FROM-EXTENSION');
    } finally {
      rmSync(path.join(agentDir, 'extensions'), { recursive: true, force: true });
      rmSync(path.join(agentDir, 'skills'), { recursive: true, force: true });
      rmSync(path.join(cwd, 'AGENTS.md'), { force: true });
    }
  });

  it('counts every finished response of an automatic retry and replies from the last one', async () => {
    const settings = path.join(server.agentDir, 'settings.json');
    writeFileSync(settings, JSON.stringify({ retry: { enabled: true, maxRetries: 2, baseDelayMs: 10 } }));
    try {
      server.script({ errorStatus: 500 }, { text: 'recovered after retry' });
      const handle = repository().create(cwd, 'parent-retry', 'explorer');
      const outcome = await runtime().run({
        cwd,
        definition,
        grantedSkills: [],
        sessionManager: handle.sessionManager,
        model: server.model,
        thinkingLevel: 'off',
        prompt: 'retry me',
        checkpoint: null,
      });

      expect(outcome.status).toBe('success');
      expect(outcome.text).toBe('recovered after retry');
      expect(outcome.telemetry.requests).toBeGreaterThanOrEqual(2);
    } finally {
      rmSync(settings, { force: true });
    }
  });

  it('executes a declared tool inside the child and feeds the result back', async () => {
    const target = path.join(cwd, 'note.txt');
    writeFileSync(target, 'file contents from disk');
    server.script({ toolCalls: [{ name: 'read', arguments: { path: target } }] }, { text: 'I read the note.' });

    const handle = repository().create(cwd, 'parent-d', 'explorer');
    const outcome = await runtime().run({
      cwd,
      definition,
      grantedSkills: [],
      sessionManager: handle.sessionManager,
      model: server.model,
      thinkingLevel: 'off',
      prompt: 'read the note',
      checkpoint: null,
    });

    expect(outcome.status).toBe('success');
    expect(outcome.text).toBe('I read the note.');
    // The real tool ran: its output came back to the model on the follow-up request.
    expect(JSON.stringify(server.requests.at(-1)?.messages)).toContain('file contents from disk');
  });

  it('declares codemode only when the child definition includes it', async () => {
    for (const tools of [['read', 'codemode'], ['read']]) {
      server.script({ text: 'tool declaration checked' });
      const handle = repository().create(cwd, 'parent-codemode-declaration', 'explorer');
      const outcome = await runtime().run({
        cwd,
        definition: { ...definition, tools },
        grantedSkills: [],
        sessionManager: handle.sessionManager,
        model: server.model,
        thinkingLevel: 'off',
        prompt: 'check available tools',
        checkpoint: null,
      });

      expect(outcome.status).toBe('success');
      expect(server.requests.at(-1)?.toolNames.includes('codemode')).toBe(tools.includes('codemode'));
    }
  });

  it('executes read through codemode in a read-only child', async () => {
    const target = path.join(cwd, 'codemode-note.txt');
    writeFileSync(target, 'contents read through codemode');
    server.script(
      { toolCalls: [{ name: 'codemode', arguments: { code: `return await tools.read({ path: ${JSON.stringify(target)} });` } }] },
      { text: 'codemode read finished' },
    );
    const handle = repository().create(cwd, 'parent-codemode-read', 'explorer');
    const outcome = await runtime().run({
      cwd,
      definition: { ...definition, tools: ['read', 'codemode'] },
      grantedSkills: [],
      sessionManager: handle.sessionManager,
      model: server.model,
      thinkingLevel: 'off',
      prompt: 'read with codemode',
      checkpoint: null,
    });

    expect(outcome.status).toBe('success');
    const messages = JSON.stringify(server.requests.at(-1)?.messages);
    expect(messages).toContain('Script completed');
    expect(messages).toContain('contents read through codemode');
  });

  for (const tool of ['edit', 'spawn']) {
    it(`cannot call ${tool} through codemode in a read-only child`, async () => {
      server.script(
        { toolCalls: [{ name: 'codemode', arguments: { code: `return await tools.${tool}({});` } }] },
        { text: 'blocked undeclared tool' },
      );
      const handle = repository().create(cwd, `parent-codemode-${tool}`, 'explorer');
      const outcome = await runtime().run({
        cwd,
        definition: { ...definition, tools: ['read', 'codemode'] },
        grantedSkills: [],
        sessionManager: handle.sessionManager,
        model: server.model,
        thinkingLevel: 'off',
        prompt: `try ${tool} with codemode`,
        checkpoint: null,
      });

      expect(outcome.status).toBe('success');
      const messages = JSON.stringify(server.requests.at(-1)?.messages);
      expect(messages).toContain('Script failed');
      expect(messages).toContain(`tools.${tool} does not exist. Available: read.`);
      expect(messages).toContain('No tool calls were made.');
    });
  }

  it('reports abort as a terminal state and preserves work up to the interruption', async () => {
    server.script({ text: 'never delivered', delayMs: 2_000 });
    const handle = repository().create(cwd, 'parent-e', 'explorer');
    const controller = new AbortController();

    const running = runtime().run({
      cwd,
      definition,
      grantedSkills: [],
      sessionManager: handle.sessionManager,
      model: server.model,
      thinkingLevel: 'off',
      prompt: 'take your time',
      checkpoint: null,
      signal: controller.signal,
    });
    await Bun.sleep(150);
    controller.abort();

    const outcome = await running;
    expect(outcome.status).toBe('aborted');
    // An aborted interaction still reports a checkpoint so it can be continued.
    expect(outcome.checkpointAfter).not.toBeUndefined();
  });
});
