import type { AgentToolResult } from '@earendil-works/pi-agent-core';
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, truncateHead } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { P2pHarness } from '../protocol.types.ts';
import { textResult, toolErrorSchema, toolHarnessSchema } from './tool-helpers.ts';

const TRUNCATION = '[Truncated to fit aggregate tool-output limits.]';

export type ChatRequest = { to: string; message: string; wait: boolean };
export type EntryBase = { to: string; wait: boolean; harness: P2pHarness; startedAt?: number; elapsedMs?: number };
export type ChatEntry = EntryBase &
  (
    | { state: 'pending' }
    | { state: 'success'; reply: string; truncated?: boolean }
    | { state: 'success'; delivery: 'sent' | 'pane' }
    | { state: 'failure'; error: string; message: string }
  );
export type ChatBatchDetails = { kind: 'batch'; entries: ChatEntry[]; omitted: number };
export type ChatResult = AgentToolResult<ChatBatchDetails | Record<string, unknown>>;

export const chatOutputSchema = Type.Union([
  Type.Object({
    ok: Type.Literal(true),
    entries: Type.Array(
      Type.Object({
        to: Type.String(),
        wait: Type.Boolean(),
        harness: toolHarnessSchema,
        state: Type.Union([Type.Literal('pending'), Type.Literal('success'), Type.Literal('failure')]),
        startedAt: Type.Optional(Type.Number()),
        elapsedMs: Type.Optional(Type.Number()),
        reply: Type.Optional(Type.String()),
        truncated: Type.Optional(Type.Boolean()),
        delivery: Type.Optional(Type.Union([Type.Literal('sent'), Type.Literal('pane')])),
        error: Type.Optional(Type.String()),
        message: Type.Optional(Type.String()),
        outputOmitted: Type.Optional(Type.Literal(true)),
      }),
    ),
    omitted: Type.Number(),
  }),
  Type.Object({ ...toolErrorSchema.properties, duplicateTargets: Type.Optional(Type.Array(Type.String())) }),
]);

function heading(entry: ChatEntry): string {
  const target = JSON.stringify(entry.to);
  if (entry.state === 'pending') return `Pending: ${target}`;
  if (entry.state === 'failure') return `Failure from ${target}:`;
  if ('reply' in entry) return `Reply from ${target}:`;
  return entry.delivery === 'pane' ? `Delivered message to ${target} (external pane).` : `Accepted message for transport to ${target}.`;
}

export function body(entry: ChatEntry): string {
  return entry.state === 'failure' ? entry.message : 'reply' in entry ? entry.reply : '';
}

export function batchResult(rawEntries: ChatEntry[]): ChatResult {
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
  // Keep ordered status metadata for every target, but never restore bodies omitted from text.
  const outcomes = rawEntries.map((raw, index) => {
    const visible = entries[index];
    if (visible) return visible;
    const { to, wait, harness, state, startedAt, elapsedMs } = raw;
    return {
      to,
      wait,
      harness,
      state,
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(elapsedMs !== undefined ? { elapsedMs } : {}),
      ...('error' in raw ? { error: raw.error } : {}),
      ...('delivery' in raw ? { delivery: raw.delivery } : {}),
      outputOmitted: true,
    };
  });
  return textResult(blocks.join('\n'), { kind: 'batch', entries, omitted }, { ok: true, entries: outcomes, omitted });
}

export function omissionNotice(count: number): string {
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
