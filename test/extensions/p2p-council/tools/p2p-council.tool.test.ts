import { describe, expect, mock, test } from 'bun:test';
import { dye } from '@0xkahi/cli-dye';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { Container, visibleWidth } from '@earendil-works/pi-tui';
import { Value } from 'typebox/value';
import type { ManageMembersRequest, P2pCouncilState } from '../../../../src/extensions/p2p-council/p2p-council-state.ts';
import type { ManageMemberResult } from '../../../../src/extensions/p2p-council/protocol.types.ts';
import type { DetectedMux } from '../../../../src/extensions/p2p-council/terminal-mux.ts';
import { createP2pCouncilTool } from '../../../../src/extensions/p2p-council/tools/p2p-council.tool.ts';
import { P2pCouncilConfigSchema } from '../../../../src/schemas/p2p-council.config.schema.ts';
import { miniVimTestTheme } from '../../../libs/mini-vim-test-support.ts';

const config = P2pCouncilConfigSchema.parse({
  enabled: true,
  externalHarnesses: ['claude', 'gemini'],
  variants: {
    pi: { fast: { provider: 'openai', modelId: 'gpt-test' } },
    claude: { default: {}, deep: { effort: 'high' } },
    gemini: { quick: { effort: 'low' } },
  },
});
const mux: DetectedMux = { mux: 'tmux', paneId: '%5' };
const addResults: ManageMemberResult[] = [
  { name: 'helper-2', ok: true, harness: 'claude', variant: 'default', role: 'Researcher\nRead-only', cwd: '/project', paneId: '%6' },
  { name: 'taken', ok: false, error: 'Name is taken\nTry another name' },
];
const kickResults: ManageMemberResult[] = [
  { name: 'helper-2', ok: true, harness: 'claude', paneId: '%6' },
  { name: 'peer', ok: false, error: 'Not in your lineage' },
];

function makeState(connected: boolean, results: ManageMemberResult[] = []) {
  const manageMembers = mock<P2pCouncilState['manageMembers']>(async ({ action }) => ({ type: 'manage_response', id: 'id', action, results }));
  const state = { isConnected: () => connected, manageMembers } as unknown as P2pCouncilState;
  return { state, manageMembers };
}

function execute(tool: ReturnType<typeof createP2pCouncilTool>, params: ManageMembersRequest) {
  return tool.execute('id', params, undefined, undefined, undefined as never);
}

function resultText(result: Awaited<ReturnType<typeof execute>>): string {
  const content = result.content[0];
  return content?.type === 'text' ? content.text : '';
}

function render(tool: ReturnType<typeof createP2pCouncilTool>, result: Awaited<ReturnType<typeof execute>>, expanded: boolean, width = 90) {
  return tool.renderResult?.(result, { expanded, isPartial: false }, miniVimTestTheme, undefined as never).render(width).map(line => dye.strip(line));
}

