import { afterEach, describe, expect, test } from 'bun:test';
import type { StatusUpdateMsg } from '../../../../src/extensions/p2p-council/protocol.types.ts';
import { StatusTracker } from '../../../../src/extensions/p2p-council/state/status-tracker.ts';
import { waitFor } from '../test-support.ts';

const trackers: StatusTracker[] = [];
afterEach(() => {
  for (const t of trackers.splice(0)) t.dispose();
});

function setup(toolEndDebounceMs?: number) {
  const sent: StatusUpdateMsg[] = [];
  const tracker = new StatusTracker({
    selfName: () => 'me',
    runtime: () => undefined,
    isConnected: () => true,
    send: m => sent.push(m),
    onChange: () => {},
    toolEndDebounceMs,
  });
  trackers.push(tracker);
  const kinds = () => sent.map(m => (m.status.kind === 'tool' ? `tool:${m.status.toolName}` : m.status.kind));
  return { tracker, sent, kinds };
}

describe('StatusTracker parallel tools', () => {
  test('stays on a remaining tool when another parallel tool ends', () => {
    const { tracker, kinds } = setup(0);
    tracker.setAgentRunning(true);
    tracker.setActiveTool('read', 'a');
    tracker.setActiveTool('bash', 'b');
    tracker.setActiveTool(null, 'b');
    expect(tracker.derive()).toMatchObject({ kind: 'tool', toolName: 'read' });
    tracker.setActiveTool(null, 'a');
    expect(tracker.derive().kind).toBe('thinking');
    expect(kinds()).toEqual(['thinking', 'tool:read', 'tool:bash', 'tool:read', 'thinking']);
  });

  test('keeps per-tool since values', async () => {
    const { tracker } = setup(0);
    tracker.setAgentRunning(true);
    tracker.setActiveTool('read', 'a');
    const first = tracker.derive();
    await Bun.sleep(5);
    tracker.setActiveTool('bash', 'b');
    tracker.setActiveTool(null, 'b');
    const back = tracker.derive();
    expect(back).toMatchObject({ kind: 'tool', toolName: 'read' });
    expect(back.since).toBe(first.since);
  });

  test('legacy calls without toolCallId use one synthetic entry and null clears all', () => {
    const { tracker } = setup(0);
    tracker.setAgentRunning(true);
    tracker.setActiveTool('a');
    tracker.setActiveTool('b');
    expect(tracker.derive()).toMatchObject({ kind: 'tool', toolName: 'b' });
    tracker.setActiveTool('x', 'id');
    tracker.setActiveTool(null);
    expect(tracker.derive().kind).toBe('thinking');
  });

  test('setAgentRunning(false) and resetActivity clear active tools', () => {
    const { tracker } = setup(0);
    tracker.setAgentRunning(true);
    tracker.setActiveTool('read', 'a');
    tracker.setAgentRunning(false);
    expect(tracker.derive().kind).toBe('idle');
    tracker.setAgentRunning(true);
    tracker.setActiveTool('read', 'a');
    tracker.resetActivity();
    expect(tracker.derive().kind).toBe('idle');
  });
});

describe('StatusTracker tool-end debounce', () => {
  test('delays only the tool -> thinking edge and preserves the transition since', async () => {
    const { tracker, sent, kinds } = setup(30);
    tracker.setAgentRunning(true);
    tracker.setActiveTool('read', 'a');
    expect(kinds()).toEqual(['thinking', 'tool:read']);
    tracker.setActiveTool(null, 'a');
    const endedAt = tracker.derive().since;
    expect(kinds()).toEqual(['thinking', 'tool:read']);
    await waitFor(() => sent.length === 3);
    expect(sent[2]?.status).toEqual({ kind: 'thinking', since: endedAt });
  });

  test('a new tool during debounce cancels it and is sent even with the same name', async () => {
    const { tracker, sent, kinds } = setup(30);
    tracker.setAgentRunning(true);
    tracker.setActiveTool('read', 'a');
    tracker.setActiveTool(null, 'a');
    await Bun.sleep(2);
    tracker.setActiveTool('read', 'b');
    expect(kinds()).toEqual(['thinking', 'tool:read', 'tool:read']);
    expect(sent[2]?.status.since).toBeGreaterThanOrEqual(sent[1]?.status.since ?? 0);
    await Bun.sleep(50);
    expect(sent).toHaveLength(3);
  });

  test('idle and force bypass the debounce immediately', async () => {
    const { tracker, kinds } = setup(30);
    tracker.setAgentRunning(true);
    tracker.setActiveTool('read', 'a');
    tracker.setActiveTool(null, 'a');
    tracker.setAgentRunning(false);
    expect(kinds()).toEqual(['thinking', 'tool:read', 'idle']);
    await Bun.sleep(50);
    expect(kinds()).toEqual(['thinking', 'tool:read', 'idle']);

    tracker.setAgentRunning(true);
    tracker.setActiveTool('read', 'a');
    tracker.setActiveTool(null, 'a');
    tracker.pushStatus(true);
    expect(kinds().at(-1)).toBe('thinking');
  });

  test('dispose cancels a pending push', async () => {
    const { tracker, sent } = setup(20);
    tracker.setAgentRunning(true);
    tracker.setActiveTool('read', 'a');
    tracker.setActiveTool(null, 'a');
    tracker.dispose();
    await Bun.sleep(40);
    expect(sent).toHaveLength(2);
  });
});
