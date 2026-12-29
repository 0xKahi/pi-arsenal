import { WebSocket } from 'ws';
import { KICKED_CLOSE_CODE, PROMOTION_BASE_DELAY_MS, PROMOTION_JITTER_MS, RECONNECT_RETRY_MS } from '../constants.ts';
import { type ManageResponseMsg, type P2pIdentity, type P2pMessage, type PeekResponseMsg, safeParseP2pMessage } from '../protocol.types.ts';
import { type CouncilRegistryEntry, councilUrl } from '../registry.util.ts';
import { closeSocket, MemberRoster, type Notify, sendMessage, socketHandshake } from './connection-helpers.ts';
import type { CreateCouncilResult, HostSession } from './council-host.ts';
import { type ExternalSnapshot, isExternalIdentity } from './external-member-manager.ts';
import type { SpawnedPaneSnapshot } from './pi-member-spawner.ts';

export type JoinCouncilResult = { success: true; councilName: string } | { success: false; error: string };

interface CouncilClientDeps {
  welcomeTimeoutMs: number;
  peekTimeoutMs: number;
  selfIdentity: () => P2pIdentity;
  onWelcome: (assignedName: string) => void;
  onLost: () => void;
  onChange: () => void;
  notify: Notify;
  receive: (msg: P2pMessage) => void;
  noteActivity: (name: string) => void;
  memberJoined: (identity: P2pIdentity) => void;
  memberLeft: (name: string) => void;
  receiveManageResponse: (msg: ManageResponseMsg) => void;
  canPromote: () => boolean;
  promote: (session: HostSession, external: ExternalSnapshot[], panes: SpawnedPaneSnapshot[]) => Promise<CreateCouncilResult>;
}

export class CouncilClient {
  readonly roster = new MemberRoster();
  hostName: string | undefined;
  private session: HostSession | undefined;
  private socket: WebSocket | null = null;
  private promotionTimer: ReturnType<typeof setTimeout> | undefined;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private revision = 0;
  private recovering = false;

  get isRecovering(): boolean {
    return this.recovering;
  }

  constructor(private readonly deps: CouncilClientDeps) {}

  get councilName(): string | undefined {
    return this.session?.name;
  }

  get connectedSocket(): WebSocket | null {
    return this.hostName ? this.socket : null;
  }

