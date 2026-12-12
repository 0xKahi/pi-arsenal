import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Container } from '@earendil-works/pi-tui';
import { Type } from 'typebox';
import { BATCH_MAX_ITEMS, P2P_CHAT_TOOL_NAME } from '../constants.ts';
import { HarnessCatalog } from '../harness-catalog.util.ts';
import type { P2pCouncilState } from '../p2p-council-state.ts';
import {
  batchResult,
  type ChatBatchDetails,
  type ChatEntry,
  type ChatRequest,
  type ChatResult,
  chatOutputSchema,
  type EntryBase,
} from './chat-batch-formatter.ts';
import { ChatResultComponent } from './p2p-chat-result.component.ts';
import { notConnectedResult, type P2pStateSource, resolveState, toolErrorResult } from './tool-helpers.ts';

export { ChatResultComponent } from './p2p-chat-result.component.ts';

const p2pChatSchema = Type.Object({
  requests: Type.Array(
    Type.Object({
      to: Type.String({ description: 'Target agent name (see p2p_ls)' }),
      message: Type.String({ description: 'Message or prompt to send' }),
      wait: Type.Boolean({ description: 'Wait for an idle Pi peer to reply; use false to send without waiting for a reply' }),
    }),
    { minItems: 1, maxItems: BATCH_MAX_ITEMS, description: 'Ordered requests with one unique target per entry' },
  ),
});

export function registerP2pChatTool(pi: ExtensionAPI, state: P2pStateSource): void {
  pi.registerTool(createP2pChatTool(state));
}

export function createP2pChatTool(source: P2pStateSource): ToolDefinition<typeof p2pChatSchema, ChatResult['details']> {
  return {
    name: P2P_CHAT_TOOL_NAME,
    label: 'p2p chat',
    description: 'Send messages to council peers concurrently, optionally waiting for replies from idle Pi peers.',
    promptSnippet: 'p2p_chat({requests: [{to, message, wait}]}): message council peers in parallel',
    promptGuidelines: [
      'Use p2p_chat to delegate to or coordinate with connected council peers; batch distinct targets in one call; DO NOT manualy capture panes for peer responses (unless specified to).',
      'Need synchronous work done and await member response? → `requests[].wait=true` • requires an idle Pi peer; not supported for external harnesses (e.g., claude, gemini).',
      'Need autonomous work done? → `requests[].wait=false` • peer will reply when ready do not actively wait for a response (supports all harnesses).',
    ],
    parameters: p2pChatSchema,
    outputSchema: chatOutputSchema,
    async execute(_toolCallId, { requests }, signal, onUpdate): Promise<ChatResult> {
      if (!requests?.length) return toolErrorResult('p2p_chat requires at least one request. No messages were dispatched.', 'empty_requests');
      if (requests.length > BATCH_MAX_ITEMS) {
        return toolErrorResult(`p2p_chat supports at most ${BATCH_MAX_ITEMS} requests. No messages were dispatched.`, 'too_many_requests');
      }
      const seen = new Set<string>();
      const duplicates = new Set<string>();
      for (const { to } of requests) {
        if (seen.has(to)) duplicates.add(to);
        seen.add(to);
      }
      if (duplicates.size) {
        const targets = [...duplicates];
        return toolErrorResult(
          `Duplicate p2p_chat targets: ${targets.map(name => JSON.stringify(name)).join(', ')}. No messages were dispatched.`,
          'duplicate_target',
          { duplicateTargets: targets },
        );
      }

      const state = resolveState(source);
      if (!state?.isConnected()) return notConnectedResult();
      const identities = new Map(state.getRoster().map(({ identity }) => [identity.name, identity]));
      const startedAt = Date.now();
      const entries: ChatEntry[] = requests.map(({ to, wait }) => ({
        to,
        wait,
        harness: HarnessCatalog.harnessOf(identities.get(to)),
        state: 'pending',
        ...(wait ? { startedAt } : {}),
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
