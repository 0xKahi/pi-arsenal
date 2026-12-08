import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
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

const theme = {
  fg: (_color: string, text: string) => `\x1b[32m${text}\x1b[0m`,
  bold: (text: string) => text,
} as Theme;

function makeDeps(overrides: Partial<P2pCouncilStateDeps> & { name: string; registry: CouncilRegistry }): P2pCouncilStateDeps {
  return {
    identity: { name: overrides.name, description: undefined, cwd: `/tmp/${overrides.name}` },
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
    ui: {
      setWidget: (key: string, content: unknown, options: unknown) => calls.push({ key, content, options }),
      setFooter: () => {
        throw new Error('setFooter must never be called by the status widget controller');
      },
    } as never,
  };
}

function renderCall(call: { content: unknown }, width: number): string[] {
  expect(typeof call.content).toBe('function');
  const component = (call.content as (tui: unknown, theme: Theme) => { render: (width: number) => string[]; invalidate: () => void })({}, theme);
  component.invalidate();
  return component.render(width);
}

function plain(value: string): string {
  return value.replace(/\x1b\[[0-9;]*m/g, '');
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

  test('hides and clears the stable below-editor widget when disconnected', () => {
    const state = spawn('agent-a');
    const { ui, calls } = makeUiSpy();
    P2PWidgetController.renderWidget(ui, state);
    P2PWidgetController.clearWidget(ui);
    expect(calls).toEqual([
      { key: STATUS_WIDGET_KEY, content: undefined, options: { placement: 'belowEditor' } },
      { key: STATUS_WIDGET_KEY, content: undefined, options: { placement: 'belowEditor' } },
    ]);
  });

  test('registers a stateless component factory and renders aligned open rows at normal width', async () => {
    const host = spawn('agent-a');
    await host.createCouncil('widget-council');
    const entry = registry.read('widget-council');
    if (!entry) throw new Error('missing council');
    const client = spawn('longer-agent');
    await client.joinCouncil(entry);
    await Bun.sleep(20);

    const { ui, calls } = makeUiSpy();
    P2PWidgetController.renderWidget(ui, host);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.key).toBe(STATUS_WIDGET_KEY);
    expect(calls[0]?.options).toEqual({ placement: 'belowEditor' });

    const lines = renderCall(calls[0]!, 80);
    expect(lines[0]).toContain('widget-council');
    expect(lines.at(-1)).toContain('2 members');
    expect(lines.every(line => visibleWidth(line) <= 80)).toBe(true);
    expect(visibleWidth(lines[0] ?? '')).toBe(80);
    expect(visibleWidth(lines.at(-1) ?? '')).toBe(80);
    expect(lines.slice(1, -1).every(line => !plain(line).includes('┃'))).toBe(true);
    expect(lines.join('\n')).toContain('gpt-5.6-sol');

    const rows = lines.slice(1, -1).map(plain);
    expect(rows[0]?.indexOf('gpt-5.6-sol')).toBe(rows[1]?.indexOf('gpt-5.6-sol'));
    expect(rows[0]).toContain('[pi]');
    expect(rows[1]).toContain('[pi]');
  });

  test('renders colored mixed harness badges and aligns columns by display width', () => {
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
      expect(pi).toContain('\x1b[38;2;77;154;191m[');
      expect(pi).toContain('\x1b[38;2;240;144;130mp');
      expect(pi).toContain('\x1b[38;2;241;190;88mi');
      expect(pi).toContain('\x1b[38;2;77;154;191m]');
      expect(claude).toContain('\x1b[38;2;217;119;87m[claude]');
      const piRow = plain(pi);
      const claudeRow = plain(claude);
      const geminiRow = plain(gemini);
      expect(gemini).not.toBe(geminiRow);
      expect(piRow).toStartWith(' ●  [pi]      界界');
      expect(claudeRow).toStartWith(' ●  [claude]  peer');
      expect(geminiRow).toStartWith(' ●  [gemini]  advisor');
      const column = (row: string, field: string) => visibleWidth(row.slice(0, row.indexOf(field)));
      expect(column(piRow, 'model-a')).toBe(column(claudeRow, 'model-b'));
      expect(column(piRow, 'model-a')).toBe(column(geminiRow, 'model-c'));
      expect(column(piRow, '[#')).toBe(column(claudeRow, '[#'));
      expect(column(piRow, '17%')).toBe(column(claudeRow, '100%'));

      const narrow = P2PWidgetController.renderLines(state, theme, 17);
      expect(narrow.every(line => visibleWidth(line) <= 17)).toBe(true);
      expect(plain(narrow[1] ?? '')).toBe('● [pi]     … 17%');
      expect(plain(narrow[2] ?? '')).toBe('● [claude] … 100%');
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
      expect(plain(row)).toBe('● [claude] c');
    } finally {
      roster.mockRestore();
    }
  });

  test('expands only borders on a wide terminal and uses a singular member label', async () => {
    const state = spawn('solo');
    await state.createCouncil('wide-council');
    const { ui, calls } = makeUiSpy();
    P2PWidgetController.renderWidget(ui, state);

    const normal = renderCall(calls[0]!, 80);
    const wide = renderCall(calls[0]!, 180);
    expect(visibleWidth(wide[0] ?? '')).toBe(180);
    expect(visibleWidth(wide.at(-1) ?? '')).toBe(180);
    expect(wide.at(-1)).toContain('1 member ');
    expect(plain(wide[1] ?? '')).toBe(plain(normal[1] ?? ''));
    expect(plain(wide[1] ?? '')).toStartWith(' ●  [pi]  solo  gpt-5.6-sol  [');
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
    const narrow = plain(renderCall(calls[0]!, 24)[1] ?? '');
    expect(narrow).toStartWith('● [pi] agent-');
    expect(narrow).toEndWith('… 17%');
    expect(plain(renderCall(calls[0]!, 12)[1] ?? '')).toBe('● [pi] … 17%');
    expect(plain(renderCall(calls[0]!, 5)[1] ?? '')).toBe('●[pi]');
    expect(plain(renderCall(calls[0]!, 1)[1] ?? '')).toBe('●');
  });

  test('handles Unicode names, ANSI styling, absent values, and factory replacement after roster changes', async () => {
    const { ui, calls } = makeUiSpy();
    const host = spawn('界界-agent', {
      getModelId: () => undefined,
      getContextSnapshot: () => undefined,
      onChange: () => P2PWidgetController.renderWidget(ui, host),
    });
    await host.createCouncil('unicode-council');
    const firstFactory = calls.at(-1)?.content;
    expect(typeof firstFactory).toBe('function');

    const entry = registry.read('unicode-council');
    if (!entry) throw new Error('missing council');
    const client = spawn('client-é');
    await client.joinCouncil(entry);
    await Bun.sleep(20);
    expect(calls.at(-1)?.content).not.toBe(firstFactory);
    const lines = renderCall(calls.at(-1)!, 36);
    expect(lines.every(line => visibleWidth(line) <= 36)).toBe(true);
    // Truncation can emit ANSI resets even with color disabled.
    const badgeColor = '\x1b[38;2;77;154;191m[';
    expect(lines.join('\n').includes(badgeColor)).toBe(dye.enabled);

    host.disconnect('manual');
    expect(calls.at(-1)).toEqual({ key: STATUS_WIDGET_KEY, content: undefined, options: { placement: 'belowEditor' } });
  });
});
