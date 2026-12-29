import { describe, expect, mock, test } from 'bun:test';
import { dye } from '@0xkahi/cli-dye';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { Container, visibleWidth } from '@earendil-works/pi-tui';
import { Value } from 'typebox/value';
import { HarnessCatalog } from '../../../../src/extensions/p2p-council/harness-catalog.util.ts';
import type { ManageMembersRequest, P2pCouncilState } from '../../../../src/extensions/p2p-council/p2p-council-state.ts';
import type { ManageMemberResult } from '../../../../src/extensions/p2p-council/protocol.types.ts';
import type { DetectedMux } from '../../../../src/extensions/p2p-council/terminal-mux.ts';
import {
  createP2pCouncilAddTool,
  createP2pCouncilKickTool,
  createP2pCouncilTool,
} from '../../../../src/extensions/p2p-council/tools/p2p-council.tool.ts';
import { P2pCouncilConfigSchema } from '../../../../src/schemas/p2p-council.config.schema.ts';
import { miniVimTestTheme } from '../../../libs/mini-vim-test-support.ts';

const config = P2pCouncilConfigSchema.parse({
  enabled: true,
  externalHarnesses: ['claude', 'gemini', 'codex'],
  variants: {
    pi: { fast: { provider: 'openai', modelId: 'gpt-test' } },
    claude: { default: {}, deep: { effort: 'high' } },
    gemini: { quick: { effort: 'low' } },
    codex: { review: { model: 'gpt-test', effort: 'high' } },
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
  return tool
    .renderResult?.(result, { expanded, isPartial: false }, miniVimTestTheme, undefined as never)
    .render(width)
    .map(line => dye.strip(line));
}

describe('p2p_council', () => {
  test('keeps the legacy tool hidden with an empty call and no prompt guidance', () => {
    const { state } = makeState(true);
    const tool = createP2pCouncilTool(state);
    const call = tool.renderCall?.({ action: 'add', members: [{ name: 'helper' }] }, miniVimTestTheme, undefined as never);
    expect(call).toBeInstanceOf(Container);
    expect(call?.render(80)).toEqual([]);
    expect(tool.exposure).toBe('hidden');
    expect(tool.promptSnippet).toBeUndefined();
    expect(tool.promptGuidelines).toBeUndefined();
    expect(Value.Check(tool.parameters, { action: 'add', members: [{ name: 'coder', harness: 'codex', variant: 'review' }] })).toBe(true);
  });

  test('defines namespaced add and kick tools with explicit exposure', () => {
    const { state } = makeState(true);
    const add = createP2pCouncilAddTool(state);
    const kick = createP2pCouncilKickTool(state);
    expect([add.name, kick.name]).toEqual(['p2p_council__add', 'p2p_council__kick']);
    for (const tool of [add, kick]) {
      expect(tool.namespace?.name).toBe('p2p_council');
      expect(tool.exposure).toBe('hidden');
      expect(Value.Check(tool.parameters, { members: [] })).toBe(false);
    }
    expect(createP2pCouncilAddTool(state, {}, 'codemode').exposure).toBe('codemode');
    expect(createP2pCouncilKickTool(state, {}, 'codemode').exposure).toBe('codemode');
    for (const harness of ['pi', 'claude', 'gemini', 'codex']) {
      expect(Value.Check(add.parameters, { members: [{ name: 'a', harness }] })).toBe(true);
    }
    expect(Value.Check(kick.parameters, { members: [{ name: 'a' }] })).toBe(true);
  });

  test('add and kick tools report disconnected and missing-mux errors', async () => {
    for (const create of [createP2pCouncilAddTool, createP2pCouncilKickTool]) {
      for (const [connected, error] of [
        [false, 'not_connected'],
        [true, 'mux_required'],
      ] as const) {
        const { state, manageMembers } = makeState(connected);
        const tool = create(state, { detectMux: () => undefined });
        const result = await tool.execute('id', { members: [{ name: 'helper' }] }, undefined, undefined, undefined as never);
        expect(result.structuredContent).toEqual({ ok: false, error });
        expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
        expect(manageMembers).not.toHaveBeenCalled();
      }
    }
  });

  test('add tool forwards Codex members and returns allowed variants', async () => {
    const added: ManageMemberResult[] = [{ name: 'cx', ok: true, harness: 'codex', variant: 'review', paneId: '%7' }];
    const { state, manageMembers } = makeState(true, added);
    const tool = createP2pCouncilAddTool(() => state, { getConfig: () => config, detectMux: () => mux }, 'codemode');
    const members = [{ name: 'cx', harness: 'codex' as const, variant: 'review' }];
    const result = await tool.execute('id', { members }, undefined, undefined, undefined as never);
    expect(manageMembers).toHaveBeenCalledWith({ action: 'add', members }, { config, detectedMux: mux });
    expect(result.structuredContent).toMatchObject({ ok: true, results: added, allowedCodexVariants: ['default', 'review'] });
    expect(result.structuredContent).not.toHaveProperty('action');
    expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
  });

  test('kick tool forwards names only and preserves mixed results', async () => {
    const { state, manageMembers } = makeState(true, kickResults);
    const tool = createP2pCouncilKickTool(state, { detectMux: () => mux }, 'codemode');
    const members = [{ name: 'helper-2' }, { name: 'peer' }];
    const result = await tool.execute('id', { members }, undefined, undefined, undefined as never);
    expect(manageMembers).toHaveBeenCalledWith({ action: 'kick', members }, { config: undefined, detectedMux: mux });
    expect(result.structuredContent).toEqual({ ok: true, results: kickResults });
    expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
  });

  test('returns a non-throwing disconnected error before detecting the mux', async () => {
    const { state, manageMembers } = makeState(false);
    const detectMux = mock(() => mux);
    const tool = createP2pCouncilTool(() => state, { detectMux });
    const result = await execute(tool, { action: 'add', members: [{ name: 'helper' }] });

    expect(result.details).toEqual({ error: 'not_connected' });
    expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
    expect(result.structuredContent).toEqual({ ok: false, error: 'not_connected' });
    expect(resultText(result)).toContain('/p2p-council');
    expect(detectMux).not.toHaveBeenCalled();
    expect(manageMembers).not.toHaveBeenCalled();
  });

  test('returns a non-throwing terminal error and renders it without batch details', async () => {
    const { state, manageMembers } = makeState(true);
    const tool = createP2pCouncilTool(state, { detectMux: () => undefined });
    const result = await execute(tool, { action: 'kick', members: [{ name: 'helper' }] });

    expect(result.details).toEqual({ error: 'mux_required' });
    expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
    expect(result.structuredContent).toEqual({ ok: false, error: 'mux_required' });
    for (const terminal of ['tmux', 'rex']) expect(resultText(result)).toContain(terminal);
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
      allowedCodexVariants: ['default', 'review'],
    });
    expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
    expect(result.structuredContent).toEqual({ ok: true, ...result.details });
    const [summary, success, failure] = resultText(result).split('\n');
    expect(summary).toMatch(/add.*1 succeed.*1 fail/);
    expect(success).toMatch(/helper-2.*claude.*default/);
    expect(failure).toContain('taken');
    expect(failure).toContain('Try another name');
  });

  test('forwards a batch kick and reports lineage failures alongside successful kicks', async () => {
    const { state, manageMembers } = makeState(true, kickResults);
    const tool = createP2pCouncilTool(state, { detectMux: () => mux });
    const request: ManageMembersRequest = { action: 'kick', members: [{ name: 'helper-2' }, { name: 'peer' }] };
    const result = await execute(tool, request);

    expect(manageMembers).toHaveBeenCalledTimes(1);
    expect(manageMembers).toHaveBeenCalledWith(request, { config: undefined, detectedMux: mux });
    expect(result.details).toEqual({ action: 'kick', results: kickResults });
    expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
    expect(result.structuredContent).toEqual({ ok: true, action: 'kick', results: kickResults });
    const collapsed = render(tool, result, false) ?? [];
    expect(collapsed[0]).toMatch(/p2p_council.*kick/);
    expect(collapsed.find(line => line.includes('helper-2'))).toMatch(/✓.*helper-2.*\[claude\]/);
    expect(collapsed.find(line => line.includes('peer'))).toMatch(/✗.*peer.*\[pi\]/);
    expect(collapsed.at(-1)).toMatch(/1 success.*1 fail/);
    expect(collapsed.join('\n')).not.toContain('Not in your lineage');
    const expanded = render(tool, result, true)?.join('\n');
    expect(expanded).toContain('%6');
    expect(expanded).toContain('Not in your lineage');
  });

  test('renders collapsed status rows and expanded metadata, with narrow-width wrapping', async () => {
    const { state } = makeState(true, addResults);
    const tool = createP2pCouncilTool(state, { getConfig: () => config, detectMux: () => mux });
    const result = await execute(tool, { action: 'add', members: [{ name: 'helper' }, { name: 'taken' }] });

    const collapsed = render(tool, result, false) ?? [];
    expect(collapsed[0]).toMatch(/p2p_council.*add/);
    for (const [harness, variant] of [
      ['pi', 'fast'],
      ['claude', 'deep'],
      ['gemini', 'quick'],
      ['codex', 'review'],
    ] as const) {
      const row = collapsed.find(line => line.includes(`[${harness}]:`));
      expect(row).toContain('default');
      expect(row).toContain(variant);
    }
    expect(collapsed.find(line => line.includes('helper-2'))).toMatch(/✓.*helper-2.*\[claude\].*default/);
    expect(collapsed.find(line => line.includes('taken'))).toMatch(/✗.*taken.*\[pi\].*default/);
    expect(collapsed.at(-1)).toMatch(/1 success.*1 fail/);
    const expanded = render(tool, result, true) ?? [];
    const multiline = expanded.join('\n');
    for (const field of [
      'harness: claude',
      'variant: default',
      'role: Researcher',
      'Read-only',
      'cwd: /project',
      'paneId: %6',
      'Name is taken',
      'Try another name',
    ]) {
      expect(collapsed.join('\n')).not.toContain(field);
      expect(multiline).toContain(field);
    }
    const narrow = render(tool, result, true, 12) ?? [];
    expect(narrow.length).toBeGreaterThan(expanded.length);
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
      for (const harness of ['pi', 'claude', 'gemini', 'codex']) {
        const variantRow = styled?.find(line => dye.strip(line).includes(`[${harness}]:`));
        expect(variantRow).toContain(HarnessCatalog.badge(harness));
      }
      for (const [name, harness] of [
        ['helper-2', 'claude'],
        ['taken', 'pi'],
      ] as const) {
        expect(styled?.find(line => dye.strip(line).includes(name))).toContain(HarnessCatalog.badge(harness));
      }
    } finally {
      dye.setEnabled(undefined);
    }
  });

  test('shows none for disabled harnesses and includes zero failures in the footer', async () => {
    const { state } = makeState(true, [{ name: 'helper', ok: true, harness: 'pi', variant: 'fast' }]);
    const tool = createP2pCouncilTool(state, { getConfig: () => ({ ...config, externalHarnesses: [] }), detectMux: () => mux });
    const result = await execute(tool, { action: 'add', members: [{ name: 'helper', variant: 'fast' }] });
    expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
    expect(result.structuredContent).toMatchObject({ ok: true, action: 'add', results: [{ name: 'helper', ok: true }] });
    expect(result.details).not.toHaveProperty('allowedClaudeVariants');
    expect(result.details).not.toHaveProperty('allowedGeminiVariants');
    expect(result.details).not.toHaveProperty('allowedCodexVariants');
    const lines = render(tool, result, false) ?? [];
    for (const harness of ['claude', 'gemini', 'codex']) {
      expect(lines.find(line => line.includes(`[${harness}]:`))).toContain('none');
    }
    expect(lines.find(line => line.includes('[pi]:'))).toMatch(/default.*fast/);
    expect(lines.find(line => line.includes('helper'))).toMatch(/✓.*helper.*\[pi\].*fast/);
    expect(lines.at(-1)).toMatch(/1 success.*0 fail/);
  });

  test('adds and kicks Codex members with no-color output and restores pre-Codex history', async () => {
    const added: ManageMemberResult[] = [{ name: 'cx', ok: true, harness: 'codex', variant: 'review', paneId: '%7' }];
    const { state } = makeState(true, added);
    const tool = createP2pCouncilTool(state, { getConfig: () => config, detectMux: () => mux });
    dye.setEnabled(false);
    try {
      const result = await execute(tool, { action: 'add', members: [{ name: 'cx', harness: 'codex', variant: 'review' }] });
      expect(Value.Check(tool.outputSchema!, result.structuredContent)).toBe(true);
      expect(result.structuredContent).toMatchObject({ ok: true, allowedCodexVariants: ['default', 'review'], results: [{ harness: 'codex' }] });
      const lines = render(tool, result, false) ?? [];
      expect(lines.some(line => line.includes('\x1b'))).toBe(false);
      expect(lines.find(line => line.includes('[codex]:'))).toMatch(/default.*review/);
      expect(lines.find(line => line.includes('cx'))).toMatch(/✓.*cx.*\[codex\].*review/);
      expect(resultText(result)).toMatch(/cx \(codex, review\)/);

      const kick = makeState(true, [{ name: 'cx', ok: true, harness: 'codex' }]);
      const kickTool = createP2pCouncilTool(kick.state, { detectMux: () => mux });
      const kicked = await execute(kickTool, { action: 'kick', members: [{ name: 'cx' }] });
      expect(kicked.details).not.toHaveProperty('allowedCodexVariants');
      expect(render(kickTool, kicked, false)?.find(line => line.includes('cx'))).toMatch(/✓.*cx.*\[codex\]/);

      const old = {
        action: 'add',
        results: [{ name: 'g', ok: true, harness: 'gemini', variant: 'quick' }],
        allowedPiVariants: ['default'],
        allowedGeminiVariants: ['default', 'quick'],
      };
      const restored =
        tool
          .renderResult?.(
            { content: [{ type: 'text', text: 'old' }], details: old },
            { expanded: false, isPartial: false },
            miniVimTestTheme,
            undefined as never,
          )
          .render(90)
          .map(line => dye.strip(line)) ?? [];
      expect(restored.find(line => line.includes('[codex]:'))).toContain('none');
      expect(restored.find(line => line.includes('[gemini]:'))).toMatch(/default.*quick/);
    } finally {
      dye.setEnabled(undefined);
    }
  });

  test('reuses the previous result component and resets per-render state', () => {
    const { state } = makeState(true);
    const tool = createP2pCouncilTool(state);
    const ok: ManageMemberResult = { name: 'helper', ok: true, harness: 'pi', variant: 'fast', paneId: '%1' };
    const first = tool.renderResult?.(
      { content: [{ type: 'text', text: 'x' }], details: { action: 'add', results: [ok] } },
      { expanded: true, isPartial: false },
      miniVimTestTheme,
      { lastComponent: undefined } as never,
    );
    const expandedRows = first
      ?.render(90)
      .map(line => dye.strip(line))
      .join('\n');
    expect(expandedRows).toContain('paneId: %1');
    const second = tool.renderResult?.(
      { content: [{ type: 'text', text: 'plain output' }], details: {} },
      { expanded: false, isPartial: false },
      miniVimTestTheme,
      { lastComponent: first } as never,
    );
    expect(second).toBe(first);
    const rows = second
      ?.render(90)
      .map(line => dye.strip(line))
      .join('\n');
    expect(rows).toContain('plain output');
    expect(rows).not.toContain('paneId');
  });
});
