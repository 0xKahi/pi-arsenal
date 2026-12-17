import { dye } from '@0xkahi/cli-dye';
import type { Theme } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import type { ModalVim } from '../../../libs/mini-vim.ts';
import {
  BODY_INDENT,
  fitLine,
  type Hint,
  type ModalLayer,
  type ModalTabContext,
  type NavigationAction,
  normalizeTerminalRows,
} from '../../../libs/modal/index.ts';
import { menuCursor } from '../../arsenal/menu-style';
import { FormatUtil } from '../format.util.ts';
import { HarnessCatalog } from '../harness-catalog.util.ts';
import type { P2pCouncilState, P2pRosterEntry } from '../p2p-council-state.ts';
import type { CouncilRegistryEntry } from '../registry.util.ts';
import { runJoinOrCreateFlow } from './join-or-create-flow.ts';
import { MemberDetailLayer } from './member-detail-layer.ts';

/**
 * Detail view for one council. For the currently connected council, renders the live
 * local roster; for any other council, peeks it for a read-only snapshot without
 * joining. Select the connection action or open a member's details.
 *
 * Connecting collects the member name and role before joining. Disconnecting is immediate.
 */
export class CouncilDetailLayer implements ModalLayer {
  private peekRoster: P2pRosterEntry[] = [];
  private peekState: 'loading' | 'unreachable' | 'ready' = 'loading';
  private selected = 0;
  private selectedName: string | undefined;
  private scrollOffset = 0;
  private pageSize = 1;
  private busy = false;
  private readonly unsubscribe: () => void;

  public constructor(
    private readonly theme: Theme,
    private readonly tui: TUI,
    private readonly vim: ModalVim,
    private readonly entry: CouncilRegistryEntry,
    private readonly state: P2pCouncilState,
    private readonly onStateChange: () => void,
    private readonly onConnectionChange?: (connected: boolean) => void,
    private readonly tabContext?: ModalTabContext,
    private readonly defaultRole: () => string = () => '',
  ) {
    this.unsubscribe = state.subscribe(() => tui.requestRender());
    void this.load();
  }

  private async load(): Promise<void> {
    if (!this.isConnectedToThis()) {
      this.peekState = 'loading';
      this.peekRoster = [];
      const snapshot = await this.state.peek(this.entry);
      this.peekState = snapshot ? 'ready' : 'unreachable';
      if (snapshot) {
        if (snapshot.host) {
          this.peekRoster.push({ identity: snapshot.host, status: snapshot.statuses[snapshot.host.name], connectionType: 'host', isSelf: false });
        }
        for (const client of snapshot.clients) {
          this.peekRoster.push({ identity: client, status: snapshot.statuses[client.name], connectionType: 'client', isSelf: false });
        }
      }
    }
    this.tui.requestRender();
  }

  private roster(): P2pRosterEntry[] {
    if (!this.isConnectedToThis()) return this.peekRoster;
    const roster = this.state.getRoster();
    return [...roster.filter(member => member.connectionType === 'host'), ...roster.filter(member => member.connectionType === 'client')];
  }

  private syncSelection(roster: P2pRosterEntry[]): void {
    const index = roster.findIndex(member => member.identity.name === this.selectedName);
    this.select(index >= 0 ? index + 1 : this.selected, roster);
  }

  private select(index: number, roster: P2pRosterEntry[]): void {
    this.selected = Math.min(roster.length, Math.max(0, index));
    this.selectedName = roster[this.selected - 1]?.identity.name;
  }

  private heading(label: string, selected: boolean): string {
    return menuCursor(this.theme, selected) + (selected ? this.theme.fg('accent', label) : label);
  }

  private renderMember({ identity, status, connectionType }: P2pRosterEntry, selected: boolean): string[] {
    const { theme } = this;
    const role = inlineText(identity.role ?? '');
    const heading = this.heading(`[${inlineText(identity.name)}]`, selected);
    return [
      status ? `${heading} ${theme.fg('dim', FormatUtil.formatStatus(status))}` : heading,
      `    model: ${theme.fg('syntaxString', inlineText(identity.model ?? '—'))}`,
      `    harness: ${theme.fg('syntaxKeyword', HarnessCatalog.harnessOf(identity))}`,
      `    cwd: ${theme.fg('mdLinkUrl', inlineText(identity.cwd ?? '—'))}`,
      `    type: ${theme.fg(connectionType === 'host' ? 'warning' : 'muted', connectionType)}`,
      `    role: ${role ? theme.fg('text', role) : theme.fg('dim', 'no role defined')}`,
    ];
  }

