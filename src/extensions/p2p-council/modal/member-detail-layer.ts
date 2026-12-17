import { dye } from '@0xkahi/cli-dye';
import type { Theme } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import {
  fitLine,
  type Hint,
  hintRow,
  type NavigationAction,
  normalizeTerminalRows,
  PreviewLayer,
  STEP_KEY_HINT,
  wrapDescriptionLines,
} from '../../../libs/modal/index.ts';
import { menuCursor } from '../../arsenal/menu-style';
import { HarnessCatalog } from '../harness-catalog.util.ts';
import { kickAvailability } from '../kick-availability.ts';
import type { P2pCouncilState, P2pRosterEntry } from '../p2p-council-state.ts';

type KickActions = { state: P2pCouncilState } & ({ open: () => void; cancel?: never } | { cancel: () => void; success: () => void; open?: never });

export class MemberDetailLayer extends PreviewLayer {
  private readonly wrappedBody: (width: number) => string[];

  public constructor(
    private readonly colors: Theme,
    private readonly tui: TUI,
    member: Pick<P2pRosterEntry, 'identity' | 'connectionType'> & Partial<Pick<P2pRosterEntry, 'isSelf'>>,
    private readonly actions?: KickActions,
  ) {
    const theme = colors;
    const { identity, connectionType } = member;
    const body = (width: number) => {
      const role = dye.strip(identity.role ?? '').trim();
      const lineage = identity.lineage?.length ? identity.lineage.join(' → ') : 'manual';
      return [
        ...wrapDescriptionLines(theme, 'Role:', 'muted', width),
        ...(role
          ? role.split(/\r\n?|\n/).flatMap(line => wrapDescriptionLines(theme, line.replaceAll('\t', ' '), 'text', width))
          : wrapDescriptionLines(theme, 'no role defined', 'dim', width)),
        '',
        ...wrapDescriptionLines(theme, `Added by: ${detailText(lineage)}`, 'text', width),
        ...wrapDescriptionLines(theme, `Harness: ${HarnessCatalog.harnessOf(identity)}`, 'syntaxKeyword', width),
        ...wrapDescriptionLines(theme, `Variant: ${detailText(identity.variant ?? 'default')}`, 'text', width),
        ...wrapDescriptionLines(theme, `Model: ${detailText(identity.model ?? '—')}`, 'syntaxString', width),
        ...wrapDescriptionLines(theme, `Type: ${connectionType}`, connectionType === 'host' ? 'warning' : 'muted', width),
        ...wrapDescriptionLines(theme, `Cwd: ${detailText(identity.cwd ?? '—')}`, 'mdLinkUrl', width),
      ];
    };
    let cached: { width: number; lines: string[] } | undefined;
    const wrappedBody = (width: number) => {
      if (cached?.width !== width) cached = { width, lines: body(width) };
      return cached.lines;
    };
    super(theme, { title: theme.fg('mdHeading', detailText(identity.name)), body: wrappedBody });
    this.targetName = identity.name;
    this.wrappedBody = wrappedBody;
    if (actions && kickAvailability(actions.state, { identity, isSelf: member.isSelf === true }) !== 'hidden') {
      const { state } = actions;
      const council = state.getCouncilName();
      const self = state.getSelfName();
      const { name, paneId, mux } = identity;
      this.checkTarget = () => {
        if (this.stale) return 'disabled';
        const live = state.getRoster().find(row => row.identity.name === name);
        if (
          !live ||
          !state.isConnected() ||
          state.getCouncilName() !== council ||
          state.getSelfName() !== self ||
          live.identity.paneId !== paneId ||
          live.identity.mux !== mux
        ) {
          this.stale = true;
          return 'disabled';
        }
        const availability = kickAvailability(state, live);
        if (actions.cancel && availability !== 'enabled') this.stale = true;
        return availability;
      };
      this.unsubscribe = state.subscribe(() => {
        this.checkTarget?.();
        tui.requestRender();
      });
    }
  }

  private readonly targetName: string;
  private cancelSelected = false;
  private confirmationVisible = false;

  private checkTarget?: () => ReturnType<typeof kickAvailability>;
  private unsubscribe?: () => void;
  private stale = false;
  private pending = false;
  private disposed = false;
  private error?: string;

