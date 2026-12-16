import type { P2pInboundItem } from '../communication-presentation.ts';
import { BATCH_MAX_CHARS, BATCH_MAX_ITEMS, FLUSH_DELAY_MS, IDLE_RETRY_MS } from '../constants.ts';
import type { P2pCouncilRuntimeBinding } from '../p2p-council-state.ts';

export function selectInboxBatch(inbox: readonly P2pInboundItem[]): P2pInboundItem[] {
  const batch: P2pInboundItem[] = [];
  let totalChars = 0;
  for (const item of inbox) {
    const itemChars = item.from.length + item.content.length;
    if (batch.length === BATCH_MAX_ITEMS || (batch.length > 0 && totalChars + itemChars > BATCH_MAX_CHARS)) break;
    batch.push(item);
    totalChars += itemChars;
  }
  return batch;
}

export class InboxBatcher {
  private readonly inbox: P2pInboundItem[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private nextFlushAt: number | undefined;

  constructor(private readonly runtime: () => Pick<P2pCouncilRuntimeBinding, 'isIdle' | 'deliverBatch'> | undefined) {}

  receive(item: P2pInboundItem): void {
    this.inbox.push(item);
    if (!this.runtime()) return;
    const target = Date.now() + FLUSH_DELAY_MS;
    if (this.nextFlushAt === undefined || target < this.nextFlushAt) this.schedule(FLUSH_DELAY_MS);
  }

  wake(): void {
    if (this.inbox.length > 0 && this.runtime()) this.schedule(0);
  }

  pause(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.nextFlushAt = undefined;
  }

  clear(): void {
    this.pause();
    this.inbox.length = 0;
  }

  private schedule(delay: number): void {
    this.pause();
    this.nextFlushAt = Date.now() + delay;
    this.timer = setTimeout(() => this.flush(), delay);
    this.timer.unref?.();
  }

  private flush(): void {
    this.timer = undefined;
    this.nextFlushAt = undefined;
    const runtime = this.runtime();
    if (!runtime || this.inbox.length === 0) return;
    if (!runtime.isIdle()) {
      this.schedule(IDLE_RETRY_MS);
      return;
    }
    const batch = selectInboxBatch(this.inbox);
    runtime.deliverBatch(batch);
    this.inbox.splice(0, batch.length);
    if (this.inbox.length > 0 && this.runtime()) this.schedule(FLUSH_DELAY_MS);
  }
}
