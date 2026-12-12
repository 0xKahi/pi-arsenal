import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import type { ChildTelemetry } from '../results/child-interaction.ts';

type AgentEndEvent = Extract<AgentSessionEvent, { type: 'agent_end' }>;
export type InteractionAssistantMessage = Extract<AgentEndEvent['messages'][number], { role: 'assistant' }>;
type UsageLike = { input?: number; output?: number; cost?: { total?: number } };

export type InteractionUsage = Pick<ChildTelemetry, 'requests' | 'tokensInput' | 'tokensOutput' | 'cost'>;

const finiteOrZero = (value: number | undefined): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/**
 * Folds session events into the few facts an interaction needs (final assistant reply,
 * whether the agent finished, and own usage totals) so no event list is retained.
 * Each finished message is counted once, keyed by object identity.
 */
export class InteractionAccumulator {
  private readonly seen = new WeakSet<object>();
  private readonly totals: InteractionUsage = { requests: 0, tokensInput: 0, tokensOutput: 0, cost: 0 };
  private assistant: InteractionAssistantMessage | undefined;
  private ended = false;

  push(event: AgentSessionEvent): void {
    if (event.type === 'agent_end') {
      this.ended = true;
      const messages = event.messages;
      for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index];
        if (message?.role !== 'assistant') continue;
        this.assistant = message;
        return;
      }
      this.assistant = undefined;
      return;
    }
    if (event.type !== 'message_end') return;

    const message = event.message as { role?: string; usage?: UsageLike };
    if (message.role !== 'assistant' && message.role !== 'toolResult') return;
    if (this.seen.has(message)) return;
    this.seen.add(message);
    if (message.role === 'assistant') this.totals.requests++;
    const usage = message.usage;
    if (!usage) return;
    this.totals.tokensInput += finiteOrZero(usage.input);
    this.totals.tokensOutput += finiteOrZero(usage.output);
    this.totals.cost += finiteOrZero(usage.cost?.total);
  }

  get lastAssistantMessage(): InteractionAssistantMessage | undefined {
    return this.assistant;
  }

  get agentEnded(): boolean {
    return this.ended;
  }

  usage(): InteractionUsage {
    return { ...this.totals };
  }
}
