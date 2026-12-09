import { describe, expect, test } from 'bun:test';
import { BATCH_MAX_CHARS, BATCH_MAX_ITEMS } from '../../../../src/extensions/p2p-council/constants.ts';
import { selectInboxBatch } from '../../../../src/extensions/p2p-council/state/inbox-batcher.ts';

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
