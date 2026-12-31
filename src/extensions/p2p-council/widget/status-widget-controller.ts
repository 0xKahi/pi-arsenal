import { dye } from '@0xkahi/cli-dye';
import type { ExtensionUIContext, Theme } from '@earendil-works/pi-coding-agent';
import { type TuiMouseEvent, truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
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
import { kickAvailability } from '../kick-availability.ts';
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
const COUNT_COLORS = {
  pi: dye.hex('#F09082'),
  claude: dye.hex('#D97757'),
  gemini: dye.hex('#67B9F4'),
  codex: dye.hex('#10B981'),
};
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

interface WidgetRegion {
  start: number;
  end: number;
  member?: P2pRosterEntry;
}
type WidgetRegions = Map<number, WidgetRegion>;

function toggleLabel(name: string, compact: boolean, theme: Theme, width: number, regions: WidgetRegions, hovered?: number): string {
  const start = compact ? 0 : 3;
  const room = safeWidth(width - start - (compact ? 0 : 1));
  const bracket = hovered === 0 ? 'warning' : 'text';
  const sign = compact ? theme.fg('toolDiffAdded', '+') : theme.fg('toolDiffRemoved', '-');
  const prefix = theme.fg(bracket, '[') + sign + theme.fg(bracket, ']');
  const label = dye.colorize(fit(name, room - 4), { fg: 'green' });
  const result = room <= 4 ? fit(prefix, room, '') : `${prefix} ${hovered === 0 ? theme.underline(label) : label}`;
  if (result) regions.set(0, { start, end: start + visibleWidth(result) });
  return result;
}

function sameTarget(a: P2pRosterEntry, b: P2pRosterEntry): boolean {
  return a.identity.name === b.identity.name && a.identity.paneId === b.identity.paneId && a.identity.mux === b.identity.mux;
}

export interface WidgetSelection {
  view: 'full' | 'compact';
}

interface WidgetActions {
  selection?: WidgetSelection;
  blocked: () => boolean;
  confirm: (member: P2pRosterEntry) => void;
}

function membership(state: P2pCouncilState) {
  return new Map(state.getRoster().map(({ identity }) => [identity.name, HarnessCatalog.harnessOf(identity)]));
}

interface WidgetRegistration {
  members?: ReturnType<typeof membership>;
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

  static renderWidget(ui: ExtensionUIContext, state: P2pCouncilState, actions?: WidgetActions) {
    const registrations = P2PWidgetController.registrations;
    const current = registrations.get(ui);
    if (!state.isConnected()) {
      if (current?.state === state) P2PWidgetController.clearWidget(ui);
      return;
    }
    if (current?.state === state) {
      if (current.members) {
        const previous = current.members;
        const next = membership(state);
        if (previous.size === next.size && [...next].every(([name, harness]) => previous.get(name) === harness)) return;
        current.members = next;
      }
      current.stateVersion++;
      current.requestRender?.();
      return;
    }

    const selection = actions?.selection ?? { view: 'full' };
    const registration: WidgetRegistration = { state, stateVersion: 0 };
    if (selection.view === 'compact') registration.members = membership(state);
    registrations.set(ui, registration);
    try {
      ui.setWidget(
        STATUS_WIDGET_KEY,
        (tui, theme) => {
          registration.requestRender = () => tui.requestRender();
          const icons = new HarnessIcons();
          const linesByWidth = new Map<number, { lines: string[]; placed: IconPass['placed']; wanted: IconPass['wanted']; regions: WidgetRegions }>();
          let renderedVersion = -1;
          let renderedSupported = icons.supported();
          let renderedOverlay = false;
          let pruneSlots = false;
          let disposed = false;
          let colorEnabled = dye.enabled;
          let displayed: { width: number; wanted: IconPass['wanted']; regions: WidgetRegions } | undefined;
          let hovered: number | undefined;
          let hoverTimer: ReturnType<typeof setTimeout> | undefined;
          let pressed: WidgetRegion | undefined;
          const blocked = () => tui.hasOverlay?.() || actions?.blocked();
          const resetHover = () => {
            clearTimeout(hoverTimer);
            if (hovered === undefined) return;
            hovered = undefined;
            linesByWidth.clear();
          };
          const hover = (row?: number) => {
            clearTimeout(hoverTimer);
            if (row !== undefined) {
              // Pi reports motion within a component, but no leave event.
              hoverTimer = setTimeout(() => {
                resetHover();
                tui.requestRender();
              }, 750);
              hoverTimer.unref?.();
            }
            if (row === hovered) return;
            hovered = row;
            linesByWidth.clear();
            tui.requestRender();
          };
          return {
            handleMouse(event: TuiMouseEvent) {
              if (
                !actions ||
                disposed ||
                registrations.get(ui) !== registration ||
                blocked() ||
                renderedVersion !== registration.stateVersion ||
                !displayed ||
                displayed.width !== event.width
              )
                return;
              const region = displayed.regions.get(event.y);
              const hit = region && event.x >= region.start && event.x < region.end ? region : undefined;
              if (event.type === 'move' || event.type === 'drag') {
                hover(hit ? event.y : undefined);
                return;
              }
              if (event.button !== 'left') return;
              if (event.type === 'press') {
                pressed = hit;
                return hit ? { handled: true, render: false } : undefined;
              }
              if (event.type !== 'click') return;
              const prior = pressed;
              pressed = undefined;
              if (!hit || (prior && Boolean(prior.member) !== Boolean(hit.member))) return;
              if (!hit.member) {
                selection.view = selection.view === 'compact' ? 'full' : 'compact';
                registration.members = selection.view === 'compact' ? membership(state) : undefined;
                registration.stateVersion++;
                displayed = undefined;
                resetHover();
                tui.requestRender();
                return { handled: true, render: false };
              }
              if (prior?.member && !sameTarget(prior.member, hit.member)) return;
              const live = state.getRoster()[event.y - 1];
              if (!live || !sameTarget(live, hit.member) || kickAvailability(state, live) !== 'enabled') return;
              resetHover();
              actions.confirm(live);
              return { handled: true };
            },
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
                resetHover();
                linesByWidth.clear();
                pruneSlots = true;
                renderedSupported = supported;
                renderedOverlay = overlay;
                icons.suspended = overlay;
                renderedVersion = registration.stateVersion;
                colorEnabled = dye.enabled;
              }
              const bounded = safeWidth(width);
              if (displayed?.width !== bounded || blocked()) {
                pressed = undefined;
                resetHover();
              }
              let cached = linesByWidth.get(bounded);
              if (!cached) {
                const pass = newIconPass();
                const regions: WidgetRegions = new Map();
                cached = {
                  lines:
                    selection.view === 'compact'
                      ? P2PWidgetController.renderCompact(state, theme, bounded, icons, pass, regions, hovered)
                      : P2PWidgetController.renderLines(state, theme, bounded, icons, pass, regions, hovered),
                  placed: pass.placed,
                  wanted: pass.wanted,
                  regions,
                };
                if (linesByWidth.size >= MAX_CACHED_WIDTHS) {
                  const oldest = linesByWidth.keys().next().value;
                  if (oldest !== undefined) linesByWidth.delete(oldest);
                }
                linesByWidth.set(bounded, cached);
                icons.request(pass.wanted, harness => {
                  if (disposed || registrations.get(ui) !== registration) return;
                  if (!displayed?.wanted.has(harness)) {
                    // A pending load can finish after a resize hid its slot.
                    linesByWidth.clear();
                    return;
                  }
                  if (!state.getRoster().some(entry => HarnessCatalog.harnessOf(entry.identity) === harness)) return;
                  registration.stateVersion++;
                  registration.requestRender?.();
                });
              }
              displayed = { width: bounded, wanted: cached.wanted, regions: cached.regions };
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
              pressed = undefined;
              resetHover();
              displayed = undefined;
              registration.stateVersion++;
            },
            dispose() {
              disposed = true;
              pressed = undefined;
              resetHover();
              displayed = undefined;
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

  private static renderCompact(
    state: P2pCouncilState,
    theme: Theme,
    width: number,
    icons: HarnessIcons,
    pass: IconPass,
    regions: WidgetRegions,
    hovered?: number,
  ): string[] {
    const lines: string[] = [];
    let used = 0;
    const wraps = (size: number) => !used || used + 2 + size > width;
    const append = (group: string, size = visibleWidth(group)) => {
      if (wraps(size)) {
        lines.push(group);
        used = size;
      } else {
        lines[lines.length - 1] += `  ${group}`;
        used += 2 + size;
      }
    };
    append(toggleLabel(state.getCouncilName() ?? '', true, theme, width, regions, hovered));
    append(dye.colorize(fit(state.getSelfName(), width), { fg: SHINY_CYAN }));
    const counts = { pi: 0, claude: 0, gemini: 0, codex: 0 };
    for (const { identity } of state.getRoster()) counts[HarnessCatalog.harnessOf(identity)]++;
    for (const harness of ['pi', 'claude', 'gemini', 'codex'] as const) {
      if (!counts[harness]) continue;
      const count = dye.colorize(`+${counts[harness]}`, { fg: COUNT_COLORS[harness] });
      const room = width - visibleWidth(count) - 1;
      if (room >= ICON_COLUMNS && icons.supported()) {
        if (icons.ready(harness)) {
          const key = `group:${harness}`;
          const size = ICON_COLUMNS + 1 + visibleWidth(count);
          const column = wraps(size) ? 0 : used + 2;
          const slot = icons.suspended ? ' '.repeat(ICON_COLUMNS) : icons.place(key, harness);
          append(`${slot} ${count}`, size);
          if (!icons.suspended) pass.placed.set(key, { harness, row: lines.length - 1, column });
          continue;
        }
        pass.wanted.add(harness);
      }
      const badge = fit(HarnessCatalog.badge(harness), room);
      append(badge ? `${badge} ${count}` : fit(count, width, ''));
    }
    return lines;
  }

  static renderLines(
    state: P2pCouncilState,
    theme: Theme,
    width: number,
    icons?: HarnessIcons,
    pass?: IconPass,
    regions: WidgetRegions = new Map(),
    hovered?: number,
  ): string[] {
    const bounded = safeWidth(width);
    const roster = state.getRoster();
    const toggle = toggleLabel(state.getCouncilName() ?? '', false, theme, bounded, regions, hovered);
    const count = roster.length;
    const memberLabel = `${count} ${count === 1 ? 'member' : 'members'} `;
    return [
      border(bounded, borderChar('topLeft'), borderChar('topRight'), fit(`${borderChar('horizontal')} ${toggle} `, bounded - 2, '')),
      ...P2PWidgetController.renderRows(state, roster, bounded, theme, regions, icons, pass, hovered),
      border(bounded, borderChar('bottomLeft'), borderChar('bottomRight'), memberLabel, true),
    ];
  }

  private static renderRows(
    state: P2pCouncilState,
    roster: P2pRosterEntry[],
    width: number,
    theme: Theme,
    regions: WidgetRegions,
    icons?: HarnessIcons,
    pass?: IconPass,
    hovered?: number,
  ): string[] {
    const bounded = safeWidth(width);
    const harnesses = roster.map(({ identity: member }) => HarnessCatalog.harnessOf(member));
    const iconKinds = harnesses.map(harness => (icons?.ready(harness) ? asIconKind(harness) : undefined));
    const badges = harnesses.map(harness => HarnessCatalog.badge(harness));
    const harnessWidths = badges.map((badge, index) => (iconKinds[index] ? ICON_COLUMNS : visibleWidth(badge)));
    const layout = resolveLayout(roster, harnessWidths, bounded, theme);
    const actionStart = layoutWidth(layout) + layout.gap;
    const showActions = layout.nameWidth > 0 && layout.gap > 0 && actionStart + 4 <= bounded && state.isConnected();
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
      const availability = showActions ? kickAvailability(state, entry) : 'hidden';
      if (layout.showContext) {
        const context = contextText(entry, layout.contextTier, theme, layout.percentWidth);
        rest.push(availability === 'hidden' ? context : pad(context, layout.contextWidth));
      }
      if (availability === 'enabled') {
        regions.set(index + 1, { start: actionStart, end: actionStart + 4, member: entry });
        rest.push(theme.underline(theme.fg(hovered === index + 1 ? 'accent' : 'warning', 'kick')));
      } else if (availability === 'disabled') rest.push(theme.underline(theme.fg('dim', 'kick')));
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
        const key = `member:${entry.identity.name}`;
        pass.placed.set(key, { harness: kind, row: index, column: visibleWidth(head) });
        return `${head}${icons.place(key, kind)}${fit(tail, room, '')}`;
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
