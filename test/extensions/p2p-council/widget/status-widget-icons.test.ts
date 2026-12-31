import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { dye } from '@0xkahi/cli-dye';
import type { Theme } from '@earendil-works/pi-coding-agent';
import * as tui from '@earendil-works/pi-tui';
import { TuiMainScreen, visibleWidth } from '@earendil-works/pi-tui';
import type { P2pCouncilState, P2pRosterEntry } from '../../../../src/extensions/p2p-council/p2p-council-state';
import type { P2pHarness } from '../../../../src/extensions/p2p-council/protocol.types';
import { HarnessIcons } from '../../../../src/extensions/p2p-council/widget/harness-icons';
import { P2PWidgetController } from '../../../../src/extensions/p2p-council/widget/status-widget-controller';

const theme = {
  underline: (text: string) => text,
  fg: (_color: string, text: string) => text,
  bold: (text: string) => text,
} as Theme;
const ESC = String.fromCharCode(27);
const IMAGE = `${ESC}_G`;
const ADVANCE = `${ESC}[2C`;
const DELETE = new RegExp(`${ESC}_Ga=d`);
const APC = new RegExp(`${ESC}_G[^${ESC}]*${ESC}\\\\`, 'g');
const ADVANCE_TWO = new RegExp(`${ESC}\\[2C`, 'g');
let previous: ReturnType<typeof tui.getCapabilities>;

beforeEach(() => {
  previous = tui.getCapabilities();
  tui.setCapabilities({ ...previous, images: 'kitty' });
  HarnessIcons.reset();
});
afterEach(() => {
  tui.setCapabilities(previous);
  tui.resetCapabilitiesCache();
  HarnessIcons.reset();
});

const member = (name: string, harness?: P2pHarness, model = 'model'): P2pRosterEntry => ({
  identity: { name, harness, model, context: { tokens: 10, contextWindow: 100 } },
  connectionType: 'client',
  isSelf: false,
  status: { kind: 'idle', since: 0 },
});

function mount(initial: P2pRosterEntry[], host?: unknown, compact = false) {
  let roster = initial;
  const state = {
    getSelfName: () => 'self',
    canManageMembers: () => true,
    isConnected: () => true,
    getCouncilName: () => 'council',
    getRoster: () => roster,
  } as unknown as P2pCouncilState;
  const calls: { content: unknown }[] = [];
  const ui = { setWidget: (_key: string, content: unknown) => calls.push({ content }) } as never;
  const written: string[] = [];
  const requestRender = mock(() => {});
  P2PWidgetController.renderWidget(ui, state, compact ? { selection: { view: 'compact' }, blocked: () => false, confirm: mock() } : undefined);
  const factory = calls[0]?.content as (
    t: unknown,
    theme: Theme,
  ) => { render: (w: number) => string[]; handleMouse: (event: unknown) => void; dispose?: () => void };
  const widget = factory(host ?? { requestRender, terminal: { write: (data: string) => written.push(data) } }, theme);
  return {
    widget,
    written,
    requestRender,
    update(next: P2pRosterEntry[]) {
      roster = next;
      P2PWidgetController.renderWidget(ui, state);
    },
  };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 30));
const plain = (line: string) => dye.strip(line.replace(APC, '').replace(ADVANCE_TWO, '  '));
const deletions = (lines: string[]) => lines.join('').match(new RegExp(`${ESC}_Ga=d[^${ESC}]*`, 'g')) ?? [];
const idsOf = (lines: string[]) => lines.flatMap(line => [...line.matchAll(/,i=(\d+)[,;]/g)].map(match => match[1]));

