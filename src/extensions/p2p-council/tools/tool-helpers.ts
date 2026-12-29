import { dye } from '@0xkahi/cli-dye';
import type { AgentToolResult } from '@earendil-works/pi-agent-core';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { truncateToWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { Type } from 'typebox';
import { COMMAND_NAME, P2P_COUNCIL_CREATE_TOOL_NAME } from '../constants';
import { HarnessCatalog } from '../harness-catalog.util.ts';
import type { P2pCouncilState } from '../p2p-council-state';
import type { P2pHarness } from '../protocol.types';

/**
 * Tools are registered eagerly at extension load, before the council state exists, so they
 * resolve their state lazily at call time. A plain state is still accepted for tests.
 */
export type P2pStateSource = P2pCouncilState | (() => P2pCouncilState | undefined);

export function resolveState(source: P2pStateSource): P2pCouncilState | undefined {
  return typeof source === 'function' ? source() : source;
}

export const toolErrorSchema = Type.Object({ ok: Type.Literal(false), error: Type.String() });
export const toolHarnessSchema = Type.Union([Type.Literal('pi'), Type.Literal('claude'), Type.Literal('gemini'), Type.Literal('codex')]);

export function textResult<T>(text: string, details: T, structuredContent: NonNullable<AgentToolResult<T>['structuredContent']>): AgentToolResult<T> {
  return { content: [{ type: 'text', text }], details, structuredContent };
}

export function toolErrorResult(text: string, error: string, extra: Record<string, string[]> = {}) {
  const details = { ...extra, error };
  return textResult(text, details, { ...details, ok: false });
}

export const NOT_CONNECTED_MESSAGE = `Not connected to a council. Use ${P2P_COUNCIL_CREATE_TOOL_NAME} to create one or /${COMMAND_NAME} to join.`;

export function notConnectedResult() {
  return toolErrorResult(NOT_CONNECTED_MESSAGE, 'not_connected');
}

export const ToolFormatUtil = {
  singleLine(value: string): string {
    return dye.strip(value).replace(/[\r\n\t]+/g, ' ');
  },

  wrapToolDetail(
    value: string,
    indent: string,
    width: number,
    theme: Pick<Theme, 'fg'>,
    color: Parameters<Theme['fg']>[0] = 'toolOutput',
    ellipsis = '',
  ): string[] {
    if (!value) return [];
    const prefix = width > indent.length ? indent : '';
    return dye
      .strip(value)
      .replace(/\t/g, ' ')
      .split(/\r\n?|\n/)
      .flatMap(line => wrapTextWithAnsi(line, width - prefix.length))
      .map(line => truncateToWidth(theme.fg('dim', prefix) + theme.fg(color, line), width, ellipsis));
  },
};

export function variantNames(variants: Record<string, unknown> = {}): string[] {
  return [...new Set(['default', ...Object.keys(variants)])];
}

export function renderVariantsHeader(theme: Pick<Theme, 'fg'>, width: number, variants: Record<P2pHarness, string[] | undefined>): string[] {
  const prefix = theme.fg('dim', '│ ');
  const lines = [prefix + theme.fg('muted', 'variants:')];
  for (const harness of ['pi', 'claude', 'gemini', 'codex'] as const) {
    const names = variants[harness]?.map(ToolFormatUtil.singleLine);
    lines.push(prefix + HarnessCatalog.badge(harness) + theme.fg('muted', names ? `: [${names.join(', ')}]` : ': none'));
  }
  lines.push(theme.fg('dim', '│'));
  return lines.map(line => truncateToWidth(line, width, ''));
}
