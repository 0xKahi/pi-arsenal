import type { Server as HttpServer, RequestListener } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { WEBSOCKET_MAX_PAYLOAD_BYTES } from '../constants.ts';
import { handleCouncilMcpRequest } from '../council-mcp-server.ts';
import { FormatUtil } from '../format.util.ts';
import type { P2pRosterEntry } from '../p2p-council-state.ts';
import {
  type ChatMsg,
  type ManageRequestMsg,
  type ManageResponseMsg,
  type MemberJoinedMsg,
  type MemberLeftMsg,
  type P2pIdentity,
  type P2pMessage,
  type P2pStatus,
  type PromptRequestMsg,
  type PromptResponseMsg,
  safeParseP2pMessage,
} from '../protocol.types.ts';
import type { CouncilRegistry, CouncilRegistryEntry } from '../registry.util.ts';
import { closeSocket, MemberRoster, type Notify, sendMessage, tokenMatches } from './connection-helpers.ts';
import type { ExternalMemberManager, ExternalSnapshot } from './external-member-manager.ts';
import type { PiMemberSpawner, SpawnedPaneSnapshot } from './pi-member-spawner.ts';

export type HostSession = Pick<CouncilRegistryEntry, 'name' | 'port' | 'token'>;
export type CreateCouncilResult = { success: true } | { success: false; error: string };

function closeHostTransport(httpServer: HttpServer | null, server: WebSocketServer | null, abruptly = false): void {
  for (const socket of server?.clients ?? []) {
    if (abruptly) socket.terminate();
    else closeSocket(socket);
  }
  server?.close();
  httpServer?.close();
  // HTTP keep-alive and partial POST bodies must not hold the port during promotion.
  httpServer?.closeAllConnections();
}

interface CouncilHostDeps {
  createServer: (listener: RequestListener) => HttpServer;
  registry: CouncilRegistry;
  panes: PiMemberSpawner;
  external: () => ExternalMemberManager;
  selfName: () => string;
  snapshotSelf: () => P2pIdentity;
  localStatus: () => P2pStatus;
  getRoster: () => P2pRosterEntry[];
  notify: Notify;
  onChange: () => void;
  onStarted: () => void;
  noteActivity: (name: string) => void;
  memberLeft: (name: string) => void;
  receive: (msg: P2pMessage) => void;
  manage: (request: ManageRequestMsg, caller: string, stillConnected: () => boolean, cancelSpawns: Set<() => void>) => Promise<ManageResponseMsg>;
}

export class CouncilHost {
  readonly roster = new MemberRoster();
  session: HostSession | undefined;
  private httpServer: HttpServer | null = null;
  private server: WebSocketServer | null = null;
  private readonly clients = new Map<WebSocket, string>();
  private revision = 0;

  constructor(private readonly deps: CouncilHostDeps) {}

  stop(): void {
    this.revision++;
    const session = this.session;
    this.deps.panes.cancelJoins();
    if (!session) return;
    this.deps.external().reset();
    this.session = undefined;
    closeHostTransport(this.httpServer, this.server);
    this.httpServer = null;
    this.server = null;
    this.clients.clear();
    this.roster.reset();
    this.deps.panes.restorePanes([]);
    // Clean shutdown removes the current entry. Unplanned disconnects are left for promotion.
    this.deps.registry.remove(session.name);
  }

  closeMemberSocket(name: string, code: number): void {
    const socket = this.councilClientByName(name);
    if (!socket) return;
    this.clients.delete(socket);
    socket.close(code);
  }