describe('p2p_council', () => {
  test('renders an empty call and exposes concise prompt guidance', () => {
    const { state } = makeState(true);
    const tool = createP2pCouncilTool(state);
    const call = tool.renderCall?.({ action: 'add', members: [{ name: 'helper' }] }, miniVimTestTheme, undefined as never);
    expect(call).toBeInstanceOf(Container);
    expect(call?.render(80)).toEqual([]);
    expect(tool.promptSnippet).toBe('p2p_council({action, members[]}): add or kick council members in a batch');
    expect(tool.promptGuidelines?.join('\n')).toContain('p2p_ls');
    expect(Value.Check(tool.parameters, { action: 'add', members: [{ name: 'advisor', harness: 'gemini' }] })).toBe(true);
  });

  test('returns a non-throwing disconnected error before detecting the mux', async () => {
    const { state, manageMembers } = makeState(false);
    const detectMux = mock(() => mux);
    const tool = createP2pCouncilTool(() => state, { detectMux });
    const result = await execute(tool, { action: 'add', members: [{ name: 'helper' }] });

    expect(result.details).toEqual({ error: 'not_connected' });
    expect(resultText(result)).toContain('/p2p-council');
    expect(detectMux).not.toHaveBeenCalled();
    expect(manageMembers).not.toHaveBeenCalled();
  });

  test('returns a non-throwing terminal error and renders it without batch details', async () => {
    const { state, manageMembers } = makeState(true);
    const tool = createP2pCouncilTool(state, { detectMux: () => undefined });
    const result = await execute(tool, { action: 'kick', members: [{ name: 'helper' }] });

    expect(result.details).toEqual({ error: 'mux_required' });
    expect(resultText(result)).toContain('tmux or rex terminal');
    expect(manageMembers).not.toHaveBeenCalled();
    expect(render(tool, result, false)).toEqual(['p2p_council', resultText(result)]);
  });

  test('forwards a batch add with metadata, config, and mux and preserves mixed results', async () => {
    const { state, manageMembers } = makeState(true, addResults);
    const tool = createP2pCouncilTool(state, { getConfig: () => config, detectMux: () => mux });
    const request: ManageMembersRequest = {
      action: 'add',
      members: [{ name: 'helper', harness: 'gemini', role: 'Researcher\nRead-only', cwd: '/project', variant: 'quick' }, { name: 'taken' }],
    };
    const result = await execute(tool, request);

    expect(manageMembers).toHaveBeenCalledTimes(1);
    expect(manageMembers).toHaveBeenCalledWith(request, { config, detectedMux: mux });
    expect(result.details).toEqual({
      action: 'add',
      results: addResults,
      allowedPiVariants: ['default', 'fast'],
      allowedClaudeVariants: ['default', 'deep'],
      allowedGeminiVariants: ['default', 'quick'],
    });
    expect(resultText(result)).toBe('add · 1 succeeded / 1 failed\n✓ helper-2 (claude, default)\n✗ taken — Name is taken Try another name');
  });

  test('forwards a batch kick and reports lineage failures alongside successful kicks', async () => {
    const { state, manageMembers } = makeState(true, kickResults);
    const tool = createP2pCouncilTool(state, { detectMux: () => mux });
    const request: ManageMembersRequest = { action: 'kick', members: [{ name: 'helper-2' }, { name: 'peer' }] };
    const result = await execute(tool, request);

    expect(manageMembers).toHaveBeenCalledTimes(1);
    expect(manageMembers).toHaveBeenCalledWith(request, { config: undefined, detectedMux: mux });
    expect(result.details).toEqual({ action: 'kick', results: kickResults });
    expect(render(tool, result, false)).toEqual(['p2p_council · kick', '├─ ✓ helper-2 [claude]', '└─ ✗ peer [pi]', ' 1 successful · 1 failed']);
    expect(render(tool, result, true)).toEqual([
      'p2p_council · kick',
      '├─ ✓ helper-2 [claude]',
      '│  harness: claude',
      '│  paneId: %6',
      '└─ ✗ peer [pi]',
      '   error: Not in your lineage',
      ' 1 successful · 1 failed',
    ]);
  });

  test('renders collapsed status rows and expanded metadata, with narrow-width wrapping', async () => {
    const { state } = makeState(true, addResults);
    const tool = createP2pCouncilTool(state, { getConfig: () => config, detectMux: () => mux });
    const result = await execute(tool, { action: 'add', members: [{ name: 'helper' }, { name: 'taken' }] });

    expect(render(tool, result, false)).toEqual([
      'p2p_council · add',
      '│ variants:',
      '│ [pi]: [default, fast]',
      '│ [claude]: [default, deep]',
      '│ [gemini]: [default, quick]',
      '│',
      '├─ ✓ helper-2 [claude] (default)',
      '└─ ✗ taken [pi] (default)',
      ' 1 successful · 1 failed',
    ]);
    expect(render(tool, result, true)).toEqual([
      'p2p_council · add',
      '│ variants:',
      '│ [pi]: [default, fast]',
      '│ [claude]: [default, deep]',
      '│ [gemini]: [default, quick]',
      '│',
      '├─ ✓ helper-2 [claude] (default)',
      '│  harness: claude',
      '│  variant: default',
      '│  role: Researcher',
      '│  Read-only',
      '│  cwd: /project',
      '│  paneId: %6',
      '└─ ✗ taken [pi] (default)',
      '   error: Name is taken',
      '   Try another name',
      ' 1 successful · 1 failed',
    ]);
    const narrow = render(tool, result, true, 12) ?? [];
    expect(narrow.length).toBeGreaterThan(14);
    expect(narrow.every(line => visibleWidth(line) <= 12)).toBe(true);

    const fg = mock(miniVimTestTheme.fg);
    const theme = { ...miniVimTestTheme, fg } as unknown as Theme;
    dye.setEnabled(true);
    try {
      const styled = tool.renderResult?.(result, { expanded: false, isPartial: false }, theme, undefined as never).render(90);
      expect(fg).toHaveBeenCalledWith('syntaxString', 'add');
      expect(fg).toHaveBeenCalledWith('success', '✓');
      expect(fg).toHaveBeenCalledWith('error', '✗');
      expect(fg).toHaveBeenCalledWith('text', 'helper-2');
      expect(fg).toHaveBeenCalledWith('text', 'taken');
      expect(fg).toHaveBeenCalledWith('muted', 'variants:');
      expect(styled?.[2]).toContain('\x1b[38;2;77;154;191m[');
      expect(styled?.[3]).toContain('\x1b[38;2;217;119;87m[claude]');
      expect(styled?.[4]).toContain('\x1b[38;2;103;185;244m[');
      expect(styled?.[6]).toContain('\x1b[38;2;217;119;87m[claude]');
      expect(styled?.[7]).toContain('\x1b[38;2;77;154;191m[');
    } finally {
      dye.setEnabled(undefined);
    }
  });

  test('shows none for disabled harnesses and includes zero failures in the footer', async () => {
    const { state } = makeState(true, [{ name: 'helper', ok: true, harness: 'pi', variant: 'fast' }]);
    const tool = createP2pCouncilTool(state, { getConfig: () => ({ ...config, externalHarnesses: [] }), detectMux: () => mux });
    const result = await execute(tool, { action: 'add', members: [{ name: 'helper', variant: 'fast' }] });
    expect(result.details).not.toHaveProperty('allowedClaudeVariants');
    expect(result.details).not.toHaveProperty('allowedGeminiVariants');
    expect(render(tool, result, false)).toEqual([
      'p2p_council · add',
      '│ variants:',
      '│ [pi]: [default, fast]',
      '│ [claude]: none',
      '│ [gemini]: none',
      '│',
      '└─ ✓ helper [pi] (fast)',
      ' 1 successful · 0 failed',
    ]);
  });
});
