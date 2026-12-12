import { copyToClipboard, type Theme } from '@earendil-works/pi-coding-agent';
import { visibleWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import {
  BlockListLayer,
  BlockNavigator,
  type CopyCallback,
  fitLine,
  type Hint,
  layoutPreviewBlocks,
  type ModalTab,
  type ModalTabContext,
  type NavigationAction,
  SearchablePreview,
} from '../../../libs/modal';
import type { ChildSessionSnapshot } from '../child-sessions/child-session-projection.ts';
import { buildSpendLineSegments } from '../child-sessions/child-session-summary.ts';
import type { TranscriptBlock } from '../child-sessions/transcript-blocks.ts';
import { UNKNOWN_VALUE } from '../constants.ts';
import { formatError, formatSkillsLine, renderContextMeter, renderThinkingMeter, sanitizeSingleLine, sanitizeTerminalText } from '../ui/index.ts';

const safe = sanitizeTerminalText;
const field = sanitizeSingleLine;
const expandTabs = (line: string) => {
  let column = 0;
  return line
    .split('\t')
    .map((part, index) => {
      const padding = index === 0 ? '' : ' '.repeat(8 - (column % 8));
      column += padding.length + visibleWidth(part);
      return padding + part;
    })
    .join('');
};

export function formatChildTimestamp(timestamp: string | null | undefined): string {
  if (timestamp == null) return '';
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getDate())}-${pad(date.getMonth() + 1)}-${String(date.getFullYear()).padStart(4, '0')} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** Wraps already-styled content in dim brackets. */
function breadcrumb(theme: Theme, content: string): string {
  return `${theme.fg('dim', '[')}${content}${theme.fg('dim', ']')}`;
}

function entryHeader(theme: Theme, timestamp: string | null | undefined, crumbs: string[], error?: string, meta?: string): string {
  const formatted = formatChildTimestamp(timestamp);
  const cells = formatted ? [breadcrumb(theme, theme.fg('syntaxString', formatted))] : [];
  cells.push(
    ...crumbs.map((crumb, index) =>
      breadcrumb(theme, index === 0 ? theme.fg('mdHeading', theme.bold(field(crumb))) : theme.fg('toolTitle', field(crumb))),
    ),
  );
  if (error) cells.push(breadcrumb(theme, theme.fg('error', field(error))));
  if (meta) cells.push(theme.fg('dim', field(meta)));
  return cells.join(' ');
}

export type ChildSessionsSource = readonly ChildSessionSnapshot[] | (() => readonly ChildSessionSnapshot[]);

const INDENT = '      ';

export class ChildSessionsTab implements ModalTab {
  public readonly label = 'Child Sessions';
  private readonly navigator = new BlockNavigator();
  private context?: ModalTabContext;
  private loaded?: readonly ChildSessionSnapshot[];
  private readonly rowCache = new Map<number, string[]>();
  private layout?: ReturnType<typeof layoutPreviewBlocks>;

  /** `sessions` may be a loader; it runs once, on first activation (or first use). */
  public constructor(
    private readonly theme: Theme,
    private readonly source: ChildSessionsSource,
    private readonly copy: CopyCallback = copyToClipboard,
    private readonly requestRender?: () => void,
  ) {}

  private get sessions(): readonly ChildSessionSnapshot[] {
    if (this.loaded) return this.loaded;
    const source = this.source;
    try {
      this.loaded = typeof source === 'function' ? source() : source;
    } catch {
      this.loaded = [];
    }
    return this.loaded;
  }

  public attach(context: ModalTabContext): void {
    this.context = context;
  }
  /** Host theme switches keep the theme object, so drop styled rows. */
  public invalidate(): void {
    this.rowCache.clear();
  }
  public onActivate(): void {
    void this.sessions;
  }
  public handleInput(_data: string): void {}
  public hints(): Hint[] {
    return this.sessions.length === 0 ? [] : [['Enter', 'Transcript']];
  }

  private rowHeight(session: ChildSessionSnapshot): number {
    return session.grantedSkills?.length ? 6 : 5;
  }

