import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import type { ChildTelemetry } from '../results/child-interaction.ts';

export type ContextUsageSnapshot = Pick<ChildTelemetry, 'contextTokens' | 'contextWindow'>;

interface ContextUsageReader {
  getContextUsage?: () => { tokens: number | null; contextWindow: number } | undefined;
}

/**
 * Live context occupancy for one child interaction. Sources: initial branch read, each
 * valid assistant `message_end`, one coalesced session read per completed tool round (at
 * `turn_end`), compaction (unknown), and a final authoritative read. Never per token/tick.
 */
export class ContextUsageTracker {
  private tokens: number | null | undefined;
  private window: number | undefined;
  private lastKey: string | undefined;
  private toolRoundPending = false;

  constructor(
    private readonly session: ContextUsageReader,
    private readonly listener?: (usage: ContextUsageSnapshot) => void,
    contextWindow?: number,
  ) {
    if (typeof contextWindow === 'number' && contextWindow > 0) this.window = contextWindow;
  }

  /** Reads the session once; returns the reading when valid. Used for baseline and settle. */
  read(): ContextUsageSnapshot | undefined {
    try {
      const usage = this.session.getContextUsage?.();
      if (!usage || typeof usage.contextWindow !== 'number' || !(usage.contextWindow > 0)) return undefined;
      // An empty branch reports 0 tokens; that is "no data yet", never a real 0% reading.
      const tokens = typeof usage.tokens === 'number' && Number.isFinite(usage.tokens) && usage.tokens > 0 ? usage.tokens : null;
      this.window = usage.contextWindow;
      this.tokens = tokens;
      this.notify();
      return { contextTokens: tokens, contextWindow: usage.contextWindow };
    } catch {
      // Context occupancy is optional telemetry and must not affect the outcome.
      return undefined;
    }
  }

  handle(event: AgentSessionEvent): void {
    switch (event.type) {
      case 'message_end': {
        const message = event.message as {
          role?: string;
          stopReason?: string;
          usage?: { totalTokens?: number; input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
        };
        if (message.role !== 'assistant' || message.stopReason === 'error' || message.stopReason === 'aborted' || !message.usage) return;
        const { totalTokens, input = 0, output = 0, cacheRead = 0, cacheWrite = 0 } = message.usage;
        const total = totalTokens || input + output + cacheRead + cacheWrite;
        if (!Number.isFinite(total) || total <= 0) return;
        this.tokens = total;
        this.notify();
        return;
      }
      case 'tool_execution_end':
        this.toolRoundPending = true;
        return;
      case 'turn_end':
        if (!this.toolRoundPending) return;
        this.toolRoundPending = false;
        this.read();
        return;
      case 'compaction_end':
        if (!event.result) return;
        this.tokens = null;
        this.notify();
        return;
      default:
    }
  }

  private notify(): void {
    if (this.tokens === undefined || this.window === undefined) return;
    const key = `${this.tokens}/${this.window}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.listener?.({ contextTokens: this.tokens, contextWindow: this.window });
  }
}
