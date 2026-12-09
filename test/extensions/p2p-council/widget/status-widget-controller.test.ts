import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dye } from '@0xkahi/cli-dye';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import { STATUS_WIDGET_KEY } from '../../../../src/extensions/p2p-council/constants';
import { P2pCouncilState, type P2pCouncilStateDeps } from '../../../../src/extensions/p2p-council/p2p-council-state';
import { CouncilRegistry } from '../../../../src/extensions/p2p-council/registry.util';
import { P2PWidgetController } from '../../../../src/extensions/p2p-council/widget/status-widget-controller';
import { PathUtil } from '../../../../src/utils/path.util';
import { waitFor } from '../test-support';

const theme = {
  fg: (_color: string, text: string) => `\x1b[32m${text}\x1b[0m`,
  bold: (text: string) => text,
} as Theme;

function makeDeps(overrides: Partial<P2pCouncilStateDeps> & { name: string; registry: CouncilRegistry }): P2pCouncilStateDeps {
  return {
    identity: { name: overrides.name, cwd: `/tmp/${overrides.name}` },
    getModelId: () => 'gpt-5.6-sol',
    getContextSnapshot: () => ({ tokens: 17_000, contextWindow: 100_000 }),
    isIdle: () => true,
    deliverBatch: () => {},
    runRemotePrompt: () => {},
    notify: () => {},
    onChange: () => {},
    ...overrides,
  };
}

function makeUiSpy() {
  const calls: { key: string; content: unknown; options: unknown }[] = [];
  return {
    calls,
    requestRender: mock(() => {}),
    ui: {
      setWidget: (key: string, content: unknown, options: unknown) => calls.push({ key, content, options }),
      setFooter: () => {
        throw new Error('setFooter must never be called by the status widget controller');
      },
    } as never,
  };
}

function mountWidget(call: { content: unknown }, requestRender = () => {}) {
  expect(typeof call.content).toBe('function');
  const factory = call.content as (tui: { requestRender: () => void }, theme: Theme) => {
    render: (width: number) => string[];
    invalidate: () => void;
  };
  return factory({ requestRender }, theme);
}

function renderCall(call: { content: unknown }, width: number): string[] {
  return mountWidget(call).render(width);
}

