import { describe, expect, test } from 'bun:test';
import { dye } from '@0xkahi/cli-dye';
import { FormatUtil, formatElapsed, formatHarnessBadge } from '../../../src/extensions/p2p-council/format.util';

describe('FormatUtil', () => {
  test('formatHarnessBadge renders known harnesses in their truecolor palette', () => {
    dye.setEnabled(true);
    try {
      const pi = FormatUtil.formatHarnessBadge('pi');
      expect(dye.strip(pi)).toBe('[pi]');
      expect(pi).toContain('\x1b[38;2;77;154;191m[');
      expect(pi).toContain('\x1b[38;2;240;144;130mp');
      expect(pi).toContain('\x1b[38;2;241;190;88mi');
      expect(pi).toContain('\x1b[38;2;77;154;191m]');
      expect(formatHarnessBadge()).toBe(pi);

      const claude = formatHarnessBadge('claude');
      expect(dye.strip(claude)).toBe('[claude]');
      expect(claude).toContain('\x1b[38;2;217;119;87m[claude]');
      const gemini = formatHarnessBadge('gemini');
      expect(dye.strip(gemini)).toBe('[gemini]');
      expect(gemini).not.toBe('[gemini]');
      expect(formatHarnessBadge('other')).toBe('[other]');
    } finally {
      dye.setEnabled(undefined);
    }
  });

  test('formatElapsed matches the spawn display for seconds and minutes', () => {
    expect(FormatUtil.formatElapsed(-1)).toBe('0.0s');
    expect(formatElapsed(400)).toBe('0.4s');
    expect(formatElapsed(1_200)).toBe('1.2s');
    expect(formatElapsed(12_000)).toBe('12.0s');
    expect(formatElapsed(59_960)).toBe('1m00s');
    expect(formatElapsed(60_000)).toBe('1m00s');
    expect(formatElapsed(65_900)).toBe('1m05s');
  });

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

  test('formatTokens abbreviates thousands and millions', () => {
    expect(FormatUtil.formatTokens(500)).toBe('500');
    expect(FormatUtil.formatTokens(45_000)).toBe('45K');
    expect(FormatUtil.formatTokens(2_500_000)).toBe('2.5M');
  });

  test('formatContextNumeric renders tokens/window (percent) or ?/window when unknown', () => {
    expect(FormatUtil.formatContextNumeric({ tokens: 45_000, contextWindow: 272_000 })).toBe('45K/272K (17%)');
    expect(FormatUtil.formatContextNumeric({ tokens: null, contextWindow: 272_000 })).toBe('?/272K');
    expect(FormatUtil.formatContextNumeric(undefined)).toBe('');
  });

  test('formatContextBar renders a proportional bar with percentage', () => {
    expect(dye.strip(FormatUtil.formatContextBar({ tokens: 50, contextWindow: 100 }, 10))).toBe('[#####-----] 50%');
    expect(dye.strip(FormatUtil.formatContextBar(undefined, 10))).toBe('[----------] 0%');
  });
});
