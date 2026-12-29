import { createServer, type Server as HttpServer, type RequestListener } from 'node:http';
import type { HarnessDefaultModel, P2pCouncilConfig } from '../../schemas/p2p-council.config.schema.ts';
import type { P2pInboundItem } from './communication-presentation.ts';
import { DEFAULT_PI_JOIN_TIMEOUT_MS, PEEK_TIMEOUT_MS, RUNTIME_HANDOFF_TIMEOUT_MS, WELCOME_TIMEOUT_MS } from './constants.ts';
import { CouncilValidation } from './council-validation.util.ts';
import { HarnessCatalog } from './harness-catalog.util.ts';
import { resolveP2pIdentity } from './identity.util.ts';
import type {
  ManageAddMemberSpec,
  ManageKickMemberSpec,
  ManageResponseMsg,
  P2pContextSnapshot,
  P2pIdentity,
  P2pMessage,
  P2pStatus,
  PeekResponseMsg,
} from './protocol.types.ts';
import { type CouncilRegistry, type CouncilRegistryEntry, generateCouncilToken, isEntryLive } from './registry.util.ts';
import type { RoutedMessage } from './state/connection-helpers.ts';
import { CouncilClient, type JoinCouncilResult } from './state/council-client.ts';
import { CouncilHost, type CreateCouncilResult } from './state/council-host.ts';
import { type ChatDeliveryResult, ExternalMemberManager, isExternalIdentity } from './state/external-member-manager.ts';
import { InboxBatcher } from './state/inbox-batcher.ts';
import { ManageRpc } from './state/manage-rpc.ts';
import { PendingPrompts } from './state/pending-prompts.ts';
import { PiMemberSpawner } from './state/pi-member-spawner.ts';
import { StatusTracker } from './state/status-tracker.ts';
import { type DetectedMux, TerminalMux } from './terminal-mux.ts';

export interface P2pRosterEntry {
  identity: P2pIdentity;
  status: P2pStatus | undefined;
  connectionType: 'host' | 'client';
  isSelf: boolean;
}

export interface P2pCouncilRuntimeBinding {
  /** Canonical Pi model ID for the active model. */
  getModelId: () => string | undefined;
  getContextSnapshot: () => P2pContextSnapshot | undefined;
  isIdle: () => boolean;
  /** Start a turn with an ordered batch of chat messages once idle. */
  deliverBatch: (items: P2pInboundItem[]) => void;
  /** Start a local agent turn for a remote prompt request. */
  runRemotePrompt: (from: string, prompt: string) => void;
  notify: (message: string, level: 'info' | 'warning' | 'error') => void;
  /** Roster, status, or connection state changed - re-render widget/modal. */
  onChange: () => void;
}

export interface P2pCouncilStateDeps extends P2pCouncilRuntimeBinding {
  registry: CouncilRegistry;
  getConfig?: () => P2pCouncilConfig;
  detectMux?: () => DetectedMux | undefined;
  piJoinTimeoutMs?: number;
  peekTimeoutMs?: number;
  welcomeTimeoutMs?: number;
  claudeReadyTimeoutMs?: number;
  externalReadyTimeoutMs?: number;
  geminiHomeDir?: string;
  /** Debounce for the tool -> thinking status edge (default 75ms). */
  toolEndDebounceMs?: number;
  trustClaudeWorkspace?: (cwd: string) => void | Promise<void>;
  resolveCodexDefaults?: () => HarnessDefaultModel;
  resolveClaudeDefaultModel?: (cwd: string) => HarnessDefaultModel;
  terminalMux?: Pick<TerminalMux, 'computeSplitTarget' | 'equalizePanes' | 'splitPane' | 'isPaneAlive' | 'sendText' | 'closePane'>;
  createHostServer?: (listener: RequestListener) => HttpServer;
  identity: { name: string; role?: string; cwd: string };
}

export type P2pCouncilBindingToken = symbol;

