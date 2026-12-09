import type { Theme } from '@earendil-works/pi-coding-agent';
import { type Component, truncateToWidth } from '@earendil-works/pi-tui';
import { formatElapsed } from '../../../libs/format/elapsed.ts';
import { SPINNER_INTERVAL_MS, STATUS_SYMBOLS, spinnerFrame, treeConnector, treeContinuation } from '../../../libs/tui-glyphs.ts';
import { P2P_CHAT_TOOL_NAME } from '../constants.ts';
import { HarnessCatalog } from '../harness-catalog.util.ts';
import { body, type ChatBatchDetails, type ChatEntry, type ChatRequest, omissionNotice } from './chat-batch-formatter.ts';
import { ToolFormatUtil } from './tool-helpers.ts';

const SENT = '';
const REPLIED = STATUS_SYMBOLS.replied;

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
      lines.push(...ToolFormatUtil.wrapToolDetail(text, prefix, safeWidth, theme, color, '…'));
    };
    push(`${theme.fg('toolTitle', theme.bold(P2P_CHAT_TOOL_NAME))} ${theme.fg('syntaxNumber', `(${total})`)}`);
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
        status.push(ToolFormatUtil.singleLine(entry.message));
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
    return `${this.theme.fg(color, icon)} ${this.theme.fg('text', ToolFormatUtil.singleLine(entry.to))} ${HarnessCatalog.badge(entry.harness)}`;
  }
}
