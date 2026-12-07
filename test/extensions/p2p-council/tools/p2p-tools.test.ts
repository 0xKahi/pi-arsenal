import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_MAX_BYTES } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import { P2pCouncilState, type P2pCouncilStateDeps } from '../../../../src/extensions/p2p-council/p2p-council-state.ts';
import { CouncilRegistry } from '../../../../src/extensions/p2p-council/registry.util.ts';
import { TerminalMux } from '../../../../src/extensions/p2p-council/terminal-mux.ts';
import { createP2pAskTool } from '../../../../src/extensions/p2p-council/tools/p2p-ask.tool.ts';
import { createP2pLsTool, type P2pLsDetails, P2pLsResultComponent } from '../../../../src/extensions/p2p-council/tools/p2p-ls.tool.ts';
import { createP2pSendTool } from '../../../../src/extensions/p2p-council/tools/p2p-send.tool.ts';
import type { P2pCouncilConfig } from '../../../../src/schemas/p2p-council.config.schema.ts';
import { PathUtil } from '../../../../src/utils/path.util.ts';

function makeDeps(overrides: Partial<P2pCouncilStateDeps> & { name: string; registry: CouncilRegistry }): P2pCouncilStateDeps {
  return {
    identity: { name: overrides.name, description: undefined, cwd: `/tmp/${overrides.name}` },
    getModelId: () => 'gpt-5.6-sol',
    getContextSnapshot: () => ({ tokens: 1000, contextWindow: 10000 }),
    isIdle: () => true,
    deliverBatch: () => {},
    deliverSteer: () => {},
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

  async function connectedPair(councilName: string, deliverSteer?: P2pCouncilStateDeps['deliverSteer']) {
    const host = spawn('host-a', deliverSteer ? { deliverSteer } : {});
    await host.createCouncil(councilName);
    const entry = registry.read(councilName);
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-a');
    await client.joinCouncil(entry);
    await Bun.sleep(20);
    return { host, client };
  }

  test('p2p_send returns not-connected error when disconnected', async () => {
    const state = spawn('lonely');
    const tool = createP2pSendTool(state);
    const result = await tool.execute('id', { to: 'nobody', message: 'hi', triggerTurn: false }, undefined, undefined, undefined as never);
    expect(result.details.error).toBe('not_connected');
  });

  test('tools registered before activation resolve their state lazily at call time', async () => {
    // Tools are registered at extension load, before any council state exists.
    let state: ReturnType<typeof spawn> | undefined;
    const send = createP2pSendTool(() => state);
    const ls = createP2pLsTool(() => state);

    const beforeActivation = await send.execute('id', { to: 'nobody', message: 'hi', triggerTurn: false }, undefined, undefined, undefined as never);
    expect(beforeActivation.details.error).toBe('not_connected');
    expect((await ls.execute('id', {}, undefined, undefined, undefined as never)).details.error).toBe('not_connected');

    const { host, client } = await connectedPair('lazy-council');
    state = host;
    const afterActivation = await send.execute(
      'id',
      { to: client.getSelfName(), message: 'hi', triggerTurn: false },
      undefined,
      undefined,
      undefined as never,
    );
    expect(afterActivation.details.error).toBeUndefined();
    expect(afterActivation.details.to).toBe(client.getSelfName());
  });

  test('p2p_send delivers a steer message when triggerTurn is false', async () => {
    const received: { content: string; from: string }[] = [];
    const { client } = await connectedPair('send-council', (content, from) => received.push({ content, from }));
    const tool = createP2pSendTool(client);
    const result = await tool.execute('id', { to: 'host-a', message: 'hello', triggerTurn: false }, undefined, undefined, undefined as never);
    expect(result.details.error).toBeUndefined();
    expect(result.content[0]?.type === 'text' ? result.content[0].text : '').toBe(
      'Accepted message for transport to "host-a" as a steer; no turn was requested.',
    );
    await Bun.sleep(20);
    expect(received).toEqual([
      { content: expect.stringContaining('[Council notice] Member "client-a" joined'), from: 'client-a' },
      { content: 'hello', from: 'client-a' },
    ]);
  });

  test('p2p_send against an unknown target lists connected members', async () => {
    const { client } = await connectedPair('send-council-2');
    const tool = createP2pSendTool(client);
    const result = await tool.execute('id', { to: 'ghost', message: 'hi', triggerTurn: false }, undefined, undefined, undefined as never);
    expect(result.details.error).toBe('not_found');
    expect(result.content[0]?.type === 'text' ? result.content[0].text : '').toContain('host-a');
  });

  test.each(['success', 'failure', 'rejection'] as const)('p2p_send awaits external pane delivery: %s', async outcome => {
    const host = spawn('host-a');
    await host.createCouncil('pane-delivery');
    const delivery = Promise.withResolvers<{ success: true } | { success: false; error: string }>();
    spyOn(host, 'sendChat').mockReturnValue({ success: true, delivery: delivery.promise });

    const tool = createP2pSendTool(host);
    let settled = false;
    const execution = tool
      .execute('id', { to: 'claude-peer', message: 'review this', triggerTurn: true }, undefined, undefined, undefined as never)
      .then(result => {
        settled = true;
        return result;
      });
    await Promise.resolve();
    expect(settled).toBe(false);

    if (outcome === 'success') delivery.resolve({ success: true });
    if (outcome === 'failure') delivery.resolve({ success: false, error: 'Claude pane unavailable' });
    if (outcome === 'rejection') delivery.reject(new Error('Pane cleanup failed'));

    const result = await execution;
    const text = result.content[0]?.type === 'text' ? result.content[0].text : '';
    if (outcome === 'success') {
      expect(result.details.error).toBeUndefined();
      expect(text).toContain('Delivered message to "claude-peer"');
    } else {
      expect(result.details.error).toBe(outcome === 'failure' ? 'Claude pane unavailable' : 'delivery_failed');
      expect(text).toContain(outcome === 'failure' ? 'Claude pane unavailable' : 'Pane cleanup failed');
      expect(text).not.toContain('Accepted');
    }
  });

  test('p2p_send requires explicit triggerTurn without a steer flag', async () => {
    const { client } = await connectedPair('explicit-trigger');
    const sendChat = spyOn(client, 'sendChat');
    const tool = createP2pSendTool(client);
    expect([...(tool.parameters.required ?? [])]).toEqual(['to', 'message', 'triggerTurn']);
    expect('steer' in tool.parameters.properties).toBe(false);
    const result = await tool.execute('id', { to: 'host-a', message: 'do work', triggerTurn: true }, undefined, undefined, undefined as never);
    expect(sendChat).toHaveBeenCalledWith('host-a', 'do work', true);
    expect(result.details.triggerTurn).toBe(true);
  });

  test('p2p tools provide short snippets and distinct routing guidelines', () => {
    const source = () => undefined;
    const ls = createP2pLsTool(source);
    const send = createP2pSendTool(source);
    const ask = createP2pAskTool(source);
    for (const tool of [ls, send, ask]) {
      expect(tool.promptSnippet).toStartWith(tool.name);
      expect(tool.promptSnippet).not.toContain('\n');
      expect((tool.promptSnippet ?? '').length).toBeLessThanOrEqual(120);
      expect(tool.promptGuidelines?.length).toBeLessThanOrEqual(3);
    }
    expect(ls.promptSnippet).toMatch(/your role.*harnesses\/variants.*can_kick/);
    expect(send.promptSnippet).toContain('any council peer');
    expect(send.promptGuidelines?.join(' ')).toMatch(/triggerTurn: true.*triggerTurn: false/);
    expect(ask.promptSnippet).toContain('idle Pi peers in parallel');
    expect(ask.promptGuidelines?.join(' ')).toMatch(/p2p_send.*external harnesses.*one request per target/);
  });

  test('p2p_ask returns the remote reply on success', async () => {
    const host = spawn('host-a', {
      runRemotePrompt: (from, prompt) => {
        setTimeout(() => host.resolveRemotePrompt(`reply to ${prompt} from ${from}`), 5);
      },
    });
    await host.createCouncil('ask-council');
    const entry = registry.read('ask-council');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-b');
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    const tool = createP2pAskTool(client);
    const result = await tool.execute('id', { requests: [{ to: 'host-a', prompt: 'ping' }] }, undefined, undefined, undefined as never);
    expect(result.content[0]?.type === 'text' ? result.content[0].text : '').toBe('Reply from "host-a":\nreply to ping from client-b');
  });

  test('p2p_ask truncates oversized replies with an explicit notice', async () => {
    const oversized = 'x'.repeat(DEFAULT_MAX_BYTES + 1000);
    const host = spawn('host-large', {
      runRemotePrompt: () => setTimeout(() => host.resolveRemotePrompt(oversized), 5),
    });
    await host.createCouncil('large-ask-council');
    const entry = registry.read('large-ask-council');
    if (!entry) throw new Error('missing entry');
    const client = spawn('client-large');
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    const result = await createP2pAskTool(client).execute(
      'id',
      { requests: [{ to: 'host-large', prompt: 'large reply please' }] },
      undefined,
      undefined,
      undefined as never,
    );
    const text = result.content[0]?.type === 'text' ? result.content[0].text : '';
    const details = result.details as { entries: Array<{ truncated?: boolean; reply?: string }> };
    expect(details.entries[0]?.truncated).toBe(true);
    expect(text).toContain('truncated to fit aggregate');
    expect(details.entries[0]?.reply).toContain('truncated to fit aggregate');
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(DEFAULT_MAX_BYTES);
  });

  test('p2p_ask normalizes busy errors without throwing', async () => {
    const host = spawn('busy-host', { isIdle: () => false });
    await host.createCouncil('busy-ask-council');
    const client = spawn('busy-client');
    const entry = registry.read('busy-ask-council');
    if (!entry) throw new Error('missing entry');
    await client.joinCouncil(entry);
    await Bun.sleep(20);
    const result = await createP2pAskTool(client).execute(
      'id',
      { requests: [{ to: 'busy-host', prompt: 'ping' }] },
      undefined,
      undefined,
      undefined as never,
    );
    const details = result.details as { entries: Array<{ error?: string }> };
    expect(details.entries[0]?.error).toBe('busy');
    expect(result.content[0]?.type === 'text' ? result.content[0].text : '').toContain('busy');
  });

  test('p2p_ask returns not-connected error when disconnected', async () => {
    const state = spawn('lonely-ask');
    const tool = createP2pAskTool(state);
    // Legacy direct callers are normalized just like restored calls prepared by Pi.
    const result = await tool.execute('id', { to: 'nobody', prompt: 'hi' } as never, undefined, undefined, undefined as never);
    const details = result.details as { entries: Array<{ error?: string }> };
    expect(details.entries[0]?.error).toBe('not_connected');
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
    expect(text).toContain('client-a (you)');
    expect(result.details).toMatchObject({
      councilName: 'ls-defaults',
      selfRole: null,
      allowedHarnesses: ['pi'],
      allowedPiVariants: ['default'],
      allowedClaudeVariants: [],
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
    await spawn('child').joinCouncil(entry, { memberRole: 'builder', lineage: ['host-a'] });
    const grandchild = await host.spawnExternalClaudeMember({
      name: 'grandchild',
      caller: 'child',
      callerPaneId: '%0',
      mux: 'tmux',
      role: 'reviewer',
      cwd: '/tmp/grandchild',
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
      },
    };
    const tool = createP2pLsTool(host, () => config);
    config.externalHarnesses = ['claude']; // Read the current policy at execution, not at registration.
    const result = await tool.execute('id', {}, undefined, undefined, undefined as never);
    const text = result.content[0]?.type === 'text' ? result.content[0].text : '';
    expect(text).toContain('Your Role: coordinator');
    expect(text).toContain('Allowed Harnesses: pi, claude');
    expect(text).toContain('allowed_pi_variants: default, fast');
    expect(text).toContain('allowed_claude_variants: default, careful');
    expect(text).toMatch(
      /host-a \(you\)\n    role: coordinator\n    harness: pi\n    cwd: \/tmp\/host-a\n    status: idle [^\n]+\n    can_kick: false/,
    );
    expect(text).toMatch(/child\n    role: builder\n    harness: pi\n    cwd: \/tmp\/child\n    status: [^\n]+\n    can_kick: true/);
    expect(text).toMatch(/grandchild\n    role: reviewer\n    harness: claude\n    cwd: \/tmp\/grandchild\n    status: [^\n]+\n    can_kick: true/);
    expect(text).toMatch(/visitor\n    harness: pi\n    cwd: \/tmp\/visitor\n    status: [^\n]+\n    can_kick: false/);
    expect(text).not.toMatch(/model|context|connectionType|gpt-5\.6-sol|\[host\]|\[client\]|%/i);
    expect(result.details).toMatchObject({
      councilName: 'ls-council',
      selfRole: 'coordinator',
      allowedHarnesses: ['pi', 'claude'],
      allowedPiVariants: ['default', 'fast'],
      allowedClaudeVariants: ['default', 'careful'],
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
        expect.objectContaining({ name: 'child', isSelf: false, role: 'builder', harness: 'pi', canKick: true }),
        expect.objectContaining({ name: 'grandchild', isSelf: false, role: 'reviewer', harness: 'claude', cwd: '/tmp/grandchild', canKick: true }),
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
    expect(piOnly.content[0]?.type === 'text' ? piOnly.content[0].text : '').not.toContain('allowed_claude_variants');
  });

  test('p2p_ls renders a compact member tree and reveals full output when expanded', () => {
    const theme = { fg: (_color: string, value: string) => value, bold: (value: string) => value };
    const details: P2pLsDetails = {
      councilName: 'example',
      selfRole: 'lead',
      allowedHarnesses: ['pi', 'claude'],
      allowedPiVariants: ['default', 'fast'],
      allowedClaudeVariants: ['default', 'careful'],
      members: [
        { name: 'agent', status: 'idle', isSelf: true, harness: 'pi', canKick: false, role: 'lead' },
        { name: 'peer', status: 'thinking', isSelf: false, harness: 'claude', canKick: true, role: 'reviewer of long reports' },
      ],
    };
    const output = 'Connected to council "example" (2 agents):\nYour Role: lead\n    cwd: /tmp/agent';
    const component = new P2pLsResultComponent(theme, details, output, false);
    const collapsed = component.render(120);
    expect(collapsed).toEqual([
      'p2p_ls example (2) pi[default, fast] · claude[default, careful]',
      '├─ agent (you) · pi · idle · lead',
      '└─ peer · claude · thinking [can_kick] · reviewer of long reports',
    ]);
    const narrow = component.render(48);
    expect(narrow).toHaveLength(3);
    expect(narrow.every(line => visibleWidth(line) <= 48)).toBe(true);
    expect(narrow[2]).toContain('[can_kick] · review');
    expect(narrow[2]).not.toContain('long reports');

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