  stop(): void {
    this.revision++;
    this.recovering = false;
    if (this.promotionTimer) clearTimeout(this.promotionTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.promotionTimer = undefined;
    this.reconnectTimer = undefined;
    const socket = this.socket;
    this.resetConnection();
    if (socket) closeSocket(socket);
  }

  private resetConnection(): void {
    this.socket = null;
    this.session = undefined;
    this.hostName = undefined;
    this.roster.reset();
  }

  async connect(session: HostSession): Promise<JoinCouncilResult> {
    const socket = new WebSocket(councilUrl(session.port, session.token));
    this.socket = socket;
    this.session = session;
    const result = await socketHandshake(
      socket,
      () => ({ type: 'register', ...this.deps.selfIdentity() }),
      'welcome',
      this.deps.welcomeTimeoutMs,
      msg => {
        if (this.socket !== socket) return;
        this.recovering = false;
        this.hostName = msg.host.name;
        this.roster.reset();
        this.roster.identities.set(msg.host.name, msg.host);
        for (const identity of msg.clients) this.roster.identities.set(identity.name, identity);
        for (const [name, status] of Object.entries(msg.statuses)) this.roster.statuses.set(name, status);

        // Attach these synchronously: the rest of a transport read can contain more frames.
        socket.on('message', raw => {
          if (this.socket !== socket) return;
          const message = safeParseP2pMessage(raw.toString());
          if (message) this.receive(message);
        });
        socket.once('close', code => this.handleClose(socket, session, code));
        this.deps.notify(`Joined council "${session.name}" as "${msg.assignedName}"`, 'info');
        this.deps.onWelcome(msg.assignedName);
      },
    );
    if (!result.success) {
      if (this.socket === socket) {
        this.resetConnection();
        this.deps.onChange();
      }
      return result;
    }
    return this.socket === socket ? { success: true, councilName: session.name } : { success: false, error: 'disconnected' };
  }

  async peek(entry: CouncilRegistryEntry): Promise<PeekResponseMsg | undefined> {
    const socket = new WebSocket(councilUrl(entry.port, entry.token));
    const result = await socketHandshake(
      socket,
      () => ({ type: 'peek' }),
      'peek_response',
      this.deps.peekTimeoutMs,
      () => closeSocket(socket),
    );
    return result.success ? result.message : undefined;
  }

  send(msg: P2pMessage): boolean {
    const socket = this.connectedSocket;
    if (socket?.readyState !== WebSocket.OPEN) return false;
    sendMessage(socket, msg);
    return true;
  }

  forgetMember(name: string): void {
    this.roster.remove(name);
    this.deps.memberLeft(name);
  }

  private receive(msg: P2pMessage): void {
    switch (msg.type) {
      case 'member_joined':
        this.roster.identities.set(msg.identity.name, msg.identity);
        this.deps.memberJoined(msg.identity);
        this.deps.onChange();
        this.deps.notify(`"${msg.identity.name}" joined council "${this.councilName}"`, 'info');
        break;
      case 'member_left':
        this.forgetMember(msg.name);
        this.deps.onChange();
        this.deps.notify(`"${msg.name}" left council "${this.councilName}"`, 'info');
        break;
      case 'status_update':
        this.roster.updateStatus(msg.name, msg);
        this.deps.noteActivity(msg.name);
        this.deps.onChange();
        break;
      case 'manage_response':
        this.deps.receiveManageResponse(msg);
        break;
      default:
        this.deps.receive(msg);
    }
  }

  private handleClose(socket: WebSocket, session: HostSession, code: number): void {
    if (this.socket !== socket) return;
    const hostName = this.hostName;
    const selfName = this.deps.selfIdentity().name;
    const external: ExternalSnapshot[] = [];
    const panes: SpawnedPaneSnapshot[] = [];
    for (const identity of this.roster.identities.values()) {
      if (identity.name === hostName || identity.name === selfName) continue;
      if (isExternalIdentity(identity)) external.push({ identity, status: this.roster.statuses.get(identity.name) });
      else if (identity.lineage?.length && identity.paneId && identity.mux) {
        panes.push({ name: identity.name, paneId: identity.paneId, mux: identity.mux });
      }
    }
    this.resetConnection();
    this.deps.onLost();
    if (code === KICKED_CLOSE_CODE) {
      this.deps.notify(`Kicked from council "${session.name}"`, 'warning');
    } else if (this.deps.canPromote()) {
      this.deps.notify(`Lost connection to council "${session.name}" - attempting promotion`, 'warning');
      this.schedulePromotion(session, external, panes);
    }
  }

  private schedulePromotion(session: HostSession, external: ExternalSnapshot[], panes: SpawnedPaneSnapshot[]): void {
    if (!this.deps.canPromote() || this.promotionTimer) return;
    const revision = this.revision;
    this.recovering = true;
    this.promotionTimer = setTimeout(
      () => {
        this.promotionTimer = undefined;
        if (this.deps.canPromote()) void this.attemptPromotion(session, external, panes, revision);
      },
      PROMOTION_BASE_DELAY_MS + Math.random() * PROMOTION_JITTER_MS,
    );
    this.promotionTimer.unref?.();
  }

  private async attemptPromotion(session: HostSession, external: ExternalSnapshot[], panes: SpawnedPaneSnapshot[], revision: number): Promise<void> {
    const result = await this.deps.promote(session, external, panes);
    if (revision !== this.revision) return;
    if (result.success) {
      this.recovering = false;
      this.deps.notify(`Promoted to host of council "${session.name}"`, 'info');
      return;
    }

    // Someone else won the race or the port is still held. Retry as a client first.
    const rejoin = await this.connect(session);
    if (!rejoin.success && revision === this.revision && !this.reconnectTimer) {
      this.reconnectTimer = setTimeout(
        () => {
          this.reconnectTimer = undefined;
          this.schedulePromotion(session, external, panes);
        },
        RECONNECT_RETRY_MS + Math.random() * 1000,
      );
      this.reconnectTimer.unref?.();
    }
  }
}