describe('status widget controller', () => {
  let dir: string;
  let registry: CouncilRegistry;
  const created: P2pCouncilState[] = [];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'p2p-widget-'));
    registry = new CouncilRegistry(PathUtil.findFile(dir));
  });

  afterEach(() => {
    for (const state of created) state.dispose();
    created.length = 0;
    rmSync(dir, { recursive: true, force: true });
  });

  function spawn(name: string, overrides: Partial<P2pCouncilStateDeps> = {}): P2pCouncilState {
    const state = new P2pCouncilState(makeDeps({ name, registry, ...overrides }));
    created.push(state);
    return state;
  }

  test('updates the below-editor widget as the roster changes and clears it on disconnect', async () => {
    const { ui, calls, requestRender } = makeUiSpy();
    const host = spawn('界界-agent', {
      getModelId: () => undefined,
      getContextSnapshot: () => undefined,
      onChange: () => P2PWidgetController.renderWidget(ui, host),
    });
    const cleared = { key: STATUS_WIDGET_KEY, content: undefined, options: { placement: 'belowEditor' } };
    P2PWidgetController.renderWidget(ui, host);
    expect(calls).toEqual([]);

    await host.createCouncil('widget-council');
    const first = calls.at(-1)!;
    expect(first).toMatchObject({ key: STATUS_WIDGET_KEY, options: { placement: 'belowEditor' } });
    const widget = mountWidget(first, requestRender);
    const roster = spyOn(host, 'getRoster');
    const normal = widget.render(80);
    const wide = widget.render(180);
    expect(widget.render(80)).toBe(normal);
    expect(roster).toHaveBeenCalledTimes(2);
    widget.invalidate();
    expect(widget.render(80)).not.toBe(normal);
    expect(roster).toHaveBeenCalledTimes(3);
    expect(visibleWidth(wide[0] ?? '')).toBe(180);
    expect(visibleWidth(wide.at(-1) ?? '')).toBe(180);
    expect(wide.at(-1)).toContain('1 member ');
    expect(dye.strip(wide[1] ?? '')).toBe(dye.strip(normal[1] ?? ''));
    expect(dye.strip(wide[1] ?? '')).toContain('界界-agent');
    expect(dye.strip(wide[1] ?? '')).not.toMatch(/undefined|%/);

    const entry = registry.read('widget-council');
    if (!entry) throw new Error('missing council');
    const client = spawn('client-é');
    await client.joinCouncil(entry);
    await waitFor(() => host.getRoster().length === 2);

    expect(calls).toHaveLength(1);
    expect(requestRender).toHaveBeenCalled();
    const lines = widget.render(80);
    expect(lines[0]).toContain('widget-council');
    expect(lines.at(-1)).toContain('2 members');
    expect(lines.every(line => visibleWidth(line) <= 80)).toBe(true);
    expect(visibleWidth(lines[0] ?? '')).toBe(80);
    expect(visibleWidth(lines.at(-1) ?? '')).toBe(80);
    const rows = lines.slice(1, -1).map(line => dye.strip(line));
    expect(rows).toHaveLength(2);
    expect(rows.every(row => row.includes('[pi]') && !row.includes('┃'))).toBe(true);
    expect(rows.find(row => row.includes('client-é'))).toContain('gpt-5.6-sol');
    expect(widget.render(36).every(line => visibleWidth(line) <= 36)).toBe(true);

    host.disconnect();
    expect(calls).toEqual([first, cleared]);
    await host.createCouncil('widget-reconnected');
    expect(calls).toHaveLength(3);
    expect(calls[2]?.content).not.toBe(first.content);
    expect(renderCall(calls[2]!, 80)[0]).toContain('widget-reconnected');
    roster.mockRestore();
  });

  test('renders mixed harness badges and aligns columns by display width', () => {
    const state = spawn('local');
    const roster = spyOn(state, 'getRoster').mockReturnValue([
      {
        identity: { name: '界界', model: 'model-a', context: { tokens: 17, contextWindow: 100 } },
        connectionType: 'host',
        isSelf: true,
        status: { kind: 'idle', since: 0 },
      },
      {
        identity: { name: 'peer', harness: 'claude', model: 'model-b', context: { tokens: 100, contextWindow: 100 } },
        connectionType: 'client',
        isSelf: false,
        status: { kind: 'idle', since: 0 },
      },
      {
        identity: { name: 'advisor', harness: 'gemini', model: 'model-c', context: { tokens: 50, contextWindow: 100 } },
        connectionType: 'client',
        isSelf: false,
        status: { kind: 'idle', since: 0 },
      },
    ]);
    dye.setEnabled(true);
    try {
      const [, pi = '', claude = '', gemini = ''] = P2PWidgetController.renderLines(state, theme, 80);
      const piRow = dye.strip(pi);
      const claudeRow = dye.strip(claude);
      const geminiRow = dye.strip(gemini);
      expect(piRow).toMatch(/\[pi\]\s+界界/);
      expect(claudeRow).toMatch(/\[claude\]\s+peer/);
      expect(geminiRow).toMatch(/\[gemini\]\s+advisor/);
      const column = (row: string, field: string) => {
        const index = row.indexOf(field);
        expect(index).toBeGreaterThanOrEqual(0);
        return visibleWidth(row.slice(0, index));
      };
      expect(column(piRow, 'model-a')).toBe(column(claudeRow, 'model-b'));
      expect(column(piRow, 'model-a')).toBe(column(geminiRow, 'model-c'));
      expect(column(piRow, '[#')).toBe(column(claudeRow, '[#'));
      expect(column(piRow, '17%')).toBe(column(claudeRow, '100%'));

      const narrow = P2PWidgetController.renderLines(state, theme, 17);
      expect(narrow.every(line => visibleWidth(line) <= 17)).toBe(true);
      expect(dye.strip(narrow[1] ?? '')).toMatch(/\[pi\]\s+… 17%$/);
      expect(dye.strip(narrow[2] ?? '')).toMatch(/\[claude\]\s+… 100%$/);
    } finally {
      dye.setEnabled(undefined);
      roster.mockRestore();
    }
  });

  test('keeps the Claude badge and name when narrow layouts drop context', () => {
    const state = spawn('c');
    const roster = spyOn(state, 'getRoster').mockReturnValue([
      {
        identity: { name: 'c', harness: 'claude', context: { tokens: 100, contextWindow: 100 } },
        connectionType: 'host',
        isSelf: true,
        status: { kind: 'idle', since: 0 },
      },
    ]);
    try {
      const [, row = ''] = P2PWidgetController.renderLines(state, theme, 14);
      expect(dye.strip(row)).toMatch(/\[claude\]\s+c$/);
    } finally {
      roster.mockRestore();
    }
  });

  test('degrades narrow layouts without overflow or negative-width errors', async () => {
    const state = spawn('agent-name-that-is-unusually-long', {
      getModelId: () => 'provider/model-id-that-is-also-unusually-long',
    });
    await state.createCouncil('council-with-an-unusually-long-title');
    const { ui, calls } = makeUiSpy();
    P2PWidgetController.renderWidget(ui, state);

    for (const width of [40, 24, 12, 5, 2, 1, 0, -10]) {
      const lines = renderCall(calls[0]!, width);
      expect(lines.every(line => visibleWidth(line) <= Math.max(0, width))).toBe(true);
    }
    const narrow = dye.strip(renderCall(calls[0]!, 24)[1] ?? '');
    expect(narrow).toMatch(/\[pi\]\s+agent-.*… 17%$/);
    expect(dye.strip(renderCall(calls[0]!, 12)[1] ?? '')).toMatch(/\[pi\]\s+… 17%$/);
    expect(dye.strip(renderCall(calls[0]!, 5)[1] ?? '')).toContain('[pi]');
    expect(dye.strip(renderCall(calls[0]!, 1)[1] ?? '')).toBe('●');
  });
});
