import { dye } from '@0xkahi/cli-dye';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { type Component, Text, truncateToWidth, visibleWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { RawDataParser } from '../../utils/raw-data-parser.util.ts';

import { COLLAPSED_PREVIEW_LINES } from './constants.ts';

export interface P2pInboundItem {
  from: string;
  content: string;
}

export type P2pInboundDetails =
  | { kind: 'batch'; delivery: 'trigger_when_idle'; items: P2pInboundItem[] }
  | { kind: 'remote_prompt'; delivery: 'remote_prompt'; items: P2pInboundItem[] };

function normalizePreview(text: string): string {
  return dye
    .strip(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** Count only visible content at the edges, without normalizing the entire message. */
function sliceCollapsedSource(text: string, maxLines: number): string {
  const newline = /\r\n?|\n/g;
  let start = 0;
  let headEnd: number | undefined;
  for (let line = 0; ; ) {
    const offset = newline.lastIndex;
    const match = newline.exec(text);
    const end = match?.index ?? text.length;
    if (line === 0 || headEnd !== undefined) {
      const visible = dye.strip(text.slice(offset, end)).trim();
      if (visible && headEnd !== undefined) return `${text.slice(start, headEnd)}…`;
      if (!visible && match) continue;
      if (line === 0) start = offset;
    }
    if (!match) return text.slice(start, headEnd);
    if (++line === maxLines) headEnd = newline.lastIndex;
  }
}

function boundPreview(lines: string[], maxLines: number): string[] {
  return lines.length <= maxLines ? lines : [...lines.slice(0, maxLines), '…'];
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
 * says "final reply" and rules out answering with `p2p_chat`, which would double-send.
 */
export function formatRemotePrompt(item: P2pInboundItem): string {
  return `[Remote prompt from "${item.from}" — your final reply is returned automatically; do not use p2p_chat to answer]\n\n${item.content}`;
}

function isInboundDetails(value: unknown): value is P2pInboundDetails {
  return (
    RawDataParser.isRecord(value) &&
    (value.kind === 'batch' || value.kind === 'remote_prompt') &&
    Array.isArray(value.items) &&
    value.items.every(item => RawDataParser.isRecord(item) && typeof item.from === 'string' && typeof item.content === 'string')
  );
}

const QUOTE_GUTTER = '⎸';

class P2pInboundBox implements Component {
  constructor(
    private readonly details: P2pInboundDetails,
    private readonly options: { expanded: boolean; outputPad: number },
    private readonly theme: Theme,
  ) {}

  private snapshot?: { expanded: boolean; outputPad: number; kind: string; items: P2pInboundItem[] };
  private cachedWidth?: number;
  private cachedLines?: string[];

  invalidate(): void {
    this.snapshot = undefined;
    this.cachedWidth = undefined;
    this.cachedLines = undefined;
  }

  render(width: number): string[] {
    const { expanded, outputPad } = this.options;
    const { items, kind } = this.details;
    const prev = this.snapshot;
    if (
      this.cachedLines &&
      this.cachedWidth === width &&
      prev &&
      prev.expanded === expanded &&
      prev.outputPad === outputPad &&
      prev.kind === kind &&
      prev.items.length === items.length &&
      items.every(({ from, content }, i) => prev.items[i]?.from === from && prev.items[i]?.content === content)
    )
      return this.cachedLines;
    this.snapshot = { expanded, outputPad, kind, items: items.map(item => ({ ...item })) };
    const lines = this.build(width);
    this.cachedWidth = width;
    this.cachedLines = lines;
    return lines;
  }

  private build(width: number): string[] {
    if (width < 2) return [];
    const padding = Math.min(this.options.outputPad, Math.max(0, Math.floor((width - 7) / 2)));
    const boxWidth = width - 2 * padding;
    const { kind, items } = this.details;
    const noun = items.length === 1 ? 'message' : 'messages';
    const border = (text: string) => this.theme.fg('mdQuoteBorder', text);
    const title = truncateToWidth(` p2p-council · ${items.length} ${noun} `, boxWidth - 4, '…');
    const top =
      border(`╭${'─'.repeat(Math.min(1, boxWidth - 2))}`) +
      (title ? this.theme.fg('customMessageLabel', this.theme.bold(title)) : '') +
      border(`${'─'.repeat(Math.max(0, boxWidth - 3 - visibleWidth(title)))}╮`);
    const lines = [top];

    const inset = boxWidth >= 7 ? ' ' : '';
    const gutter = boxWidth >= 4 ? QUOTE_GUTTER : '';
    const innerWidth = boxWidth - 2 - 2 * inset.length - gutter.length;
    const wrap = (text: string) => wrapTextWithAnsi(text, innerWidth).map(line => truncateToWidth(line, innerWidth, '…'));
    const row = (text: string, prefix = '') =>
      `${border('│')}${prefix}${text}${' '.repeat(boxWidth - 2 - visibleWidth(prefix + text))}${border('│')}`;

    if (innerWidth > 0) {
      items.forEach((item, index) => {
        if (index > 0) lines.push(row(''));
        const prefix = inset + border(gutter);
        const sender = `@${dye.strip(item.from)}${kind === 'remote_prompt' ? ' [awaiting]' : ''}`;
        for (const line of wrap(sender)) lines.push(row(border(this.theme.bold(line)), prefix));
        const content = this.options.expanded
          ? dye.strip(item.content).replace(/\t/g, '    ')
          : normalizePreview(sliceCollapsedSource(item.content, COLLAPSED_PREVIEW_LINES));
        const wrapped = wrap(content);
        const preview = this.options.expanded ? wrapped : boundPreview(wrapped, COLLAPSED_PREVIEW_LINES);
        for (const line of preview) lines.push(row(this.theme.fg('customMessageText', line), prefix));
      });
    }

    lines.push(border(`╰${'─'.repeat(boxWidth - 2)}╯`));
    const margin = ' '.repeat(padding);
    return lines.map(line => this.theme.bg('customMessageBg', `${margin}${line}${margin}`));
  }
}

export function renderP2pCouncilMessage(
  message: { content: string | Array<{ type: string; text?: string }>; details?: unknown },
  options: { expanded: boolean; outputPad: number },
  theme: Theme,
): Component {
  if (isInboundDetails(message.details)) return new P2pInboundBox(message.details, options, theme);

  const textualContent =
    typeof message.content === 'string'
      ? message.content
      : message.content
          .filter(part => part.type === 'text')
          .map(part => part.text ?? '')
          .join('\n');
  return new Text(dye.strip(textualContent), options.outputPad, 0);
}
