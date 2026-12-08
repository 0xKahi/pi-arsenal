import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dye } from '@0xkahi/cli-dye';
import { Container, visibleWidth } from '@earendil-works/pi-tui';
import { P2pCouncilState, type P2pCouncilStateDeps } from '../../../../src/extensions/p2p-council/p2p-council-state.ts';
import { CouncilRegistry } from '../../../../src/extensions/p2p-council/registry.util.ts';
import { TerminalMux } from '../../../../src/extensions/p2p-council/terminal-mux.ts';
import { createP2pChatTool } from '../../../../src/extensions/p2p-council/tools/p2p-chat.tool.ts';
import { createP2pLsTool, type P2pLsDetails, P2pLsResultComponent } from '../../../../src/extensions/p2p-council/tools/p2p-ls.tool.ts';
import type { P2pCouncilConfig } from '../../../../src/schemas/p2p-council.config.schema.ts';
import { PathUtil } from '../../../../src/utils/path.util.ts';

function makeDeps(overrides: Partial<P2pCouncilStateDeps> & { name: string; registry: CouncilRegistry }): P2pCouncilStateDeps {
  return {
    identity: { name: overrides.name, description: undefined, cwd: `/tmp/${overrides.name}` },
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

  test('tools registered before activation resolve their state lazily at call time', async () => {
    let state: P2pCouncilState | undefined;
    const chat = createP2pChatTool(() => state);
    const ls = createP2pLsTool(() => state);
    const params = { requests: [{ to: 'client-a', message: 'hi', wait: false }] };

    const beforeActivation = await chat.execute('id', params, undefined, undefined, undefined as never);
    expect(beforeActivation.details).toMatchObject({ error: 'not_connected' });
    expect((await ls.execute('id', {}, undefined, undefined, undefined as never)).details.error).toBe('not_connected');

    const { host } = await connectedPair('lazy-council');
    state = host;
    const afterActivation = await chat.execute('id', params, undefined, undefined, undefined as never);
    expect(afterActivation.details).toMatchObject({ entries: [{ to: 'client-a', delivery: 'sent' }] });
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
    expect(result.content).toEqual([{ type: 'text', text: 'Reply from "host-a":\nreply to ping from client-b' }]);
  });

  test('p2p tools provide short snippets and distinct routing guidelines', () => {
    const source = () => undefined;
    const ls = createP2pLsTool(source);
    const chat = createP2pChatTool(source);
    for (const tool of [ls, chat]) {
      expect(tool.promptSnippet).toStartWith(tool.name);
      expect(tool.promptSnippet).not.toContain('\n');
      expect((tool.promptSnippet ?? '').length).toBeLessThanOrEqual(120);
      expect(tool.promptGuidelines?.length).toBeLessThanOrEqual(3);
    }
    expect(ls.promptSnippet).toMatch(/members.*variants.*can_kick/);
    expect(ls.promptGuidelines?.join(' ')).toMatch(/council members.*variants.*can_kick/);
    expect(chat.promptGuidelines?.join(' ')).toMatch(/distinct targets.*wait=false.*wait=true.*idle Pi peer.*external harnesses.*claude, gemini.*wait=false/);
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
      expect(row).toContain('\x1b[38;2;103;185;244m[');
    } finally {
      dye.setEnabled(undefined);
      connected.mockRestore();
      send.mockRestore();
      roster.mockRestore();
    }
  });

  test('p2p_ls defaults to Pi and reports when the caller has no role', async () => {
    const { client } = await connectedPair('ls-defaults');
    const result = await createP2pLsTool(client).execute('id', {}, undefined, undefined, undefined as never);
    const text = result.content[0]?.type === 'text' ? result.content[0].text : '';
    expect(text).toContain('Connected to council "ls-defaults" (2 agents)');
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
    });
  });

  test('p2p_ls lists configured variants, member roles, and kick eligibility across lineage', async () => {
    const host = spawn('host-a', {
      terminalMux: {
        computeSplitTarget: new TerminalMux().computeSplitTarget,
        splitPane: async () => ({ paneId: '%1' }),
        sendText: async () => {},
        closePane: async () => {},
        isPaneAlive: async () => true,
      },
      claudeReadyTimeoutMs: 0,
      trustClaudeWorkspace: () => {},
      resolveClaudeDefaultModel: () => ({}),
    });
    await host.createCouncil('ls-council', { memberRole: 'coordinator' });
    const entry = registry.read('ls-council');
    if (!entry) throw new Error('missing entry');
    await spawn('child').joinCouncil(entry, { memberRole: 'builder', lineage: ['host-a'], variant: 'fast' });
    const grandchild = await host.spawnExternalClaudeMember({
      name: 'grandchild',
      caller: 'child',
      callerPaneId: '%0',
      mux: 'tmux',
      role: 'reviewer',
      cwd: '/tmp/grandchild',
      variant: 'careful',
    });
    expect(grandchild.success).toBe(true);
    await spawn('visitor').joinCouncil(entry, { lineage: ['other-agent'] });

    const config: P2pCouncilConfig = {
      enabled: true,
      layout: 'inline',
      externalHarnesses: [],
      variants: {
        pi: { fast: { provider: 'openai', modelId: 'private-model' } },
        claude: { careful: { effort: 'high' } },
        gemini: { quick: { effort: 'low' } },
      },
    };
    const tool = createP2pLsTool(host, () => config);
    config.externalHarnesses = ['claude', 'gemini']; // Read the current policy at execution, not at registration.
    const result = await tool.execute('id', {}, undefined, undefined, undefined as never);
    const text = result.content[0]?.type === 'text' ? result.content[0].text : '';
    expect(text).toContain('Your Role: coordinator');
    expect(text).toContain('Allowed Harnesses: pi, claude, gemini');
    expect(text).toContain('allowed_pi_variants: default, fast');
    expect(text).toContain('allowed_claude_variants: default, careful');
    expect(text).toContain('allowed_gemini_variants: default, quick');
    expect(text).toMatch(
      /host-a \(you\)\n    role: coordinator\n    harness: pi\n    variant: default\n    cwd: \/tmp\/host-a\n    status: idle [^\n]+\n    can_kick: false/,
    );
    expect(text).toMatch(/child\n    role: builder\n    harness: pi\n    variant: fast\n    cwd: \/tmp\/child\n    status: [^\n]+\n    can_kick: true/);
    expect(text).toMatch(
      /grandchild\n    role: reviewer\n    harness: claude\n    variant: careful\n    cwd: \/tmp\/grandchild\n    status: [^\n]+\n    can_kick: true/,
    );
    expect(text).toMatch(/visitor\n    harness: pi\n    variant: default\n    cwd: \/tmp\/visitor\n    status: [^\n]+\n    can_kick: false/);
    expect(text).not.toMatch(/model|context|connectionType|gpt-5\.6-sol|\[host\]|\[client\]|%/i);
    expect(result.details).toMatchObject({
      councilName: 'ls-council',
      selfRole: 'coordinator',
      allowedHarnesses: ['pi', 'claude', 'gemini'],
      allowedPiVariants: ['default', 'fast'],
      allowedClaudeVariants: ['default', 'careful'],
      allowedGeminiVariants: ['default', 'quick'],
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
    expect(piOnly.content[0]?.type === 'text' ? piOnly.content[0].text : '').not.toMatch(/allowed_(claude|gemini)_variants/);
  });

  test('p2p_ls renders a compact member tree and reveals full output when expanded', () => {
    const theme = { fg: (_color: string, value: string) => value, bold: (value: string) => value };
    const tool = createP2pLsTool(() => undefined);
    const call = tool.renderCall?.({}, theme as never, {} as never);
    expect(call).toBeInstanceOf(Container);
    expect(call?.render(120)).toEqual([]);
    const details: P2pLsDetails = {
      councilName: 'example',
      selfRole: 'lead',
      allowedHarnesses: ['pi', 'claude', 'gemini'],
      allowedPiVariants: ['default', 'fast'],
      allowedClaudeVariants: ['default', 'careful'],
      allowedGeminiVariants: ['default', 'quick'],
      members: [
        { name: 'agent', status: 'idle', isSelf: true, harness: 'pi', canKick: false, role: 'lead' },
        { name: 'peer', status: 'thinking', isSelf: false, harness: 'claude', variant: 'careful', canKick: true, role: 'reviewer' },
      ],
    };
    const output = 'Connected to council "example" (2 agents):\nYour Role: lead\n    cwd: /tmp/agent';
    const component = new P2pLsResultComponent(theme, details, output, false);
    const collapsed = component.render(120);
    expect(collapsed.map(line => dye.strip(line))).toEqual([
      'p2p_ls · example',
      '│ variants:',
      '│ [pi]: [default, fast]',
      '│ [claude]: [default, careful]',
      '│ [gemini]: [default, quick]',
      '│',
      '├─ agent [pi] (you) · default · idle',
      '└─ peer [claude] · careful · thinking',
    ]);
    const narrow = component.render(28);
    expect(narrow).toHaveLength(8);
    expect(narrow.every(line => visibleWidth(line) <= 28)).toBe(true);
    expect(dye.strip(narrow[7] ?? '')).not.toContain('thinking');

    const piOnly = new P2pLsResultComponent(theme, { ...details, allowedHarnesses: ['pi'] }, output, false).render(120);
    expect(piOnly.slice(1, 6).map(line => dye.strip(line))).toEqual([
      '│ variants:',
      '│ [pi]: [default, fast]',
      '│ [claude]: none',
      '│ [gemini]: none',
      '│',
    ]);

    const expanded = new P2pLsResultComponent(theme, details, output, true).render(120);
    expect(expanded.slice(0, collapsed.length)).toEqual(collapsed);
    expect(expanded.slice(collapsed.length + 1).map(line => line.slice(3)).join('\n')).toBe(output);
  });

  test('p2p_ls returns not-connected error when disconnected', async () => {
    const state = spawn('lonely-ls');
    const tool = createP2pLsTool(state);
    const result = await tool.execute('id', {}, undefined, undefined, undefined as never);
    expect(result.details.error).toBe('not_connected');
  });
});
