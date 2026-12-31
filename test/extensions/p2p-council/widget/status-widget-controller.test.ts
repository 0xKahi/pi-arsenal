import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dye } from '@0xkahi/cli-dye';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { getCapabilities, resetCapabilitiesCache, setCapabilities, visibleWidth } from '@earendil-works/pi-tui';
import { COMMON_COLORS } from '../../../../src/constants';
import { STATUS_WIDGET_KEY } from '../../../../src/extensions/p2p-council/constants';
import { P2pCouncilState, type P2pCouncilStateDeps } from '../../../../src/extensions/p2p-council/p2p-council-state';
import { CouncilRegistry } from '../../../../src/extensions/p2p-council/registry.util';
import { P2PWidgetController } from '../../../../src/extensions/p2p-council/widget/status-widget-controller';
import { PathUtil } from '../../../../src/utils/path.util';
import { waitFor } from '../test-support';

const theme = {
  underline: (text: string) => text,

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
  const factory = call.content as (
    tui: { requestRender: () => void },
    theme: Theme,
  ) => {
    render: (width: number) => string[];
    invalidate: () => void;
    handleMouse: (event: unknown) => void;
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
    // Pin text-only rendering regardless of the host terminal.
    setCapabilities({ ...getCapabilities(), images: null });
    dir = mkdtempSync(join(tmpdir(), 'p2p-widget-'));
    registry = new CouncilRegistry(PathUtil.findFile(dir));
  });

  afterEach(() => {
    resetCapabilitiesCache();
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

  test('compact skips activity, duplicate and reordered snapshots before painting or rebuilding', async () => {
    const state = spawn('architect');
    await state.createCouncil('25a2ef');
    const { ui, calls, requestRender } = makeUiSpy();
    const self = state.getRoster()[0]!;
    const peer = { ...self, isSelf: false, identity: { name: 'other', harness: 'claude' as const } };
    let roster = [self, peer];
    state.getRoster = () => roster;
    const builds = spyOn(state, 'getCouncilName');
    P2PWidgetController.renderWidget(ui, state, { selection: { view: 'compact' }, blocked: () => false, confirm: mock() });
    const widget = mountWidget(calls[0]!, requestRender);
    const first = widget.render(80);
    builds.mockClear();
    const update = () => P2PWidgetController.renderWidget(ui, state);
    update();
    roster = [
      peer,
      { ...self, identity: { ...self.identity, model: 'new', context: { tokens: 22, contextWindow: 100 } }, status: { kind: 'thinking', since: 1 } },
    ];
    update();
    expect(widget.render(80)).toBe(first);
    expect(builds).not.toHaveBeenCalled();
    expect(requestRender).not.toHaveBeenCalled();
    roster = [self];
    update();
    expect(widget.render(80).map(dye.strip)).toEqual(['[+] 25a2ef  architect  [pi] +1']);
    roster.push(peer);
    update();
    expect(widget.render(80).map(dye.strip)).toEqual(['[+] 25a2ef  architect  [pi] +1  [claude] +1']);
    expect(requestRender).toHaveBeenCalledTimes(2);
    expect(builds).toHaveBeenCalledTimes(2);
  });

  test('compact counts include self but not peekers, wrap by group and use solid count colors', async () => {
    const state = spawn('architect');
    await state.createCouncil('25a2ef');
    const { ui, calls } = makeUiSpy();
    P2PWidgetController.renderWidget(ui, state, { selection: { view: 'compact' }, blocked: () => false, confirm: mock() });
    const widget = mountWidget(calls[0]!);
    await spawn('visitor').peek(registry.read('25a2ef')!);
    expect(widget.render(80).map(dye.strip)).toEqual(['[+] 25a2ef  architect  [pi] +1']);
    const self = state.getRoster()[0]!;
    const peers = (['codex', 'gemini', 'pi', 'claude'] as const).map(harness => ({
      ...self,
      isSelf: false,
      identity: { name: harness, harness },
    }));
    spyOn(state, 'getRoster').mockReturnValue([self, ...peers]);
    const enabled = dye.enabled;
    dye.setEnabled(true);
    try {
      widget.invalidate();
      const mixed = widget.render(80);
      const name = dye.colorize('architect', { fg: dye.hex(COMMON_COLORS.shinyCyan) });
      expect(mixed[0]).toContain(name);
      expect(P2PWidgetController.renderLines(state, theme, 80)[1]).toContain(name);
      expect(mixed.map(dye.strip)).toEqual(['[+] 25a2ef  architect  [pi] +2  [claude] +1  [gemini] +1  [codex] +1']);
      for (const color of ['#F09082', '#D97757', '#67B9F4', '#10B981']) {
        expect(mixed[0]).toContain(dye.colorize(color === '#F09082' ? '+2' : '+1', { fg: dye.hex(color) }));
      }
      spyOn(state, 'getSelfName').mockReturnValue('界界界');
      expect(widget.render(18).map(dye.strip)).toEqual(['[+] 25a2ef  界界界', '[pi] +2', '[claude] +1', '[gemini] +1', '[codex] +1']);
      for (let width = 0; width < 18; width++) {
        for (const line of widget.render(width)) expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      }
    } finally {
      dye.setEnabled(enabled);
    }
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
      expect(column(piRow, '▰')).toBe(column(claudeRow, '▰'));
      expect(column(piRow, '17%')).toBe(column(claudeRow, '100%'));

      const narrow = P2PWidgetController.renderLines(state, theme, 17);
      expect(narrow.every(line => visibleWidth(line) <= 17)).toBe(true);
      expect(dye.strip(narrow[1] ?? '')).toMatch(/\[pi\]\s+…\s+17%$/);
      expect(dye.strip(narrow[2] ?? '')).toMatch(/\[claude\]\s+…\s+100%$/);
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
  test('kick cells match styled labels and never clip at narrow widths', async () => {
    const state = spawn('me', { detectMux: () => ({ mux: 'tmux', paneId: '%1' }) });
    await state.createCouncil('team');
    const self = state.getRoster()[0]!;
    state.getRoster = () => [
      self,
      { ...self, isSelf: false, identity: { name: '界界', lineage: ['me'] } },
      { ...self, isSelf: false, identity: { name: 'manual' } },
    ];
    const styled = {
      ...theme,
      fg: (c: string, t: string) => '\x1b[' + (c === 'warning' ? 33 : 2) + 'm' + t + '\x1b[0m',
      underline: (t: string) => '\x1b[4m' + t + '\x1b[24m',
    } as Theme;
    for (let width = 0; width <= 90; width++) {
      const regions = new Map();
      const lines = P2PWidgetController.renderLines(state, styled, width, undefined, undefined, regions);
      expect(lines.every(line => visibleWidth(line) <= width)).toBe(true);
      expect(lines[1]).not.toContain('kick');
      expect(regions.has(3)).toBe(false);
      if (!lines[2]!.includes('界')) expect(regions.has(2)).toBe(false);
      if (regions.has(2)) {
        expect(lines[2]).toContain('\x1b[4m\x1b[33mkick');
        expect(lines[3]).toContain('\x1b[4m\x1b[2mkick');
        expect(regions.get(2).start).toBe(visibleWidth(lines[2]!.split('kick')[0]!));
      } else {
        expect(width).toBeLessThan(90);
        expect(dye.strip(lines[2]!)).not.toMatch(/k(?:i(?:c(?:k)?)?)?$/);
      }
    }
  });

  test('expansion reads live details, full updates repaint and collapse retires kick targets', async () => {
    const state = spawn('architect');
    await state.createCouncil('25a2ef');
    const self = state.getRoster()[0]!;
    const peer = { ...self, isSelf: false, identity: { name: 'worker', lineage: ['architect'], model: 'old' } };
    state.getRoster = () => [self, peer];
    const { ui, calls, requestRender } = makeUiSpy();
    const confirm = mock();
    P2PWidgetController.renderWidget(ui, state, { selection: { view: 'compact' }, blocked: () => false, confirm });
    const widget = mountWidget(calls[0]!, requestRender);
    const click = (x: number, y = 0) => widget.handleMouse({ type: 'click', button: 'left', x, y, width: 100 });
    widget.render(100);
    peer.identity.model = 'latest';
    P2PWidgetController.renderWidget(ui, state);
    expect(requestRender).not.toHaveBeenCalled();
    click(3);
    expect(widget.render(100)[2]).toContain('latest');
    peer.identity.model = 'live';
    P2PWidgetController.renderWidget(ui, state);
    const row = widget.render(100)[2]!;
    expect(row).toContain('live');
    const x = visibleWidth(row.split('kick')[0]!);
    click(x, 2);
    expect(confirm).toHaveBeenCalledTimes(1);
    click(7);
    click(x, 2);
    expect(widget.render(100)).toHaveLength(1);
    click(x, 2);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  test('toggle uses visible cells, current geometry and hover styling in both views', async () => {
    const state = spawn('architect');
    await state.createCouncil('25a2ef');
    const { ui, calls, requestRender } = makeUiSpy();
    const selection = { view: 'compact' as 'compact' | 'full' };
    let overlay = false;
    P2PWidgetController.renderWidget(ui, state, { selection, blocked: () => false, confirm: mock() });
    const factory = calls[0]!.content as (
      tui: unknown,
      theme: Theme,
    ) => {
      render: (width: number) => string[];
      handleMouse: (event: unknown) => void;
      invalidate: () => void;
    };
    const colors = { warning: 33, text: 37, toolDiffAdded: 32, toolDiffRemoved: 31 };
    const styled = {
      ...theme,
      fg: (key: keyof typeof colors, t: string) => `\x1b[${colors[key]}m${t}\x1b[0m`,
      underline: (t: string) => `\x1b[4m${t}\x1b[24m`,
    } as Theme;
    const widget = factory({ requestRender, hasOverlay: () => overlay }, styled);
    const top = (width = 80) => widget.render(width)[0]!;
    const send = (x: number, type = 'click', width = 80) => widget.handleMouse({ type, x, y: 0, width, button: 'left' });
    for (const x of [3, 0, 1, 2, 9]) {
      expect(top()).toContain(styled.fg('toolDiffAdded', '+'));
      send(x);
      send(x);
      expect(dye.strip(top())).toStartWith('┏━ [-] 25a2ef ━');
      expect(top()).toContain(styled.fg('toolDiffRemoved', '-'));
      send(3 + x);
      expect(selection.view).toBe('compact');
    }
    expect(top()).toContain(styled.fg('text', '['));
    send(3, 'move');
    expect(top()).toContain(styled.fg('warning', ']'));
    expect(top()).toContain(styled.underline(dye.colorize('25a2ef', { fg: 'green' })));
    expect(top()).toContain(styled.fg('toolDiffAdded', '+'));
    await Bun.sleep(800);
    expect(top()).toContain(styled.fg('text', ']'));
    send(10);
    overlay = true;
    send(0);
    overlay = false;
    widget.invalidate();
    send(0);
    spyOn(state, 'getCouncilName').mockReturnValue('界界');
    top(8);
    send(0);
    send(8, 'click', 8);
    expect(selection.view).toBe('compact');
    send(7, 'click', 8);
    expect(selection.view).toBe('full');
    top();
    send(3, 'move');
    expect(top()).toContain(styled.fg('warning', '['));
    send(2, 'move');
    expect(top()).toContain(styled.fg('text', '['));
  });

  test('mouse targets only current enabled cells; resets hover on movement, expiry and invalidation', async () => {
    const state = spawn('me', { detectMux: () => ({ mux: 'tmux', paneId: '%1' }) });
    await state.createCouncil('team');
    const self = state.getRoster()[0]!;
    const peer = (name: string, lineage = ['me']) => ({ ...self, isSelf: false, identity: { name, lineage } });
    const a = peer('界界'),
      b = peer('b'),
      manual = peer('manual', []);
    let roster = [self, a, manual, b];
    state.getRoster = () => roster;
    const { ui, calls, requestRender } = makeUiSpy();
    let overlay = false,
      blocked = false;
    const opened: string[] = [];
    P2PWidgetController.renderWidget(ui, state, { blocked: () => blocked, confirm: m => opened.push(m.identity.name) });
    const factory = calls[0]!.content as (
      tui: unknown,
      theme: Theme,
    ) => { render: (w: number) => string[]; handleMouse: (e: unknown) => void; dispose: () => void; invalidate: () => void };
    const widget = factory({ requestRender, hasOverlay: () => overlay }, {
      ...theme,
      fg: (c: string, t: string) => '\x1b[' + (c === 'accent' ? 34 : 33) + 'm' + t + '\x1b[0m',
      underline: (t: string) => t,
    } as Theme);
    const row = () => widget.render(90)[2]!;
    const x = visibleWidth(row().split('kick')[0]!);
    const send = (type = 'click', y = 2, col = x, width = 90, button = 'left') => widget.handleMouse({ type, y, x: col, width, button });
    send();
    expect(opened).toEqual(['界界']);
    send('move');
    expect(row()).toContain('\x1b[34mkick');
    send('move', 3);
    expect(row()).toContain('\x1b[33mkick');
    send('move');
    expect(row()).toContain('\x1b[34mkick');
    await Bun.sleep(800);
    expect(row()).toContain('\x1b[33mkick');
    send('click', 3);
    send('click', 1);
    send('click', 2, x - 1);
    send('click', 2, x + 4);
    send('click', 2, x, 90, 'right');
    overlay = true;
    send();
    overlay = false;
    blocked = true;
    send();
    blocked = false;
    widget.render(10);
    send();
    send('click', 2, x, 10);
    row();
    send('press');
    roster = [self, b, manual, a];
    P2PWidgetController.renderWidget(ui, state);
    send();
    row();
    send();
    expect(opened).toEqual(['界界']);
    send('press');
    roster = roster.map(entry => ({ ...entry, identity: { ...entry.identity } }));
    P2PWidgetController.renderWidget(ui, state);
    row();
    send('release');
    send();
    widget.invalidate();
    send();
    row();
    widget.dispose();
    send();
    expect(opened).toEqual(['界界', 'b']);
  });

  describe('context meter', () => {
    type Context = { tokens: number | null; contextWindow: number } | undefined;
    const rosterOf = (state: P2pCouncilState, members: { name: string; context?: Context; model?: string; harness?: 'claude' }[]) =>
      spyOn(state, 'getRoster').mockReturnValue(
        members.map(({ name, context, model, harness }) => ({
          identity: { name, model, harness, context },
          connectionType: 'client' as const,
          isSelf: false,
          status: { kind: 'idle' as const, since: 0 },
        })),
      );
    const rows = (state: P2pCouncilState, width: number) => P2PWidgetController.renderLines(state, theme, width).slice(1, -1);
    const plain = (lines: string[]) => lines.map(line => dye.strip(line).trimEnd());
    const cyan = '\x1b[38;2;';

    test('renders the full Spawn-style meter with cyan percentage', () => {
      const state = spawn('m');
      const roster = rosterOf(state, [{ name: 'a', context: { tokens: 125_000, contextWindow: 500_000 } }]);
      dye.setEnabled(true);
      try {
        const [row = ''] = rows(state, 80);
        expect(dye.strip(row)).toContain('ctx ▰▰▱▱▱▱▱▱ 25% (500k)');
        expect(dye.strip(row)).not.toContain('(500k) ');
        expect(row).toContain(dye.colorize('25%', { fg: dye.hex(COMMON_COLORS.shinyCyan) }));
        expect(row.includes(cyan)).toBe(true);
      } finally {
        dye.setEnabled(undefined);
        roster.mockRestore();
      }
    });

    test('uses Spawn pressure thresholds and decimal precision', () => {
      const state = spawn('m');
      const colors: Record<string, string> = {};
      const colorTheme = { fg: (color: string, text: string) => `<${color}>${text}</${color}>`, bold: (t: string) => t } as Theme;
      const roster = rosterOf(state, [
        { name: 'a', context: { tokens: 4, contextWindow: 1000 } },
        { name: 'b', context: { tokens: 200, contextWindow: 1000 } },
        { name: 'c', context: { tokens: 201, contextWindow: 1000 } },
        { name: 'd', context: { tokens: 500, contextWindow: 1000 } },
        { name: 'e', context: { tokens: 501, contextWindow: 1000 } },
      ]);
      try {
        const lines = P2PWidgetController.renderLines(state, colorTheme, 100).slice(1, -1);
        for (const [i, name] of ['a', 'b', 'c', 'd', 'e'].entries()) colors[name] = /<(\w+)>▰/.exec(lines[i] ?? '')?.[1] ?? '';
        expect(colors).toEqual({ a: 'success', b: 'success', c: 'warning', d: 'warning', e: 'error' });
        const text = plain(lines);
        expect(text[0]).toContain('0.4%');
        expect(text[2]).toContain('20.1%');
        expect(text[1]).toContain(' 20% ');
      } finally {
        roster.mockRestore();
      }
    });

    test('keeps cyan percentage at every width and never rounds narrow values to integers', () => {
      const state = spawn('m');
      const roster = rosterOf(state, [
        { name: 'a', context: { tokens: 125, contextWindow: 1000 } },
        { name: 'b', context: { tokens: 4, contextWindow: 1000 } },
      ]);
      dye.setEnabled(true);
      try {
        for (const width of [80, 44, 40, 30, 17]) {
          const [first = '', second = ''] = rows(state, width);
          expect(first).toContain(dye.colorize('12.5%', { fg: dye.hex(COMMON_COLORS.shinyCyan) }));
          expect(second).toContain(dye.colorize('0.4%', { fg: dye.hex(COMMON_COLORS.shinyCyan) }));
        }
      } finally {
        dye.setEnabled(undefined);
        roster.mockRestore();
      }
    });

    test('contracts window, label, then bar for the whole roster before touching the model', () => {
      const state = spawn('m');
      const roster = rosterOf(state, [
        { name: 'aa', model: 'mm', context: { tokens: 50, contextWindow: 100 } },
        { name: 'bb', model: 'mm', context: { tokens: null, contextWindow: 100 } },
        { name: 'cc', model: 'mm' },
      ]);
      try {
        const at = (width: number) => plain(rows(state, width));
        expect(at(60)).toEqual([' ●  [pi]  aa  mm  ctx ▰▰▰▰▱▱▱▱ 50% (100)', ' ●  [pi]  bb  mm  ctx ?', ' ●  [pi]  cc  mm']);
        expect(at(33)).toEqual([' ● [pi] aa mm ctx ▰▰▰▰▱▱▱▱ 50%', ' ● [pi] bb mm ctx ?', ' ● [pi] cc mm']);
        expect(at(29)).toEqual([' ● [pi] aa mm ▰▰▰▰▱▱▱▱ 50%', ' ● [pi] bb mm ?', ' ● [pi] cc mm']);
        expect(at(19)).toEqual([' ● [pi] aa mm 50%', ' ● [pi] bb mm ?', ' ● [pi] cc mm']);
        const tight = at(17);
        expect(tight[0]).toMatch(/mm 50%$|m… 50%$|… 50%$/);
        expect(tight[1]).toMatch(/\?$/);
      } finally {
        roster.mockRestore();
      }
    });

    test('distinguishes unknown usage from a missing snapshot and invalid windows', () => {
      const state = spawn('m');
      const roster = rosterOf(state, [
        { name: 'a', context: { tokens: null, contextWindow: 100 } },
        { name: 'b', context: { tokens: 10, contextWindow: 0 } },
        { name: 'c' },
      ]);
      try {
        const [a, b, c] = plain(rows(state, 80));
        expect(a).toMatch(/a\s+ctx \?$/);
        expect(b).toMatch(/b\s+ctx \?$/);
        expect(c).toMatch(/c$/);
        expect(a).not.toContain('0%');
        const [compactA, , compactC] = plain(rows(state, 12));
        expect(compactA).toMatch(/\?$/);
        expect(compactA).not.toContain('ctx');
        expect(compactC).not.toMatch(/\?|%/);
      } finally {
        roster.mockRestore();
      }
    });

    test('never overflows across narrow widths with mixed rows and wide names', () => {
      const state = spawn('m');
      const roster = rosterOf(state, [
        { name: '界界界界界界界界', model: 'provider/long-model-id', harness: 'claude', context: { tokens: 1_234_567, contextWindow: 2_000_000 } },
        { name: 'b', model: 'x', context: { tokens: null, contextWindow: 1 } },
        { name: 'c', context: undefined },
      ]);
      try {
        for (let width = 40; width >= 0; width--) {
          const lines = P2PWidgetController.renderLines(state, theme, width);
          expect(lines.every(line => visibleWidth(line) <= width)).toBe(true);
        }
        expect(plain(rows(state, 40))[0]).toMatch(/61\.7%$/);
      } finally {
        roster.mockRestore();
      }
    });
  });

  test('renders each border fill as one ANSI run and bounds the width cache', async () => {
    const { ui, calls } = makeUiSpy();
    const host = spawn('border-agent', { onChange: () => P2PWidgetController.renderWidget(ui, host) });
    await host.createCouncil('border-council');
    const widget = mountWidget(calls.at(-1)!);
    const lines = widget.render(100);
    const bottom = lines.at(-1)!;
    // corner + one fill run + label + corner: far fewer escapes than one per glyph.
    expect(bottom.split('\x1b[').length - 1).toBeLessThan(12);
    expect(dye.strip(bottom)).toMatch(/^┗━+1 member ┛$/);
    expect(visibleWidth(bottom)).toBe(100);

    const first = widget.render(100);
    widget.render(90);
    widget.render(80);
    expect(widget.render(100)).not.toBe(first);
    expect(widget.render(80)).toBe(widget.render(80));
    const enabled = dye.enabled;
    try {
      dye.setEnabled(false);
      expect(widget.render(100).at(-1)).toBe(dye.strip(bottom));
      dye.setEnabled(true);
      expect(widget.render(100).at(-1)).toStartWith('\x1b[');
    } finally {
      dye.setEnabled(enabled);
    }
  });
});