  public dispose() {
    this.disposed = true;
    this.unsubscribe?.();
  }

  public get inputPolicy() {
    return this.pending ? ('text-focused' as const) : ('navigation-first' as const);
  }

  public handleEscape() {
    return this.pending;
  }

  private availability() {
    return this.checkTarget?.() ?? 'hidden';
  }

  public override hints(): Hint[] {
    if (this.actions?.cancel) return [['Enter', 'Select']];
    return this.availability() === 'enabled' ? [['Enter', 'Kick']] : [];
  }

  // Pushed previews normally say “Scroll”. Here j/k select a choice instead.
  public get rendersHints() {
    return Boolean(this.actions?.cancel);
  }
  private choiceHints?: Hint[];
  public setShellHints(_lead: Hint[], trail: Hint[]) {
    this.choiceHints = [[STEP_KEY_HINT, 'Choose'], ...this.hints(), ['Ctrl+u/d', 'Page'], ...trail];
  }

  public override handleNavigation(action: NavigationAction): void {
    if (this.pending || this.disposed) return;
    if (this.actions?.cancel && (action === 'step-back' || action === 'step-forward')) {
      this.cancelSelected = action === 'step-forward';
      return;
    }
    if (action !== 'confirm') {
      super.handleNavigation(action);
      return;
    }
    if (this.actions?.cancel) {
      if (this.cancelSelected) this.actions.cancel();
      else if (this.confirmationVisible) void this.submit();
    } else if (this.availability() === 'enabled') this.actions?.open?.();
  }

  private async submit() {
    const actions = this.actions;
    if (!actions?.cancel || this.availability() !== 'enabled') return;
    const name = this.targetName;
    this.pending = true;
    this.error = undefined;
    try {
      const { results } = await actions.state.manageMembers({ action: 'kick', members: [{ name }] });
      if (this.disposed) return;
      const result = results.find(row => row.name === name);
      if (result?.ok) actions.success();
      else this.error = result?.error || 'Kick failed.';
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    } finally {
      this.pending = false;
      if (!this.disposed) this.tui.requestRender();
    }
  }

  private actionLines(width: number): string[] {
    const theme = this.colors;
    if (this.actions?.cancel) {
      const message = this.pending ? 'Removing…' : this.error || (this.availability() !== 'enabled' ? 'Member unavailable.' : undefined);
      return [
        ...(message ? [fitLine(theme.fg(this.pending ? 'muted' : 'error', detailText(message)), width)] : []),
        ...wrapDescriptionLines(theme, 'Are you sure you want to kick this agent?', 'warning', width),
        ...['Confirm', 'Cancel'].map((label, i) => {
          const selected = i === Number(this.cancelSelected);
          return fitLine(menuCursor(theme, selected) + (selected ? theme.fg('accent', label) : label), width);
        }),
      ];
    }
    const availability = this.availability();
    if (availability === 'hidden') return [];
    const enabled = availability === 'enabled';
    return [fitLine(menuCursor(theme, enabled) + theme.fg(enabled ? 'warning' : 'dim', 'kick'), width)];
  }

  public override render(width: number, height: number | undefined): string[] {
    // The council dialog uses auto height; reserve room for its frame, tabs, title and footer.
    const available = height ?? Math.max(1, normalizeTerminalRows(this.tui.terminal.rows) - 8);
    this.confirmationVisible = false;
    if (available <= 0) return [];
    const actions = this.actionLines(width);
    const room = available - actions.length;
    if (this.actions?.cancel) {
      // Never let Enter select a destructive choice before it has been painted or when clipped.
      if (room < 3 || width < '→ Confirm'.length) {
        return [fitLine(this.colors.fg('warning', 'Resize to confirm or press Esc'), width)];
      }
      this.confirmationVisible = true;
    }
    if (room <= 0) return actions.slice(-available);
    const preview = room < 3 ? super.render(width, room + 2).slice(2) : super.render(width, Math.min(room, this.wrappedBody(width).length + 2));
    const footer = this.choiceHints ? [fitLine(hintRow(this.colors, this.choiceHints), width)] : [];
    return [...preview, ...actions, ...footer];
  }
}

function detailText(text: string): string {
  return dye.strip(text).replace(/\s+/g, ' ');
}