export type ManageMembersRequest = { action: 'add'; members: ManageAddMemberSpec[] } | { action: 'kick'; members: ManageKickMemberSpec[] };

/** For locally hosted external panes, delivery settles after the mux has accepted the message. */
export type SendChatResult = { success: true; delivery?: Promise<ChatDeliveryResult> } | Extract<ChatDeliveryResult, { success: false }>;

type P2pConnectionOptions = Pick<P2pIdentity, 'lineage' | 'paneId' | 'mux' | 'variant' | 'harness'> & {
  memberName?: string;
  memberRole?: string;
};

/** Process-scoped council facade. Owns the runtime binding; collaborators own transport and RPC state. */
export class P2pCouncilState {
  private readonly registry: CouncilRegistry;
  private readonly identity: P2pCouncilStateDeps['identity'];
  private selfName: string;
  private connectionIdentity: Omit<P2pIdentity, 'name' | 'cwd' | 'model' | 'context'> = {};
  private disposed = false;
  private binding: { token: P2pCouncilBindingToken; runtime: P2pCouncilRuntimeBinding } | null;
  private handoffTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly changeListeners = new Set<() => void>();
  private readonly disposeListeners = new Set<() => void>();

  private readonly host: CouncilHost;
  private readonly client: CouncilClient;
  private readonly external: ExternalMemberManager;
  private readonly manage: ManageRpc;
  private readonly inbox: InboxBatcher;
  private readonly prompts: PendingPrompts;
  private readonly status: StatusTracker;

  constructor(deps: P2pCouncilStateDeps) {
    this.registry = deps.registry;
    const { identity } = deps;
    this.identity = { ...identity, role: 'role' in identity ? identity.role : resolveP2pIdentity(identity.cwd).role };
    this.selfName = identity.name;
    this.binding = { token: Symbol('p2p-council-runtime-binding'), runtime: deps };

    const runtime = () => this.runtimeFor();
    const selfName = () => this.selfName;
    const notify: P2pCouncilRuntimeBinding['notify'] = (message, level) => runtime()?.notify(message, level);
    const onChange = () => this.emitChange();
    const receive = (msg: P2pMessage) => this.receiveLocal(msg);
    const memberLeft = (name: string) => this.prompts.memberLeft(name);
    const noteActivity = (name: string) => this.prompts.noteActivityFor(name);
    const hostSession = () => this.host.session;
    const panes = new PiMemberSpawner(
      deps.terminalMux ?? new TerminalMux(),
      deps.piJoinTimeoutMs ?? DEFAULT_PI_JOIN_TIMEOUT_MS,
      selfName,
      () => this.host.roster.identities.keys(),
      session => hostSession() === session,
      () => deps.getConfig?.().councilLayout,
    );
    const hostIdentity = (name: string) => (name === this.selfName ? this.selfIdentity() : this.host.roster.identities.get(name));

    this.inbox = new InboxBatcher(runtime);
    this.prompts = new PendingPrompts({ selfName, runtime, send: msg => this.send(msg), pushStatus: () => this.status.pushStatus(true) });
    this.status = new StatusTracker({
      selfName,
      runtime,
      onChange,
      toolEndDebounceMs: deps.toolEndDebounceMs,
      isConnected: () => this.isConnected(),
      send: msg => {
        if (hostSession()) this.host.councilBroadcast(msg);
        else this.client.send(msg);
      },
    });

    this.host = new CouncilHost({
      createServer: deps.createHostServer ?? createServer,
      registry: this.registry,
      panes,
      external: () => this.external,
      selfName,
      snapshotSelf: () => ({ ...this.selfIdentity(), context: this.status.sampleContext() }),
      localStatus: () => this.status.derive(),
      getRoster: () => this.getRoster(),
      notify,
      onChange,
      receive,
      noteActivity,
      memberLeft,
      onStarted: () => {
        this.status.resetConnection();
        this.status.pushStatus(true);
      },
      manage: (request, caller, connected, cancelSpawns) => this.manage.executeManageRequest(request, caller, connected, undefined, cancelSpawns),
    });
    this.external = new ExternalMemberManager({
      registry: this.registry,
      panes,
      roster: this.host.roster,
      cwd: identity.cwd,
      geminiHomeDir: deps.geminiHomeDir,
      claudeReadyTimeoutMs: deps.claudeReadyTimeoutMs,
      externalReadyTimeoutMs: deps.externalReadyTimeoutMs,
      trustClaudeWorkspace: deps.trustClaudeWorkspace,
      resolveCodexDefaults: deps.resolveCodexDefaults,
      resolveClaudeDefaultModel: deps.resolveClaudeDefaultModel,
      memberIdentity: hostIdentity,
      session: hostSession,
      isHosting: session => hostSession() === session,
      announceJoined: member => this.host.announceJoinedMember(member),
      announceRemoved: (name, except) => this.host.announceRemovedMember(name, except),
      closeMemberSocket: (name, code) => this.host.closeMemberSocket(name, code),
    });
    this.client = new CouncilClient({
      welcomeTimeoutMs: deps.welcomeTimeoutMs ?? WELCOME_TIMEOUT_MS,
      peekTimeoutMs: deps.peekTimeoutMs ?? PEEK_TIMEOUT_MS,
      selfIdentity: () => this.selfIdentity(),
      notify,
      onChange,
      receive,
      noteActivity,
      memberLeft,
      onWelcome: name => {
        this.selfName = name;
        this.status.pushStatus(true);
      },
      onLost: () => {
        this.resetConnectionState();
        this.emitChange();
      },
      memberJoined: member => this.manage.memberJoined(member),
      receiveManageResponse: msg => this.manage.receiveResponse(msg),
      canPromote: () => !this.disposed && !this.isConnected(),
      promote: ({ name, port, token }, external, spawned) => this.host.start(name, port, token, false, external, spawned),
    });
    this.manage = new ManageRpc({
      getConfig: deps.getConfig,
      detectMux: deps.detectMux,
      cwd: identity.cwd,
      panes,
      external: this.external,
      hostSession,
      hostIdentity,
      selfName,
      clientSocket: () => this.client.connectedSocket,
      clientIdentity: name => this.client.roster.identities.get(name),
      forgetClientMember: name => this.client.forgetMember(name),
      onChange,
    });
  }

