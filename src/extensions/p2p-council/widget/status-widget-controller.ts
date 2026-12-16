import { dye } from '@0xkahi/cli-dye';
import type { ExtensionUIContext, Theme } from '@earendil-works/pi-coding-agent';
import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { COMMON_COLORS } from '../../../constants';
import {
  CONTEXT_LABEL,
  contextPercent,
  formatPercent,
  renderContextBar,
  renderContextMeter,
  UNKNOWN_VALUE,
} from '../../../libs/format/context-meter.ts';
import { STATUS_WIDGET_KEY } from '../constants';
import { FormatUtil } from '../format.util';
import { HarnessCatalog } from '../harness-catalog.util.ts';
import type { P2pCouncilState, P2pRosterEntry } from '../p2p-council-state';
import { asIconKind, HarnessIcons, ICON_COLUMNS, type IconPass, newIconPass } from './harness-icons.ts';

const P2P_WIDGET_LAYOUT = {
  rowInset: 1,
  preferredGap: 2,
  minimumGap: 1,
  maximumNameWidth: 24,
  maximumModelWidth: 24,
} as const;

/** Context detail tiers, richest first: label + bar + percent + window, no window, no label, percent only. */
const CONTEXT_TIERS = 4;

interface ResolvedLayout {
  inset: number;
  gap: number;
  harnessWidth: number;
  nameWidth: number;
  modelWidth: number;
  contextTier: number;
  contextWidth: number;
  percentWidth: number;
  showContext: boolean;
}

const SHINY_CYAN = dye.hex(COMMON_COLORS.shinyCyan);
const MAX_CACHED_WIDTHS = 2;
const HORIZONTAL_GLYPH = '━';

const BORDER = {
  topLeft: '┏',
  topRight: '┓',
  bottomLeft: '┗',
  bottomRight: '┛',
  horizontal: HORIZONTAL_GLYPH,
} as const;

function borderChar(type: keyof typeof BORDER): string {
  return dye.colorize(BORDER[type], { fg: 'brightCyan' });
}

function safeWidth(width: number): number {
  return Math.max(0, Math.floor(Number.isFinite(width) ? width : 0));
}

function repeatToWidth(value: string, width: number): string {
  return value.repeat(Math.max(0, safeWidth(width)));
}

function fit(value: string, width: number, ellipsis = '…'): string {
  const bounded = safeWidth(width);
  if (bounded === 0) return '';
  return truncateToWidth(value, bounded, ellipsis);
}

function pad(value: string, width: number): string {
  const bounded = safeWidth(width);
  const truncated = fit(value, bounded);
  return `${truncated}${repeatToWidth(' ', bounded - visibleWidth(truncated))}`;
}

const cyan = (text: string) => dye.colorize(text, { fg: SHINY_CYAN });

/** Context percentage for a snapshot; undefined for unknown tokens or an invalid window. */
function entryPercent(entry: P2pRosterEntry): number | undefined {
  const context = entry.identity.context;
  return context ? contextPercent(context.tokens, context.contextWindow) : undefined;
}

/** Context field at a detail tier; blank when the member reported no snapshot. */
function contextText(entry: P2pRosterEntry, tier: number, theme: Theme, percentWidth: number): string {
  const context = entry.identity.context;
  if (!context) return '';
  const percent = entryPercent(entry);
  const labelShown = tier <= 1;
  if (percent === undefined)
    return labelShown ? `${theme.fg('dim', CONTEXT_LABEL)} ${theme.fg('dim', UNKNOWN_VALUE)}` : theme.fg('dim', UNKNOWN_VALUE);
  if (tier === 0) {
    return renderContextMeter({ percent, window: context.contextWindow }, theme, {
      formatPercentText: text => cyan(text) + ' '.repeat(Math.max(0, percentWidth - visibleWidth(text))),
    });
  }
  const parts: string[] = [];
  if (labelShown) parts.push(theme.fg('dim', CONTEXT_LABEL));
  if (tier <= 2) parts.push(renderContextBar(percent, theme));
  parts.push(cyan(`${formatPercent(percent)}%`));
  return parts.join(' ');
}