  start(
    name: string,
    preferredPort: number | undefined,
    token: string,
    exclusiveCreate = false,
    preservedExternal: ExternalSnapshot[] = [],
    preservedSpawnedPanes: SpawnedPaneSnapshot[] = [],
  ): Promise<CreateCouncilResult> {
    const revision = ++this.revision;
    const isCurrent = () => revision === this.revision;
    return new Promise(resolve => {
      const httpServer = this.deps.createServer((req, res) => {
        void handleCouncilMcpRequest(req, res, {
          authenticateMember: bearer => (this.httpServer === httpServer ? this.deps.external().authenticate(bearer) : undefined),
          onMemberReady: caller => this.deps.external().memberReady(caller),
          onListMembers: caller => this.listMcpMembers(caller),
          onSendMessage: (caller, { to, message }) => this.sendMcpChat(caller, to, message),
        });
      });
      const server = new WebSocketServer({
        server: httpServer,
        maxPayload: WEBSOCKET_MAX_PAYLOAD_BYTES,
        verifyClient: (info, callback) => {
          const origin = info.origin ?? info.req.headers.origin;
          if (origin !== undefined) {
            callback(false, 401);
            return;
          }
          let supplied: string | null = null;
          try {
            supplied = new URL(info.req.url ?? '/', 'http://127.0.0.1').searchParams.get('token');
          } catch {
            callback(false, 401);
            return;
          }
          callback(tokenMatches(supplied, token), 401);
        },
      });

      const failStart = (error: string) => {
        closeHostTransport(httpServer, server, true);
        resolve({ success: false, error });
      };

      httpServer.once('listening', () => {
        void (async () => {
          if (!isCurrent()) {
            failStart('disposed');
            return;
          }
          const address = httpServer.address();
          if (!address || typeof address === 'string') {
            failStart('Council server has no TCP address');
            return;
          }
          const { port } = address;
          const registryEntry = { name, port, hostPid: process.pid, createdAt: new Date().toISOString(), token };
          try {
            let created = true;
            if (exclusiveCreate) created = await this.deps.registry.create(registryEntry);
            else await this.deps.registry.write(registryEntry);
            if (!created) {
              failStart(`Council "${name}" already exists and is live.`);
              return;
            }
          } catch (error) {
            failStart(error instanceof Error ? error.message : String(error));
            return;
          }
          if (!isCurrent()) {
            const entry = this.deps.registry.read(name);
            if (entry?.port === port && entry.token === token) this.deps.registry.remove(name);
            failStart('disposed');
            return;
          }

          this.httpServer = httpServer;
          this.server = server;
          const session = { name, port, token };
          this.session = session;
          this.clients.clear();
          this.roster.reset();
          this.deps.panes.restorePanes(preservedSpawnedPanes);
          this.deps.external().restore(session, preservedExternal);
          this.deps.notify(`council created: "${name}" (port=${port})`, 'info');
          this.deps.onStarted();
          resolve({ success: true });
        })();
      });

      server.on('connection', socket => {
        const session = this.session;
        if (!session || !isCurrent() || this.server !== server) {
          closeSocket(socket);
          return;
        }
        this.handleHostConnection(socket, session);
      });

      server.on('error', error => {
        if (this.server === server) this.deps.notify(`Council server error: ${error.message}`, 'error');
        else failStart(error.message);
      });
      httpServer.listen(preferredPort ?? 0, '127.0.0.1');
    });
  }

  private listMcpMembers(caller: string): string {
    const members = this.deps.getRoster().map(({ identity, status }) => {
      const label = `${identity.name}${identity.name === caller ? ' (you)' : ''}`;
      return [
        status ? `${label} — ${FormatUtil.formatStatus(status)}` : label,
        identity.role && `  role: ${identity.role}`,
        identity.cwd && `  cwd: ${identity.cwd}`,
      ]
        .filter(Boolean)
        .join('\n');
    });
    return `Members of council "${this.session?.name}":\n${members.join('\n')}`;
  }

  private async sendMcpChat(from: string, to: string, content: string): Promise<{ text: string; isError?: boolean }> {
    if (to === from) return { text: 'Cannot send to yourself', isError: true };
    const msg: ChatMsg = { type: 'chat', from, to, content };
    const delivery = this.deps.external().deliverChat(msg);
    if (delivery) {
      const delivered = await delivery;
      if (!delivered.success) return { text: delivered.error, isError: true };
    } else {
      if (to !== this.deps.selfName() && this.councilClientByName(to)?.readyState !== WebSocket.OPEN) {
        return { text: `Member "${to}" not found`, isError: true };
      }
      this.routeAsHost(msg);
    }
    return { text: `Accepted message for transport to "${to}"` };
  }

