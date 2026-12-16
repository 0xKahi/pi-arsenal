import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { BATCH_MAX_CHARS, BATCH_MAX_ITEMS, FLUSH_DELAY_MS, IDLE_RETRY_MS } from '../../../../src/extensions/p2p-council/constants.ts';
import { InboxBatcher, selectInboxBatch } from '../../../../src/extensions/p2p-council/state/inbox-batcher.ts';

describe('selectInboxBatch', () => {
  test('selects a FIFO prefix without mutating the inbox', () => {
    const inbox = Array.from({ length: BATCH_MAX_ITEMS + 1 }, (_, i) => ({ from: 'peer', content: String(i) }));
    expect(selectInboxBatch(inbox)).toEqual(inbox.slice(0, BATCH_MAX_ITEMS));
    expect(inbox).toHaveLength(BATCH_MAX_ITEMS + 1);
  });

  test('counts attribution against the character budget but never strands an oversized first message', () => {
    const sender = 'peer';
    const full = { from: sender, content: 'x'.repeat(BATCH_MAX_CHARS - sender.length) };
    const oversized = { from: sender, content: `${full.content}x` };
    const next = { from: sender, content: 'next' };
    expect(selectInboxBatch([full, next])).toEqual([full]);
    expect(selectInboxBatch([oversized, next])).toEqual([oversized]);
    expect(selectInboxBatch([])).toEqual([]);
  });
});

describe('InboxBatcher', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  function setup(idle = true) {
    const state = { idle };
    const delivered: string[][] = [];
    const batcher = new InboxBatcher(() => ({
      isIdle: () => state.idle,
      deliverBatch: batch => {
        delivered.push(batch.map(i => i.content));
      },
    }));
    return { state, delivered, batcher };
  }
  const msg = (content: string) => ({ from: 'peer', content });

  test('a continuous burst does not starve the flush deadline', () => {
    const { delivered, batcher } = setup();
    batcher.receive(msg('a'));
    for (let i = 0; i < 3; i++) {
      jest.advanceTimersByTime(FLUSH_DELAY_MS / 2);
      batcher.receive(msg(`b${i}`));
    }
    // 1.5 * FLUSH_DELAY_MS elapsed; first deadline (FLUSH_DELAY_MS) must have fired.
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.[0]).toBe('a');
    batcher.clear();
  });

  test('messages arriving during the idle retry window trigger a fast flush', () => {
    const { state, delivered, batcher } = setup(false);
    batcher.receive(msg('a'));
    jest.advanceTimersByTime(FLUSH_DELAY_MS);
    expect(delivered).toHaveLength(0);
    state.idle = true;
    batcher.receive(msg('b'));
    jest.advanceTimersByTime(FLUSH_DELAY_MS);
    expect(delivered).toEqual([['a', 'b']]);
    expect(IDLE_RETRY_MS).toBeGreaterThan(FLUSH_DELAY_MS);
  });

  test('wake() flushes pending messages immediately and is a no-op when empty', () => {
    const { delivered, batcher } = setup();
    batcher.wake();
    jest.advanceTimersByTime(IDLE_RETRY_MS);
    expect(delivered).toHaveLength(0);
    batcher.receive(msg('a'));
    batcher.wake();
    jest.advanceTimersByTime(0);
    expect(delivered).toEqual([['a']]);
  });

  test('pause() cancels the pending flush so a later receive reschedules', () => {
    const { delivered, batcher } = setup();
    batcher.receive(msg('a'));
    batcher.pause();
    jest.advanceTimersByTime(IDLE_RETRY_MS);
    expect(delivered).toHaveLength(0);
    batcher.receive(msg('b'));
    jest.advanceTimersByTime(FLUSH_DELAY_MS);
    expect(delivered).toEqual([['a', 'b']]);
  });
});
