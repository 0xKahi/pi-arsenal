import { describe, expect, mock, test } from 'bun:test';
import { visibleWidth } from '@earendil-works/pi-tui';
import type { ManageMembersRequest, P2pCouncilState } from '../../../../src/extensions/p2p-council/p2p-council-state.ts';
import type { ManageMemberResult } from '../../../../src/extensions/p2p-council/protocol.types.ts';
import type { DetectedMux } from '../../../../src/extensions/p2p-council/terminal-mux.ts';
import { createP2pCouncilTool } from '../../../../src/extensions/p2p-council/tools/p2p-council.tool.ts';
import { P2pCouncilConfigSchema } from '../../../../src/schemas/p2p-council.config.schema.ts';
import { miniVimTestTheme } from '../../../libs/mini-vim-test-support.ts';

const config = P2pCouncilConfigSchema.parse({ enabled: true, externalHarnesses: ['claude'] });
const mux: DetectedMux = { mux: 'tmux', paneId: '%5' };
const addResults: ManageMemberResult[] = [
  { name: 'helper-2', ok: true, harness: 'claude', variant: 'default', role: 'Researcher\nRead-only', cwd: '/project', paneId: '%6' },
  { name: 'taken', ok: false, error: 'Name is taken\nTry another name' },
];
const kickResults: ManageMemberResult[] = [
  { name: 'helper-2', ok: true },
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
  return tool.renderResult?.(result, { expanded, isPartial: false }, miniVimTestTheme, undefined as never).render(width);
}

describe('p2p_council', () => {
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
      members: [{ name: 'helper', harness: 'claude', role: 'Researcher\nRead-only', cwd: '/project', variant: 'default' }, { name: 'taken' }],
    };
    const result = await execute(tool, request);

    expect(manageMembers).toHaveBeenCalledTimes(1);
    expect(manageMembers).toHaveBeenCalledWith(request, { config, detectedMux: mux });
    expect(result.details).toEqual({ action: 'add', results: addResults });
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
    expect(render(tool, result, false)).toEqual(['p2p_council · kick · 1 succeeded / 1 failed', '├─ ✓ helper-2', '└─ ✗ peer — Not in your lineage']);
  });

  test('renders collapsed status rows and expanded metadata, with narrow-width wrapping', async () => {
    const { state } = makeState(true, addResults);
    const tool = createP2pCouncilTool(state, { detectMux: () => mux });
    const result = await execute(tool, { action: 'add', members: [{ name: 'helper' }, { name: 'taken' }] });

    expect(render(tool, result, false)).toEqual([
      'p2p_council · add · 1 succeeded / 1 failed',
      '├─ ✓ helper-2 (claude, default)',
      '└─ ✗ taken — Name is taken Try another name',
    ]);
    expect(render(tool, result, true)).toEqual([
      'p2p_council · add · 1 succeeded / 1 failed',
      '├─ ✓ helper-2',
      '│  harness: claude',
      '│  variant: default',
      '│  role: Researcher',
      '│  Read-only',
      '│  cwd: /project',
      '│  paneId: %6',
      '└─ ✗ taken',
      '   error: Name is taken',
      '   Try another name',
    ]);
    const narrow = render(tool, result, true, 12) ?? [];
    expect(narrow.length).toBeGreaterThan(11);
    expect(narrow.every(line => visibleWidth(line) <= 12)).toBe(true);
  });
});