  private handleHostConnection(socket: WebSocket, session: HostSession): void {
    let clientName = '';
    let peeking = false;
    let releaseRegistration: (() => void) | undefined;
    const cancelSpawns = new Set<() => void>();

    const complete = (identity: P2pIdentity) => {
      releaseRegistration = undefined;
      clientName = identity.name;
      this.clients.set(socket, clientName);
      this.roster.identities.set(clientName, identity);
      const snapshot = this.roster.snapshot(clientName);
      sendMessage(socket, {
        type: 'welcome',
        assignedName: clientName,
        host: this.deps.snapshotSelf(),
        clients: snapshot.clients,
        statuses: { [this.deps.selfName()]: this.deps.localStatus(), ...snapshot.statuses },
      });
      this.announceJoinedMember(identity);
    };

    socket.on('message', raw => {
      if (this.session !== session || peeking || releaseRegistration || (clientName && this.clients.get(socket) !== clientName)) return;
      const msg = safeParseP2pMessage(raw.toString());
      if (!msg || (!clientName && msg.type !== 'register' && msg.type !== 'peek')) {
        if (!clientName) closeSocket(socket);
        return;
      }

      if (msg.type === 'peek') {
        peeking = true;
        sendMessage(socket, {
          type: 'peek_response',
          councilName: session.name,
          host: this.deps.snapshotSelf(),
          ...this.roster.snapshot(),
        });
        closeSocket(socket);
        return;
      }

      if (msg.type === 'register' && !clientName) {
        const { type: _type, ...registered } = msg;
        const role = (registered.role ?? registered.description) || undefined;
        const identity: P2pIdentity = { ...registered, role, description: role, harness: 'pi' };
        const release = this.deps.panes.claimRegistration(socket, identity, complete);
        if (!release) complete({ ...identity, name: this.deps.panes.dedupeName(identity.name) });
        else if (!clientName) releaseRegistration = release;
        return;
      }

      if (msg.type === 'manage_request') {
        const caller = clientName;
        const stillConnected = () => this.clients.get(socket) === caller && socket.readyState === WebSocket.OPEN;
        void this.deps.manage(msg, caller, stillConnected, cancelSpawns).then(response => {
          if (stillConnected()) sendMessage(socket, response);
        });
      } else if (msg.type === 'status_update') {
        this.roster.updateStatus(clientName, msg);
        this.deps.noteActivity(clientName);
        this.councilBroadcast({ ...msg, name: clientName }, clientName);
        this.deps.onChange();
      } else if (msg.type === 'chat' || msg.type === 'prompt_request' || msg.type === 'prompt_response') {
        this.routeAsHost({ ...msg, from: clientName });
      }
    });

    socket.on('close', () => {
      for (const cancel of cancelSpawns) cancel();
      cancelSpawns.clear();
      releaseRegistration?.();
      const name = this.clients.get(socket);
      if (!name) return;
      this.clients.delete(socket);
      const identity = this.roster.identities.get(name);
      this.announceRemovedMember(name, identity && this.deps.external().kickActor(identity));
    });
    socket.on('error', () => closeSocket(socket));
  }

  announceJoinedMember(identity: P2pIdentity): void {
    const member = identity.name;
    const joined: MemberJoinedMsg = { type: 'member_joined', identity };
    this.councilBroadcast(joined, member);
    const status = this.roster.statuses.get(member);
    if (status) this.councilBroadcast({ type: 'status_update', name: member, status }, member);
    this.deps.notify(`member has joined: "${member}" -> "${this.session?.name}"`, 'info');
    this.deps.onChange();
  }

  announceRemovedMember(name: string, excludeName?: string): void {
    this.roster.remove(name);
    this.deps.panes.forgetPane(name);
    this.deps.memberLeft(name);
    const left: MemberLeftMsg = { type: 'member_left', name };
    this.councilBroadcast(left, excludeName);
    if (excludeName !== this.deps.selfName()) this.deps.notify(`member has left: "${name}"`, 'info');
    this.deps.onChange();
  }

  councilBroadcast(msg: P2pMessage, excludeName?: string): void {
    for (const [clientWs, name] of this.clients) {
      if (name !== excludeName && clientWs.readyState === WebSocket.OPEN) sendMessage(clientWs, msg);
    }
  }

  private councilClientByName(name: string): WebSocket | undefined {
    for (const [clientWs, n] of this.clients) {
      if (n === name) return clientWs;
    }
    return undefined;
  }

  /** Host-side routing for chat/prompt messages between members (or to self). */
  routeAsHost(msg: ChatMsg | PromptRequestMsg | PromptResponseMsg): void {
    if (msg.to === this.deps.selfName()) {
      this.deps.receive(msg);
      return;
    }
    const external = this.deps.external();
    const delivery = msg.type === 'chat' ? external.deliverChat(msg) : undefined;
    if (delivery) {
      const host = this.httpServer;
      const sender = this.roster.identities.get(msg.from);
      void delivery.then(result => {
        if (!result.success && this.roster.identities.get(msg.from) === sender && this.httpServer === host) {
          this.deliverToSenderOrClient(msg.from, { type: 'error', message: result.error });
        }
      });
      return;
    }
    const targetWs = this.councilClientByName(msg.to);
    if (targetWs) {
      sendMessage(targetWs, msg);
      return;
    }
    // Target not found: bounce an error back to the sender.
    const errText = external.has(msg.to)
      ? `Member "${msg.to}" does not support wait: true; use p2p_chat with wait: false`
      : `Terminal "${msg.to}" not found`;
    if (msg.type === 'prompt_request') {
      const errorMsg: PromptResponseMsg = {
        type: 'prompt_response',
        id: msg.id,
        from: this.deps.selfName(),
        to: msg.from,
        response: '',
        error: errText,
      };
      this.deliverToSenderOrClient(msg.from, errorMsg);
    } else if (msg.type === 'chat') {
      this.deliverToSenderOrClient(msg.from, { type: 'error', message: errText });
    }
  }

  private deliverToSenderOrClient(senderName: string, msg: P2pMessage): void {
    if (senderName === this.deps.selfName()) {
      this.deps.receive(msg);
      return;
    }
    const socket = this.councilClientByName(senderName);
    if (socket) sendMessage(socket, msg);
  }
}
