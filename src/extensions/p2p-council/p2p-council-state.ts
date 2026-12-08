import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { realpathSync, rmSync } from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import {
  type ClaudeVariant,
  type ExternalHarness,
  type GeminiVariant,
  type P2pCouncilConfig,
  P2pCouncilConfigSchema,
  type PiVariant,
} from '../../schemas/p2p-council.config.schema.ts';
import { ensureClaudeWorkspaceTrusted } from './claude-trust.util.ts';
import type { P2pInboundItem } from './communication-presentation.ts';
import {
  BATCH_MAX_CHARS,
  BATCH_MAX_ITEMS,
  FLUSH_DELAY_MS,
  IDLE_RETRY_MS,
  KEEPALIVE_INTERVAL_MS,
  MEMBER_NAME_MAX_LENGTH,
  PEEK_TIMEOUT_MS,
  PROMOTION_BASE_DELAY_MS,
  PROMOTION_JITTER_MS,
  PROMPT_HARD_CEILING_MS,
  PROMPT_INACTIVITY_MS,
  RECONNECT_RETRY_MS,
  RUNTIME_HANDOFF_TIMEOUT_MS,
  WELCOME_TIMEOUT_MS,
} from './constants.ts';
import { handleCouncilMcpRequest } from './council-mcp-server.ts';
import { FormatUtil } from './format.util.ts';
import { ensureGeminiMcpBridge, GEMINI_MCP_SERVER_NAME, removeGeminiSessionSettings, writeGeminiSessionSettings } from './gemini-agy.util.ts';
import { type ClaudeDefaultModel, resolveClaudeDefaultModel, resolveGeminiDefaultModel } from './harness-defaults.util.ts';
import { resolveP2pIdentity } from './identity.util.ts';
import {
  type ChatMsg,
  type ManageAddMemberSpec,
  ManageAddMemberSpecSchema,
  type ManageKickMemberSpec,
  ManageKickMemberSpecSchema,
  type ManageMemberResult,
  type ManageRequestMsg,
  type ManageResponseMsg,
  type MemberJoinedMsg,
  type MemberLeftMsg,
  type P2pContextSnapshot,
  type P2pIdentity,
  P2pIdentitySchema,
  type P2pMessage,
  type P2pStatus,
  type PeekResponseMsg,
  type PromptRequestMsg,
  type PromptResponseMsg,
  type RegisterMsg,
  type StatusUpdateMsg,
  safeParseP2pMessage,
  type WelcomeMsg,
} from './protocol.types.ts';
import { CouncilRegistry, type CouncilRegistryEntry, councilUrl, generateCouncilToken, isEntryLive } from './registry.util.ts';
import { type DetectedMux, detectTerminalMux, TerminalMux } from './terminal-mux.ts';

export type P2pConnectionType = 'host' | 'client' | 'disconnected';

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
  claudeReadyTimeoutMs?: number;
  externalReadyTimeoutMs?: number;
  geminiHomeDir?: string;
  trustClaudeWorkspace?: (cwd: string) => void | Promise<void>;
  resolveClaudeDefaultModel?: (cwd: string) => ClaudeDefaultModel;
  terminalMux?: Pick<TerminalMux, 'computeSplitTarget' | 'splitPane' | 'isPaneAlive' | 'sendText' | 'closePane'>;
  identity: { name: string; description: string | undefined; cwd: string };
}

export type P2pCouncilBindingToken = symbol;

interface PendingPromptResponse {
  resolve: (result: { response?: string; error?: string; from?: string }) => void;
  targetName: string;
  inactivityTimeout: ReturnType<typeof setTimeout>;
  ceilingTimeout: ReturnType<typeof setTimeout>;
}

export type ManageMembersRequest = { action: 'add'; members: ManageAddMemberSpec[] } | { action: 'kick'; members: ManageKickMemberSpec[] };

interface PendingManageResponse {
  request: ManageRequestMsg;
  kickTargets?: Map<string, P2pIdentity | undefined>;
  resolve: (response: ManageResponseMsg) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingPiSpawn {
  role?: string;
  cwd?: string;
  variant: string;
  lineage: string[];
  mux: DetectedMux['mux'];
  paneId?: string;
  socket?: WebSocket;
  register?: () => void;
  resolve: (identity: P2pIdentity | undefined) => void;
}

const DEFAULT_PI_JOIN_TIMEOUT_MS = 15_000;
const MANAGE_RPC_BASE_TIMEOUT_MS = 30_000;
const KICKED_CLOSE_CODE = 4000;
const DEFAULT_MANAGE_CONFIG = P2pCouncilConfigSchema.parse({});

function manageFailure(name: string, error: string): ManageMemberResult {
  return { name, ok: false, error: error.slice(0, 1000) };
}

function failedManageResponse(request: ManageRequestMsg, error: string): ManageResponseMsg {
  return { type: 'manage_response', id: request.id, action: request.action, results: request.members.map(({ name }) => manageFailure(name, error)) };
}

export type CreateCouncilResult = { success: true } | { success: false; error: string };
export type JoinCouncilResult = { success: true; councilName: string } | { success: false; error: string };
type ChatDeliveryResult = { success: true } | { success: false; error: string };
/** For locally hosted external panes, delivery settles after the mux has accepted the message. */
export type SendChatResult = { success: true; delivery?: Promise<ChatDeliveryResult> } | Extract<ChatDeliveryResult, { success: false }>;

export interface SpawnExternalClaudeOptions {
  name: string;
  caller: string;
  callerPaneId: string;
  mux: DetectedMux['mux'];
  role?: string;
  cwd?: string;
  variant?: string;
  variantConfig?: ClaudeVariant;
  lineage?: string[];
}

type SpawnExternalOptions = Omit<SpawnExternalClaudeOptions, 'variantConfig'> & { harness: ExternalHarness; variantConfig?: GeminiVariant };
type ExternalIdentity = P2pIdentity & DetectedMux & { harness: ExternalHarness };
type ExternalSnapshot = { identity: ExternalIdentity; status?: P2pStatus };
type ExternalMemberFiles = { configPath?: string; settingsPath?: string };
type ExternalMember = ExternalMemberFiles & { identity: ExternalIdentity; token?: string; spillFiles: string[] };
type SpawnedPaneSnapshot = DetectedMux & Pick<P2pIdentity, 'name'>;
type SpawnExternalResult = { success: true; identity: ExternalIdentity } | { success: false; error: string };

const EXTERNAL_LIVENESS_INTERVAL_MS = 30_000;

function isExternalIdentity(identity: P2pIdentity): identity is ExternalIdentity {
  return (identity.harness === 'claude' || identity.harness === 'gemini') && Boolean(identity.paneId && identity.mux);
}

function resolveWorkspacePath(cwd: string): string {
  try {
    return realpathSync(cwd);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return resolve(cwd);
  }
}

function getTrustedWorkspaceCwd(callerCwd: string, cwd: string): string | undefined {
  try {
    const resolvedCwd = resolveWorkspacePath(cwd);
    const relativeCwd = relative(resolveWorkspacePath(callerCwd), resolvedCwd);
    if (relativeCwd !== '..' && !relativeCwd.startsWith(`..${sep}`) && !isAbsolute(relativeCwd)) return resolvedCwd;
  } catch {
    // If the workspace cannot be resolved, let the harness prompt for trust.
  }
  return undefined;
}

function geminiSettingsPath(configPath: string): string {
  // Non-.json suffix keeps the session settings out of registry discovery.
  return `${configPath}.agy-settings`;
}

function removeMemberFile(path?: string): void {
  if (!path) return;
  try {
    rmSync(path, { force: true });
  } catch {
    // Best-effort cleanup.
  }
}

export type P2pConnectionOptions = Pick<P2pIdentity, 'lineage' | 'paneId' | 'mux' | 'variant' | 'harness'> & {
  memberName?: string;
  memberRole?: string;
};

const registrationIdentitySchema = P2pIdentitySchema.extend({ lineage: P2pIdentitySchema.shape.name.array().optional() });

function closeHostTransport(httpServer: HttpServer | null, server: WebSocketServer | null, abruptly = false): void {
  for (const socket of server?.clients ?? []) {
    if (abruptly) socket.terminate();
    else socket.close();
  }
  server?.close();
  httpServer?.close();
  // HTTP keep-alive and partial POST bodies must not hold the port during promotion.
  httpServer?.closeAllConnections();
}

/**
 * Owns one council connection's networking, protocol handling, membership,
 * status propagation, promotion, and pending RPCs. One instance per pi
 * process, created once during lazy activation.
 */
export class P2pCouncilState {
  private connectionType: P2pConnectionType = 'disconnected';
  private selfName: string;
  private connectionIdentity: Omit<P2pIdentity, 'name' | 'cwd' | 'model' | 'context'> = {};
  private councilName: string | undefined;
  private councilPort: number | undefined;
  private councilToken: string | undefined;
  private manuallyDisconnected = false;

  // Host-side
  private httpServer: HttpServer | null = null;
  private server: WebSocketServer | null = null;
  private councilClients = new Map<WebSocket, string>();
  private councilIdentities = new Map<string, P2pIdentity>();
  private councilStatuses = new Map<string, P2pStatus>();
  private readonly terminalMux: NonNullable<P2pCouncilStateDeps['terminalMux']>;
  private readonly externalMembers = new Map<string, ExternalMember>();
  private readonly reservedSpawnNames = new Set<string>();
  private spawnQueue: Promise<unknown> = Promise.resolve();
  private readonly spawnedPanes = new Map<string, DetectedMux>();
  private readonly pendingPiSpawns = new Map<string, PendingPiSpawn>();
  private readonly kickingMembers = new Map<P2pIdentity, string>();
  private readonly getConfig: () => P2pCouncilConfig;
  private readonly detectMux: () => DetectedMux | undefined;
  private readonly piJoinTimeoutMs: number;
  private readonly trustClaudeWorkspace: NonNullable<P2pCouncilStateDeps['trustClaudeWorkspace']>;
  private readonly resolveClaudeDefaultModel: NonNullable<P2pCouncilStateDeps['resolveClaudeDefaultModel']>;
  private readonly claudeReadyTimeoutMs: number;
  private readonly externalReadyTimeoutMs: number;
  private readonly geminiHomeDir?: string;
  private readonly pendingExternalReady = new Map<string, (ready: boolean) => void>();
  private externalLivenessTimer: ReturnType<typeof setInterval> | null = null;
  private externalLivenessRunning = false;

