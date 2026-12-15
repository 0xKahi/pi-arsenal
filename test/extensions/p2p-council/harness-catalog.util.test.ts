import { describe, expect, test } from 'bun:test';
import { dye } from '@0xkahi/cli-dye';
import { HarnessCatalog } from '../../../src/extensions/p2p-council/harness-catalog.util.ts';

describe('HarnessCatalog', () => {
  test('badges preserve the truecolor palette and respect the current color setting', () => {
    dye.setEnabled(true);
    try {
      const pi = HarnessCatalog.badge('pi');
      expect(dye.strip(pi)).toBe('[pi]');
      expect(pi).toContain('\x1b[38;2;77;154;191m[');
      expect(pi).toContain('\x1b[38;2;240;144;130mp');
      expect(pi).toContain('\x1b[38;2;241;190;88mi');
      expect(pi).toContain('\x1b[38;2;77;154;191m]');
      expect(HarnessCatalog.badge()).toBe(pi);

      const claude = HarnessCatalog.badge('claude');
      expect(dye.strip(claude)).toBe('[claude]');
      expect(claude).toContain('\x1b[38;2;217;119;87m[claude]');
      expect(HarnessCatalog.badge('codex')).toContain('\x1b[38;2;16;185;129m[codex]');
      const gemini = HarnessCatalog.badge('gemini');
      expect(dye.strip(gemini)).toBe('[gemini]');
      expect(gemini).not.toBe('[gemini]');
      expect(HarnessCatalog.badge('other')).toBe('[other]');

      dye.setEnabled(false);
      expect(HarnessCatalog.badge('codex')).toBe('[codex]');
      expect(HarnessCatalog.badge('pi')).toBe('[pi]');
      dye.setEnabled(true);
      expect(HarnessCatalog.badge('pi')).toBe(pi);
    } finally {
      dye.setEnabled(undefined);
    }
  });

  test('defaults to Pi and includes each configured external harness once', () => {
    expect(HarnessCatalog.harnessOf(undefined)).toBe('pi');
    expect(HarnessCatalog.harnessOf({ harness: 'claude' })).toBe('claude');
    expect(HarnessCatalog.allowedHarnesses()).toEqual(['pi']);
    expect(HarnessCatalog.allowedHarnesses({ externalHarnesses: ['gemini', 'claude', 'gemini'] })).toEqual(['pi', 'gemini', 'claude']);
  });

  test('uses harness-specific MCP reply tool names', () => {
    expect(HarnessCatalog.replyToolName('pi')).toBe('p2p_chat');
    expect(HarnessCatalog.replyToolName('claude')).toBe('mcp__p2p-council__p2p_chat');
    expect(HarnessCatalog.replyToolName('codex')).toBe('p2p-council MCP p2p_chat');
    expect(HarnessCatalog.replyToolName('gemini')).toBe('p2p-council MCP p2p_chat');
  });
});
