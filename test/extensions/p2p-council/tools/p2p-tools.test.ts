import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dye } from '@0xkahi/cli-dye';
import { Container, visibleWidth } from '@earendil-works/pi-tui';
import { Value } from 'typebox/value';
import { HarnessCatalog } from '../../../../src/extensions/p2p-council/harness-catalog.util.ts';
import { P2pCouncilState, type P2pCouncilStateDeps } from '../../../../src/extensions/p2p-council/p2p-council-state.ts';
import { CouncilRegistry } from '../../../../src/extensions/p2p-council/registry.util.ts';
import { TerminalMux } from '../../../../src/extensions/p2p-council/terminal-mux.ts';
import { createP2pChatTool } from '../../../../src/extensions/p2p-council/tools/p2p-chat.tool.ts';
import {
  createLegacyP2pLsTool,
  createP2pLsTool,
  type P2pLsDetails,
  P2pLsResultComponent,
} from '../../../../src/extensions/p2p-council/tools/p2p-ls.tool.ts';
import { type P2pCouncilConfig, P2pCouncilConfigSchema } from '../../../../src/schemas/p2p-council.config.schema.ts';
import { PathUtil } from '../../../../src/utils/path.util.ts';

const defaultConfig = () => P2pCouncilConfigSchema.parse({});

function makeDeps(overrides: Partial<P2pCouncilStateDeps> & { name: string; registry: CouncilRegistry }): P2pCouncilStateDeps {
  return {
    identity: { name: overrides.name, cwd: `/tmp/${overrides.name}` },
    getModelId: () => 'gpt-5.6-sol',
    getContextSnapshot: () => ({ tokens: 1000, contextWindow: 10000 }),
    isIdle: () => true,
    deliverBatch: () => {},
    runRemotePrompt: () => {},
    notify: () => {},
    onChange: () => {},
    ...overrides,
  };
}