  // Client-side
  private ws: WebSocket | null = null;
  private clientHostName: string | undefined;
  private members = new Map<string, P2pIdentity>();
  private statuses = new Map<string, P2pStatus>();

  // Local status tracking
  private agentRunning = false;
  private activeToolName: string | null = null;
  private stateSince = Date.now();
  private lastPushedKind: string | null = null;
  private lastPushedTool: string | null = null;

  // Pending RPC
  private readonly pendingPromptResponses = new Map<string, PendingPromptResponse>();
  private readonly pendingManageResponses = new Map<string, PendingManageResponse>();
  private pendingRemotePrompt: { id: string; from: string } | null = null;
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;

  // Inbox for idle-batched chat
  private readonly inbox: { from: string; content: string }[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  // Promotion
  private promotionTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private binding: { token: P2pCouncilBindingToken; runtime: P2pCouncilRuntimeBinding } | null = null;
  private handoffTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly detachedMessages: ChatMsg[] = [];
  private readonly changeListeners = new Set<() => void>();
  private readonly disposeListeners = new Set<() => void>();
  private readonly registry: CouncilRegistry;
  private readonly identity: P2pCouncilStateDeps['identity'];

  public constructor(deps: P2pCouncilStateDeps) {
    this.registry = deps.registry;
    this.terminalMux = deps.terminalMux ?? new TerminalMux();
    this.getConfig = deps.getConfig ?? (() => DEFAULT_MANAGE_CONFIG);
    this.detectMux = deps.detectMux ?? detectTerminalMux;
    this.piJoinTimeoutMs = deps.piJoinTimeoutMs ?? DEFAULT_PI_JOIN_TIMEOUT_MS;
    this.trustClaudeWorkspace = deps.trustClaudeWorkspace ?? ensureClaudeWorkspaceTrusted;
    this.resolveClaudeDefaultModel = deps.resolveClaudeDefaultModel ?? (cwd => resolveClaudeDefaultModel({ cwd }));
    this.externalReadyTimeoutMs = deps.externalReadyTimeoutMs ?? deps.claudeReadyTimeoutMs ?? 15_000;
    this.claudeReadyTimeoutMs = deps.claudeReadyTimeoutMs ?? this.externalReadyTimeoutMs;
    this.geminiHomeDir = deps.geminiHomeDir;
    this.identity = deps.identity;
    this.selfName = deps.identity.name;
    this.binding = { token: Symbol('p2p-council-runtime-binding'), runtime: deps };
  }

  public attachRuntime(runtime: P2pCouncilRuntimeBinding): P2pCouncilBindingToken {
    if (this.disposed) throw new Error('Cannot attach a disposed p2p-council service');
    if (this.handoffTimer) {
      clearTimeout(this.handoffTimer);
      this.handoffTimer = null;
    }
    const token = Symbol('p2p-council-runtime-binding');
    this.binding = { token, runtime };
    this.agentRunning = false;
    this.activeToolName = null;
    this.stateSince = Date.now();
    this.emitChange();
    this.pushStatus(true);
    this.drainDetachedMessages();
    return token;
  }

  public detachRuntime(token: P2pCouncilBindingToken): boolean {
    if (this.binding?.token !== token) return false;
    this.cancelRuntimeOwnedPrompts('runtime_replaced');
    this.agentRunning = false;
    this.activeToolName = null;
    this.stateSince = Date.now();
    this.pushStatus(true);
    this.binding = null;
    if (this.handoffTimer) clearTimeout(this.handoffTimer);
    this.handoffTimer = setTimeout(() => {
      this.handoffTimer = null;
      if (!this.binding) this.dispose();
    }, RUNTIME_HANDOFF_TIMEOUT_MS);
    this.handoffTimer.unref?.();
    return true;
  }

  public isRuntimeAttached(): boolean {
    return this.binding !== null;
  }

  public refreshRuntime(token: P2pCouncilBindingToken): void {
    if (!this.runtimeFor(token)) return;
    this.emitChange();
    this.pushStatus(true);
  }

  public subscribeToDispose(listener: () => void): () => void {
    this.disposeListeners.add(listener);
    return () => this.disposeListeners.delete(listener);
  }

  private runtimeFor(token?: P2pCouncilBindingToken): P2pCouncilRuntimeBinding | undefined {
    if (token && this.binding?.token !== token) return undefined;
    return this.binding?.runtime;
  }

  private emitChange(): void {
    this.binding?.runtime.onChange();
    for (const listener of this.changeListeners) listener();
  }

  // ── Public accessors ────────────────────────────────────────────────────

  public getConnectionType(): P2pConnectionType {
    return this.connectionType;
  }

  public getCouncilName(): string | undefined {
    return this.councilName;
  }

  public getSelfName(): string {
    return this.selfName;
  }

  /**
   * The name resolved once from `<cwd>/.arsenal/p2p-role.yml` (or the cwd basename).
   * Distinct from `getSelfName()`, which tracks the name currently registered with a
   * council and may carry a host-assigned dedupe suffix. UI prefills must read this so
   * suffixes cannot accumulate across successive connections.
   */
  public getDefaultName(): string {
    return this.identity.name;
  }

  public isConnected(): boolean {
    return this.connectionType !== 'disconnected';
  }

  public getRoster(): P2pRosterEntry[] {
    if (this.connectionType === 'disconnected') return [];
    const roster: P2pRosterEntry[] = [
      {
        identity: this.selfIdentity(),
        status: this.deriveStatus(),
        connectionType: this.connectionType === 'host' ? 'host' : 'client',
        isSelf: true,
      },
    ];
    if (this.connectionType === 'host') {
      for (const [name, identity] of this.councilIdentities) {
        roster.push({ identity, status: this.councilStatuses.get(name), connectionType: 'client', isSelf: false });
      }
    } else {
      for (const [name, identity] of this.members) {
        roster.push({
          identity,
          status: this.statuses.get(name),
          connectionType: name === this.clientHostName ? 'host' : 'client',
          isSelf: false,
        });
      }
    }
    return roster;
  }

  public subscribe(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.handoffTimer) clearTimeout(this.handoffTimer);
    this.handoffTimer = null;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.cancelRuntimeOwnedPrompts('runtime_replaced');
    this.inbox.length = 0;
    this.detachedMessages.length = 0;
    this.disconnect('manual');
    this.binding = null;
    this.changeListeners.clear();
    for (const listener of this.disposeListeners) listener();
    this.disposeListeners.clear();
  }

  /**
   * Test-only hook: simulate an abrupt process crash rather than a clean
   * shutdown. Terminates sockets without removing the registry entry, so
   * remaining clients observe a real close event and can exercise promotion
   * against a still-live (but host-less) registry entry.
   */
  public debugSimulateCrash(): void {
    this.disposed = true;
    this.stopExternalLiveness();
    this.cancelExternalReadyWaits();
    this.cancelManageRequests();
    this.cancelPiJoins();
    this.ws?.terminate();
    closeHostTransport(this.httpServer, this.server, true);
    this.httpServer = null;
    this.server = null;
  }

  // ── Identity / status ────────────────────────────────────────────────────

  private selfIdentity(): P2pIdentity {
    return {
      ...this.connectionIdentity,
      name: this.selfName,
      model: this.runtimeFor()?.getModelId(),
      cwd: this.identity.cwd,
      context: this.runtimeFor()?.getContextSnapshot(),
    };
  }

  private configureConnection(options?: P2pConnectionOptions | string): void {
    // The modal still calls this API with a positional name.
    const { memberName, memberRole, ...metadata } = typeof options === 'string' ? { memberName: options } : (options ?? {});
    this.selfName = memberName || this.identity.name;
    const role = (memberRole ?? resolveP2pIdentity(this.identity.cwd).role) || undefined;
    this.connectionIdentity = { ...metadata, harness: metadata.harness ?? 'pi', role, description: role };
  }

  private deriveStatus(): P2pStatus {
    if (this.activeToolName) return { kind: 'tool', toolName: this.activeToolName, since: this.stateSince };
    if (this.agentRunning) return { kind: 'thinking', since: this.stateSince };
    return { kind: 'idle', since: this.stateSince };
  }

  public setAgentRunning(running: boolean, token?: P2pCouncilBindingToken): void {
    if (token && !this.runtimeFor(token)) return;
    this.agentRunning = running;
    if (!running) this.activeToolName = null;
    this.stateSince = Date.now();
    this.pushStatus();
  }

  public setActiveTool(toolName: string | null, token?: P2pCouncilBindingToken): void {
    if (token && !this.runtimeFor(token)) return;
    this.activeToolName = toolName;
    if (this.agentRunning || toolName) this.stateSince = Date.now();
    this.pushStatus();
  }

  private pushStatus(force = false): void {
    if (this.connectionType === 'disconnected') return;
    const status = this.deriveStatus();
    const newTool = status.kind === 'tool' ? status.toolName : null;
    if (!force && status.kind === this.lastPushedKind && newTool === this.lastPushedTool) return;
    this.lastPushedKind = status.kind;
    this.lastPushedTool = newTool;
    const msg: StatusUpdateMsg = {
      type: 'status_update',
      name: this.selfName,
      status,
      model: this.runtimeFor()?.getModelId(),
      context: this.runtimeFor()?.getContextSnapshot() ?? null,
    };
    if (this.connectionType === 'host') {
      this.councilBroadcast(msg);
    } else if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
    this.emitChange();
  }