function activeFieldCount(layout: ResolvedLayout): number {
  return 1 + Number(layout.harnessWidth > 0) + Number(layout.nameWidth > 0) + Number(layout.modelWidth > 0) + Number(layout.showContext);
}

function layoutWidth(layout: ResolvedLayout): number {
  const contextWidth = layout.showContext ? layout.contextWidth : 0;
  const gapsWidth = (activeFieldCount(layout) - 1) * layout.gap;
  return layout.inset + 1 + layout.harnessWidth + layout.nameWidth + layout.modelWidth + contextWidth + gapsWidth;
}

function resolveLayout(roster: P2pRosterEntry[], harnessWidths: number[], width: number, theme: Theme): ResolvedLayout {
  const available = safeWidth(width);
  const hasContext = roster.some(entry => entry.identity.context !== undefined);
  const hasModel = roster.some(entry => Boolean(entry.identity.model));
  const percentWidth = Math.max(
    0,
    ...roster.map(entry => {
      const percent = entryPercent(entry);
      return percent === undefined ? 0 : visibleWidth(`${formatPercent(percent)}%`);
    }),
  );
  const tierWidths = Array.from({ length: CONTEXT_TIERS }, (_, tier) =>
    hasContext ? Math.max(0, ...roster.map(entry => visibleWidth(contextText(entry, tier, theme, percentWidth)))) : 0,
  );
  const layout: ResolvedLayout = {
    inset: Math.min(P2P_WIDGET_LAYOUT.rowInset, available),
    gap: P2P_WIDGET_LAYOUT.preferredGap,
    harnessWidth: Math.max(0, ...harnessWidths),
    nameWidth: Math.min(P2P_WIDGET_LAYOUT.maximumNameWidth, Math.max(0, ...roster.map(entry => visibleWidth(entry.identity.name)))),
    modelWidth: hasModel
      ? Math.min(P2P_WIDGET_LAYOUT.maximumModelWidth, Math.max(0, ...roster.map(entry => visibleWidth(entry.identity.model ?? ''))))
      : 0,
    contextTier: 0,
    contextWidth: tierWidths[0] ?? 0,
    percentWidth,
    showContext: hasContext,
  };

  const overflows = () => layoutWidth(layout) > available;
  const setTier = (tier: number) => {
    layout.contextTier = tier;
    layout.contextWidth = tierWidths[tier] ?? 0;
  };
  while (overflows() && layout.gap > P2P_WIDGET_LAYOUT.minimumGap) layout.gap--;
  while (overflows() && layout.contextTier < CONTEXT_TIERS - 1) setTier(layout.contextTier + 1);
  while (overflows() && layout.modelWidth > 1) layout.modelWidth--;
  if (overflows()) layout.modelWidth = 0;
  if (overflows()) layout.inset = 0;
  while (overflows() && layout.nameWidth > 1) layout.nameWidth--;
  if (overflows()) layout.showContext = false;
  if (overflows()) layout.nameWidth = 0;
  if (overflows()) layout.gap = 0;
  if (overflows()) layout.harnessWidth = 0;

  return layout;
}

function border(width: number, left: string, right: string, label: string, alignRight = false): string {
  const bounded = safeWidth(width);
  if (bounded === 0) return '';
  if (bounded === 1) return borderChar('horizontal');
  const innerWidth = bounded - 2;
  const fittedLabel = fit(label, innerWidth);
  const fillWidth = safeWidth(innerWidth - visibleWidth(fittedLabel));
  const fill = fillWidth > 0 ? dye.colorize(HORIZONTAL_GLYPH.repeat(fillWidth), { fg: 'brightCyan' }) : '';
  return `${left}${alignRight ? `${fill}${fittedLabel}` : `${fittedLabel}${fill}`}${right}`;
}

interface WidgetRegistration {
  state: P2pCouncilState;
  stateVersion: number;
  requestRender?: () => void;
}