  public attachRuntime(runtime: P2pCouncilRuntimeBinding): P2pCouncilBindingToken {
    if (this.disposed) throw new Error('Cannot attach a disposed p2p-council service');
    this.clearHandoffTimer();
    const token = Symbol('p2p-council-runtime-binding');
    this.binding = { token, runtime };
    this.status.resetActivity();
    this.refreshRuntime(token);
    this.inbox.wake();
    return token;
  }

  public detachRuntime(token: P2pCouncilBindingToken): boolean {
    if (this.binding?.token !== token) return false;
    this.prompts.cancelRuntime('runtime_replaced');
    this.status.resetActivity();
    this.binding = null;
    this.inbox.pause();
    this.status.pushStatus(true);
    this.clearHandoffTimer();
    this.handoffTimer = setTimeout(() => {
      this.handoffTimer = undefined;
      if (!this.binding) this.dispose();
    }, RUNTIME_HANDOFF_TIMEOUT_MS);
    this.handoffTimer.unref?.();
    return true;
  }

  public refreshRuntime(token: P2pCouncilBindingToken): void {
    if (!this.runtimeFor(token)) return;
    if (this.isConnected()) this.status.pushStatus(true);
    else this.emitChange();
  }

  public subscribe(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  public subscribeToDispose(listener: () => void): () => void {
    this.disposeListeners.add(listener);
    return () => this.disposeListeners.delete(listener);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearHandoffTimer();
    this.inbox.clear();
    this.status.dispose();
    this.prompts.cancelRuntime('runtime_replaced');
    this.disconnect();
    this.binding = null;
    this.changeListeners.clear();
    for (const listener of this.disposeListeners) listener();
    this.disposeListeners.clear();
  }

  public getCouncilName(): string | undefined {
    return this.host.session?.name ?? this.client.councilName;
  }

  public getSelfName(): string {
    return this.selfName;
  }

  /** The default name does not acquire a host-assigned suffix across connections. */
  public getDefaultName(): string {
    return this.identity.name;
  }

  /** Membership survives host loss even while the transport is unavailable. */
  public hasCouncilMembership(): boolean {
    return this.isConnected() || this.client.isRecovering;
  }

  public isConnected(): boolean {
    return this.host.session !== undefined || this.client.connectedSocket !== null;
  }

  public getRoster(): P2pRosterEntry[] {
    if (!this.isConnected()) return [];
    const isHost = this.host.session !== undefined;
    const { identities, statuses } = this.peerRoster;
    return [
      { identity: this.selfIdentity(), status: this.status.derive(), connectionType: isHost ? 'host' : 'client', isSelf: true },
      ...[...identities.entries()].map(
        ([name, identity]): P2pRosterEntry => ({
          identity,
          status: statuses.get(name),
          connectionType: !isHost && name === this.client.hostName ? 'host' : 'client',
          isSelf: false,
        }),
      ),
    ];
  }

  public setAgentRunning(running: boolean, token?: P2pCouncilBindingToken): void {
    if (!token || this.runtimeFor(token)) this.status.setAgentRunning(running);
  }

  public setActiveTool(toolName: string | null, token?: P2pCouncilBindingToken, toolCallId?: string): void {
    if (!token || this.runtimeFor(token)) this.status.setActiveTool(toolName, toolCallId);
  }

  /** Read-only availability check for the dialog before asking for a member name. */
  public async findLiveCouncilConflict(name: string): Promise<string | undefined> {
    const error = CouncilValidation.validateCouncilName(name);
    if (error) return error;
    const existing = this.registry.read(name);
    if (existing && (await isEntryLive(existing))) return `Council "${name}" already exists and is live.`;
    return undefined;
  }

  public async createCouncil(name: string, options?: P2pConnectionOptions | string): Promise<CreateCouncilResult> {
    const error = CouncilValidation.validateCouncilName(name);
    if (error) return { success: false, error };
    if (this.disposed) return { success: false, error: 'disposed' };
    this.stopPriorConnection();

    const existing = this.registry.read(name);
    if (existing && (await isEntryLive(existing))) return { success: false, error: `Council "${name}" already exists and is live.` };
    if (this.disposed) return { success: false, error: 'disposed' };
    if (existing) this.registry.remove(name);

    this.configureConnection(options);
    return this.host.start(name, undefined, generateCouncilToken(), true);
  }

  public async joinCouncil(entry: CouncilRegistryEntry, options?: P2pConnectionOptions | string): Promise<JoinCouncilResult> {
    const error = CouncilValidation.validateCouncilName(entry.name);
    if (error) return { success: false, error };
    if (this.disposed) return { success: false, error: 'disposed' };
    this.stopPriorConnection();
    this.configureConnection(options);
    return this.client.connect(entry);
  }

  public disconnect(): void {
    const priorName = this.getCouncilName();
    this.stopTransports();
    this.resetConnectionState();
    this.emitChange();
    if (priorName) this.runtimeFor()?.notify(`disconnected from chambers: "${priorName}"`, 'info');
  }

  public peek(entry: CouncilRegistryEntry): Promise<PeekResponseMsg | undefined> {
    return this.client.peek(entry);
  }

  public canManageMembers(): boolean {
    return this.isConnected() && this.manage.managementAvailable();
  }

  public manageMembers(request: ManageMembersRequest, opts?: { config?: P2pCouncilConfig; detectedMux?: DetectedMux }): Promise<ManageResponseMsg> {
    return this.manage.manageMembers(request, opts);
  }

  public removeExternalMember(name: string, excludeName?: string): boolean {
    return this.external.removeExternalMember(name, excludeName);
  }

  public wakeInboxFlush(token?: P2pCouncilBindingToken): void {
    if (!token || this.runtimeFor(token)) this.inbox.wake();
  }

  public resolveRemotePrompt(responseText: string, token?: P2pCouncilBindingToken): void {
    if (!token || this.runtimeFor(token)) this.prompts.resolveRemote(responseText);
  }

  public sendChat(to: string, content: string): SendChatResult {
    if (!this.isConnected()) return { success: false, error: 'not_connected' };
    if (to === this.selfName) return { success: false, error: 'self_target' };
    if (!this.peerRoster.identities.has(to)) return { success: false, error: 'not_found' };
    const msg = { type: 'chat', from: this.selfName, to, content } as const;
    const hostSession = this.host.session;
    const delivery = this.external.deliverChat(msg);
    if (delivery) {
      return {
        success: true,
        delivery: delivery.then(result => {
          if (!result.success && this.host.session === hostSession) this.runtimeFor()?.notify(result.error, 'error');
          return result;
        }),
      };
    }
    return this.send(msg) ? { success: true } : { success: false, error: 'not_delivered' };
  }

  public askPrompt(to: string, prompt: string, signal?: AbortSignal): Promise<{ response?: string; error?: string; from?: string }> {
    if (!this.isConnected()) return Promise.resolve({ error: 'not_connected' });
    if (to === this.selfName) return Promise.resolve({ error: 'self_target' });
    const target = this.peerRoster.identities.get(to);
    if (!target) return Promise.resolve({ error: 'not_found' });
    if (isExternalIdentity(target)) return Promise.resolve({ error: `Member "${to}" does not support wait: true; use p2p_chat with wait: false` });
    return this.prompts.ask(to, prompt, signal);
  }

  private get peerRoster() {
    return this.host.session ? this.host.roster : this.client.roster;
  }

  private stopPriorConnection(): void {
    if (this.isConnected()) this.disconnect();
    else this.stopTransports();
  }

  private stopTransports(): void {
    this.client.stop();
    this.host.stop();
  }

  private resetConnectionState(): void {
    this.manage.cancel();
    this.prompts.disconnect();
    this.status.resetConnection();
  }

  private configureConnection(options?: P2pConnectionOptions | string): void {
    const { memberName, memberRole, ...metadata } = typeof options === 'string' ? { memberName: options } : (options ?? {});
    this.selfName = memberName || this.identity.name;
    this.status.resetConnection();
    const role = (memberRole ?? this.identity.role) || undefined;
    this.connectionIdentity = { ...metadata, harness: HarnessCatalog.harnessOf(metadata), role, description: role };
  }

  private selfIdentity(): P2pIdentity {
    return {
      ...this.connectionIdentity,
      name: this.selfName,
      cwd: this.identity.cwd,
      model: this.runtimeFor()?.getModelId(),
      context: this.status.context,
    };
  }

  private send(msg: RoutedMessage): boolean {
    if (!this.host.session) return this.client.send(msg);
    this.host.routeAsHost(msg);
    return true;
  }

  private receiveLocal(msg: P2pMessage): void {
    if (msg.type === 'chat') this.inbox.receive({ from: msg.from, content: msg.content });
    else if (msg.type === 'prompt_request') this.prompts.receiveRequest(msg);
    else if (msg.type === 'prompt_response') this.prompts.receiveResponse(msg);
    else if (msg.type === 'error') this.runtimeFor()?.notify(`p2p-council: ${msg.message}`, 'error');
  }

  private runtimeFor(token?: P2pCouncilBindingToken): P2pCouncilRuntimeBinding | undefined {
    if (token && this.binding?.token !== token) return undefined;
    return this.binding?.runtime;
  }

  private emitChange(): void {
    this.binding?.runtime.onChange();
    for (const listener of this.changeListeners) listener();
  }

  private clearHandoffTimer(): void {
    if (this.handoffTimer) clearTimeout(this.handoffTimer);
    this.handoffTimer = undefined;
  }
}