  // ── Create / join / disconnect ──────────────────────────────────────────

  /**
   * Why `name` is unavailable for a new council, as a user-facing message, or `undefined`
   * when it is free. Lets the UI reject a council name before collecting a member name.
   * Read-only: stale entries are still pruned by `createCouncil`, which re-checks.
   */
  public async findLiveCouncilConflict(name: string): Promise<string | undefined> {
    const existing = this.registry.read(name);
    if (existing && (await isEntryLive(existing))) return `Council "${name}" already exists and is live.`;
    return undefined;
  }

  /**
   * Connection overrides are applied on explicit create/join only. Reconnection and
   * promotion re-enter via `startHost`/`connectAsClient` with the same identity.
   */
  public async createCouncil(name: string, options?: P2pConnectionOptions | string): Promise<CreateCouncilResult> {
    if (this.isConnected()) this.disconnect('manual');

    const existing = this.registry.read(name);
    if (existing && (await isEntryLive(existing))) {
      return { success: false, error: `Council "${name}" already exists and is live.` };
    }
    if (existing) this.registry.remove(name);

    this.configureConnection(options);
    return this.startHost(name, undefined, generateCouncilToken(), true);
  }

  public async joinCouncil(entry: CouncilRegistryEntry, options?: P2pConnectionOptions | string): Promise<JoinCouncilResult> {
    if (this.isConnected()) this.disconnect('manual');
    this.manuallyDisconnected = false;
    this.configureConnection(options);
    const result = await this.connectAsClient(entry.name, entry.port, entry.token);
    if (!result.success) return result;
    return { success: true, councilName: entry.name };
  }

  public disconnect(reason: 'manual' | 'disabled'): void {
    this.manuallyDisconnected = true;
    if (this.promotionTimer) {
      clearTimeout(this.promotionTimer);
      this.promotionTimer = null;
    }
    if (this.reconnectRetryTimer) {
      clearTimeout(this.reconnectRetryTimer);
      this.reconnectRetryTimer = null;
    }
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    this.pendingRemotePrompt = null;
    const priorCouncilName = this.councilName;
    const priorConnectionType = this.connectionType;
    this.cancelManageRequests();
    this.cancelPiJoins();

    if (priorConnectionType === 'host') {
      for (const name of this.externalMembers.keys()) this.removeExternalMember(name);
      this.stopExternalLiveness();
      this.cancelExternalReadyWaits();
      closeHostTransport(this.httpServer, this.server);
      this.httpServer = null;
      this.server = null;
      this.councilClients.clear();
      this.councilIdentities.clear();
      this.councilStatuses.clear();
      this.spawnedPanes.clear();
      // Only the host removes the registry entry on a clean, manual shutdown.
      // Losing clients will race to promote instead of racing to delete.
      if (priorCouncilName) this.registry.remove(priorCouncilName);
    } else if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // best-effort
      }
      this.ws = null;
    }

    this.connectionType = 'disconnected';
    this.councilName = undefined;
    this.councilPort = undefined;
    this.councilToken = undefined;
    this.clientHostName = undefined;
    this.members.clear();
    this.statuses.clear();
    this.lastPushedKind = null;
    this.lastPushedTool = null;

    // Fail any pending RPCs - nothing will ever answer them now.
    for (const [id] of this.pendingPromptResponses) {
      const pending = this.cleanupPending(id);
      if (pending) pending.resolve({ error: `disconnected:${pending.targetName}` });
    }