  public hints(): Hint[] {
    if (this.busy) return [['...', 'Working']];
    return [['Enter', this.selected > 0 ? 'Details' : this.isConnectedToThis() ? 'Leave' : 'Join']];
  }

  public handleInput(_data: string): void {
    // No raw text input in this layer; actions are driven by navigation.
  }

  public handleNavigation(action: NavigationAction): void {
    if (this.busy) return;
    const roster = this.roster();
    this.syncSelection(roster);
    switch (action) {
      case 'step-back':
        this.select(this.selected - 1, roster);
        return;
      case 'step-forward':
        this.select(this.selected + 1, roster);
        return;
      case 'page-back':
        this.select(this.selected - this.pageSize, roster);
        return;
      case 'page-forward':
        this.select(this.selected + this.pageSize, roster);
        return;
      case 'first':
        this.select(0, roster);
        return;
      case 'last':
        this.select(roster.length, roster);
        return;
      case 'confirm':
        break;
      default:
        return;
    }

    const member = roster[this.selected - 1];
    if (member) {
      const context = this.tabContext;
      if (!context) return;
      const state = this.state;
      const open = () =>
        context.pushLayer(
          new MemberDetailLayer(this.theme, this.tui, member, {
            state,
            cancel: () => context.popLayer(),
            success: () => {
              context.popLayer();
              context.popLayer();
            },
          }),
        );
      context.pushLayer(new MemberDetailLayer(this.theme, this.tui, member, this.isConnectedToThis() ? { state, open } : undefined));
      return;
    }
    if (!this.isConnectedToThis()) {
      this.join();
      return;
    }

    this.busy = true;
    void this.disconnectFromThis().finally(() => {
      this.busy = false;
      this.tui.requestRender();
    });
  }

  private join(): void {
    const context = this.tabContext;
    if (!context) return;
    runJoinOrCreateFlow({
      theme: this.theme,
      tui: this.tui,
      vim: this.vim,
      context,
      heading: `Join "${this.entry.name}" as`,
      defaultName: this.state.getDefaultName(),
      defaultRole: this.defaultRole,
      connect: identity => this.state.joinCouncil(this.entry, identity),
      onAccepted: () => {
        this.onConnectionChange?.(true);
        this.onStateChange();
        void this.load();
      },
    });
  }

  private async disconnectFromThis(): Promise<void> {
    this.state.disconnect();
    this.onConnectionChange?.(false);
    this.onStateChange();
    await this.load();
  }

  public render(width: number, height: number | undefined): string[] {
    const available = height ?? Math.max(1, normalizeTerminalRows(this.tui.terminal.rows) - 8);
    if (available <= 0) return [];
    const connected = this.isConnectedToThis();
    const roster = this.roster();
    this.syncSelection(roster);
    const lines = [this.heading(connected ? '[Leave]' : '[Join]', this.selected === 0)];
    let selectedStart = 0;
    let selectedEnd = 1;
    for (const [index, member] of roster.entries()) {
      const selected = index + 1 === this.selected;
      const block = this.renderMember(member, selected);
      if (selected) {
        selectedStart = lines.length;
        selectedEnd = selectedStart + block.length;
      }
      lines.push(...block);
    }
    if (!connected && this.peekState !== 'ready') {
      lines.push(this.peekState === 'loading' ? 'Loading...' : this.theme.fg('error', 'Council is unreachable.'));
    }

    const header = available > 1 ? [this.theme.fg('accent', `Council: ${inlineText(this.entry.name)}`)] : [];
    const room = available - header.length;
    const showOverflow = lines.length > room && room > 1;
    const bodyHeight = room - Number(showOverflow);
    this.pageSize = Math.max(1, Math.floor(bodyHeight / 6));
    // Keep the selected heading visible and show its metadata when the viewport allows it.
    const visibleEnd = Math.min(selectedEnd, selectedStart + bodyHeight);
    this.scrollOffset = Math.min(selectedStart, Math.max(this.scrollOffset, visibleEnd - bodyHeight));
    this.scrollOffset = Math.min(this.scrollOffset, Math.max(0, lines.length - bodyHeight));
    const body = lines.slice(this.scrollOffset, this.scrollOffset + bodyHeight);
    if (showOverflow) {
      body.push(this.theme.fg('dim', `${BODY_INDENT}(${this.scrollOffset + 1}–${this.scrollOffset + body.length}/${lines.length})`));
    }
    return [...header, ...body].map(line => fitLine(line, width));
  }

  public dispose(): void {
    this.unsubscribe();
  }

  private isConnectedToThis(): boolean {
    return this.state.getCouncilName() === this.entry.name && this.state.isConnected();
  }
}

function inlineText(text: string): string {
  return dye.strip(text).replace(/\s+/g, ' ').trim();
}
