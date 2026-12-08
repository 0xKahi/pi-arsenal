import { dye } from '@0xkahi/cli-dye';
import type { AgentToolResult } from '@earendil-works/pi-agent-core';
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  type ExtensionAPI,
  type Theme,
  type ToolDefinition,
  truncateHead,
} from '@earendil-works/pi-coding-agent';
import { type Component, Container, truncateToWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { Type } from 'typebox';
import { SPINNER_INTERVAL_MS, STATUS_SYMBOLS, spinnerFrame, treeConnector, treeContinuation } from '../../../libs/tui-glyphs.ts';
import { formatElapsed, formatHarnessBadge } from '../format.util.ts';
import type { P2pCouncilState } from '../p2p-council-state.ts';
import { notConnectedResult, type P2pStateSource, resolveState, textResult } from './tool-helpers.ts';

export const P2pChatToolName = 'p2p_chat';
const SENT = '';
const REPLIED = STATUS_SYMBOLS.replied;
const TRUNCATION = '[Truncated to fit aggregate tool-output limits.]';

export const p2pChatSchema = Type.Object({
  requests: Type.Array(
    Type.Object({
      to: Type.String({ description: 'Target agent name (see p2p_ls)' }),
      message: Type.String({ description: 'Message or prompt to send' }),
      wait: Type.Boolean({ description: 'Wait for an idle Pi peer to reply; use false to send without waiting for a reply' }),
    }),
    { minItems: 1, description: 'Ordered requests with one unique target per entry' },
  ),
});

type ChatRequest = { to: string; message: string; wait: boolean };
type EntryBase = { to: string; wait: boolean; harness: string; startedAt?: number; elapsedMs?: number };
type ChatEntry = EntryBase &
  (
    | { state: 'pending' }
    | { state: 'success'; reply: string; truncated?: boolean }
    | { state: 'success'; delivery: 'sent' | 'pane' }
    | { state: 'failure'; error: string; message: string }
  );
type ChatBatchDetails = { kind: 'batch'; entries: ChatEntry[]; omitted: number };
type ChatResult = AgentToolResult<ChatBatchDetails | Record<string, unknown>>;

export function registerP2pChatTool(pi: ExtensionAPI, state: P2pStateSource): void {
  pi.registerTool(createP2pChatTool(state));
}

export function createP2pChatTool(source: P2pStateSource): ToolDefinition<typeof p2pChatSchema, ChatResult['details']> {
  return {
    name: P2pChatToolName,
    label: 'p2p chat',
    description: 'Send messages to council peers concurrently, optionally waiting for replies from idle Pi peers.',
    promptSnippet: 'p2p_chat({requests: [{to, message, wait}]}): message council peers in parallel',
    promptGuidelines: [
      'Use p2p_chat to delegate to or coordinate with connected council peers; batch distinct targets in one call.',
      'Need autonomous work done? → `requests[].wait=false` • Need synchronous work done and await response? → `requests[].wait=true`.',
      '`requests[].wait=true` requires an idle Pi peer; for external harnesses (e.g., claude, gemini), use `wait=false`.',
    ],
    parameters: p2pChatSchema,
    async execute(_toolCallId, { requests }, signal, onUpdate): Promise<ChatResult> {
      if (!requests?.length) return textResult('p2p_chat requires at least one request. No messages were dispatched.', { error: 'empty_requests' });
      const seen = new Set<string>();
      const duplicates = new Set<string>();
      for (const { to } of requests) {
        if (seen.has(to)) duplicates.add(to);
        seen.add(to);
      }
      if (duplicates.size) {
        const targets = [...duplicates];
        return textResult(`Duplicate p2p_chat targets: ${targets.map(name => JSON.stringify(name)).join(', ')}. No messages were dispatched.`, {
          error: 'duplicate_target',
          duplicateTargets: targets,
        });
      }

      const state = resolveState(source);
      if (!state?.isConnected()) return notConnectedResult();
      const harnesses = new Map(state.getRoster().map(({ identity }) => [identity.name, identity.harness]));
      const startedAt = Date.now();
      const entries: ChatEntry[] = requests.map(({ to, wait }) => ({
        to,
        wait,
        harness: harnesses.get(to) ?? 'pi',
        state: 'pending',
        startedAt: wait ? startedAt : undefined,
      }));

      // A connection can end before an external pane submission finishes. Don't wait for it or
      // publish late updates after returning the disconnected result.
      let disconnected = false;
      const { promise: connectionEnded, resolve: finishDisconnected } = Promise.withResolvers<void>();
      function endConnection() {
        disconnected = true;
        finishDisconnected();
      }
      const unsubscribe = state.subscribe?.(() => {
        if (!state.isConnected()) endConnection();
      });
      try {
        onUpdate?.(batchResult(entries));
        await Promise.race([
          connectionEnded,
          Promise.all(
            requests.map(async (request, index) => {
              if (disconnected || !state.isConnected()) return endConnection();
              const entry = entries[index];
              if (!entry) return;
              // Publish transport-only sends without waiting for sibling RPCs.
              const operation = request.wait ? ask(state, request, entry, signal) : send(state, request, entry, signal);
              const outcome = operation instanceof Promise ? await operation : operation;
              if (disconnected || !state.isConnected() || (outcome.state === 'failure' && outcome.error === 'not_connected')) {
                return endConnection();
              }
              entries[index] = outcome;
              onUpdate?.(batchResult(entries));
            }),
          ),
        ]);
        return disconnected || !state.isConnected() ? notConnectedResult() : batchResult(entries);
      } finally {
        unsubscribe?.();
      }
    },
    renderCall() {
      return new Container();
    },
    renderResult(result, { expanded, isPartial }, theme, context) {
      const details = result.details?.kind === 'batch' ? (result.details as ChatBatchDetails) : undefined;
      const requests = context?.args?.requests ?? [];
      const prior = context?.lastComponent;
      const component = prior instanceof ChatResultComponent ? prior : new ChatResultComponent(theme, context?.invalidate ?? (() => {}));
      const content = result.content[0];
      const error = !details && !isPartial && content?.type === 'text' ? content.text : undefined;
      component.update(details, requests, expanded, isPartial, error);
      return component;
    },
  };
}

async function ask(state: P2pCouncilState, { to, message }: ChatRequest, entry: EntryBase, signal?: AbortSignal): Promise<ChatEntry> {
  if (entry.harness !== 'pi') return failure(entry, 'unsupported_harness', `Use wait: false for external harnesses (${entry.harness}).`);
  let outcome: ChatEntry;
  try {
    const result = signal?.aborted ? { error: 'aborted' } : await state.askPrompt(to, message, signal);
    outcome = result.error ? normalizeFailure(entry, result.error) : { ...entry, state: 'success', reply: result.response ?? '(no response)' };
  } catch (cause) {
    outcome = normalizeFailure(entry, errorText(cause));
  }
  return { ...outcome, elapsedMs: Math.max(0, Date.now() - (entry.startedAt ?? Date.now())) };
}

function send(state: P2pCouncilState, { to, message }: ChatRequest, entry: EntryBase, signal?: AbortSignal): ChatEntry | Promise<ChatEntry> {
  if (signal?.aborted) return normalizeFailure(entry, 'aborted');
  try {
    const result = state.sendChat(to, message);
    if (!result.success) return normalizeFailure(entry, result.error);
    if (!result.delivery) return { ...entry, state: 'success', delivery: 'sent' };
    return result.delivery.then<ChatEntry, ChatEntry>(
      delivery => (delivery.success ? { ...entry, state: 'success', delivery: 'pane' } : normalizeFailure(entry, delivery.error)),
      cause => normalizeFailure(entry, errorText(cause)),
    );
  } catch (cause) {
    return normalizeFailure(entry, errorText(cause));
  }
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function failure(entry: EntryBase, error: string, message: string): ChatEntry {
  return { ...entry, state: 'failure', error, message };
}

function normalizeFailure(entry: EntryBase, error: string): ChatEntry {
  switch (error) {
    case 'not_connected':
      return failure(entry, error, 'Not connected to a council. Run /p2p-council to join one.');
    case 'self_target':
      return failure(entry, error, 'Cannot message yourself');
    case 'not_found':
      return failure(entry, error, 'Agent not found');
    case 'busy':
    case 'Terminal is busy':
      return failure(entry, 'busy', 'Agent is busy and declined the prompt');
    case 'aborted':
      return failure(entry, error, 'Request aborted');
    case 'not_delivered':
      return failure(entry, error, 'Message could not be delivered');
    case 'runtime_temporarily_unavailable':
      return failure(entry, error, 'Agent is temporarily unavailable during a session transition');
  }
  const [code, value, duration] = error.split(':', 3);
  if (code === 'inactivity_timeout') return failure(entry, code, `Prompt timed out after ${duration ?? 'the inactivity limit'} without activity`);
  if (code === 'hard_ceiling') return failure(entry, code, `Prompt hit the hard ceiling after ${value ?? 'the configured limit'}`);
  if (code === 'disconnected') return failure(entry, code, 'Agent disconnected before replying');
  return failure(entry, entry.wait ? 'remote_error' : 'delivery_failed', error);
}

function heading(entry: ChatEntry): string {
  const target = JSON.stringify(entry.to);
  if (entry.state === 'pending') return `Pending: ${target}`;
  if (entry.state === 'failure') return `Failure from ${target}:`;
  if ('reply' in entry) return `Reply from ${target}:`;
  return entry.delivery === 'pane' ? `Delivered message to ${target} (external pane).` : `Accepted message for transport to ${target}.`;
}

function body(entry: ChatEntry): string {
  return entry.state === 'failure' ? entry.message : 'reply' in entry ? entry.reply : '';
}

function batchResult(rawEntries: ChatEntry[]): ChatResult {
  const rows = rawEntries.map(entry => {
    const title = heading(entry);
    const text = body(entry);
    return { entry, title, text, bytes: text ? Buffer.byteLength(text) + 1 : 0, lines: text ? text.split('\n').length : 0 };
  });
  const fullBytes = rows.reduce((sum, row) => sum + Buffer.byteLength(row.title) + row.bytes + 1, -1);
  const fullLines = rows.reduce((sum, row) => sum + 1 + row.lines, 0);
  let omitted = 0;
  let entries: ChatEntry[];
  if (fullBytes <= DEFAULT_MAX_BYTES && fullLines <= DEFAULT_MAX_LINES) {
    entries = [...rawEntries];
  } else {
    let bytesLeft = DEFAULT_MAX_BYTES + 1; // Each row is charged a newline, including the first one.
    let linesLeft = DEFAULT_MAX_LINES;
    let count = 0;
    // Reserve attribution and truncation markers before allocating space to any body.
    for (const row of rows) {
      const rowBytes = Buffer.byteLength(row.title) + 1 + (row.text ? Buffer.byteLength(TRUNCATION) + 1 : 0);
      const rowLines = row.text ? 2 : 1;
      const remaining = rows.length - count - 1;
      const reserve = remaining ? Buffer.byteLength(omissionNotice(remaining)) + 1 : 0;
      if (bytesLeft - rowBytes < reserve || linesLeft - rowLines < (remaining ? 1 : 0)) break;
      bytesLeft -= rowBytes;
      linesLeft -= rowLines;
      count++;
    }
    const visible = rows.slice(0, count);
    omitted = rows.length - count;
    if (omitted) {
      bytesLeft -= Buffer.byteLength(omissionNotice(omitted)) + 1;
      linesLeft--;
    }
    const bytes = fairShares(
      visible.map(row => row.bytes),
      bytesLeft,
    );
    const lines = fairShares(
      visible.map(row => row.lines),
      linesLeft,
    );
    entries = visible.map(({ entry, text }, index) => {
      if (!text) return entry;
      const clipped = truncateHead(text, { maxBytes: Math.max(0, (bytes[index] ?? 0) - 1), maxLines: lines[index] ?? 0 });
      if (!clipped.truncated) return entry;
      const bounded = clipped.content ? `${clipped.content}\n${TRUNCATION}` : TRUNCATION;
      if (entry.state === 'failure') return { ...entry, message: bounded };
      return 'reply' in entry ? { ...entry, reply: bounded, truncated: true } : entry;
    });
  }
  const blocks = entries.map(entry => (body(entry) ? `${heading(entry)}\n${body(entry)}` : heading(entry)));
  if (omitted) blocks.push(omissionNotice(omitted));
  return { content: [{ type: 'text', text: blocks.join('\n') }], details: { kind: 'batch', entries, omitted } };
}

function omissionNotice(count: number): string {
  return `[Truncated: ${count} additional outcomes omitted to fit aggregate tool-output limits.]`;
}

/** Redistribute spare capacity from short bodies to the remaining bodies. */
function fairShares(needs: number[], budget: number): number[] {
  const shares = needs.map(() => 0);
  let active = needs.map((need, index) => ({ need, index }));
  while (active.length && budget > 0) {
    const share = Math.max(1, Math.floor(budget / active.length));
    active = active.filter(({ need, index }) => {
      const allocated = shares[index] ?? 0;
      const grant = Math.min(need - allocated, share, budget);
      shares[index] = allocated + grant;
      budget -= grant;
      return allocated + grant < need;
    });
  }
  return shares;
}

export class ChatResultComponent implements Component {
  private entries?: ChatEntry[];
  private omitted = 0;
  private requests: ChatRequest[] = [];
  private expanded = false;
  private error?: string;
  private frame = 0;
  private timer?: ReturnType<typeof setInterval>;

  public constructor(
    private readonly theme: Pick<Theme, 'fg' | 'bold'>,
    private readonly requestRender: () => void,
  ) {}

  public update(details: ChatBatchDetails | undefined, requests: ChatRequest[], expanded: boolean, isPartial: boolean, error?: string): void {
    this.entries = details?.entries;
    this.omitted = details?.omitted ?? 0;
    this.requests = requests;
    this.expanded = expanded;
    this.error = error;
    if (!isPartial || !this.entries?.some(entry => entry.wait && entry.state === 'pending')) {
      this.dispose();
    } else if (!this.timer) {
      this.timer = setInterval(() => {
        this.frame++;
        this.requestRender();
      }, SPINNER_INTERVAL_MS);
      this.timer.unref?.();
    }
  }

  public render(width: number): string[] {
    const safeWidth = Math.max(1, width);
    const { theme, omitted, entries = [] } = this;
    const total = (this.entries?.length ?? this.requests.length) + omitted;
    const lines: string[] = [];
    const push = (line: string) => lines.push(truncateToWidth(line, safeWidth, '…'));
    const wrap = (text: string, prefix: string, color: 'dim' | 'muted' | 'error') => {
      const indent = safeWidth > prefix.length ? prefix : '';
      for (const line of wrapTextWithAnsi(dye.strip(text), safeWidth - indent.length)) {
        push(theme.fg('dim', indent) + theme.fg(color, line));
      }
    };
    push(`${theme.fg('toolTitle', theme.bold(P2pChatToolName))} ${theme.fg('syntaxNumber', `(${total})`)}`);
    if (this.error) wrap(`${STATUS_SYMBOLS.failure} ${this.error}`, '', 'error');
    let replies = 0;
    let waitFailures = 0;
    let pending = 0;
    let sent = 0;
    let sentFailures = 0;
    for (const [index, entry] of entries.entries()) {
      const last = index === entries.length - 1 && omitted === 0;
      const elapsed = entry.elapsedMs ?? (entry.state === 'pending' && entry.startedAt !== undefined ? Date.now() - entry.startedAt : undefined);
      const status: string[] = [];
      if (elapsed !== undefined) status.push(formatElapsed(elapsed));
      if (entry.state === 'failure') {
        if (entry.wait) waitFailures++;
        else sentFailures++;
        status.push(singleLine(entry.message));
      } else if (entry.state === 'success') {
        if (entry.wait) {
          replies++;
          status.push(`${REPLIED} replied`);
        } else {
          sent++;
          status.push(`${SENT} sent`);
        }
      } else if (entry.wait) {
        pending++;
      }
      push(
        theme.fg('dim', treeConnector(last)) +
          this.label(entry) +
          (status.length ? theme.fg(entry.state === 'failure' ? 'error' : 'muted', ` · ${status.join(' · ')}`) : ''),
      );
      if (this.expanded) wrap(this.requests[index]?.message ?? '', treeContinuation(last), 'dim');
    }
    if (omitted) push(theme.fg('dim', `${treeConnector(true)}${omissionNotice(omitted)}`));
    const counts = [
      replies && `${replies} ${replies === 1 ? 'reply' : 'replies'}`,
      waitFailures && `${waitFailures} ${waitFailures === 1 ? 'failure' : 'failures'}`,
      pending && `${pending} pending`,
    ].filter(Boolean);
    if (counts.length) push(theme.fg('success', `${REPLIED} `) + theme.fg('muted', counts.join(' · ')));
    const sendCounts = [sent && `${sent} sent`, sentFailures && `${sentFailures} ${sentFailures === 1 ? 'failure' : 'failures'}`].filter(Boolean);
    if (sendCounts.length) push(theme.fg(sent ? 'success' : 'error', `${SENT} `) + theme.fg('muted', sendCounts.join(' · ')));
    if (this.expanded) {
      for (const entry of entries) {
        if (entry.state !== 'failure' && !('reply' in entry)) continue;
        push(this.label(entry));
        wrap(body(entry), '  ', entry.state === 'failure' ? 'error' : 'muted');
      }
    }
    return lines;
  }

  public invalidate(): void {}

  public dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private label(entry: ChatEntry): string {
    const color = entry.state === 'pending' ? 'accent' : entry.state === 'success' ? 'success' : 'error';
    const icon = entry.state === 'pending' ? spinnerFrame(this.frame) : STATUS_SYMBOLS[entry.state];
    return `${this.theme.fg(color, icon)} ${this.theme.fg('text', singleLine(entry.to))} ${formatHarnessBadge(entry.harness)}`;
  }
}

function singleLine(text: string): string {
  return dye.strip(text).replace(/[\r\n\t]+/g, ' ');
}