describe('p2p-council tools', () => {
  let dir: string;
  let registry: CouncilRegistry;
  const created: P2pCouncilState[] = [];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'p2p-tools-'));
    registry = new CouncilRegistry(PathUtil.findFile(dir));
  });

  afterEach(() => {
    for (const state of created) state.dispose();
    created.length = 0;
    rmSync(dir, { recursive: true, force: true });
  });

  function spawn(name: string, overrides: Partial<P2pCouncilStateDeps> = {}): P2pCouncilState {
    const state = new P2pCouncilState(makeDeps({ name, registry, ...overrides }));
    created.push(state);
    return state;
  }

  async function connectedPair(councilName: string, deliverBatch?: P2pCouncilStateDeps['deliverBatch']) {
    const host = spawn('host-a', deliverBatch ? { deliverBatch } : {});
    await host.createCouncil(councilName);
    const entry = registry.read(councilName);
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-a');
    await client.joinCouncil(entry);
    await Bun.sleep(20);
    return { host, client };
  }

  test('tools resolve state lazily across activation and disconnect', async () => {
    let state: P2pCouncilState | undefined;
    const tool = createP2pLsTool(() => state, defaultConfig);
    const chat = createP2pChatTool(() => state);
    const execute = () => tool.execute('id', {}, undefined, undefined, undefined as never);
    const send = () => chat.execute('id', { requests: [{ to: 'client-a', message: 'hi', wait: false }] }, undefined, undefined, undefined as never);
    const disconnected = await execute();
    expect(tool.exposure).toBe('hidden');
    expect(chat.exposure).toBe('hidden');
    expect(createP2pLsTool(() => state, defaultConfig, 'codemode').exposure).toBe('codemode');
    expect(createP2pChatTool(() => state, 'direct').exposure).toBe('direct');
    expect(tool.name).toBe('p2p_council__ls');
    expect(tool.namespace?.name).toBe('p2p_council');
    expect(disconnected.details.error).toBe('not_connected');
    expect(Value.Check(tool.outputSchema!, disconnected.structuredContent)).toBe(true);
    expect(disconnected.structuredContent).toEqual({ ok: false, error: 'not_connected' });
    expect((await send()).details).toMatchObject({ error: 'not_connected' });

    const { host } = await connectedPair('lazy-council');
    state = host;
    expect((await execute()).details).toMatchObject({ councilName: 'lazy-council' });

    expect((await send()).details).toMatchObject({ entries: [{ to: 'client-a', delivery: 'sent' }] });

    state.disconnect();
    expect((await execute()).details.error).toBe('not_connected');
  });

  test('p2p_chat sends an attributed batch that triggers a turn', async () => {
    const received = Promise.withResolvers<Parameters<P2pCouncilStateDeps['deliverBatch']>[0]>();
    const { client } = await connectedPair('send-council', received.resolve);
    const result = await createP2pChatTool(client).execute(
      'id',
      { requests: [{ to: 'host-a', message: 'do work', wait: false }] },
      undefined,
      undefined,
      undefined as never,
    );
    expect(result.details).toMatchObject({ entries: [{ delivery: 'sent' }] });
    expect(await received.promise).toEqual([{ from: 'client-a', content: 'do work' }]);
  });

  test('p2p_chat returns the remote reply when wait is true', async () => {
    const host = spawn('host-a', {
      runRemotePrompt: (from, prompt) => {
        setTimeout(() => host.resolveRemotePrompt(`reply to ${prompt} from ${from}`), 5);
      },
    });
    await host.createCouncil('reply-council');
    const entry = registry.read('reply-council');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-b');
    await client.joinCouncil(entry);

    const result = await createP2pChatTool(client).execute(
      'id',
      { requests: [{ to: 'host-a', message: 'ping', wait: true }] },
      undefined,
      undefined,
      undefined as never,
    );
    expect(result.details).toMatchObject({ entries: [{ to: 'host-a', reply: 'reply to ping from client-b' }] });
  });

  test('p2p tools provide short snippets and distinct routing guidelines', () => {
    const source = () => undefined;
    const ls = createP2pLsTool(source, defaultConfig);
    const chat = createP2pChatTool(source);
    expect(ls.promptSnippet).toBeUndefined();
    expect(ls.promptGuidelines?.length).toBeLessThanOrEqual(3);
    expect(chat.promptSnippet).toStartWith(chat.name);
    expect(chat.promptSnippet).not.toContain('\n');
    expect((chat.promptSnippet ?? '').length).toBeLessThanOrEqual(120);
    expect(chat.promptGuidelines?.length).toBeLessThanOrEqual(3);
    for (const term of ['members', 'variants', 'canKick']) {
      expect(ls.promptGuidelines?.join(' ')).toContain(term);
    }
    for (const term of ['wait: true', 'wait: false', 'idle Pi', 'any harness']) {
      expect(chat.description).toContain(term);
    }
    for (const term of ['distinct targets', 'polling']) {
      expect(chat.promptGuidelines?.join(' ')).toContain(term);
    }
  });

  test('p2p_chat renders a colored Gemini badge for external sends', async () => {
    const state = spawn('agent');
    const roster = spyOn(state, 'getRoster').mockReturnValue([
      { identity: { name: 'advisor', harness: 'gemini' }, status: undefined, connectionType: 'client', isSelf: false },
    ]);
    const send = spyOn(state, 'sendChat').mockReturnValue({ success: true, delivery: Promise.resolve({ success: true }) });
    const connected = spyOn(state, 'isConnected').mockReturnValue(true);
    const tool = createP2pChatTool(state);
    const params = { requests: [{ to: 'advisor', message: 'Review this', wait: false }] };
    const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
    dye.setEnabled(true);
    try {
      const result = await tool.execute('id', params, undefined, undefined, undefined as never);
      const row = tool.renderResult?.(result, { expanded: false, isPartial: false }, theme as never, undefined as never).render(80)[1] ?? '';
      expect(send).toHaveBeenCalledWith('advisor', 'Review this');
      expect(dye.strip(row)).toContain('advisor [gemini]');
      expect(row).toContain(HarnessCatalog.badge('gemini'));
    } finally {
      dye.setEnabled(undefined);
      connected.mockRestore();
      send.mockRestore();
      roster.mockRestore();
    }
  });

  test('p2p_ls defaults to Pi and reports when the caller has no role', async () => {
    const { client } = await connectedPair('ls-defaults');
    const tool = createP2pLsTool(client, defaultConfig);
    const result = await tool.execute('id', {}, undefined, undefined, undefined as never);
    expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
    expect(result.structuredContent).toMatchObject({
      ok: true,
      councilName: 'ls-defaults',
      selfRole: null,
      members: expect.arrayContaining([expect.objectContaining({ name: 'client-a', isSelf: true, variant: 'default', role: null, canKick: false })]),
    });
    const text = result.content[0]?.type === 'text' ? result.content[0].text : '';
    expect(text).toMatch(/ls-defaults.*\b2\b/);
    expect(text).toContain('Your Role: (none)');
    expect(text).toContain('Allowed Harnesses: pi\n');
    expect(text).toContain('allowed_pi_variants: default\n');
    expect(text).not.toContain('allowed_claude_variants');
    expect(text).not.toContain('allowed_gemini_variants');
    expect(text).toContain('client-a (you)');
    expect(text).toContain('variant: default');
    expect(result.details).toMatchObject({
      councilName: 'ls-defaults',
      selfRole: null,
      allowedHarnesses: ['pi'],
      allowedPiVariants: ['default'],
      allowedClaudeVariants: [],
      allowedGeminiVariants: [],
      allowedCodexVariants: [],
    });
    expect(text).not.toContain('allowed_codex_variants');
  });

  test('p2p_ls reports machine-readable status alongside the formatted status', async () => {
    const host = spawn('host-a');
    await host.createCouncil('ls-status');
    const since = Date.now() - 12_000;
    spyOn(host, 'getRoster').mockReturnValue([
      { identity: { name: 'host-a' }, status: { kind: 'idle', since }, connectionType: 'host', isSelf: true },
      { identity: { name: 'thinker' }, status: { kind: 'thinking', since }, connectionType: 'client', isSelf: false },
      { identity: { name: 'runner' }, status: { kind: 'tool', toolName: 'bash', since }, connectionType: 'client', isSelf: false },
      { identity: { name: 'unknown' }, status: undefined, connectionType: 'client', isSelf: false },
    ]);

    const tool = createP2pLsTool(host, defaultConfig);
    const result = await tool.execute('id', {}, undefined, undefined, undefined as never);
    expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
    expect(result.structuredContent).toMatchObject({
      members: [
        { name: 'host-a', status: expect.stringContaining('idle'), statusKind: 'idle', since },
        { name: 'thinker', status: expect.stringContaining('thinking'), statusKind: 'thinking', since },
        { name: 'runner', status: expect.stringContaining('tool:bash'), statusKind: 'tool', toolName: 'bash', since },
        { name: 'unknown', status: null, statusKind: null, since: null },
      ],
    });
    const { members } = result.structuredContent as { members: { toolName?: string }[] };
    expect(members.map(member => Object.hasOwn(member, 'toolName'))).toEqual([false, false, true, false]);
  });

  test('p2p_ls lists configured variants, member roles, and kick eligibility across lineage', async () => {
    const host = spawn('host-a', {
      terminalMux: {
        equalizePanes: async () => {},
        computeSplitTarget: new TerminalMux().computeSplitTarget,
        splitPane: async () => ({ paneId: '%1' }),
        sendText: async () => {},
        closePane: async () => {},
        isPaneAlive: async () => true,
      },
      claudeReadyTimeoutMs: 0,
      trustClaudeWorkspace: () => {},
      resolveClaudeDefaultModel: () => ({}),
      getConfig: () => config,
    });
    await host.createCouncil('ls-council', { memberRole: 'coordinator' });
    const entry = registry.read('ls-council');
    if (!entry) throw new Error('missing entry');
    const child = spawn('child');
    await child.joinCouncil(entry, { memberRole: 'builder', lineage: ['host-a'], variant: 'fast' });
    await spawn('visitor').joinCouncil(entry, { lineage: ['other-agent'] });

    const config: P2pCouncilConfig = {
      enabled: true,
      layout: 'inline',
      widget: { default_view: 'full' },
      councilLayout: { layout: 'default', float: { width: 0.7, height: 0.7, layout: 'vertical' } },
      externalHarnesses: [],
      variants: {
        pi: { fast: { provider: 'openai', modelId: 'private-model' } },
        claude: { careful: { effort: 'high' } },
        gemini: { quick: { effort: 'low' } },
        codex: { review: { model: 'gpt-test' } },
      },
    };
    const tool = createP2pLsTool(host, () => config);
    config.externalHarnesses = ['claude', 'gemini', 'codex']; // Read the current policy at execution, not at registration.
    const grandchild = await child.manageMembers(
      {
        action: 'add',
        members: [{ name: 'grandchild', harness: 'claude', role: 'reviewer', cwd: '/tmp/grandchild', variant: 'careful' }],
      },
      { detectedMux: { paneId: '%0', mux: 'tmux' } },
    );
    expect(grandchild.results).toMatchObject([{ name: 'grandchild', ok: true }]);
    const result = await tool.execute('id', {}, undefined, undefined, undefined as never);
    const text = result.content[0]?.type === 'text' ? result.content[0].text : '';
    expect(text).toContain('Your Role: coordinator');
    expect(text).toContain('Allowed Harnesses: pi, claude, gemini, codex');
    expect(text).toContain('allowed_codex_variants: default, review');
    expect(text).toContain('allowed_pi_variants: default, fast');
    expect(text).toContain('allowed_claude_variants: default, careful');
    expect(text).toContain('allowed_gemini_variants: default, quick');
    const lines = text.split('\n');
    for (const [name, fields] of [
      ['host-a (you)', ['role: coordinator', 'harness: pi', 'variant: default', 'cwd: /tmp/host-a', 'status: idle', 'can_kick: false']],
      ['child', ['role: builder', 'harness: pi', 'variant: fast', 'cwd: /tmp/child', 'status:', 'can_kick: true']],
      ['grandchild', ['role: reviewer', 'harness: claude', 'variant: careful', 'cwd: /tmp/grandchild', 'status:', 'can_kick: true']],
      ['visitor', ['harness: pi', 'variant: default', 'cwd: /tmp/visitor', 'status:', 'can_kick: false']],
    ] as const) {
      const heading = lines.findIndex(line => line.trim().replace(/^•\s*/, '') === name);
      expect(heading).toBeGreaterThanOrEqual(0);
      const block = lines.slice(heading + 1, heading + 1 + fields.length).map(line => line.trim());
      for (const field of fields) expect(block.some(line => line.startsWith(field))).toBe(true);
    }
    expect(text).not.toMatch(/model|context|connectionType|gpt-5\.6-sol|\[host\]|\[client\]|%/i);
    expect(result.details).toMatchObject({
      councilName: 'ls-council',
      selfRole: 'coordinator',
      allowedHarnesses: ['pi', 'claude', 'gemini', 'codex'],
      allowedPiVariants: ['default', 'fast'],
      allowedClaudeVariants: ['default', 'careful'],
      allowedGeminiVariants: ['default', 'quick'],
      allowedCodexVariants: ['default', 'review'],
    });
    expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
    expect(result.structuredContent).toMatchObject({
      ok: true,
      councilName: 'ls-council',
      selfRole: 'coordinator',
      allowedHarnesses: ['pi', 'claude', 'gemini', 'codex'],
      allowedPiVariants: ['default', 'fast'],
      allowedClaudeVariants: ['default', 'careful'],
      allowedGeminiVariants: ['default', 'quick'],
      allowedCodexVariants: ['default', 'review'],
      members: expect.arrayContaining([
        expect.objectContaining({
          name: 'grandchild',
          isSelf: false,
          role: 'reviewer',
          harness: 'claude',
          variant: 'careful',
          cwd: '/tmp/grandchild',
          status: expect.any(String),
          canKick: true,
        }),
        expect.objectContaining({ name: 'visitor', role: null, canKick: false }),
      ]),
    });
    const members = (result.details as P2pLsDetails).members;
    expect(members).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'host-a',
          isSelf: true,
          role: 'coordinator',
          harness: 'pi',
          canKick: false,
          status: expect.stringContaining('idle'),
        }),
        expect.objectContaining({ name: 'child', isSelf: false, role: 'builder', harness: 'pi', variant: 'fast', canKick: true }),
        expect.objectContaining({
          name: 'grandchild',
          isSelf: false,
          role: 'reviewer',
          harness: 'claude',
          variant: 'careful',
          cwd: '/tmp/grandchild',
          canKick: true,
        }),
        expect.objectContaining({ name: 'visitor', isSelf: false, harness: 'pi', canKick: false }),
      ]),
    );
    for (const member of members) {
      expect(member).not.toHaveProperty('connectionType');
      expect(member).not.toHaveProperty('model');
      expect(member).not.toHaveProperty('context');
    }

    config.externalHarnesses = [];
    const piOnly = await tool.execute('id', {}, undefined, undefined, undefined as never);
    expect(piOnly.details.allowedHarnesses).toEqual(['pi']);
    expect(piOnly.details.allowedClaudeVariants).toEqual([]);
    expect(piOnly.details.allowedGeminiVariants).toEqual([]);
    expect(piOnly.details.allowedCodexVariants).toEqual([]);
    expect(piOnly.structuredContent).toMatchObject({ allowedCodexVariants: [] });
    expect(piOnly.content[0]?.type === 'text' ? piOnly.content[0].text : '').not.toMatch(/allowed_(claude|gemini|codex)_variants/);
  });

  test('p2p_ls renders a compact member tree and reveals full output when expanded', () => {
    const theme = { fg: (_color: string, value: string) => value, bold: (value: string) => value };
    const tool = createLegacyP2pLsTool(() => undefined);
    expect(tool.name).toBe('p2p_ls');
    expect(tool.exposure).toBe('hidden');
    const call = tool.renderCall?.({}, theme as never, {} as never);
    expect(call).toBeInstanceOf(Container);
    expect(call?.render(120)).toEqual([]);
    const details: P2pLsDetails = {
      councilName: 'example',
      selfRole: 'lead',
      allowedHarnesses: ['pi', 'claude', 'gemini', 'codex'],
      allowedPiVariants: ['default', 'fast'],
      allowedClaudeVariants: ['default', 'careful'],
      allowedGeminiVariants: ['default', 'quick'],
      allowedCodexVariants: ['default', 'review'],
      members: [
        { name: 'agent', status: 'idle', isSelf: true, harness: 'pi', canKick: false, role: 'lead' },
        { name: 'peer', status: 'thinking', isSelf: false, harness: 'claude', variant: 'careful', canKick: true, role: 'reviewer' },
      ],
    };
    const output = 'Connected to council "example" (2 agents):\nYour Role: lead\n    cwd: /tmp/agent';
    const component = new P2pLsResultComponent(theme, details, output, false);
    const collapsed = component.render(120);
    const rows = collapsed.map(line => dye.strip(line));
    for (const [label, content] of [
      ['p2p_ls', /example/],
      ['[pi]:', /default.*fast/],
      ['[claude]:', /default.*careful/],
      ['[gemini]:', /default.*quick/],
      ['[codex]:', /default.*review/],
      ['agent', /\[pi\].*\(you\).*default.*idle/],
      ['peer', /\[claude\].*careful.*thinking/],
    ] as const) {
      expect(rows.find(line => line.includes(label))).toMatch(content);
    }
    expect(rows.join('\n')).not.toContain('/tmp/agent');
    const narrow = component.render(28);
    expect(narrow).toHaveLength(9);
    expect(narrow.every(line => visibleWidth(line) <= 28)).toBe(true);
    expect(dye.strip(narrow[8] ?? '')).not.toContain('thinking');

    const piOnly = new P2pLsResultComponent(theme, { ...details, allowedHarnesses: ['pi'] }, output, false).render(120);
    for (const harness of ['claude', 'gemini', 'codex']) {
      expect(piOnly.map(line => dye.strip(line)).find(line => line.includes(`[${harness}]:`))).toContain('none');
    }
    expect(piOnly.map(line => dye.strip(line)).find(line => line.includes('[pi]:'))).toMatch(/default.*fast/);

    const { allowedCodexVariants: _omitted, ...legacy } = details;
    const restored = tool.renderResult?.(
      { content: [{ type: 'text', text: output }], details: { ...legacy, allowedHarnesses: ['pi', 'claude', 'gemini'] } },
      { expanded: false, isPartial: false },
      theme as never,
      undefined as never,
    );
    const restoredRows = restored?.render(120).map(line => dye.strip(line)) ?? [];
    expect(restoredRows.find(line => line.includes('[codex]:'))).toContain('none');
    expect(restoredRows.find(line => line.includes('[gemini]:'))).toMatch(/default.*quick/);

    const expanded = new P2pLsResultComponent(theme, details, output, true).render(120);
    expect(expanded.slice(0, collapsed.length)).toEqual(collapsed);
    expect(
      expanded
        .slice(collapsed.length + 1)
        .map(line => line.slice(3))
        .join('\n'),
    ).toBe(output);
  });

  test('p2p_ls reuses lastComponent and resets state on update', () => {
    const theme = { fg: (_color: string, value: string) => value, bold: (value: string) => value };
    const tool = createP2pLsTool({ getState: () => undefined } as never, (() => ({})) as never);
    const render = (text: string, lastComponent?: unknown) =>
      tool.renderResult?.(
        { content: [{ type: 'text', text }], details: {} },
        { expanded: false, isPartial: false },
        theme as never,
        {
          lastComponent,
        } as never,
      );
    const first = render('first output');
    const second = render('second output', first);
    expect(second).toBe(first);
    const rows = second
      ?.render(80)
      .map(line => dye.strip(line))
      .join('\n');
    expect(rows).toContain('second output');
    expect(rows).not.toContain('first output');
  });
});
