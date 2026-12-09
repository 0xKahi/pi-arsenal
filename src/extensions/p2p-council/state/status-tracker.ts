import type { P2pCouncilRuntimeBinding } from '../p2p-council-state.ts';
import type { P2pContextSnapshot, P2pStatus, StatusUpdateMsg } from '../protocol.types.ts';

interface StatusTrackerDeps {
  selfName: () => string;
  runtime: () => Pick<P2pCouncilRuntimeBinding, 'getModelId' | 'getContextSnapshot'> | undefined;
  isConnected: () => boolean;
  send: (message: StatusUpdateMsg) => void;
  onChange: () => void;
}

export class StatusTracker {
  private agentRunning = false;
  private activeToolName: string | null = null;
  private since = Date.now();
  private lastKind: P2pStatus['kind'] | undefined;
  private lastTool: string | undefined;
  context: P2pContextSnapshot | undefined;

  constructor(private readonly deps: StatusTrackerDeps) {}

  resetConnection(): void {
    this.lastKind = undefined;
    this.lastTool = undefined;
    this.context = undefined;
  }

  resetActivity(): void {
    this.agentRunning = false;
    this.activeToolName = null;
    this.since = Date.now();
  }

  derive(): P2pStatus {
    if (this.activeToolName) return { kind: 'tool', toolName: this.activeToolName, since: this.since };
    return { kind: this.agentRunning ? 'thinking' : 'idle', since: this.since };
  }

  setAgentRunning(running: boolean): void {
    this.agentRunning = running;
    if (!running) this.activeToolName = null;
    this.since = Date.now();
    this.pushStatus();
  }

  setActiveTool(toolName: string | null): void {
    this.activeToolName = toolName;
    if (this.agentRunning || toolName) this.since = Date.now();
    this.pushStatus();
  }

  sampleContext(): P2pContextSnapshot | undefined {
    return this.deps.runtime()?.getContextSnapshot();
  }

  pushStatus(force = false): void {
    if (!this.deps.isConnected()) return;
    const status = this.derive();
    const tool = status.kind === 'tool' ? status.toolName : undefined;
    if (!force && status.kind === this.lastKind && tool === this.lastTool) return;
    this.lastKind = status.kind;
    this.lastTool = tool;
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
}
