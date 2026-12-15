import { describe, expect, mock, test } from 'bun:test';
import { dye } from '@0xkahi/cli-dye';
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, type ExtensionAPI, type Theme } from '@earendil-works/pi-coding-agent';
import { Container, visibleWidth } from '@earendil-works/pi-tui';
import { Value } from 'typebox/value';
import { BATCH_MAX_ITEMS } from '../../../../src/extensions/p2p-council/constants.ts';
import { HarnessCatalog } from '../../../../src/extensions/p2p-council/harness-catalog.util.ts';
import type { P2pCouncilState, SendChatResult } from '../../../../src/extensions/p2p-council/p2p-council-state.ts';
import { createP2pChatTool, registerP2pChatTool } from '../../../../src/extensions/p2p-council/tools/p2p-chat.tool.ts';
import { SPINNER_FRAMES, SPINNER_INTERVAL_MS } from '../../../../src/libs/tui-glyphs.ts';

type Tool = ReturnType<typeof createP2pChatTool>;
type Result = Awaited<ReturnType<Tool['execute']>>;
type Request = Parameters<Tool['execute']>[1]['requests'][number];
type Answer = Awaited<ReturnType<P2pCouncilState['askPrompt']>>;
type Delivery = Awaited<NonNullable<Extract<SendChatResult, { success: true }>['delivery']>>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function fixture(ops: Partial<Pick<P2pCouncilState, 'askPrompt' | 'sendChat'>> = {}) {
  let connected = true;
  const listeners = new Set<() => void>();
  const roster = [
    { identity: { name: 'alpha' } },
    { identity: { name: 'beta', harness: 'pi' } },
    { identity: { name: 'claude-peer', harness: 'claude' } },
    { identity: { name: 'codex-peer', harness: 'codex' } },
  ];
  const askPrompt = mock<P2pCouncilState['askPrompt']>(ops.askPrompt ?? (async () => ({ response: 'reply' })));
  const sendChat = mock<P2pCouncilState['sendChat']>(ops.sendChat ?? (() => ({ success: true })));
  const tool = createP2pChatTool({
    isConnected: () => connected,
    getRoster: () => roster,
    askPrompt,
    sendChat,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as P2pCouncilState);
  return {
    tool, sendChat, askPrompt, roster, listeners,
    disconnect() {
      connected = false;
      for (const listener of listeners) listener();
    },
  };
}

function request(to: string, wait = true, message = `Message to ${to}`): Request {
  return { to, wait, message };
}

function execute(tool: Tool, requests: Request[], options: { signal?: AbortSignal; onUpdate?: (result: Result) => void } = {}) {
  return tool.execute('tool-call', { requests }, options.signal, options.onUpdate, undefined as never);
}

function output(result: Result): string {
  return result.content.map(item => item.type === 'text' ? item.text : '').join('\n');
}

function entries(result: Result) {
  return result.details.entries as Array<{
    to: string; state: string; wait: boolean; harness: string; elapsedMs?: number; reply?: string; error?: string; delivery?: string; truncated?: boolean;
  }>;
}

const plainTheme = { fg: (_color: string, value: string) => value, bold: (value: string) => value } as Theme;

function render(tool: Tool, result: Result, requests: Request[], options: {
  expanded?: boolean; isPartial?: boolean; prior?: ReturnType<NonNullable<Tool['renderResult']>>;
  invalidate?: () => void; theme?: Theme;
} = {}) {
  return tool.renderResult!(result, { expanded: options.expanded ?? false, isPartial: options.isPartial ?? false }, options.theme ?? plainTheme, {
    args: { requests }, lastComponent: options.prior, invalidate: options.invalidate ?? (() => {}),
  } as never);
}

function plainLines(component: ReturnType<typeof render>, width = 100): string[] {
  return component.render(width).map(line => dye.strip(line));
}

describe('p2p_chat execution', () => {
  test('registers the tool with lazy state, required mode and concise prompt guidance', async () => {
    const registerTool = mock((_tool: Tool) => {});
    const state = mock(() => undefined);
    registerP2pChatTool({ registerTool } as unknown as ExtensionAPI, state);
    expect(state).not.toHaveBeenCalled();
    const tool = registerTool.mock.calls[0]![0];
    expect(tool.name).toBe('p2p_chat');
    expect(tool.exposure).toBeUndefined();
    expect(tool.parameters.properties.requests).toHaveProperty('minItems', 1);
    expect(tool.parameters.properties.requests.items).toHaveProperty('required', ['to', 'message', 'wait']);
    expect(tool.promptSnippet).not.toContain('\n');
    expect(tool.description).toContain('idle Pi peer');
    expect(tool.description).toContain('any harness');
    expect(tool.promptGuidelines?.join(' ')).toContain('distinct targets');
    expect((await execute(tool, [request('alpha')])).details).toMatchObject({ error: 'not_connected' });
    expect(state).toHaveBeenCalledTimes(1);
  });

  test('returns an actionable error before dispatch when disconnected', async () => {
    const ctx = fixture();
    ctx.disconnect();
    const requests = [request('alpha'), request('beta', false)];
    const result = await execute(ctx.tool, requests);
    expect(result.details).toMatchObject({ error: 'not_connected' });
    expect(Value.Check(ctx.tool.outputSchema!, result.structuredContent)).toBe(true);
    expect(result.structuredContent).toEqual({ ok: false, error: 'not_connected' });
    expect(output(result)).toContain('/p2p-council');
    expect(plainLines(render(ctx.tool, result, requests)).join('\n')).toContain('✗ Not connected');
    expect(ctx.askPrompt).not.toHaveBeenCalled();
    expect(ctx.sendChat).not.toHaveBeenCalled();
  });

  test('settles to the disconnected error if the council connection ends in flight', async () => {
    const reply = deferred<Answer>();
    const pane = deferred<Delivery>();
    const ctx = fixture({ askPrompt: () => reply.promise, sendChat: () => ({ success: true, delivery: pane.promise }) });
    const onUpdate = mock((_result: Result) => {});
    const run = execute(ctx.tool, [request('alpha'), request('claude-peer', false)], { onUpdate });
    ctx.disconnect();
    const result = await run;
    expect(result.details).toMatchObject({ error: 'not_connected' });
    expect(Value.Check(ctx.tool.outputSchema!, result.structuredContent)).toBe(true);
    expect(output(result)).toContain('/p2p-council');
    expect(ctx.listeners.size).toBe(0);
    reply.resolve({ error: 'disconnected:alpha' });
    pane.resolve({ success: true });
    await Bun.sleep(0);
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  test('rejects empty and duplicate-target batches atomically, but compares targets case-sensitively', async () => {
    const { tool, askPrompt, sendChat } = fixture();
    const empty = await execute(tool, []);
    expect(Value.Check(tool.outputSchema!, empty.structuredContent)).toBe(true);
    expect(empty.structuredContent).toEqual({ ok: false, error: 'empty_requests' });
    const duplicate = await execute(tool, [request('beta', false), request('alpha'), request('alpha', false)]);
    expect(duplicate.details).toMatchObject({ error: 'duplicate_target', duplicateTargets: ['alpha'] });
    expect(Value.Check(tool.outputSchema!, duplicate.structuredContent)).toBe(true);
    expect(duplicate.structuredContent).toEqual({ ok: false, error: 'duplicate_target', duplicateTargets: ['alpha'] });
    expect(output(duplicate)).toContain('"alpha"');
    expect(askPrompt).not.toHaveBeenCalled();
    expect(sendChat).not.toHaveBeenCalled();
    expect(entries(await execute(tool, [request('alpha'), request('Alpha', false)])).map(entry => entry.to)).toEqual(['alpha', 'Alpha']);
  });

  test('rejects more than 20 requests in schema validation and before direct dispatch', async () => {
    const { tool, askPrompt, sendChat } = fixture();
    const requests = Array.from({ length: BATCH_MAX_ITEMS + 1 }, (_, index) => request(`target-${index}`, index % 2 === 0));
    expect(tool.parameters.properties.requests).toHaveProperty('maxItems', 20);
    expect(Value.Check(tool.parameters, { requests: requests.slice(0, BATCH_MAX_ITEMS) })).toBe(true);
    expect(Value.Check(tool.parameters, { requests })).toBe(false);

    const result = await execute(tool, requests);
    expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
    expect(result.structuredContent).toEqual({ ok: false, error: 'too_many_requests' });
    expect(output(result)).toContain('No messages were dispatched.');
    expect(askPrompt).not.toHaveBeenCalled();
    expect(sendChat).not.toHaveBeenCalled();
  });

  test('dispatches mixed modes concurrently with ordered, independent snapshots', async () => {
    const alpha = deferred<Answer>();
    const beta = deferred<Answer>();
    const { tool, askPrompt, sendChat } = fixture({ askPrompt: to => to === 'alpha' ? alpha.promise : beta.promise });
    const requests = [request('alpha'), request('gamma', false), request('beta')];
    const updates: Result[] = [];
    const run = execute(tool, requests, { onUpdate: result => updates.push(result) });
    expect(askPrompt.mock.calls.map(([to, message]) => [to, message])).toEqual([['alpha', 'Message to alpha'], ['beta', 'Message to beta']]);
    expect(sendChat.mock.calls).toEqual([['gamma', 'Message to gamma']]);
    expect(entries(updates[0]!).map(entry => entry.state)).toEqual(['pending', 'pending', 'pending']);
    expect(entries(updates.at(-1)!).map(entry => entry.state)).toEqual(['pending', 'success', 'pending']);
    beta.resolve({ response: 'second reply' });
    await Bun.sleep(0);
    expect(entries(updates.at(-1)!).map(entry => entry.state)).toEqual(['pending', 'success', 'success']);
    alpha.resolve({ response: 'first reply' });
    const result = await run;
    expect(entries(result).map(entry => entry.to)).toEqual(['alpha', 'gamma', 'beta']);
    for (const snapshot of [...updates, result]) {
      expect(Value.Check(tool.outputSchema!, snapshot.structuredContent)).toBe(true);
      expect(snapshot.structuredContent).toEqual({ ok: true, entries: entries(snapshot), omitted: 0 });
    }
    expect(entries(result)[0]).toMatchObject({ harness: 'pi', elapsedMs: expect.any(Number), reply: 'first reply' });
    expect(entries(result)[1]).toMatchObject({ delivery: 'sent' });
    expect(entries(result)[2]).toMatchObject({ reply: 'second reply' });
    expect(output(result)).toMatch(/alpha[^\n]*\nfirst reply[\s\S]*gamma[\s\S]*beta[^\n]*\nsecond reply/);
  });

  test('rejects external waits per entry without blocking a Pi sibling', async () => {
    const { tool, askPrompt, sendChat } = fixture();
    const result = await execute(tool, [request('claude-peer'), request('codex-peer'), request('alpha')]);
    expect(entries(result)).toEqual([
      expect.objectContaining({ to: 'claude-peer', harness: 'claude', error: 'unsupported_harness' }),
      expect.objectContaining({ to: 'codex-peer', harness: 'codex', error: 'unsupported_harness' }),
      expect.objectContaining({ to: 'alpha', state: 'success' }),
    ]);
    expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
    expect(result.structuredContent).toMatchObject({
      ok: true,
      entries: [
        { to: 'claude-peer', state: 'failure', error: 'unsupported_harness' },
        { to: 'codex-peer', state: 'failure', error: 'unsupported_harness' },
        { to: 'alpha', state: 'success', reply: 'reply' },
      ],
    });
    expect(output(result)).toMatch(/wait:\s*false/);
    expect(askPrompt.mock.calls.map(([to]) => to)).toEqual(['alpha']);
    expect(sendChat).not.toHaveBeenCalled();
  });

  test('normalizes and attributes busy, missing, timeout and peer-disconnect failures', async () => {
    const outcomes: Record<string, string> = {
      busy: 'Terminal is busy', missing: 'not_found', quiet: 'inactivity_timeout:quiet:90s',
      slow: 'hard_ceiling:10min', gone: 'disconnected:gone',
    };
    const { tool } = fixture({ askPrompt: async to => outcomes[to] ? { error: outcomes[to] } : { response: 'usable reply' } });
    const result = await execute(tool, [...Object.keys(outcomes).map(to => request(to)), request('alpha')]);
    expect(entries(result).map(entry => entry.error)).toEqual(['busy', 'not_found', 'inactivity_timeout', 'hard_ceiling', 'disconnected', undefined]);
    const lines = output(result).split('\n');
    for (const [to, message] of Object.entries({
      busy: /busy/i, missing: /not found/i, quiet: /90s/, slow: /10min/, gone: /disconnected/i,
    })) {
      const heading = lines.findIndex(line => line.includes(`"${to}"`));
      expect(heading).toBeGreaterThanOrEqual(0);
      expect(lines[heading + 1]).toMatch(message);
    }
    expect(output(result)).toContain('usable reply');
  });

  test('passes the abort signal through, retaining settled replies and skipping pre-aborted dispatch', async () => {
    const controller = new AbortController();
    const { tool, askPrompt, sendChat } = fixture({ askPrompt: (to, _, signal) => {
      expect(signal).toBe(controller.signal);
      if (to === 'alpha') return Promise.resolve({ response: 'already done' });
      return new Promise(resolve => signal?.addEventListener('abort', () => resolve({ error: 'aborted' }), { once: true }));
    } });
    const running = execute(tool, [request('alpha'), request('beta')], { signal: controller.signal });
    controller.abort();
    expect(entries(await running)).toEqual([
      expect.objectContaining({ reply: 'already done' }),
      expect.objectContaining({ error: 'aborted' }),
    ]);
    expect(entries(await execute(tool, [request('alpha'), request('beta', false)], { signal: controller.signal })).map(entry => entry.error)).toEqual(['aborted', 'aborted']);
    expect(askPrompt).toHaveBeenCalledTimes(2);
    expect(sendChat).not.toHaveBeenCalled();
  });

  test('awaits Claude pane submission but accepts Pi transport immediately and preserves roster badges', async () => {
    const submitted = deferred<Delivery>();
    const ctx = fixture({ sendChat: to => to === 'claude-peer' ? { success: true, delivery: submitted.promise } : { success: true } });
    const updates: Result[] = [];
    const run = execute(ctx.tool, [request('claude-peer', false), request('beta', false)], { onUpdate: result => updates.push(result) });
    expect(entries(updates.at(-1)!)).toEqual([
      expect.objectContaining({ harness: 'claude', state: 'pending' }),
      expect.objectContaining({ harness: 'pi', delivery: 'sent' }),
    ]);
    ctx.roster.pop();
    submitted.resolve({ success: true });
    const result = await run;
    expect(entries(result)[0]).toMatchObject({ harness: 'claude', delivery: 'pane' });
    expect(entries(result)[1]).toMatchObject({ harness: 'pi', delivery: 'sent' });
    expect(output(result)).toMatch(/claude-peer.*pane/);
    expect(output(result)).toMatch(/transport.*beta/);
  });

  test('reports both resolved pane errors and rejected submissions without losing successful sends', async () => {
    const { tool } = fixture({ sendChat: to => {
      if (to === 'claude-peer') return { success: true, delivery: Promise.resolve({ success: false, error: 'Pane exited' }) };
      if (to === 'other-pane') return { success: true, delivery: Promise.reject(new Error('Mux unavailable')) };
      return { success: true };
    } });
    const result = await execute(tool, ['claude-peer', 'other-pane', 'beta'].map(to => request(to, false)));
    expect(entries(result).map(entry => entry.state)).toEqual(['failure', 'failure', 'success']);
    expect(output(result)).toContain('Pane exited');
    expect(output(result)).toContain('Mux unavailable');
  });

  test('fairly budgets replies by lines and UTF-8 bytes, including every snapshot and retained body', async () => {
    const huge = (word: string) => `${`${word.repeat(50)}\n`.repeat(DEFAULT_MAX_LINES)}HIDDEN SUFFIX`;
    const { tool } = fixture({ askPrompt: async to => ({ response: to === 'small' ? 'short reply' : huge(to === 'alpha' ? '한' : '界') }) });
    const updates: Result[] = [];
    const result = await execute(tool, [request('alpha'), request('small'), request('beta'), request('gamma', false)], { onUpdate: value => updates.push(value) });
    for (const snapshot of [...updates, result]) {
      const text = output(snapshot);
      expect(text.split('\n').length).toBeLessThanOrEqual(DEFAULT_MAX_LINES);
      expect(Buffer.byteLength(text)).toBeLessThanOrEqual(DEFAULT_MAX_BYTES);
      expect(JSON.stringify(snapshot.details)).not.toContain('HIDDEN SUFFIX');
      expect(JSON.stringify(snapshot.structuredContent)).not.toContain('HIDDEN SUFFIX');
      for (const entry of entries(snapshot)) if (entry.reply) expect(text).toContain(entry.reply);
    }
    const [alpha, small, beta] = entries(result);
    for (const entry of [alpha!, beta!]) {
      expect(entry.truncated).toBe(true);
      expect(entry.reply?.split('\n').length).toBeGreaterThan(100);
      expect(entry.reply).toMatch(/truncated/i);
      expect(Buffer.byteLength(entry.reply!)).toBeLessThan(DEFAULT_MAX_BYTES / 2);
    }
    expect(small?.reply).toBe('short reply');
    expect(entries(result).find(entry => entry.to === 'gamma')).toMatchObject({ delivery: 'sent' });
    expect(output(result)).toContain('gamma');

    // Independently exercise the line budget with replies much smaller than the byte cap.
    const shortLines = fixture({ askPrompt: async () => ({ response: 'x\n'.repeat(DEFAULT_MAX_LINES + 5) }) });
    const lineLimited = await execute(shortLines.tool, [request('alpha'), request('beta')]);
    expect(output(lineLimited).split('\n').length).toBeLessThanOrEqual(DEFAULT_MAX_LINES);
    expect(entries(lineLimited).every(entry => entry.truncated)).toBe(true);
  });

  test('caps aggregate output even when headings alone exceed the limit', async () => {
    const { tool } = fixture();
    const oversizedTarget = 'x'.repeat(DEFAULT_MAX_BYTES);
    const result = await execute(tool, [request('alpha', false), request(oversizedTarget, false)]);
    expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
    expect(result.structuredContent).toMatchObject({
      ok: true,
      omitted: 1,
      entries: [
        { to: 'alpha', state: 'success', delivery: 'sent' },
        { to: oversizedTarget, state: 'success', delivery: 'sent', outputOmitted: true },
      ],
    });
    expect(output(result).split('\n').length).toBeLessThanOrEqual(DEFAULT_MAX_LINES);
    expect(Buffer.byteLength(output(result))).toBeLessThanOrEqual(DEFAULT_MAX_BYTES);
    expect(output(result)).toMatch(/outcomes omitted/i);
  });
});

describe('p2p_chat renderer', () => {
  test('renders colored badges and separate status/name, counts and wrapped outbound/reply/error bodies', async () => {
    const { tool } = fixture({ askPrompt: async to => to === 'beta' ? { error: 'busy' } : { response: 'settled reply body' } });
    const requests = [
      request('alpha', true, 'one two three four five six seven eight nine ten'),
      request('claude-peer', false, 'outbound to Claude'),
      request('beta', true, 'outbound to Beta'),
    ];
    const call = tool.renderCall!({ requests }, plainTheme, {} as never);
    expect(call).toBeInstanceOf(Container);
    expect(call.render(40)).toEqual([]);
    const result = await execute(tool, requests);
    const fg = mock((_color: string, value: string) => value);
    const collapsed = render(tool, result, requests, { theme: { ...plainTheme, fg } as unknown as Theme });
    const raw = collapsed.render(100);
    const lines = raw.map(line => dye.strip(line));
    expect(raw[1]).toContain(HarnessCatalog.badge('pi'));
    expect(raw[2]).toContain(HarnessCatalog.badge('claude'));
    expect(fg).toHaveBeenCalledWith('success', '✓');
    expect(fg).toHaveBeenCalledWith('text', 'alpha');
    expect(lines[0]).toMatch(/p2p_chat.*\b3\b/);
    expect(lines[1]).toMatch(/✓.*alpha \[pi\].*\d+\.\ds.*replied/);
    expect(lines[2]).toMatch(/✓.*claude-peer \[claude\].*sent/);
    expect(lines[3]).toMatch(/✗.*beta \[pi\].*\d+\.\ds.*busy/i);
    expect(lines.slice(4)).toEqual([expect.stringMatching(/1 reply.*1 failure/), expect.stringMatching(/1 sent/)]);
    expect(lines.join('\n')).not.toContain('settled reply body');
    expect(lines.join('\n')).not.toContain('outbound');

    const expanded = render(tool, result, requests, { expanded: true, prior: collapsed });
    expect(expanded).toBe(collapsed);
    const narrow = plainLines(expanded, 30);
    expect(expanded.render(30).every(line => visibleWidth(line) <= 30)).toBe(true);
    const outbound = narrow.slice(2, narrow.findIndex(line => /✓.*claude-peer/.test(line)));
    expect(outbound.map(line => line.replace(/^[│ ]+/, '')).join(' ')).toBe(requests[0]!.message);
    expect(outbound.length).toBeGreaterThan(1);
    expect(narrow.some(line => line.includes('outbound to Claude'))).toBe(true);
    expect(narrow.some(line => line.includes('outbound to Beta'))).toBe(true);
    const footer = narrow.findIndex(line => line.includes('1 sent'));
    expect(footer).toBeGreaterThan(0);
    expect(narrow.slice(footer + 1).map(line => line.trim()).join(' ')).toMatch(/✓.*alpha.*settled reply body.*✗.*beta.*busy.*prompt/);
  });

  test('animates pending waits with live elapsed, then stops repainting at settlement or disposal', async () => {
    const reply = deferred<Answer>();
    const { tool } = fixture({ askPrompt: () => reply.promise });
    const requests = [request('alpha'), request('beta', false)];
    let latest!: Result;
    const running = execute(tool, requests, { onUpdate: result => { latest = result; } });
    const firstTick = deferred<void>();
    let paints = 0;
    const live = render(tool, latest, requests, { isPartial: true, invalidate: () => { paints++; firstTick.resolve(); } });
    const disposable = live as typeof live & { dispose(): void };
    try {
      expect(plainLines(live)[1]).toMatch(new RegExp(`^├─ ${SPINNER_FRAMES[0]} alpha \\[pi\\] · 0\\.\\ds$`));
      expect(plainLines(live).slice(-2)).toEqual([expect.stringMatching(/1 pending/), expect.stringMatching(/1 sent/)]);
      await Promise.race([firstTick.promise, Bun.sleep(500)]);
      expect(paints).toBeGreaterThan(0);
      expect(plainLines(live)[1]).toContain(`${SPINNER_FRAMES[paints % SPINNER_FRAMES.length]} alpha [pi]`);
      expect(plainLines(live)[1]).not.toEndWith('0.0s');
      const copy = render(tool, latest, requests, { isPartial: true, invalidate: () => { throw new Error('disposed timer repainted'); } });
      (copy as typeof disposable).dispose();
      reply.resolve({ response: 'done' });
      const result = await running;
      expect(entries(result)[0]!.elapsedMs).toBeGreaterThanOrEqual(SPINNER_INTERVAL_MS - 5);
      expect(render(tool, result, requests, { prior: live })).toBe(live);
      const stopped = paints;
      await Bun.sleep(SPINNER_INTERVAL_MS + 20);
      expect(paints).toBe(stopped);
      expect(plainLines(live)[1]).toEndWith('↩ replied');
    } finally {
      disposable.dispose();
    }
  });

  test('counts send failures separately and clips collapsed error rows with an ellipsis', async () => {
    const { tool } = fixture({
      sendChat: to =>
        to === 'beta'
          ? { success: true }
          : { success: true, delivery: Promise.resolve({ success: false, error: 'Pane exited before the message could be delivered' }) },
    });
    const failedRequests = [request('claude-peer', false)];
    const failed = render(tool, await execute(tool, failedRequests), failedRequests);
    expect(plainLines(failed).slice(2)).toEqual([expect.stringMatching(/1 failure/)]);
    const clipped = plainLines(failed, 36)[1]!;
    expect(clipped).toMatch(/✗.*claude-peer \[claude\]/);
    expect(clipped).toEndWith('…');

    const mixedRequests = [...failedRequests, request('alpha', false), request('beta', false)];
    const mixed = render(tool, await execute(tool, mixedRequests), mixedRequests);
    expect(plainLines(mixed).slice(4)).toEqual([expect.stringMatching(/1 sent.*2 failures/)]);
  });

  test('omits footers for absent modes and zero sends', async () => {
    const { tool } = fixture();
    const sendOnly = [request('alpha', false)];
    const sent = plainLines(render(tool, await execute(tool, sendOnly), sendOnly));
    expect(sent.slice(2)).toEqual([expect.stringMatching(/1 sent/)]);
    const waitOnly = [request('alpha')];
    const waited = plainLines(render(tool, await execute(tool, waitOnly), waitOnly));
    expect(waited.slice(2)).toEqual([expect.stringMatching(/1 reply/)]);
  });
});
