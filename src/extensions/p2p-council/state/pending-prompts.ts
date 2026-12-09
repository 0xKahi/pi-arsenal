import { randomUUID } from 'node:crypto';
import { KEEPALIVE_INTERVAL_MS, PROMPT_HARD_CEILING_MS, PROMPT_INACTIVITY_MS } from '../constants.ts';
import type { P2pCouncilRuntimeBinding } from '../p2p-council-state.ts';
import type { PromptRequestMsg, PromptResponseMsg } from '../protocol.types.ts';
import type { RoutedMessage } from './connection-helpers.ts';

type PromptResult = { response?: string; error?: string; from?: string };

interface PendingPrompt {
  resolve: (result: PromptResult) => void;
  targetName: string;
  lastActivityAt: number;
  inactivityTimeout: ReturnType<typeof setTimeout>;
  ceilingTimeout: ReturnType<typeof setTimeout>;
  removeAbortListener?: () => void;
}

interface PendingPromptsDeps {
  selfName: () => string;
  runtime: () => Pick<P2pCouncilRuntimeBinding, 'isIdle' | 'notify' | 'runRemotePrompt'> | undefined;
  send: (message: RoutedMessage) => boolean;
  pushStatus: () => void;
}

export class PendingPrompts {
  private readonly requests = new Map<string, PendingPrompt>();
  private remotePrompt: Pick<PromptRequestMsg, 'id' | 'from'> | undefined;
  private keepalive: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly deps: PendingPromptsDeps) {}

  ask(to: string, prompt: string, signal?: AbortSignal): Promise<PromptResult> {
    if (signal?.aborted) return Promise.resolve({ error: 'aborted' });
    const id = randomUUID();
    return new Promise(resolve => {
      const lastActivityAt = performance.now();
      const inactivityTimeout = this.inactivityTimer(id, lastActivityAt, PROMPT_INACTIVITY_MS);
      const ceilingTimeout = setTimeout(() => this.fail(id, `hard_ceiling:${PROMPT_HARD_CEILING_MS / 60_000}min`), PROMPT_HARD_CEILING_MS);
      ceilingTimeout.unref?.();
      const abort = () => this.fail(id, 'aborted');
      this.requests.set(id, {
        resolve,
        targetName: to,
        lastActivityAt,
        inactivityTimeout,
        ceilingTimeout,
        removeAbortListener: signal && (() => signal.removeEventListener('abort', abort)),
      });
      signal?.addEventListener('abort', abort, { once: true });

      if (!this.deps.send({ type: 'prompt_request', id, from: this.deps.selfName(), to, prompt })) this.fail(id, 'not_delivered');
    });
  }

  receiveResponse(msg: PromptResponseMsg): void {
    this.finish(msg.id, { response: msg.response, error: msg.error, from: msg.from });
  }

  receiveRequest(msg: PromptRequestMsg): void {
    const runtime = this.deps.runtime();
    if (!runtime) {
      this.reply(msg, '', 'runtime_temporarily_unavailable');
      return;
    }
    if (!runtime.isIdle() || this.remotePrompt) {
      this.reply(msg, '', 'Terminal is busy');
      return;
    }
    this.remotePrompt = { id: msg.id, from: msg.from };
    this.keepalive = setInterval(this.deps.pushStatus, KEEPALIVE_INTERVAL_MS);
    this.keepalive.unref?.();
    runtime.notify(`Running remote prompt from "${msg.from}"`, 'info');
    runtime.runRemotePrompt(msg.from, msg.prompt);
  }

  resolveRemote(response: string): void {
    const remote = this.clearRemote();
    if (remote) this.reply(remote, response || '(no response)');
  }

  cancelRuntime(error: string): void {
    this.failMatching(() => error);
    const remote = this.clearRemote();
    if (remote) this.reply(remote, '', error);
  }

  disconnect(): void {
    this.clearRemote();
    this.failMatching(name => `disconnected:${name}`);
  }

  memberLeft(name: string): void {
    this.failMatching(target => (target === name ? `disconnected:${name}` : undefined));
  }

  noteActivityFor(name: string): void {
    if (this.requests.size === 0) return;
    const now = performance.now();
    for (const pending of this.requests.values()) if (pending.targetName === name) pending.lastActivityAt = now;
  }

  private reply({ id, from }: Pick<PromptRequestMsg, 'id' | 'from'>, response: string, error?: string): void {
    this.deps.send({ type: 'prompt_response', id, from: this.deps.selfName(), to: from, response, error });
  }

  private clearRemote(): PendingPrompts['remotePrompt'] {
    const remote = this.remotePrompt;
    this.remotePrompt = undefined;
    if (this.keepalive) clearInterval(this.keepalive);
    this.keepalive = undefined;
    return remote;
  }

  private inactivityTimer(id: string, activityAt: number, delay: number): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      const pending = this.requests.get(id);
      if (!pending) return;
      const remaining = PROMPT_INACTIVITY_MS - (performance.now() - pending.lastActivityAt);
      if (pending.lastActivityAt > activityAt && remaining > 0) {
        pending.inactivityTimeout = this.inactivityTimer(id, pending.lastActivityAt, Math.ceil(remaining));
        return;
      }
      this.fail(id, `inactivity_timeout:${pending.targetName}:${PROMPT_INACTIVITY_MS / 1000}s`);
    }, delay);
    timer.unref?.();
    return timer;
  }

  private fail(id: string, error: string): void {
    this.finish(id, { error });
  }

  private failMatching(errorFor: (name: string) => string | undefined): void {
    for (const [id, { targetName }] of this.requests) {
      const error = errorFor(targetName);
      if (error) this.fail(id, error);
    }
  }

  private finish(id: string, result: PromptResult): void {
    const pending = this.requests.get(id);
    if (!pending) return;
    this.requests.delete(id);
    clearTimeout(pending.inactivityTimeout);
    clearTimeout(pending.ceilingTimeout);
    pending.removeAbortListener?.();
    pending.resolve(result);
  }
}
