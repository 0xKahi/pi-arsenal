import { dye } from '@0xkahi/cli-dye';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { Box, type Component, Text, wrapTextWithAnsi } from '@earendil-works/pi-tui';

export interface P2pInboundItem {
  from: string;
  content: string;
}

export interface P2pMembershipNoticeDetails {
  kind: 'membership_notice';
  delivery: 'steer';
  event: 'joined' | 'kicked';
  member: string;
  actor?: string;
  role?: string;
  cwd?: string;
  harness?: string;
}

export type P2pInboundDetails =
  | P2pMembershipNoticeDetails
  | { kind: 'steer'; delivery: 'steer'; items: P2pInboundItem[] }
  | { kind: 'batch'; delivery: 'trigger_when_idle'; items: P2pInboundItem[] }
  | { kind: 'remote_prompt'; delivery: 'remote_prompt'; items: P2pInboundItem[] };

export const COLLAPSED_PREVIEW_LINES = 5;

export function formatPreview(text: string, maxLines = COLLAPSED_PREVIEW_LINES): string {
  const normalized = dye
    .strip(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
  const lines = normalized.split('\n').map(line => line.trimEnd());
  if (lines.length <= maxLines) return lines.join('\n');
  return `${lines.slice(0, maxLines).join('\n')}\n…`;
}

export function formatPeerMessage(item: P2pInboundItem): string {
  return `[Peer message from "${item.from}"]\n\n${item.content}`;
}

export function formatPeerBatch(items: readonly P2pInboundItem[]): string {
  const noun = items.length === 1 ? 'message' : 'messages';
  return `[Peer batch: ${items.length} ${noun}]\n\n${items.map(formatPeerMessage).join('\n\n')}`;
}

/**
 * Only the final assistant message is shipped back (see `resolveRemotePrompt`), so the envelope
 * says "final reply" and rules out answering with `p2p_send`, which would double-send.
 */
export function formatRemotePrompt(item: P2pInboundItem): string {
  return `[Remote prompt from "${item.from}" — your final reply is returned automatically; do not use p2p_send to answer]\n\n${item.content}`;
}

function membershipNoticeBody(notice: P2pMembershipNoticeDetails): string {
  const member = JSON.stringify(notice.member);
  const actor = notice.actor === undefined ? undefined : JSON.stringify(notice.actor);
  if (notice.event === 'kicked') {
    return `Member ${member} left the council (${actor === undefined ? 'kicked' : `kicked by ${actor}`})`;
  }
  const metadata = [
    actor === undefined ? undefined : `added by ${actor}`,
    notice.role === undefined ? undefined : `role: ${JSON.stringify(notice.role)}`,
    notice.cwd === undefined ? undefined : `cwd: ${JSON.stringify(notice.cwd)}`,
    notice.harness === undefined ? undefined : `harness: ${JSON.stringify(notice.harness)}`,
  ].filter(part => part !== undefined);
  return `Member ${member} joined${metadata.length ? ` (${metadata.join(', ')})` : ''}`;
}

export function formatMembershipNotice(notice: P2pMembershipNoticeDetails): string {
  return `[Council notice] ${membershipNoticeBody(notice)}`;
}

function isInboundDetails(value: unknown): value is P2pInboundDetails {
  if (!value || typeof value !== 'object') return false;
  const details = value as Partial<P2pInboundDetails>;
  if (details.kind === 'membership_notice') {
    return (
      details.delivery === 'steer' &&
      (details.event === 'joined' || details.event === 'kicked') &&
      typeof details.member === 'string' &&
      [details.actor, details.role, details.cwd, details.harness].every(field => field === undefined || typeof field === 'string')
    );
  }
  return (
    (details.kind === 'steer' || details.kind === 'batch' || details.kind === 'remote_prompt') &&
    Array.isArray(details.items) &&
    details.items.every(item => item && typeof item.from === 'string' && typeof item.content === 'string')
  );
}

const QUOTE_GUTTER = '⎸';

function headingFor(details: P2pInboundDetails): string {
  if (details.kind === 'membership_notice') return 'council notice · steer';
  if (details.kind === 'batch') {
    const noun = details.items.length === 1 ? 'message' : 'messages';
    return `${details.items.length} council ${noun} · p2p_send · triggered when idle`;
  }
  if (details.kind === 'steer') return 'council message · p2p_send · steer';
  return 'council request · p2p_ask';
}

/** Build the un-gutted lines for one peer message; the gutter is applied at render time. */
function chatMessageLines({ data, expanded, theme }: { data: P2pInboundItem; expanded: boolean; theme: Theme }): string[] {
  const sender = theme.fg('mdQuoteBorder', theme.bold(`@${data.from}`));
  const content = expanded ? dye.strip(data.content) : formatPreview(data.content);
  return [sender, ...content.split('\n').map(line => theme.fg('customMessageText', line))];
}

/**
 * Renders quoted lines with a left gutter that survives soft wrapping: wrapping happens
 * here, against the real render width, so every visual row keeps its gutter.
 */
class P2pQuoteBlock implements Component {
  constructor(
    private readonly lines: readonly string[],
    private readonly theme: Theme,
  ) {}

  invalidate(): void {
    // Stateless: lines and theme are fixed at construction, so there is nothing to reset.
  }

  render(width: number): string[] {
    const gutter = this.theme.fg('mdQuoteBorder', QUOTE_GUTTER);
    const inner = Math.max(1, width - 1);
    return this.lines.flatMap(line => (line === '' ? [gutter] : wrapTextWithAnsi(line, inner).map(w => `${gutter}${w}`)));
  }
}

export function renderP2pCouncilMessage(
  message: { content: string | Array<{ type: string; text?: string }>; details?: unknown },
  options: { expanded: boolean; outputPad: number },
  theme: Theme,
): Component {
  const details = isInboundDetails(message.details) ? message.details : undefined;
  const textualContent =
    typeof message.content === 'string'
      ? message.content
      : message.content
          .filter(part => part.type === 'text')
          .map(part => part.text ?? '')
          .join('\n');
  if (!details) return new Text(dye.strip(textualContent), options.outputPad, 0);

  const quoted =
    details.kind === 'membership_notice'
      ? [theme.fg('customMessageText', membershipNoticeBody(details))]
      : details.items
          .map(item => chatMessageLines({ data: item, expanded: options.expanded, theme }))
          .flatMap((block, index) => (index === 0 ? block : ['', ...block]));

  const box = new Box(options.outputPad, 0, value => theme.bg('customMessageBg', value));
  box.addChild(new Text(theme.fg('customMessageLabel', theme.bold(headingFor(details))), 0, 1));
  box.addChild(new P2pQuoteBlock(quoted, theme));
  return box;
}
