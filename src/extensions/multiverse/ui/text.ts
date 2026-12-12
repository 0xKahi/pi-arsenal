import { formatTokens } from '../../../libs/format/tokens.ts';
import { SKILLS_LABEL } from '../constants.ts';
import type { UiTheme } from './meters.ts';

const MAX_ERROR_LENGTH = 500;
const MAX_ERROR_DEPTH = 4;
const MAX_AGGREGATE_ERRORS = 3;

/** ANSI escape sequences: CSI, OSC (BEL or ST terminated), and other two-byte escapes. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching terminal escapes is the purpose
const ANSI_PATTERN = /(?:\x1b\[[0-?]*[ -/]*[@-~]|\x9b[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[@-Z\\-_])/g;
/** Control characters other than \n and \t (C0, DEL, C1). */
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the purpose
const CONTROL_PATTERN = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: fast-path probe for escapes and controls
const NEEDS_CLEANING = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;

/**
 * Child-authored text is untrusted: strip ANSI, then neutralize remaining control
 * characters (newline and tab are kept), before it is styled or measured. Clean input
 * (the common case) is returned without allocating.
 */
export function sanitizeTerminalText(value: unknown): string {
  if (value === undefined || value === null) return '';
  const text = typeof value === 'string' ? value : String(value);
  if (!NEEDS_CLEANING.test(text)) return text;
  return text.replace(ANSI_PATTERN, '').replace(CONTROL_PATTERN, ' ');
}

/** Sanitized and collapsed onto one line (newlines/tabs become spaces). */
export function sanitizeSingleLine(value: unknown): string {
  const text = sanitizeTerminalText(value);
  return text.includes('\n') || text.includes('\t') ? text.replace(/[\n\t]/g, ' ') : text;
}

/**
 * One readable, sanitized, single-line reason for any thrown value: the message (never the
 * stack), followed by nested `cause` messages, with AggregateError members summarized.
 */
export function formatError(error: unknown): string {
  const reason = collapse(describe(error, 0, new Set()));
  if (!reason) return 'Unknown error';
  return reason.length > MAX_ERROR_LENGTH ? `${reason.slice(0, MAX_ERROR_LENGTH - 1)}…` : reason;
}

function describe(error: unknown, depth: number, seen: Set<unknown>): string {
  if (error === undefined || error === null) return '';
  if (typeof error !== 'object') return stripStack(String(error));
  if (seen.has(error) || depth >= MAX_ERROR_DEPTH) return '';
  seen.add(error);

  const record = error as { message?: unknown; name?: unknown; cause?: unknown; errors?: unknown };
  const parts: string[] = [];
  let message = typeof record.message === 'string' ? stripStack(record.message) : '';
  if (!message.trim() && error instanceof Error && typeof record.name === 'string') message = record.name;
  if (message.trim()) parts.push(message);
  else if (!(error instanceof Error)) {
    // Plain payloads are never serialized: take a nested `error.message` if one exists, else nothing.
    const nested = (error as { error?: unknown }).error;
    if (nested && typeof nested === 'object') parts.push(describe(nested, depth + 1, seen));
  }

  if (Array.isArray(record.errors)) {
    const nested = record.errors
      .slice(0, MAX_AGGREGATE_ERRORS)
      .map(item => collapse(describe(item, depth + 1, seen)))
      .filter(Boolean);
    if (nested.length) parts.push(nested.join('; '));
  }
  const cause = collapse(describe(record.cause, depth + 1, seen));
  if (cause && !parts.some(part => collapse(part).includes(cause))) parts.push(cause);
  return parts.filter(part => part.trim()).join(': ');
}

/** Keeps only the text before a stack's first `at` frame. */
function stripStack(text: string): string {
  const frame = text.search(/\n\s+at\s/);
  return frame >= 0 ? text.slice(0, frame) : text;
}

function collapse(text: string): string {
  return sanitizeSingleLine(text).replace(/\s+/g, ' ').trim();
}

/** Compact token count: `999`, `1.5k`, `500k`, `1.0M`. */
export function formatCompactTokens(count: number): string {
  return formatTokens(count);
}

/** One decimal, trailing `.0` removed: `25`, `0.4`, `12.5`. */
export function formatPercent(percent: number): string {
  return percent.toFixed(1).replace(/\.0$/, '');
}

/** `[a, b]` with each name sanitized. */
export function formatSkillList(names: readonly string[]): string {
  return `[${names.map(sanitizeSingleLine).join(', ')}]`;
}

/** Styled `+ skills · [a, b]` (no indent), or undefined when there are none. */
export function formatSkillsLine(names: readonly string[] | undefined, theme: UiTheme): string | undefined {
  if (!names?.length) return undefined;
  return theme.fg('toolDiffAdded', '+') + theme.fg('muted', ` ${SKILLS_LABEL}`) + theme.fg('dim', ' · ') + theme.fg('muted', formatSkillList(names));
}