describe('status widget harness icons', () => {
  test('compact icons share a line, wrap, move columns, and clear under overlays', async () => {
    let overlay = false;
    const pi = member('self');
    const claude = member('peer', 'claude');
    const codex = member('other', 'codex');
    const { widget, update } = mount([pi, claude, codex], { requestRender: mock(), hasOverlay: () => overlay }, true);
    expect(widget.render(80).map(plain)).toEqual(['[+] council  self  [pi] +1  [claude] +1  [codex] +1']);
    await settle();
    const ready = widget.render(80);
    expect(ready.map(plain)).toEqual(['[+] council  self     +1     +1     +1']);
    expect(new Set(idsOf(ready)).size).toBe(3);
    update([pi, codex]);
    expect(deletions(widget.render(80))).toHaveLength(2);
    expect(deletions(widget.render(80))).toHaveLength(0);
    const wrapped = widget.render(17);
    expect(wrapped.map(plain)).toEqual(['[+] council  self', '   +1     +1']);
    expect(deletions(wrapped)).toHaveLength(2);
    overlay = true;
    expect(deletions(widget.render(17))).toHaveLength(2);
    expect(widget.render(17).join('')).not.toContain(IMAGE);
    overlay = false;
    expect(widget.render(17)[1]).toContain(ADVANCE);
    update([pi]);
    expect(widget.render(80).map(plain)).toEqual(['[+] council  self     +1']);
  });

  test('switching during a load renders current members and retires full slots on collapse', async () => {
    const { widget } = mount([member('self'), member('other')], undefined, true);
    widget.render(80);
    const toggle = () => widget.handleMouse({ type: 'click', button: 'left', x: 3, y: 0, width: 80 });
    toggle();
    widget.render(80);
    await settle();
    const full = widget.render(80);
    expect(new Set(idsOf(full)).size).toBe(2);
    toggle();
    expect(deletions(widget.render(80))).toHaveLength(2);
    const compact = widget.render(80);
    expect(compact.map(plain)).toEqual(['[+] council  self     +2']);
    expect(idsOf(full)).not.toContain(idsOf(compact)[0]);
  });

  test('compact ignores pending loads for removed groups', async () => {
    const { widget, update, requestRender } = mount([member('peer', 'claude')], undefined, true);
    widget.render(80);
    update([member('self')]);
    requestRender.mockClear();
    await settle();
    expect(requestRender).not.toHaveBeenCalled();
    expect(widget.render(80).map(plain)).toEqual(['[+] council  self  [pi] +1']);
    widget.dispose?.();
  });

  test('kick aligns after wide names and both icon and badge slots', async () => {
    const { widget } = mount([member('界界'), member('x', 'claude')]);
    for (const icons of [false, true]) {
      const lines = widget.render(80).slice(1, -1);
      expect(lines[0]?.includes(IMAGE)).toBe(icons);
      const positions = lines.map(row => visibleWidth(plain(row).split('kick')[0] ?? ''));
      expect(positions[0]).toBe(positions[1]);
      expect(lines.every(line => plain(line).endsWith('kick'))).toBe(true);
      if (!icons) await settle();
    }
  });

  test('uses text badges without Kitty support and never loads assets', async () => {
    tui.setCapabilities({ ...previous, images: null });
    const { widget, requestRender } = mount([member('a'), member('b', 'claude'), member('c', 'codex')]);
    expect(widget.render(80).join('')).not.toContain(IMAGE);
    await settle();
    expect(requestRender).not.toHaveBeenCalled();
    expect(plain(widget.render(80)[2] ?? '')).toContain('[claude]');
    expect(plain(widget.render(80)[3] ?? '')).toContain('[codex]');
  });

  test('swaps badges for aligned icons after a successful load and requests a redraw', async () => {
    const { widget, requestRender } = mount([member('aa'), member('bb', 'claude'), member('cc', 'gemini'), member('dd', 'codex')]);
    const before = widget.render(80);
    expect(before.join('')).not.toContain(IMAGE);
    await settle();
    expect(requestRender).toHaveBeenCalled();
    const lines = widget.render(80);
    const rows = lines.slice(1, -1);
    expect(rows.every(row => row.includes(IMAGE) && row.includes(ADVANCE))).toBe(true);
    expect(rows.join('')).not.toMatch(/\[(pi|claude|gemini|codex)\]/);
    expect(new Set(idsOf(rows)).size).toBe(4);
    // Text columns align: the model starts at the same column on every row (image is two cells).
    const columns = rows.map(row => visibleWidth(plain(row).split('model')[0] ?? ''));
    expect(new Set(columns).size).toBe(1);
    expect(lines.every(line => visibleWidth(plain(line)) <= 80)).toBe(true);
  });

  test('repeated harnesses keep independent slots and removal deletes only the removed icon once', async () => {
    const { widget, update } = mount([member('a'), member('b'), member('c')]);
    widget.render(80);
    await settle();
    const full = widget.render(80);
    const [idA, idB, idC] = idsOf(full.slice(1, -1));
    expect(new Set([idA, idB, idC]).size).toBe(3);
    expect(widget.render(80)).toBe(full);
    expect(full.join('')).not.toMatch(DELETE);

    update([member('a'), member('c')]);
    const after = widget.render(80);
    expect(after[0]).toContain(`i=${idB}`);
    expect(after[0]).toMatch(DELETE);
    expect(after.slice(1, -1).map(row => idsOf([row])[0])).toEqual([idA, idC]);
    const next = widget.render(80);
    expect(next.join('')).not.toMatch(DELETE);
    expect(next).not.toBe(after);
    expect(widget.render(80)).toBe(next);
  });

  test('cache hits neither skip nor replay one-shot deletion across width changes', async () => {
    const { widget } = mount([member('a'), member('b', 'claude')]);
    widget.render(80);
    await settle();
    const wide = widget.render(80);
    expect(wide.join('')).toContain(IMAGE);
    const tiny = widget.render(1);
    expect(tiny.join('')).toMatch(DELETE);
    expect(widget.render(1).join('')).not.toMatch(DELETE);
    const restored = widget.render(80);
    expect(restored).toBe(wide);
    expect(restored.join('')).toContain(IMAGE);
    // The restored icons are armed again: shrinking deletes them again, exactly once.
    expect(widget.render(1).join('')).toMatch(DELETE);
    expect(widget.render(1).join('')).not.toMatch(DELETE);
  });

  test('keeps rows within width and never truncates the image across narrow widths', async () => {
    const { widget } = mount([member('aa', undefined, 'provider/long-model'), member('bb', 'claude')]);
    widget.render(80);
    await settle();
    for (let width = 60; width >= 0; width--) {
      const lines = widget.render(width);
      expect(lines.every(line => visibleWidth(plain(line)) <= width)).toBe(true);
      for (const row of lines.slice(1, -1)) {
        const images = row.split(IMAGE).length - 1;
        if (images > 0) expect(row.match(new RegExp(`${ESC}\\[2C`, 'g'))?.length).toBe(images);
      }
    }
  });

  test('replacement and reorder keep one image per row', async () => {
    const { widget, update } = mount([member('a'), member('b', 'claude')]);
    widget.render(80);
    await settle();
    widget.render(80);
    update([member('b', 'claude'), member('a')]);
    const reordered = widget.render(80).slice(1, -1);
    expect(reordered.every(row => (row.match(new RegExp(`${ESC}_G`, 'g'))?.length ?? 0) === 1)).toBe(true);
    expect(plain(reordered[0] ?? '')).toContain('b');
    update([member('b', 'gemini')]);
    const replaced = widget.render(80);
    expect(replaced[0]).toMatch(DELETE);
    expect(replaced.slice(1, -1)).toHaveLength(1);
  });

  test('disposal deletes remaining images outside render and ignores late completion', async () => {
    const { widget, written, requestRender } = mount([member('a')]);
    widget.render(80);
    await settle();
    widget.render(80);
    requestRender.mockClear();
    widget.dispose?.();
    expect(written.join('')).toMatch(DELETE);
    widget.dispose?.();
    expect(written.filter(data => DELETE.test(data))).toHaveLength(1);
    expect(requestRender).not.toHaveBeenCalled();
  });

  test('a load that completes after its harness left the roster does not redraw', async () => {
    const { widget, update, requestRender } = mount([member('a', 'claude')]);
    widget.render(80);
    update([member('b', 'pi')]);
    requestRender.mockClear();
    await settle();
    expect(requestRender).not.toHaveBeenCalled();
  });
  describe('slot lifecycle', () => {
    test('keeps pending harnesses as badges beside ready icons and aligned', async () => {
      let release: (module: { default: string }) => void = () => {};
      const real = HarnessIcons.defaultLoader;
      HarnessIcons.defaultLoader = async harness => {
        if (harness === 'claude') return new Promise(resolve => (release = resolve));
        return real(harness);
      };
      try {
        const { widget, requestRender } = mount([member('aa'), member('bb', 'claude')]);
        widget.render(80);
        await settle();
        const mixed = widget.render(80).slice(1, -1);
        expect(mixed[0]).toContain(IMAGE);
        expect(mixed[1]).not.toContain(IMAGE);
        expect(plain(mixed[1] ?? '')).toContain('[claude]');
        const nameColumn = (row: string) => visibleWidth(plain(row).split('model')[0] ?? '');
        expect(nameColumn(mixed[0] ?? '')).toBe(nameColumn(mixed[1] ?? ''));
        requestRender.mockClear();
        release((await import('../../../../src/extensions/p2p-council/widget/icons/claude-icon')) as { default: string });
        await settle();
        expect(requestRender).toHaveBeenCalled();
        expect(
          widget
            .render(80)
            .slice(1, -1)
            .every(row => row.includes(IMAGE)),
        ).toBe(true);
      } finally {
        HarnessIcons.defaultLoader = real;
      }
    });

    test('deletes the old image once when a name changes harness', async () => {
      const { widget, update } = mount([member('a'), member('b', 'claude')]);
      widget.render(80);
      await settle();
      const before = widget.render(80);
      const [oldId] = idsOf(before.slice(1, -1));
      update([member('a', 'claude'), member('b', 'claude')]);
      const swapped = widget.render(80);
      expect(deletions(swapped)).toHaveLength(1);
      expect(swapped[0]).toContain(`i=${oldId}`);
      const rows = swapped.slice(1, -1);
      expect(rows.every(row => row.includes(IMAGE))).toBe(true);
      expect(idsOf(rows)).not.toContain(oldId);
      expect(deletions(widget.render(80))).toHaveLength(0);
    });

    test('deletes a moved icon once and keeps one image per row', async () => {
      const { widget, update } = mount([member('a'), member('b')]);
      widget.render(80);
      await settle();
      const first = widget.render(80);
      const [idA, idB] = idsOf(first.slice(1, -1));
      update([member('b'), member('a')]);
      const moved = widget.render(80);
      expect(deletions(moved)).toHaveLength(2);
      expect(idsOf(moved.slice(1, -1))).toEqual([idB, idA]);
      expect(deletions(widget.render(80))).toHaveLength(0);
    });

    test('rebuilds when Kitty support changes instead of serving stale cached rows', async () => {
      const { widget } = mount([member('a')]);
      widget.render(80);
      await settle();
      const icons = widget.render(80);
      expect(widget.render(80)).toBe(icons);
      tui.setCapabilities({ ...previous, images: null });
      const text = widget.render(80);
      expect(text.join('')).not.toContain('_Ga=T');
      expect(plain(text[1] ?? '')).toContain('[pi]');
      expect(deletions(text)).toHaveLength(1);
      expect(deletions(widget.render(80))).toHaveLength(0);
      tui.setCapabilities({ ...previous, images: 'kitty' });
      expect(widget.render(80).slice(1, -1)[0]).toContain(IMAGE);
    });
  });

  describe('with the pi-tui compositor and an overlay', () => {
    const terminal = {
      columns: 80,
      rows: 8,
      kittyProtocolActive: false,
      start() {},
      stop() {},
      write() {},
      moveBy() {},
      hideCursor() {},
      showCursor() {},
      clearLine() {},
      clearFromCursor() {},
      clearScreen() {},
      setTitle() {},
      setProgress() {},
      setProgramStatus() {},
      async drainInput() {},
    };
    const overlay = (rows: number, label = 'OVERLAY') => ({
      render: (width: number) => Array.from({ length: rows }, (_, index) => `${label}${index}`.padEnd(width, '.')),
      invalidate() {},
    });
    const composite = (host: TuiMainScreen, lines: string[], height = 8) =>
      (host as unknown as { compositeOverlays: (lines: string[], width: number, height: number) => string[] }).compositeOverlays(lines, 80, height);
    const frame = (widget: { render: (width: number) => string[] }) => ['editor', '', '', ...widget.render(80)];
    const readable = (lines: string[], rows: number, label = 'OVERLAY') =>
      Array.from({ length: rows }, (_, index) => index).every(index => lines.some(line => dye.strip(line).includes(`${label}${index}.`)));

    async function ready() {
      const host = new TuiMainScreen(terminal as never);
      const mounted = mount([member('a'), member('b', 'claude'), member('c', 'gemini')], host);
      mounted.widget.render(80);
      await settle();
      mounted.widget.render(80);
      return { host, ...mounted };
    }

    test('characterizes the compositor: an icon beside a centered overlay drops that overlay row', async () => {
      const { host, widget } = await ready();
      const lines = frame(widget);
      expect(lines.join('')).toContain(IMAGE);
      host.showOverlay(overlay(4) as never, { anchor: 'center', width: 20 });
      // Bypass the widget's own fallback: composite the icon frame as it would be without it.
      expect(readable(composite(host, lines), 4)).toBe(false);
    });

    test('keeps every overlay row readable from the first frame with unchanged column widths', async () => {
      const { host, widget } = await ready();
      const iconFrame = frame(widget);
      const columnOf = (line: string) => visibleWidth(plain(line).split('model')[0] ?? '');
      const iconColumns = iconFrame.slice(4, -1).map(columnOf);
      host.showOverlay(overlay(4) as never, { anchor: 'center', width: 20 });

      const first = frame(widget);
      expect(deletions(first)).toHaveLength(3);
      const composited = composite(host, first);
      expect(readable(composited, 4)).toBe(true);
      expect(first.slice(4, -1).map(columnOf)).toEqual(iconColumns);
      expect(first.slice(4, -1).join('')).not.toMatch(/\[(pi|claude|gemini)\]/);

      const second = frame(widget);
      expect(second.slice(4)).toEqual(first.slice(4));
      expect(deletions(second)).toHaveLength(0);
      expect(readable(composite(host, second), 4)).toBe(true);
    });

    test('a centered overlay covering the icons and cleanup row stays readable until close', async () => {
      const { host, widget } = await ready();
      const handle = host.showOverlay(overlay(6) as never, { anchor: 'center', width: 80 });
      const first = frame(widget);
      expect(first[3]).toMatch(DELETE);
      expect(readable(composite(host, first), 6)).toBe(true);
      expect(readable(composite(host, frame(widget)), 6)).toBe(true);
      handle.hide();
      expect(
        frame(widget)
          .slice(4, -1)
          .every(row => row.includes(IMAGE)),
      ).toBe(true);
    });

    test('restores icons when the overlay closes and deletes again on the next open', async () => {
      const { host, widget } = await ready();
      const before = frame(widget);
      const handle = host.showOverlay(overlay(4) as never, { anchor: 'center', width: 20 });
      frame(widget);
      handle.hide();
      const restored = frame(widget);
      expect(restored.slice(4, -1).every(row => row.includes(IMAGE))).toBe(true);
      expect(idsOf(restored.slice(4, -1)).length).toBe(3);
      expect(deletions(restored)).toHaveLength(0);
      expect(new Set(idsOf(restored.slice(4, -1))).size).toBe(3);
      expect(restored.slice(4, -1).map(plain)).toEqual(before.slice(4, -1).map(plain));
      host.showOverlay(overlay(4) as never, { anchor: 'center', width: 20 });
      expect(deletions(frame(widget))).toHaveLength(3);
    });

    test('control: an overlay clear of the widget rows leaves the widget text and overlay intact', async () => {
      const { host, widget } = await ready();
      const base = frame(widget);
      host.showOverlay(overlay(2) as never, { anchor: 'top-left', width: 20 });
      const lines = frame(widget);
      const composited = composite(host, lines, 12);
      expect(readable(composited, 2)).toBe(true);
      expect(lines.slice(4, -1).map(plain)).toEqual(base.slice(4, -1).map(plain));
    });
  });
});