    this.emitChange();
    if (reason === 'manual' && priorCouncilName) {
      this.runtimeFor()?.notify(`disconnected from chambers: "${priorCouncilName}"`, 'info');
    }
  }

  // ── Hosting ──────────────────────────────────────────────────────────────

  private startHost(
    name: string,
    preferredPort: number | undefined,
    token: string,
    exclusiveCreate = false,
    preservedExternal: ExternalSnapshot[] = [],
    preservedSpawnedPanes: SpawnedPaneSnapshot[] = [],
  ): Promise<CreateCouncilResult> {
    return new Promise(resolve => {
      const httpServer = createServer((req, res) => {
        void handleCouncilMcpRequest(req, res, {
          authenticateMember: bearer => {
            if (this.disposed || this.httpServer !== httpServer) return undefined;
            const supplied = Buffer.from(bearer);
            let caller: string | undefined;
            for (const member of this.externalMembers.values()) {
              if (!member.token) continue;
              const expected = Buffer.from(member.token);
              if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) continue;
              // Legacy configs may share the council token. An ambiguous token cannot identify a caller.
              if (caller !== undefined) return undefined;
              caller = member.identity.name;
            }
            return caller;
          },
          onMemberReady: caller => this.pendingExternalReady.get(caller)?.(true),
          onListMembers: caller => this.listMcpMembers(caller),
          onSendMessage: (caller, { to, message }) => this.sendMcpChat(caller, to, message),
        });
      });
      const server = new WebSocketServer({
        server: httpServer,
        maxPayload: 8 * 1024 * 1024,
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
          const expectedBuffer = Buffer.from(token);
          const suppliedBuffer = Buffer.from(supplied ?? '');
          callback(suppliedBuffer.length === expectedBuffer.length && timingSafeEqual(suppliedBuffer, expectedBuffer), 401);
        },
      });

      const failStart = (error: string) => {
        closeHostTransport(httpServer, server, true);
        resolve({ success: false, error });
      };

      httpServer.once('listening', () => {
        void (async () => {
          if (this.disposed) {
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
            if (exclusiveCreate) created = await this.registry.create(registryEntry);
            else await this.registry.write(registryEntry);
            if (!created) {
              failStart(`Council "${name}" already exists and is live.`);
              return;
            }
          } catch (error) {
            failStart(error instanceof Error ? error.message : String(error));
            return;
          }
          if (this.disposed) {
            const entry = this.registry.read(name);
            if (entry?.port === port && entry.token === token) this.registry.remove(name);
            failStart('disposed');
            return;
          }

          this.httpServer = httpServer;
          this.server = server;
          this.connectionType = 'host';
          this.councilName = name;
          this.councilPort = port;
          this.councilToken = token;
          this.manuallyDisconnected = false;
          this.councilClients.clear();
          this.councilIdentities.clear();
          this.councilStatuses.clear();
          this.spawnedPanes.clear();
          for (const { name: memberName, mux, paneId } of preservedSpawnedPanes) {
            this.spawnedPanes.set(memberName, { mux, paneId });
          }
          for (const { identity, status } of preservedExternal) {
            const configPath = this.registry.findMcpConfig(name, identity.name);
            const recoveredToken = configPath && this.registry.readMcpConfigToken(configPath);
            const files: ExternalMemberFiles = { configPath };
            if (identity.harness === 'gemini') {
              if (configPath) files.settingsPath = geminiSettingsPath(configPath);
              if (recoveredToken === undefined) {
                this.removeExternalMemberFiles(files);
                void this.terminalMux.closePane({ mux: identity.mux, paneId: identity.paneId }).catch(() => {});
                continue;
              }
            }
            this.storeExternalMember(identity, recoveredToken ?? token, files, status);
          }
          this.lastPushedKind = null;
          this.lastPushedTool = null;

          this.runtimeFor()?.notify(`council created: "${name}" (port=${port})`, 'info');
          this.emitChange();
          this.pushStatus(true);
          resolve({ success: true });
        })();
      });

      server.on('connection', clientWs => {
        if (this.disposed || this.server !== server) {
          clientWs.close();
          return;
        }
        this.handleHostConnection(clientWs);
      });

      server.on('error', error => {
        if (this.server === server) this.runtimeFor()?.notify(`Council server error: ${error.message}`, 'error');
        else failStart(error.message);
      });
      httpServer.listen(preferredPort ?? 0, '127.0.0.1');
    });
  }

  private listMcpMembers(caller: string): string {
    const members = this.getRoster().map(({ identity, status }) => {
      const label = `${identity.name}${identity.name === caller ? ' (you)' : ''}`;
      return [
        status ? `${label} — ${FormatUtil.formatStatus(status)}` : label,
        identity.role && `  role: ${identity.role}`,
        identity.cwd && `  cwd: ${identity.cwd}`,
      ]
        .filter(Boolean)
        .join('\n');
    });
    return `Members of council "${this.councilName}":\n${members.join('\n')}`;
  }

  private async sendMcpChat(from: string, to: string, content: string): Promise<{ text: string; isError?: boolean }> {
    if (to === from) return { text: 'Cannot send to yourself', isError: true };
    const msg: ChatMsg = { type: 'chat', from, to, content };
    const external = this.externalMembers.get(to);
    if (external) {
      const delivered = await this.deliverExternalChat(external, msg);
      if (!delivered.success) return { text: delivered.error, isError: true };
    } else {
      if (to !== this.selfName && this.councilClientByName(to)?.readyState !== WebSocket.OPEN) {
        return { text: `Member "${to}" not found`, isError: true };
      }
      this.routeAsHost(msg);
    }
    return { text: `Accepted message for transport to "${to}"` };
  }

  private handleHostConnection(clientWs: WebSocket): void {
    let clientName = '';
    let isPeeker = false;
    let pendingSpawn: PendingPiSpawn | undefined;

    const completeRegistration = (identity: P2pIdentity) => {
      clientName = identity.name;
      this.councilClients.set(clientWs, clientName);
      this.councilIdentities.set(clientName, identity);
      const welcome: WelcomeMsg = {
        type: 'welcome',
        assignedName: clientName,
        host: this.selfIdentity(),
        clients: [...this.councilIdentities.values()].filter(member => member.name !== clientName),
        statuses: { [this.selfName]: this.deriveStatus(), ...this.snapshotStatuses(clientName) },
      };
      clientWs.send(JSON.stringify(welcome));
      this.announceJoinedMember(identity);
    };

    clientWs.on('message', raw => {
      if (this.disposed || pendingSpawn || (clientName && this.councilClients.get(clientWs) !== clientName)) return;
      const msg = safeParseP2pMessage(raw.toString());
      if (!msg) {
        if (!clientName) clientWs.close();
        return;
      }
      if (!clientName && msg.type !== 'register' && msg.type !== 'peek') {
        clientWs.close();
        return;
      }

      if (msg.type === 'peek') {
        isPeeker = true;
        const response: PeekResponseMsg = {
          type: 'peek_response',
          councilName: this.councilName ?? '',
          host: this.selfIdentity(),
          clients: Array.from(this.councilIdentities.values()),
          statuses: this.snapshotStatuses(),
        };
        clientWs.send(JSON.stringify(response));
        clientWs.close();
        return;
      }

      if (msg.type === 'register') {
        if (clientName) return; // already registered
        // The shared register parser preserves the legacy fields only. Validate the
        // full identity on this handshake before using any newer registration metadata.
        const registered = registrationIdentitySchema.safeParse(JSON.parse(raw.toString()));
        if (!registered.success) {
          clientWs.close();
          return;
        }
        const spawn = this.pendingPiSpawns.get(msg.name);
        const role = (registered.data.role ?? registered.data.description) || undefined;
        const identity: P2pIdentity = { ...registered.data, name: msg.name, role, description: role, harness: 'pi' };
        if (spawn && !spawn.socket) {
          pendingSpawn = spawn;
          spawn.socket = clientWs;
          spawn.register = () => {
            if (!spawn.paneId || clientWs.readyState !== WebSocket.OPEN) return;
            pendingSpawn = undefined;
            const pane = { paneId: spawn.paneId, mux: spawn.mux };
            Object.assign(identity, pane, { lineage: spawn.lineage, variant: spawn.variant, cwd: spawn.cwd ?? identity.cwd });
            if (spawn.role !== undefined) identity.role = identity.description = spawn.role || undefined;
            this.spawnedPanes.set(identity.name, pane);
            completeRegistration(identity);
            spawn.resolve(identity);
          };
          spawn.register();
        } else {
          identity.name = this.dedupeName(identity.name);
          completeRegistration(identity);
        }
        return;
      }

      if (!clientName || isPeeker) return; // ignore anything before registration

      if (msg.type === 'manage_request') {
        const callerName = clientName;
        const stillConnected = () => this.councilClients.get(clientWs) === callerName && clientWs.readyState === WebSocket.OPEN;
        void this.executeManageRequest(msg, callerName, stillConnected).then(response => {
          if (stillConnected()) clientWs.send(JSON.stringify(response));
        });
        return;
      }

      if (msg.type === 'status_update') {
        this.councilStatuses.set(clientName, msg.status);
        const identity = this.councilIdentities.get(clientName);
        if (identity) {
          if (msg.model !== undefined) identity.model = msg.model;
          if (msg.context !== undefined) identity.context = msg.context ?? undefined;
        }
        this.resetInactivityFor(clientName);
        const normalized: StatusUpdateMsg = { type: 'status_update', name: clientName, status: msg.status, model: msg.model, context: msg.context };
        this.councilBroadcast(normalized, clientName);
        this.emitChange();
        return;
      }

      if (msg.type === 'chat' || msg.type === 'prompt_request' || msg.type === 'prompt_response') {
        this.routeAsHost({ ...msg, from: clientName });
      }
    });

    clientWs.on('close', () => {
      if (pendingSpawn?.socket === clientWs) {
        pendingSpawn.socket = undefined;
        pendingSpawn.register = undefined;
      }
      if (this.disposed) return;
      const name = this.councilClients.get(clientWs);
      if (!name) return; // peeker or already removed
      this.councilClients.delete(clientWs);
      const identity = this.councilIdentities.get(name);
      this.announceRemovedMember(name, identity && this.kickingMembers.get(identity));
    });

    clientWs.on('error', () => {
      clientWs.close();
    });
  }

  public async manageMembers(
    request: ManageMembersRequest,
    opts?: { config?: P2pCouncilConfig; detectedMux?: DetectedMux },
  ): Promise<ManageResponseMsg> {
    const id = randomUUID();
    const mux = request.action === 'add' ? (opts?.detectedMux ?? this.detectMux()) : undefined;
    const wire: ManageRequestMsg =
      request.action === 'add'
        ? { ...request, type: 'manage_request', id, callerMux: mux?.mux, callerPaneId: mux?.paneId, callerCwd: this.identity.cwd }
        : { ...request, type: 'manage_request', id };
    if (this.connectionType === 'host') {
      const host = this.httpServer;
      return this.executeManageRequest(wire, this.selfName, () => !!host && this.httpServer === host, opts?.config);
    }
    const socket = this.ws;
    if (this.connectionType !== 'client' || socket?.readyState !== WebSocket.OPEN) return failedManageResponse(wire, 'Not connected to a council');

    // Keep malformed entries local so the strict wire schema cannot reject the whole batch.
    const invalid = new Map<number, ManageMemberResult>();
    wire.members.forEach((member, index) => {
      const error = wire.action === 'add' ? this.validateManagedName(member.name) : undefined;
      const schema = wire.action === 'add' ? ManageAddMemberSpecSchema : ManageKickMemberSpecSchema;
      if (error || !schema.safeParse(member).success) invalid.set(index, manageFailure(member.name, error ?? 'Invalid member specification'));
    });
    const valid: ManageRequestMsg = { ...wire, members: wire.members.filter((_, index) => !invalid.has(index)) };
    const response = valid.members.length ? await this.sendManageRequest(socket, valid) : failedManageResponse(valid, 'No members to manage');
    let index = 0;
    return {
      ...response,
      results: wire.members.map((member, i) => invalid.get(i) ?? response.results[index++] ?? manageFailure(member.name, 'Missing result')),
    };
  }

  private sendManageRequest(socket: WebSocket, request: ManageRequestMsg): Promise<ManageResponseMsg> {
    return new Promise(resolve => {
      const timeout = MANAGE_RPC_BASE_TIMEOUT_MS + (request.action === 'add' ? request.members.length * this.piJoinTimeoutMs : 0);
      const timer = setTimeout(
        () => this.finishManageRequest(request.id, failedManageResponse(request, 'Timed out waiting for council host')),
        timeout,
      );
      timer.unref?.();
      const kickTargets = request.action === 'kick' ? new Map(request.members.map(({ name }) => [name, this.members.get(name)])) : undefined;
      this.pendingManageResponses.set(request.id, { request, kickTargets, resolve, timer });
      socket.send(JSON.stringify(request), error => {
        if (error) this.finishManageRequest(request.id, failedManageResponse(request, 'Could not send request to council host'));
      });
    });
  }

  private finishManageRequest(id: string, result: ManageResponseMsg): void {
    const pending = this.pendingManageResponses.get(id);
    if (!pending) return;
    this.pendingManageResponses.delete(id);
    clearTimeout(pending.timer);
    let changed = false;
    if (pending.kickTargets) {
      // The actor learns of the removal from the RPC rather than receiving a broadcast.
      for (const member of result.results) {
        const target = pending.kickTargets.get(member.name);
        if (!member.ok || !target || this.members.get(member.name) !== target) continue;
        this.forgetClientMember(member.name);
        changed = true;
      }
    }
    if (changed) this.emitChange();
    pending.resolve(result);
  }

  private cancelManageRequests(): void {
    for (const { request } of this.pendingManageResponses.values()) {
      this.finishManageRequest(request.id, failedManageResponse(request, 'Disconnected from council host'));
    }
  }

  private async executeManageRequest(
    request: ManageRequestMsg,
    callerName: string,
    stillConnected: () => boolean,
    configOverride?: P2pCouncilConfig,
  ): Promise<ManageResponseMsg> {
    const results: ManageMemberResult[] = [];
    const response: ManageResponseMsg = { type: 'manage_response', action: request.action, id: request.id, results };
    const caller = callerName === this.selfName ? this.selfIdentity() : this.councilIdentities.get(callerName);
    if (!caller) return failedManageResponse(request, 'Caller is not registered with the council');
    try {
      if (request.action === 'add') {
        const config = configOverride ?? this.getConfig();
        const mux =
          this.spawnedPanes.get(callerName) ??
          (request.callerMux && request.callerPaneId ? { mux: request.callerMux, paneId: request.callerPaneId } : undefined);
        for (const member of request.members) {
          try {
            results.push(await this.addManagedMember(member, config, caller, mux, request.callerCwd, stillConnected));
          } catch (error) {
            results.push(manageFailure(member.name, error instanceof Error ? error.message : String(error)));
          }
        }
      } else {
        for (const { name } of request.members) {
          try {
            results.push(stillConnected() ? await this.kickManagedMember(name, callerName) : manageFailure(name, 'Caller disconnected'));
          } catch (error) {
            results.push(manageFailure(name, error instanceof Error ? error.message : String(error)));
          }
        }
      }
      return response;
    } catch (error) {
      return failedManageResponse(request, error instanceof Error ? error.message : String(error));
    }
  }

  private validateManagedName(name: string): string | undefined {
    if (typeof name !== 'string' || !/^\S+$/.test(name) || name.length > MEMBER_NAME_MAX_LENGTH) {
      return `Member name must be non-empty, contain no whitespace, and be at most ${MEMBER_NAME_MAX_LENGTH} characters`;
    }
    return undefined;
  }

  private async addManagedMember(
    spec: ManageAddMemberSpec,
    config: P2pCouncilConfig,
    caller: P2pIdentity,
    mux: DetectedMux | undefined,
    callerCwd: string | undefined,
    stillConnected: () => boolean,
  ): Promise<ManageMemberResult> {
    const { name, role } = spec;
    const error = this.validateManagedName(name);
    if (error) return manageFailure(name, error);
    const harness = spec.harness ?? 'pi';
    const allowedHarnesses = ['pi', ...config.externalHarnesses];
    if (!allowedHarnesses.includes(harness)) {
      return manageFailure(name, `Harness "${harness}" is not allowed. Allowed harnesses: ${allowedHarnesses.join(', ')}`);
    }
    const variant = spec.variant ?? 'default';
    const variants = config.variants[harness];
    if (variant !== 'default' && !Object.hasOwn(variants, variant)) {
      const allowed = [...new Set(['default', ...Object.keys(variants)])];
      return manageFailure(name, `Unknown ${harness} variant "${variant}". Allowed variants: ${allowed.join(', ')}`);
    }
    if (!ManageAddMemberSpecSchema.safeParse(spec).success) return manageFailure(name, 'Invalid member specification');
    if (!stillConnected()) return manageFailure(name, 'Caller disconnected');
    if (!mux) return manageFailure(name, 'Adding members requires a rex or tmux pane');
    const cwd = spec.cwd ?? callerCwd ?? caller.cwd;
    const host = this.httpServer;
    const result =
      harness !== 'pi'
        ? await this.spawnExternalMember(
            {
              harness,
              name,
              caller: caller.name,
              callerPaneId: mux.paneId,
              mux: mux.mux,
              cwd,
              role,
              lineage: [...(caller.lineage ?? []), caller.name],
              variant,
              variantConfig: variant === 'default' ? undefined : config.variants[harness][variant],
            },
            stillConnected,
          )
        : await this.enqueueSpawn(() => {
            if (!stillConnected() || !host || this.httpServer !== host) return { success: false, error: 'Caller disconnected' } as const;
            return this.spawnPiMember(name, role, cwd, variant, variant === 'default' ? undefined : config.variants.pi[variant], caller, mux, host);
          });
    if (!result.success) return manageFailure(name, result.error);
    return {
      name: result.identity.name,
      ok: true,
      harness,
      variant,
      role: result.identity.role,
      cwd: result.identity.cwd,
      paneId: result.identity.paneId,
    };
  }

  private async spawnPiMember(
    requestedName: string,
    role: string | undefined,
    cwd: string | undefined,
    variant: string,
    variantConfig: PiVariant | undefined,
    caller: P2pIdentity,
    mux: DetectedMux,
    host: HttpServer,
  ): Promise<{ success: true; identity: P2pIdentity } | { success: false; error: string }> {
    const name = this.dedupeName(requestedName);
    const lineage = [...(caller.lineage ?? []), caller.name];
    const joined = Promise.withResolvers<P2pIdentity | undefined>();
    const pending: PendingPiSpawn = { role, cwd, variant, lineage, mux: mux.mux, resolve: joined.resolve };
    this.reservedSpawnNames.add(name);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let registered = false;
    try {
      const split = await this.computeSpawnTarget(mux);
      if (this.httpServer !== host) return { success: false, error: 'Council stopped hosting' };
      const command = ['pi', '--council', this.councilName ?? '', '--council-member-name', name];
      if (role !== undefined) command.push('--council-member-role', role);
      if (variantConfig) {
        command.push('--provider', variantConfig.provider, '--model', variantConfig.modelId);
        if (variantConfig.reasoning) command.push('--thinking', variantConfig.reasoning);
      }
      this.pendingPiSpawns.set(name, pending);
      const { paneId } = await this.terminalMux.splitPane({
        ...split,
        mux: mux.mux,
        cwd,
        command,
        env: { PI_COUNCIL_LINEAGE: JSON.stringify(lineage), PI_COUNCIL_MUX: mux.mux, PI_COUNCIL_VARIANT: variant },
      });
      pending.paneId = paneId;
      if (this.httpServer !== host) return { success: false, error: 'Council stopped hosting' };
      pending.register?.();
      timer = setTimeout(() => joined.resolve(undefined), this.piJoinTimeoutMs);
      timer.unref?.();
      const identity = await joined.promise;
      if (!identity || this.httpServer !== host) {
        return { success: false, error: this.httpServer === host ? 'Timed out waiting for Pi member to join council' : 'Council stopped hosting' };
      }
      registered = true;
      return { success: true, identity };
    } finally {
      if (timer) clearTimeout(timer);
      if (this.pendingPiSpawns.get(name) === pending) this.pendingPiSpawns.delete(name);
      this.reservedSpawnNames.delete(name);
      if (!registered) {
        pending.socket?.close(KICKED_CLOSE_CODE);
        if (pending.paneId) await this.terminalMux.closePane({ mux: mux.mux, paneId: pending.paneId }).catch(() => {});
      }
    }
  }

  private cancelPiJoins(): void {
    for (const pending of this.pendingPiSpawns.values()) pending.resolve(undefined);
  }

  private async kickManagedMember(name: string, caller: string): Promise<ManageMemberResult> {
    const target = this.councilIdentities.get(name);
    if (!target) return manageFailure(name, `Member "${name}" not found in council`);
    if (!target.lineage?.includes(caller)) return manageFailure(name, 'Permission denied: you can only kick members in your lineage');
    if (this.kickingMembers.has(target)) return manageFailure(name, `Member "${name}" is already being removed`);
    const result: ManageMemberResult = { name, ok: true, harness: target.harness ?? 'pi', paneId: target.paneId };
    this.kickingMembers.set(target, caller);
    const host = this.httpServer;
    try {
      // Use tracked panes rather than the target's current registration metadata.
      const pane = this.spawnedPanes.get(name);
      if (pane) {
        try {
          await this.terminalMux.closePane({ mux: pane.mux, paneId: pane.paneId });
        } catch (error) {
          if (await this.isPaneAlive(pane)) throw error;
        }
      }
      if (this.httpServer !== host) return manageFailure(name, 'Council stopped hosting');
      if (this.councilIdentities.get(name) === target) {
        if (!this.removeExternalMember(name, caller)) {
          const socket = this.councilClientByName(name);
          if (socket) {
            this.councilClients.delete(socket);
            socket.close(KICKED_CLOSE_CODE);
          }
          this.announceRemovedMember(name, caller);
        }
      }
      return result;
    } finally {
      this.kickingMembers.delete(target);
    }
  }

  public spawnExternalClaudeMember(options: SpawnExternalClaudeOptions, callerConnected = () => true): Promise<SpawnExternalResult> {
    return this.spawnExternalMember({ ...options, harness: 'claude' }, callerConnected);
  }

  /** Spawn one external pane on the host; serialize splits to maintain column order. */
  private spawnExternalMember(options: SpawnExternalOptions, callerConnected: () => boolean): Promise<SpawnExternalResult> {
    const host = this.httpServer;
    return this.enqueueSpawn(() => (callerConnected() ? this.spawnExternalPane(options, host) : { success: false, error: 'Caller disconnected' }));
  }

  private enqueueSpawn<T>(spawn: () => T | Promise<T>): Promise<T> {
    const pending = this.spawnQueue.then(spawn);
    this.spawnQueue = pending.catch(() => {});
    return pending;
  }

  private async computeSpawnTarget(caller: DetectedMux) {
    const candidates = [...this.spawnedPanes.entries()].filter(([, pane]) => pane.mux === caller.mux);
    const live = await Promise.all(candidates.map(([, pane]) => this.isPaneAlive(pane)));
    const liveSpawnedPaneIds = candidates.flatMap(([name, pane], index) =>
      live[index] && this.spawnedPanes.get(name) === pane ? [pane.paneId] : [],
    );
    return this.terminalMux.computeSplitTarget({ callerPaneId: caller.paneId, liveSpawnedPaneIds });
  }

  private async spawnExternalPane(options: SpawnExternalOptions, host: HttpServer | null): Promise<SpawnExternalResult> {
    const { councilName, councilPort, councilToken } = this;
    const { harness, variantConfig } = options;
    if (!host || this.httpServer !== host || !councilName || !councilPort || !councilToken) return { success: false, error: 'not_host' };
    if (!P2pIdentitySchema.shape.name.safeParse(options.name).success) return { success: false, error: 'invalid_member_name' };
    const caller = options.caller === this.selfName ? this.selfIdentity() : this.councilIdentities.get(options.caller);
    if (!caller) return { success: false, error: 'caller_not_found' };
    const name = this.dedupeName(options.name);
    const role = options.role || undefined;
    const callerCwd = caller.cwd ?? this.identity.cwd;
    const cwd = options.cwd ?? callerCwd;
    const memberToken = randomBytes(32).toString('hex');
    const lineage = options.lineage ?? [...(caller.lineage ?? []), caller.name];
    this.reservedSpawnNames.add(name);
    let files: ExternalMemberFiles = {};
    try {
      const split = await this.computeSpawnTarget({ mux: options.mux, paneId: options.callerPaneId });
      if (this.httpServer !== host) return { success: false, error: 'not_host' };
      const configPath = await this.registry.writeMcpConfig({ name: councilName, port: councilPort, token: memberToken }, name);
      files.configPath = configPath;
      if (this.httpServer !== host) return { success: false, error: 'not_host' };
      const prompt = [
        `You are member ${JSON.stringify(name)} of the council ${JSON.stringify(councilName)}.`,
        role ? `Your role: ${role}` : 'No specific role was assigned.',
      ];
      const command = harness === 'gemini' ? ['env', `P2P_COUNCIL_MCP_CONFIG=${configPath}`, 'agy'] : ['claude', '--name', name];
      if (variantConfig?.model) command.push('--model', variantConfig.model);
      if (variantConfig?.effort) command.push('--effort', variantConfig.effort);
      const trustedWorkspaceCwd = getTrustedWorkspaceCwd(callerCwd, cwd);
      if (harness === 'gemini') {
        ensureGeminiMcpBridge({ homeDir: this.geminiHomeDir });
        const settingsPath = geminiSettingsPath(configPath);
        writeGeminiSessionSettings({ filePath: settingsPath, trustedWorkspaceCwd });
        files.settingsPath = settingsPath;
        prompt.push(
          `Use the council MCP server "${GEMINI_MCP_SERVER_NAME}" with p2p_ls to list members and p2p_chat({ requests: [{ to, message }] }) to message or reply to them.`,
          'Wait for council messages before acting unless your role requires immediate action.',
        );
        command.push('--settings', settingsPath, '--prompt-interactive', prompt.join('\n'));
      } else {
        prompt.push(
          'Use mcp__p2p-council__p2p_ls to list council members and mcp__p2p-council__p2p_chat({ requests: [{ to, message }] }) to message or reply to them.',
        );
        command.push('--mcp-config', configPath, '--allowedTools', 'mcp__p2p-council__*', '--append-system-prompt', prompt.join('\n'));
        if (trustedWorkspaceCwd !== undefined) {
          try {
            await this.trustClaudeWorkspace(cwd);
          } catch {
            // If the trust preference could not be saved, Claude can still prompt in its pane.
          }
        }
      }
      if (this.httpServer !== host) return { success: false, error: 'not_host' };
      const model =
        variantConfig?.model ??
        (harness === 'gemini' ? resolveGeminiDefaultModel({ homeDir: this.geminiHomeDir }).model : this.resolveClaudeDefaultModel(cwd).model) ??
        'default';
      const { paneId } = await this.terminalMux.splitPane({ ...split, cwd, mux: options.mux, command });
      if (this.httpServer !== host) {
        await this.terminalMux.closePane({ mux: options.mux, paneId }).catch(() => {});
        return { success: false, error: 'not_host' };
      }
      const identity: ExternalIdentity = {
        name,
        role,
        description: role,
        cwd,
        harness,
        variant: options.variant,
        model,
        lineage,
        paneId,
        mux: options.mux,
      };
      this.storeExternalMember(identity, memberToken, files);
      files = {}; // The registered member now owns the files.
      const timeoutMs = harness === 'claude' ? this.claudeReadyTimeoutMs : this.externalReadyTimeoutMs;
      const ready = timeoutMs > 0 ? this.waitForExternalReady(name, timeoutMs) : undefined;
      this.announceJoinedMember(identity);
      if (ready) {
        const connected = await ready;
        const label = harness === 'gemini' ? 'Gemini' : 'Claude';
        const getReadinessError = () => {
          if (this.httpServer !== host) return 'not_host';
          if (this.externalMembers.get(name)?.identity !== identity) return `${label} member was removed before becoming ready`;
          return undefined;
        };
        const readinessError = getReadinessError();
        if (readinessError) return { success: false, error: readinessError };
        if (!connected) {
          const alive = await this.isPaneAlive(identity);
          const readinessError = getReadinessError();
          if (readinessError) return { success: false, error: readinessError };
          if (!alive) {
            this.removeExternalMember(name);
            return { success: false, error: `${label} pane exited before connecting to council MCP` };
          }
        }
      }
      return { success: true, identity };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      this.reservedSpawnNames.delete(name);
      this.removeExternalMemberFiles(files);
    }
  }

  private waitForExternalReady(name: string, timeoutMs: number): Promise<boolean> {
    return new Promise(resolve => {
      const finish = (ready: boolean) => {
        clearTimeout(timer);
        this.pendingExternalReady.delete(name);
        resolve(ready);
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      timer.unref?.();
      this.pendingExternalReady.set(name, finish);
    });
  }

  private cancelExternalReadyWaits(): void {
    for (const settle of this.pendingExternalReady.values()) settle(false);
    this.pendingExternalReady.clear();
  }

  private storeExternalMember(identity: ExternalIdentity, token: string | undefined, files: ExternalMemberFiles, status?: P2pStatus): void {
    this.externalMembers.set(identity.name, { identity, token, ...files, spillFiles: [] });
    this.spawnedPanes.set(identity.name, identity);
    this.councilIdentities.set(identity.name, identity);
    this.councilStatuses.set(identity.name, status ?? { kind: 'idle', since: Date.now() });
    if (this.externalLivenessTimer) return;
    this.externalLivenessTimer = setInterval(() => void this.checkExternalLiveness(), EXTERNAL_LIVENESS_INTERVAL_MS);
    this.externalLivenessTimer.unref?.();
  }

  /** Remove an external member after its pane exits or has been closed by a kick. */
  public removeExternalMember(name: string, excludeName?: string): boolean {
    const member = this.externalMembers.get(name);
    if (!member) return false;
    this.externalMembers.delete(name);
    this.pendingExternalReady.get(name)?.(false);
    if (this.externalMembers.size === 0) this.stopExternalLiveness();
    this.removeExternalMemberFiles(member);
    for (const filePath of member.spillFiles) removeMemberFile(filePath);
    this.announceRemovedMember(name, excludeName ?? this.kickingMembers.get(member.identity));
    return true;
  }

  private removeExternalMemberFiles({ configPath, settingsPath }: ExternalMemberFiles): void {
    removeMemberFile(configPath);
    if (settingsPath) {
      try {
        removeGeminiSessionSettings(settingsPath);
      } catch {
        // Best-effort cleanup.
      }
    }
  }

  private stopExternalLiveness(): void {
    if (this.externalLivenessTimer) clearInterval(this.externalLivenessTimer);
    this.externalLivenessTimer = null;
  }

  private async isPaneAlive(pane: DetectedMux): Promise<boolean> {
    try {
      return await this.terminalMux.isPaneAlive({ mux: pane.mux, paneId: pane.paneId });
    } catch {
      return false;
    }
  }

  private async checkExternalLiveness(): Promise<void> {
    if (this.externalLivenessRunning || !this.httpServer) return;
    this.externalLivenessRunning = true;
    try {
      await Promise.all(
        [...this.externalMembers.values()].map(async member => {
          if (!(await this.isPaneAlive(member.identity)) && this.httpServer && this.externalMembers.get(member.identity.name) === member) {
            this.removeExternalMember(member.identity.name);
          }
        }),
      );
    } finally {
      this.externalLivenessRunning = false;
    }
  }

  private async deliverExternalChat(member: ExternalMember, msg: ChatMsg): Promise<ChatDeliveryResult> {
    const { paneId, mux, name, harness } = member.identity;
    const replyTool = harness === 'gemini' ? `${GEMINI_MCP_SERVER_NAME} MCP p2p_chat` : 'mcp__p2p-council__p2p_chat';
    try {
      if (!(await this.isPaneAlive(member.identity))) throw new Error('pane is no longer alive');
      if (!this.httpServer || this.externalMembers.get(name) !== member) throw new Error('member has left the council');
      await this.terminalMux.sendText({
        paneId,
        mux,
        text: `[Council message from ${JSON.stringify(msg.from)}]: ${msg.content} (Reply using the ${replyTool} tool.)`,
        onSpillFile: filePath => {
          if (this.externalMembers.get(name) === member) member.spillFiles.push(filePath);
          else removeMemberFile(filePath);
        },
      });
      return { success: true };
    } catch {
      if (!(await this.isPaneAlive(member.identity)) && this.httpServer && this.externalMembers.get(name) === member) {
        this.removeExternalMember(name);
      }
      const label = harness === 'gemini' ? 'Gemini' : 'Claude';
      return { success: false, error: `Could not deliver to ${label} member "${name}": pane unavailable` };
    }
  }

  private announceJoinedMember(identity: P2pIdentity): void {
    const member = identity.name;
    const joined: MemberJoinedMsg = { type: 'member_joined', identity };
    this.councilBroadcast(joined, member);
    const status = this.councilStatuses.get(member);
    if (status) this.councilBroadcast({ type: 'status_update', name: member, status }, member);
    this.runtimeFor()?.notify(`member has joined: "${member}" -> "${this.councilName}"`, 'info');
    this.emitChange();
  }

  private announceRemovedMember(name: string, excludeName?: string): void {
    this.councilIdentities.delete(name);
    this.councilStatuses.delete(name);
    this.spawnedPanes.delete(name);
    this.failPendingFor(name);
    const left: MemberLeftMsg = { type: 'member_left', name };
    this.councilBroadcast(left, excludeName);
    if (excludeName !== this.selfName) this.runtimeFor()?.notify(`member has left: "${name}"`, 'info');
    this.emitChange();
  }

  private snapshotStatuses(excludeName?: string): Record<string, P2pStatus> {
    const out: Record<string, P2pStatus> = {};
    for (const [name, status] of this.councilStatuses) {
      if (name !== excludeName) out[name] = status;
    }
    return out;
  }

  private dedupeName(requested: string): string {
    const existing = new Set<string>([this.selfName, ...this.councilIdentities.keys(), ...this.reservedSpawnNames]);
    if (!existing.has(requested)) return requested;
    let i = 2;
    while (existing.has(`${requested}-${i}`)) i++;
    return `${requested}-${i}`;
  }

  /** Host: send to clients only; host-side state and notifications are handled locally. */
  private councilBroadcast(msg: P2pMessage, excludeName?: string): void {
    const json = JSON.stringify(msg);
    for (const [clientWs, name] of this.councilClients) {
      if (name !== excludeName && clientWs.readyState === WebSocket.OPEN) clientWs.send(json);
    }
  }

  private councilClientByName(name: string): WebSocket | undefined {
    for (const [clientWs, n] of this.councilClients) {
      if (n === name) return clientWs;
    }
    return undefined;
  }

  /** Host-side routing for chat/prompt messages between members (or to self). */
  private routeAsHost(msg: ChatMsg | PromptRequestMsg | PromptResponseMsg): void {
    if (msg.to === this.selfName) {
      this.handleIncoming(msg);
      return;
    }
    const external = this.externalMembers.get(msg.to);
    if (external && msg.type === 'chat') {
      const host = this.httpServer;
      const sender = this.councilIdentities.get(msg.from);
      void this.deliverExternalChat(external, msg).then(result => {
        if (!result.success && this.councilIdentities.get(msg.from) === sender && this.httpServer === host) {
          this.deliverToSenderOrClient(msg.from, { type: 'error', message: result.error });
        }
      });
      return;
    }
    const targetWs = this.councilClientByName(msg.to);
    if (targetWs) {
      targetWs.send(JSON.stringify(msg));
      return;
    }
    // Target not found: bounce an error back to the sender.
    const errText = external ? `Member "${msg.to}" does not support wait: true; use p2p_chat with wait: false` : `Terminal "${msg.to}" not found`;
    if (msg.type === 'prompt_request') {
      const errorMsg: PromptResponseMsg = { type: 'prompt_response', id: msg.id, from: this.selfName, to: msg.from, response: '', error: errText };
      this.deliverToSenderOrClient(msg.from, errorMsg);
    } else if (msg.type === 'chat') {
      this.deliverToSenderOrClient(msg.from, { type: 'error', message: errText });
    }
  }

  private deliverToSenderOrClient(senderName: string, msg: P2pMessage): void {
    if (senderName === this.selfName) {
      this.handleIncoming(msg);
      return;
    }
    this.councilClientByName(senderName)?.send(JSON.stringify(msg));
  }

  // ── Client connection ────────────────────────────────────────────────────

  private connectAsClient(councilName: string, port: number, token: string): Promise<JoinCouncilResult> {
    return new Promise(resolve => {
      const socket = new WebSocket(councilUrl(port, token));
      let settled = false;
      let welcomed = false;

      const resetPartialState = () => {
        if (this.ws === socket) this.ws = null;
        this.connectionType = 'disconnected';
        this.councilName = undefined;
        this.councilPort = undefined;
        this.councilToken = undefined;
        this.clientHostName = undefined;
        this.members.clear();
        this.statuses.clear();
        this.emitChange();
      };
      const finishFailure = (error: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(welcomeTimer);
        resetPartialState();
        try {
          socket.close();
        } catch {
          // best-effort
        }
        resolve({ success: false, error });
      };
      const finishSuccess = () => {
        if (settled) return;
        settled = true;
        clearTimeout(welcomeTimer);
        resolve({ success: true, councilName });
      };
      const welcomeTimer = setTimeout(() => finishFailure('welcome handshake timed out'), WELCOME_TIMEOUT_MS);
      welcomeTimer.unref?.();

      socket.on('open', () => {
        if (this.disposed) {
          finishFailure('disposed');
          return;
        }
        this.ws = socket;
        this.councilName = councilName;
        this.councilPort = port;
        this.councilToken = token;
        const register: RegisterMsg & P2pIdentity = { type: 'register', ...this.selfIdentity() };
        socket.send(JSON.stringify(register));
      });

      socket.on('message', raw => {
        if (this.disposed) {
          finishFailure('disposed');
          return;
        }
        const msg = safeParseP2pMessage(raw.toString());
        if (!welcomed) {
          if (msg?.type !== 'welcome') {
            finishFailure('invalid welcome handshake');
            return;
          }
          welcomed = true;
          this.handleIncoming(msg);
          finishSuccess();
          return;
        }
        if (msg) this.handleIncoming(msg);
      });

      socket.on('close', code => {
        if (!welcomed) {
          finishFailure(this.disposed ? 'disposed' : 'connection closed before welcome');
          return;
        }
        if (this.ws !== socket) return;
        const wasClient = this.connectionType === 'client';
        this.ws = null;
        if (this.disposed) return;
        if (wasClient) {
          this.cancelManageRequests();
          const lostHostName = this.clientHostName;
          if (lostHostName) this.failPendingFor(lostHostName);
          const lostCouncilName = this.councilName;
          const lostPort = this.councilPort;
          const lostToken = this.councilToken;
          this.connectionType = 'disconnected';
          this.councilName = undefined;
          this.councilPort = undefined;
          this.councilToken = undefined;
          this.clientHostName = undefined;
          const external = [...this.members.values()]
            .filter(isExternalIdentity)
            .filter(identity => identity.name !== lostHostName)
            .map(identity => ({ identity, status: this.statuses.get(identity.name) }));
          const preservedSpawnedPanes = [...this.members.values()].flatMap(identity =>
            !isExternalIdentity(identity) &&
            identity.lineage?.length &&
            identity.paneId &&
            identity.mux &&
            identity.name !== lostHostName &&
            identity.name !== this.selfName
              ? [{ name: identity.name, paneId: identity.paneId, mux: identity.mux }]
              : [],
          );
          this.members.clear();
          this.statuses.clear();
          this.emitChange();
          if (code === KICKED_CLOSE_CODE) {
            this.runtimeFor()?.notify(`Kicked from council "${lostCouncilName}"`, 'warning');
          } else if (!this.manuallyDisconnected && lostCouncilName && lostPort && lostToken) {
            this.runtimeFor()?.notify(`Lost connection to council "${lostCouncilName}" - attempting promotion`, 'warning');
            this.schedulePromotion(lostCouncilName, lostPort, lostToken, external, preservedSpawnedPanes);
          }
        }
      });

      socket.on('error', () => finishFailure('connection failed'));
    });
  }

  // ── Promotion ────────────────────────────────────────────────────────────

  private schedulePromotion(
    councilName: string,
    port: number,
    token: string,
    external: ExternalSnapshot[],
    preservedSpawnedPanes: SpawnedPaneSnapshot[],
  ): void {
    if (this.disposed || this.manuallyDisconnected || this.promotionTimer) return;
    const delay = PROMOTION_BASE_DELAY_MS + Math.random() * PROMOTION_JITTER_MS;
    this.promotionTimer = setTimeout(() => {
      this.promotionTimer = null;
      if (this.disposed || this.manuallyDisconnected || this.connectionType !== 'disconnected') return;
      void this.attemptPromotion(councilName, port, token, external, preservedSpawnedPanes);
    }, delay);
    this.promotionTimer.unref?.();
  }

  private async attemptPromotion(
    councilName: string,
    port: number,
    token: string,
    external: ExternalSnapshot[],
    preservedSpawnedPanes: SpawnedPaneSnapshot[],
  ): Promise<void> {
    const hostResult = await this.startHost(councilName, port, token, false, external, preservedSpawnedPanes);
    if (hostResult.success) {
      this.runtimeFor()?.notify(`Promoted to host of council "${councilName}"`, 'info');
      return;
    }
    // Someone else won the race, or the port never frees up (rare). Retry as client.
    const rejoin = await this.connectAsClient(councilName, port, token);
    if (!rejoin.success && !this.reconnectRetryTimer) {
      this.reconnectRetryTimer = setTimeout(
        () => {
          this.reconnectRetryTimer = null;
          if (!this.disposed && !this.manuallyDisconnected && this.connectionType === 'disconnected') {
            this.schedulePromotion(councilName, port, token, external, preservedSpawnedPanes);
          }
        },
        RECONNECT_RETRY_MS + Math.random() * 1000,
      );
      this.reconnectRetryTimer.unref?.();
    }
  }

  // ── Peek ─────────────────────────────────────────────────────────────────

  public peek(entry: CouncilRegistryEntry): Promise<PeekResponseMsg | undefined> {
    return new Promise(resolve => {
      const socket = new WebSocket(councilUrl(entry.port, entry.token));
      let settled = false;
      const finish = (result: PeekResponseMsg | undefined) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          socket.close();
        } catch {
          // best-effort
        }
        resolve(result);
      };
      const timer = setTimeout(() => finish(undefined), PEEK_TIMEOUT_MS);
      timer.unref?.();
      socket.on('open', () => socket.send(JSON.stringify({ type: 'peek' })));
      socket.on('message', raw => {
        const msg = safeParseP2pMessage(raw.toString());
        if (msg?.type === 'peek_response') finish(msg);
      });
      socket.on('error', () => finish(undefined));
    });
  }

  // ── Incoming message handling (both roles) ──────────────────────────────

  private handleIncoming(msg: P2pMessage): void {
    switch (msg.type) {
      case 'welcome': {
        this.selfName = msg.assignedName;
        this.connectionType = 'client';
        this.clientHostName = msg.host.name;
        this.members.clear();
        this.statuses.clear();
        this.members.set(msg.host.name, msg.host);
        for (const identity of msg.clients) this.members.set(identity.name, identity);
        for (const [name, status] of Object.entries(msg.statuses)) this.statuses.set(name, status);
        this.emitChange();
        this.runtimeFor()?.notify(`Joined council "${this.councilName}" as "${this.selfName}"`, 'info');
        this.pushStatus(true);
        break;
      }
      case 'member_joined': {
        const name = msg.identity.name;
        this.members.set(name, msg.identity);
        for (const { kickTargets } of this.pendingManageResponses.values()) {
          if (kickTargets?.has(name) && !kickTargets.get(name)) kickTargets.set(name, msg.identity);
        }
        this.emitChange();
        this.runtimeFor()?.notify(`"${msg.identity.name}" joined council "${this.councilName}"`, 'info');
        break;
      }
      case 'member_left': {
        this.forgetClientMember(msg.name);
        this.emitChange();
        this.runtimeFor()?.notify(`"${msg.name}" left council "${this.councilName}"`, 'info');
        break;
      }
      case 'status_update': {
        this.statuses.set(msg.name, msg.status);
        const identity = this.members.get(msg.name);
        if (identity) {
          if (msg.model !== undefined) identity.model = msg.model;
          if (msg.context !== undefined) identity.context = msg.context ?? undefined;
        }
        this.resetInactivityFor(msg.name);
        this.emitChange();
        break;
      }
      case 'chat': {
        if (!this.runtimeFor()) {
          this.detachedMessages.push(msg);
        } else {
          this.inbox.push({ from: msg.from, content: msg.content });
          this.scheduleFlush(FLUSH_DELAY_MS);
        }
        break;
      }
      case 'prompt_request': {
        if (!this.runtimeFor()) {
          const unavailable: PromptResponseMsg = {
            type: 'prompt_response',
            id: msg.id,
            from: this.selfName,
            to: msg.from,
            response: '',
            error: 'runtime_temporarily_unavailable',
          };
          this.sendChatLikeMessage(unavailable);
          break;
        }
        if (!this.runtimeFor()?.isIdle() || this.pendingRemotePrompt) {
          const busy: PromptResponseMsg = {
            type: 'prompt_response',
            id: msg.id,
            from: this.selfName,
            to: msg.from,
            response: '',
            error: 'Terminal is busy',
          };
          this.sendChatLikeMessage(busy);
          break;
        }
        this.pendingRemotePrompt = { id: msg.id, from: msg.from };
        if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
        this.keepaliveTimer = setInterval(() => this.pushStatus(true), KEEPALIVE_INTERVAL_MS);
        this.keepaliveTimer.unref?.();
        this.runtimeFor()?.notify(`Running remote prompt from "${msg.from}"`, 'info');
        this.runtimeFor()?.runRemotePrompt(msg.from, msg.prompt);
        break;
      }
      case 'manage_response': {
        const pending = this.pendingManageResponses.get(msg.id);
        if (pending?.request.action === msg.action && pending.request.members.length === msg.results.length) this.finishManageRequest(msg.id, msg);
        break;
      }
      case 'prompt_response': {
        const pending = this.cleanupPending(msg.id);
        if (pending) pending.resolve({ response: msg.response, error: msg.error, from: msg.from });
        break;
      }
      case 'error': {
        this.runtimeFor()?.notify(`p2p-council: ${msg.message}`, 'error');
        break;
      }
      default:
        break;
    }
  }

  private forgetClientMember(name: string): void {
    this.members.delete(name);
    this.statuses.delete(name);
    this.failPendingFor(name);
  }

  /** Send a chat/prompt-shaped message from this node, routing per connection type. */
  private sendChatLikeMessage(msg: ChatMsg | PromptRequestMsg | PromptResponseMsg): boolean {
    if (this.connectionType === 'host') {
      this.routeAsHost(msg);
      return true;
    }
    if (this.connectionType === 'client' && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }

  // ── Inbox flush (idle-gated batching) ───────────────────────────────────

  private drainDetachedMessages(): void {
    if (!this.binding || this.detachedMessages.length === 0) return;
    for (const msg of this.detachedMessages.splice(0)) this.handleIncoming(msg);
    if (this.inbox.length > 0) this.scheduleFlush(0);
  }

  private scheduleFlush(delay: number): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => this.flushInbox(), delay);
    this.flushTimer.unref?.();
  }

  private flushInbox(): void {
    this.flushTimer = null;
    if (this.inbox.length === 0) return;
    if (!this.runtimeFor()?.isIdle()) {
      this.scheduleFlush(IDLE_RETRY_MS);
      return;
    }

    const batch: P2pInboundItem[] = [];
    let totalChars = 0;
    for (let i = 0; i < this.inbox.length && batch.length < BATCH_MAX_ITEMS; i++) {
      const item = this.inbox[i];
      if (!item) break;
      const itemChars = item.from.length + item.content.length;
      if (batch.length > 0 && totalChars + itemChars > BATCH_MAX_CHARS) break;
      batch.push(item);
      totalChars += itemChars;
    }

    this.runtimeFor()?.deliverBatch(batch);
    this.inbox.splice(0, batch.length);
    if (this.inbox.length > 0) this.scheduleFlush(IDLE_RETRY_MS);
  }

  /** Called by the extension wrapper when the agent settles - wakes a stalled flush. */
  public wakeInboxFlush(token?: P2pCouncilBindingToken): void {
    if (token && !this.runtimeFor(token)) return;
    if (this.inbox.length > 0) this.scheduleFlush(0);
  }

  // ── Remote prompt completion (called from agent_end) ────────────────────

  public resolveRemotePrompt(responseText: string, token?: P2pCouncilBindingToken): void {
    if ((token && !this.runtimeFor(token)) || !this.pendingRemotePrompt) return;
    const { id, from } = this.pendingRemotePrompt;
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    this.pendingRemotePrompt = null;
    const response: PromptResponseMsg = { type: 'prompt_response', id, from: this.selfName, to: from, response: responseText || '(no response)' };
    this.sendChatLikeMessage(response);
  }

  private cancelRuntimeOwnedPrompts(error: string): void {
    for (const [id] of this.pendingPromptResponses) {
      const pending = this.cleanupPending(id);
      pending?.resolve({ error });
    }
    if (this.pendingRemotePrompt) {
      const { id, from } = this.pendingRemotePrompt;
      this.pendingRemotePrompt = null;
      if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
      this.sendChatLikeMessage({ type: 'prompt_response', id, from: this.selfName, to: from, response: '', error });
    }
  }

  // ── Outbound tool operations ─────────────────────────────────────────────

  public sendChat(to: string, content: string): SendChatResult {
    if (!this.isConnected()) return { success: false, error: 'not_connected' };
    if (to === this.selfName) return { success: false, error: 'self_target' };
    if (!this.hasMember(to)) return { success: false, error: 'not_found' };
    const msg: ChatMsg = { type: 'chat', from: this.selfName, to, content };
    const external = this.externalMembers.get(to);
    if (external) {
      const host = this.httpServer;
      const delivery = this.deliverExternalChat(external, msg).then(result => {
        if (!result.success && this.httpServer === host) this.runtimeFor()?.notify(result.error, 'error');
        return result;
      });
      return { success: true, delivery };
    }
    const delivered = this.sendChatLikeMessage(msg);
    return delivered ? { success: true } : { success: false, error: 'not_delivered' };
  }

  public askPrompt(to: string, prompt: string, signal?: AbortSignal): Promise<{ response?: string; error?: string; from?: string }> {
    if (!this.isConnected()) return Promise.resolve({ error: 'not_connected' });
    if (to === this.selfName) return Promise.resolve({ error: 'self_target' });
    const target = this.getRoster().find(member => member.identity.name === to)?.identity;
    if (!target) return Promise.resolve({ error: 'not_found' });
    if (isExternalIdentity(target)) return Promise.resolve({ error: `Member "${to}" does not support wait: true; use p2p_chat with wait: false` });

    const requestId = randomUUID();
    return new Promise(resolve => {
      const inactivityTimeout = this.makeInactivityTimeout(requestId, to, resolve);
      const ceilingTimeout = setTimeout(() => {
        const pending = this.cleanupPending(requestId);
        if (pending) resolve({ error: `hard_ceiling:${PROMPT_HARD_CEILING_MS / 60_000}min` });
      }, PROMPT_HARD_CEILING_MS);
      ceilingTimeout.unref?.();

      this.pendingPromptResponses.set(requestId, { resolve: r => resolve(r), targetName: to, inactivityTimeout, ceilingTimeout });

      signal?.addEventListener(
        'abort',
        () => {
          const pending = this.cleanupPending(requestId);
          if (pending) resolve({ error: 'aborted' });
        },
        { once: true },
      );

      const request: PromptRequestMsg = { type: 'prompt_request', id: requestId, from: this.selfName, to, prompt };
      const delivered = this.sendChatLikeMessage(request);
      if (!delivered) {
        const pending = this.cleanupPending(requestId);
        if (pending) resolve({ error: 'not_delivered' });
      }
    });
  }

  private makeInactivityTimeout(
    requestId: string,
    targetName: string,
    resolve: (result: { response?: string; error?: string }) => void,
  ): ReturnType<typeof setTimeout> {
    const timeout = setTimeout(() => {
      const pending = this.cleanupPending(requestId);
      if (pending) resolve({ error: `inactivity_timeout:${targetName}:${PROMPT_INACTIVITY_MS / 1000}s` });
    }, PROMPT_INACTIVITY_MS);
    timeout.unref?.();
    return timeout;
  }

  private resetInactivityFor(targetName: string): void {
    for (const [id, pending] of this.pendingPromptResponses) {
      if (pending.targetName === targetName) {
        clearTimeout(pending.inactivityTimeout);
        pending.inactivityTimeout = this.makeInactivityTimeout(id, targetName, r => pending.resolve(r));
      }
    }
  }

  private failPendingFor(name: string): void {
    for (const [id, pending] of this.pendingPromptResponses) {
      if (pending.targetName === name) {
        this.cleanupPending(id);
        pending.resolve({ error: `disconnected:${name}` });
      }
    }
  }

  private cleanupPending(requestId: string): PendingPromptResponse | undefined {
    const pending = this.pendingPromptResponses.get(requestId);
    if (!pending) return undefined;
    clearTimeout(pending.inactivityTimeout);
    clearTimeout(pending.ceilingTimeout);
    this.pendingPromptResponses.delete(requestId);
    return pending;
  }

  private hasMember(name: string): boolean {
    return this.getRoster().some(entry => entry.identity.name === name);
  }
}

export { CouncilRegistry };