export class P2PWidgetController {
  private static readonly registrations = new WeakMap<ExtensionUIContext, WidgetRegistration>();

  static clearWidget(ui: ExtensionUIContext) {
    P2PWidgetController.registrations.delete(ui);
    ui.setWidget(STATUS_WIDGET_KEY, undefined, { placement: 'belowEditor' });
  }

  static renderWidget(ui: ExtensionUIContext, state: P2pCouncilState) {
    const registrations = P2PWidgetController.registrations;
    const current = registrations.get(ui);
    if (!state.isConnected()) {
      if (current?.state === state) P2PWidgetController.clearWidget(ui);
      return;
    }
    if (current?.state === state) {
      current.stateVersion++;
      current.requestRender?.();
      return;
    }

    const registration: WidgetRegistration = { state, stateVersion: 0 };
    registrations.set(ui, registration);
    try {
      ui.setWidget(
        STATUS_WIDGET_KEY,
        (tui, theme) => {
          registration.requestRender = () => tui.requestRender();
          const icons = new HarnessIcons();
          const linesByWidth = new Map<number, { lines: string[]; placed: IconPass['placed'] }>();
          let renderedVersion = -1;
          let renderedSupported = icons.supported();
          let renderedOverlay = false;
          let pruneSlots = false;
          let disposed = false;
          let colorEnabled = dye.enabled;
          return {
            render(width: number): string[] {
              // Kitty support and open overlays change what a cached layout may contain.
              const supported = icons.supported();
              const overlay = typeof tui.hasOverlay === 'function' && tui.hasOverlay();
              if (
                renderedVersion !== registration.stateVersion ||
                colorEnabled !== dye.enabled ||
                renderedSupported !== supported ||
                renderedOverlay !== overlay
              ) {
                linesByWidth.clear();
                pruneSlots = true;
                renderedSupported = supported;
                renderedOverlay = overlay;
                icons.suspended = overlay;
                renderedVersion = registration.stateVersion;
                colorEnabled = dye.enabled;
              }
              const bounded = safeWidth(width);
              let cached = linesByWidth.get(bounded);
              if (!cached) {
                const pass = newIconPass();
                cached = { lines: P2PWidgetController.renderLines(state, theme, bounded, icons, pass), placed: pass.placed };
                if (linesByWidth.size >= MAX_CACHED_WIDTHS) {
                  const oldest = linesByWidth.keys().next().value;
                  if (oldest !== undefined) linesByWidth.delete(oldest);
                }
                linesByWidth.set(bounded, cached);
                icons.request(pass.wanted, harness => {
                  if (disposed || registrations.get(ui) !== registration) return;
                  if (!state.getRoster().some(entry => HarnessCatalog.harnessOf(entry.identity) === harness)) return;
                  registration.stateVersion++;
                  registration.requestRender?.();
                });
              }
              // One-shot deletions ride on a copy of the first line; the cached lines stay repeatable.
              // They lead the line: the compositor treats a line holding a Kitty sequence as an image
              // line, and strips sequences from lines an overlay covers, so a leading deletion never
              // makes the overlay rows beneath it unreadable.
              const deletion = icons.reconcile(cached.placed, pruneSlots);
              pruneSlots = false;
              if (!deletion || cached.lines.length === 0) return cached.lines;
              return [`${deletion}${cached.lines[0]}`, ...cached.lines.slice(1)];
            },
            invalidate() {
              registration.stateVersion++;
            },
            dispose() {
              disposed = true;
              icons.dispose(data => {
                try {
                  tui.terminal?.write(data);
                } catch {
                  // The terminal may already be gone during teardown.
                }
              });
              if (registrations.get(ui) === registration) registrations.delete(ui);
            },
          };
        },
        { placement: 'belowEditor' },
      );
    } catch (error) {
      registrations.delete(ui);
      throw error;
    }
  }

