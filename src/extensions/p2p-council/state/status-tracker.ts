import type { P2pCouncilRuntimeBinding } from '../p2p-council-state.ts';
import type { P2pContextSnapshot, P2pStatus, StatusUpdateMsg } from '../protocol.types.ts';

interface StatusTrackerDeps {
  selfName: () => string;
  runtime: () => Pick<P2pCouncilRuntimeBinding, 'getModelId' | 'getContextSnapshot'> | undefined;
  isConnected: () => boolean;
  send: (message: StatusUpdateMsg) => void;
  onChange: () => void;
  /** Delay before broadcasting the tool -> thinking transition. Defaults to 75. */
  toolEndDebounceMs?: number;
}

const SYNTHETIC_TOOL_KEY = '\0synthetic';
const DEFAULT_TOOL_END_DEBOUNCE_MS = 75;

export class StatusTracker {
  private agentRunning = false;
  private readonly activeTools = new Map<string, { name: string; since: number }>();
  private since = Date.now();
  private lastKind: P2pStatus['kind'] | undefined;
  private lastTool: string | undefined;
  private lastSince: number | undefined;
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  context: P2pContextSnapshot | undefined;

  constructor(private readonly deps: StatusTrackerDeps) {}

  resetConnection(): void {
    this.cancelDebounce();
    this.lastKind = undefined;
    this.lastTool = undefined;
    this.lastSince = undefined;
    this.context = undefined;
  }

  resetActivity(): void {
    this.cancelDebounce();
    this.agentRunning = false;
    this.activeTools.clear();
    this.since = Date.now();
  }

  dispose(): void {
    this.cancelDebounce();
  }

  derive(): P2pStatus {
    let latest: { name: string; since: number } | undefined;
    for (const entry of this.activeTools.values()) latest = entry;
    if (latest) return { kind: 'tool', toolName: latest.name, since: latest.since };
    return { kind: this.agentRunning ? 'thinking' : 'idle', since: this.since };
  }

  setAgentRunning(running: boolean): void {
    this.agentRunning = running;
    this.activeTools.clear();
    this.since = Date.now();
    if (!running) this.cancelDebounce();
    this.pushStatus();
  }

  setActiveTool(toolName: string | null, toolCallId?: string): void {
    const key = toolCallId ?? SYNTHETIC_TOOL_KEY;
    if (toolName) {
      this.activeTools.delete(key);
      this.activeTools.set(key, { name: toolName, since: Date.now() });
    } else if (toolCallId === undefined) {
      this.activeTools.clear();
      if (this.agentRunning) this.since = Date.now();
    } else if (this.activeTools.delete(key) && this.activeTools.size === 0 && this.agentRunning) {
      this.since = Date.now();
    }
    this.pushStatus();
  }

  sampleContext(): P2pContextSnapshot | undefined {
    return this.deps.runtime()?.getContextSnapshot();
  }

  pushStatus(force = false): void {
    this.pushStatusInternal(force, false);
  }

  private pushStatusInternal(force: boolean, fromTimer: boolean): void {
    if (force) this.cancelDebounce();
    if (!this.deps.isConnected()) return;
    const status = this.derive();
    const tool = status.kind === 'tool' ? status.toolName : undefined;
    if (!force && !fromTimer && status.kind === 'thinking' && this.lastKind === 'tool' && this.toolEndDebounceMs() > 0) {
      this.armDebounce();
      return;
    }
    if (status.kind !== 'thinking') this.cancelDebounce();
    if (!force && status.kind === this.lastKind && tool === this.lastTool && (status.kind !== 'tool' || status.since === this.lastSince)) return;
    this.lastKind = status.kind;
    this.lastTool = tool;
    this.lastSince = status.since;
    this.context = this.sampleContext();
    this.deps.send({
      type: 'status_update',
      name: this.deps.selfName(),
      status,
      model: this.deps.runtime()?.getModelId(),
      context: this.context ?? null,
    });
    this.deps.onChange();
  }

  private toolEndDebounceMs(): number {
    return this.deps.toolEndDebounceMs ?? DEFAULT_TOOL_END_DEBOUNCE_MS;
  }

  private armDebounce(): void {
    if (this.debounceTimer) return;
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = undefined;
      this.pushStatusInternal(false, true);
    }, this.toolEndDebounceMs());
    this.debounceTimer.unref?.();
  }

  private cancelDebounce(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = undefined;
  }
}
