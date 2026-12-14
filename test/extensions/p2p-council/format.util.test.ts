import { describe, expect, test } from 'bun:test';
import { FormatUtil } from '../../../src/extensions/p2p-council/format.util';

describe('FormatUtil', () => {
  test('formatDuration renders seconds, minutes, and hours', () => {
    const now = 1_000_000;
    expect(FormatUtil.formatDuration(now - 5_000, now)).toBe('5s');
    expect(FormatUtil.formatDuration(now - 65_000, now)).toBe('1m');
    expect(FormatUtil.formatDuration(now - 3_700_000, now)).toBe('1h');
  });

  test('formatStatus includes the tool name for tool status', () => {
    const now = 1_000_000;
    expect(FormatUtil.formatStatus({ kind: 'idle', since: now - 1000 }, now)).toBe('idle (1s)');
    expect(FormatUtil.formatStatus({ kind: 'tool', toolName: 'bash', since: now - 2000 }, now)).toBe('tool:bash (2s)');
  });
});