  static renderLines(state: P2pCouncilState, theme: Theme, width: number, icons?: HarnessIcons, pass?: IconPass): string[] {
    const bounded = safeWidth(width);
    const roster = state.getRoster();
    const councilName = state.getCouncilName() ?? '';
    const count = roster.length;
    const memberLabel = `${count} ${count === 1 ? 'member' : 'members'} `;
    return [
      border(bounded, borderChar('topLeft'), borderChar('topRight'), `${borderChar('horizontal')} ${dye.colorize(councilName, { fg: 'green' })} `),
      ...P2PWidgetController.renderRows(roster, bounded, theme, icons, pass),
      border(bounded, borderChar('bottomLeft'), borderChar('bottomRight'), memberLabel, true),
    ];
  }

  private static renderRows(roster: P2pRosterEntry[], width: number, theme: Theme, icons?: HarnessIcons, pass?: IconPass): string[] {
    const bounded = safeWidth(width);
    const harnesses = roster.map(({ identity: member }) => HarnessCatalog.harnessOf(member));
    const iconKinds = harnesses.map(harness => (icons?.ready(harness) ? asIconKind(harness) : undefined));
    const badges = harnesses.map(harness => HarnessCatalog.badge(harness));
    const harnessWidths = badges.map((badge, index) => (iconKinds[index] ? ICON_COLUMNS : visibleWidth(badge)));
    const layout = resolveLayout(roster, harnessWidths, bounded, theme);
    if (pass && icons?.supported() && layout.harnessWidth > 0) {
      for (const [index, harness] of harnesses.entries()) {
        const kind = asIconKind(harness);
        if (kind && !iconKinds[index]) pass.wanted.add(kind);
      }
    }
    return roster.map((entry, index) => {
      const dot = P2PWidgetController.statusDot(entry, theme);
      const rest: string[] = [];
      if (layout.nameWidth > 0) rest.push(pad(dye.colorize(entry.identity.name, { fg: SHINY_CYAN }), layout.nameWidth));
      if (layout.modelWidth > 0) rest.push(pad(entry.identity.model ?? '', layout.modelWidth));
      if (layout.showContext) rest.push(contextText(entry, layout.contextTier, theme, layout.percentWidth));
      const gap = repeatToWidth(' ', layout.gap);
      const inset = repeatToWidth(' ', layout.inset);

      const kind = iconKinds[index];
      const head = `${inset}${dot}${layout.harnessWidth > 0 ? gap : ''}`;
      const room = bounded - visibleWidth(head) - ICON_COLUMNS;
      if (kind && icons?.suspended && layout.harnessWidth >= ICON_COLUMNS) {
        // An open overlay would lose any row holding an image, so keep the slot blank at the same width.
        return fit(`${head}${repeatToWidth(' ', layout.harnessWidth)}${rest.length ? gap : ''}${rest.join(gap)}`, bounded, '');
      }
      if (kind && icons && pass && layout.harnessWidth >= ICON_COLUMNS && room >= 0) {
        // Fit the text after the slot first; the image is inserted afterwards and never truncated.
        const tail = `${repeatToWidth(' ', layout.harnessWidth - ICON_COLUMNS)}${rest.length ? gap : ''}${rest.join(gap)}`;
        pass.placed.set(entry.identity.name, { harness: kind, row: index });
        return `${head}${icons.place(entry.identity.name, kind)}${fit(tail, room, '')}`;
      }
      const fields = [dot];
      if (layout.harnessWidth > 0) fields.push(pad(badges[index] ?? '', layout.harnessWidth));
      fields.push(...rest);
      return fit(`${inset}${fields.join(gap)}`, bounded, '');
    });
  }

  private static statusDot(entry: P2pRosterEntry, theme: Theme): string {
    const dot = FormatUtil.statusDot(entry.status);
    if (!entry.status) return theme.fg('dim', dot);
    if (entry.status.kind === 'idle') return dye.colorize(dot, { fg: 'green' });
    if (entry.status.kind === 'thinking') return dye.colorize(dot, { fg: 'yellow' });
    return theme.fg('accent', dot);
  }
}