  private buildRow(session: ChildSessionSnapshot): string[] {
    const theme = this.theme;
    const summary = session.status === 'available' ? session.summary : undefined;
    const spend = summary
      ? buildSpendLineSegments(summary)
          .map(segment => theme.fg(segment.tone, segment.text))
          .join(' ')
      : '';
    const lines = [
      entryHeader(theme, session.lastUsed, [session.agent], session.status === 'unavailable' ? 'unavailable' : undefined),
      `${INDENT}${theme.fg('muted', field(session.childSessionId))}`,
    ];
    const skills = formatSkillsLine(session.grantedSkills, theme);
    if (skills) lines.push(`${INDENT}${skills}`);
    const known = (value: string | undefined) => (value && value !== '—' ? value : undefined);
    const provider = known(summary?.provider);
    const model = known(summary?.model);
    const name = provider || model ? `${provider ?? UNKNOWN_VALUE}/${model ?? UNKNOWN_VALUE}` : `${UNKNOWN_VALUE}/${UNKNOWN_VALUE}`;
    lines.push(
      `${INDENT}${renderThinkingMeter({ model: name, level: known(summary?.thinkingLevel) ?? UNKNOWN_VALUE }, theme)}`,
      `${INDENT}${renderContextMeter(summary ? { percent: summary.contextPercent, window: summary.contextWindow } : undefined, theme)}`,
      `${INDENT}${spend || theme.fg('dim', '?')}`,
    );
    return lines;
  }

  private row(index: number): string[] {
    let row = this.rowCache.get(index);
    if (!row) {
      row = this.buildRow(this.sessions[index] as ChildSessionSnapshot);
      this.rowCache.set(index, row);
    }
    return row;
  }

  public render(width: number, height: number | undefined): string[] {
    const sessions = this.sessions;
    if (sessions.length === 0) return [fitLine(this.theme.fg('muted', '  No child sessions on this branch.'), width)];

    this.layout ??= layoutPreviewBlocks(sessions.map(session => this.rowHeight(session)));
    const layout = this.layout;
    const showScroll = height !== undefined && height > 1 && layout.lines.length > height;
    const visible = Math.max(1, (height ?? layout.lines.length) - (showScroll ? 1 : 0));
    this.navigator.setExtent(layout, visible);

    const lines = layout.lines.slice(this.navigator.offset, this.navigator.offset + visible).map(ref => {
      if (!ref) return fitLine('', width);
      const gutter = ref.lineIndex === 0 ? (ref.blockIndex === this.navigator.selected ? this.theme.fg('accent', '→ ') : '  ') : '';
      return fitLine(gutter + (this.row(ref.blockIndex)[ref.lineIndex] ?? ''), width);
    });
    if (showScroll)
      lines.push(
        fitLine(this.theme.fg('dim', `  (${Math.min(layout.lines.length, this.navigator.offset + visible)}/${layout.lines.length})`), width),
      );
    return lines;
  }

  public handleNavigation(action: NavigationAction): void {
    switch (action) {
      case 'step-back':
        this.navigator.stepBack();
        break;
      case 'step-forward':
        this.navigator.stepForward();
        break;
      case 'page-back':
        this.navigator.page(-1);
        break;
      case 'page-forward':
        this.navigator.page(1);
        break;
      case 'first':
        this.navigator.moveToFirst();
        break;
      case 'last':
        this.navigator.moveToLast();
        break;
      case 'confirm': {
        const session = this.sessions[this.navigator.selected];
        if (session) this.openTranscript(session);
        break;
      }
    }
  }

  private openTranscript(session: ChildSessionSnapshot): void {
    let transcript: TranscriptBlock[] = [];
    if (session.status === 'available') {
      try {
        transcript = session.getTranscriptBlocks();
      } catch (error) {
        session = { ...session, status: 'unavailable', reason: formatError(error) };
      }
    }
    const blocks: TranscriptBlock[] =
      session.status === 'available'
        ? transcript
        : [
            {
              id: session.childSessionId,
              kind: 'text',
              timestamp: session.lastUsed ?? '',
              title: 'Unavailable',
              body: session.reason,
              isError: true,
            },
          ];
    const header = (block: TranscriptBlock) =>
      entryHeader(this.theme, block.timestamp, [block.kind, block.title], block.isError ? 'error' : undefined, block.meta);
    const body = (block: TranscriptBlock, width: number) =>
      safe(block.body)
        .split('\n')
        .flatMap(line => {
          const wrapped = wrapTextWithAnsi(expandTabs(line), Math.max(10, width - 5));
          return (wrapped.length === 0 ? [''] : wrapped).map(part => (part === '' ? '' : `    ${part}`));
        });
    this.context?.pushLayer(
      new BlockListLayer(this.theme, {
        title: `Transcript: ${field(session.childSessionId)}`,
        blocks,
        header,
        body,
        copy: this.copy,
        copyText: block => block.body,
        requestRender: this.requestRender,
        onOpen: block =>
          this.context?.pushLayer(
            new SearchablePreview(this.theme, {
              title: `  ${header(block)}`,
              body: width => body(block, width - 2).map(line => (line === '' ? '' : `  ${line}`)),
              copy: this.copy,
              copyText: () => block.body,
              requestRender: this.requestRender,
            }),
          ),
      }),
    );
  }
}
