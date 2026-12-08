import { dye } from '@0xkahi/cli-dye';
import type { AgentToolResult } from '@earendil-works/pi-agent-core';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { truncateToWidth } from '@earendil-works/pi-tui';
import { COMMAND_NAME } from '../constants';
import { formatHarnessBadge } from '../format.util';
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

export function textResult(text: string, details: Record<string, unknown> = {}): AgentToolResult<Record<string, unknown>> {
  return { content: [{ type: 'text', text }], details };
}

export function notConnectedResult(): AgentToolResult<Record<string, unknown>> {
  return textResult(`Not connected to a council. Run /${COMMAND_NAME} to join one.`, { error: 'not_connected' });
}

export function memberNames(state: P2pCouncilState): string[] {
  return state.getRoster().map(entry => entry.identity.name);
}

export function variantNames(variants: Record<string, unknown> = {}): string[] {
  return [...new Set(['default', ...Object.keys(variants)])];
}

export function renderVariantsHeader(theme: Pick<Theme, 'fg'>, width: number, variants: Record<P2pHarness, string[] | undefined>): string[] {
  const prefix = theme.fg('dim', '│ ');
  const lines = [prefix + theme.fg('muted', 'variants:')];
  for (const harness of ['pi', 'claude', 'gemini'] as const) {
    const names = variants[harness]?.map(name => dye.strip(name).replace(/[\r\n\t]/g, ' '));
    lines.push(prefix + formatHarnessBadge(harness) + theme.fg('muted', names ? `: [${names.join(', ')}]` : ': none'));
  }
  lines.push(theme.fg('dim', '│'));
  return lines.map(line => truncateToWidth(line, width, ''));
}
