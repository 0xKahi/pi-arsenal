import { dye } from '@0xkahi/cli-dye';
import type { ThemeColor } from '@earendil-works/pi-coding-agent';
import { type Component, truncateToWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { formatElapsed } from '../../../../libs/format/elapsed.ts';
import { SPINNER_FRAMES, SPINNER_INTERVAL_MS, STATUS_SYMBOLS, spinnerFrame, treeConnector, treeContinuation } from '../../../../libs/tui-glyphs.ts';
import type { ChildInteraction, SpawnToolDetails } from '../../results/child-interaction.ts';
import {
  contextPercent,
  formatSkillList,
  formatSkillsLine,
  renderContextMeter,
  renderThinkingMeter,
  sanitizeSingleLine,
  sanitizeTerminalText,
} from '../../ui/index.ts';
import type { SpawnInput, SpawnTask } from './spawn.schema.ts';
import type { TaskPhase, TaskProgress, ToolTrailEntry } from './spawn-progress.ts';

/** Collapsed rows are capped so a large batch cannot eat the editor. */
export const MAX_VISIBLE_TASK_ROWS = 10;
export const MAX_SHARED_CONTEXT_LINES = 10;

/** Minimal structural theme, so the component is renderable in tests without a full Theme. */
export interface SpawnTheme {
  fg: (color: ThemeColor, text: string) => string;
  bold: (text: string) => string;
}

/**
 * Everything one repaint needs: the per-task rows plus the batch-scoped values that are
 * properties of the call rather than of any single task.
 */
export interface SpawnResultUpdateOptions {
  rows: SpawnTaskRow[];
  expanded: boolean;
  boundaryNonce?: string;
  sharedContext?: string;
  /**
   * True only while the host is rendering a partial (still executing) result. Persisted,
   * replayed, or exported results pass false and never run a timer. Defaults to true.
   */
  live?: boolean;
}

/** One task as the view needs it, merged from live progress, settled interactions, and call args. */
export interface SpawnTaskRow {
  index: number;
  label: string;
  agent: string;
  action: 'create' | 'continue';
  phase: TaskPhase;
  elapsedMs?: number;
  model?: string;
  thinkingLevel?: string;
  /** Live occupancy for unsettled rows; settled rows read their interaction's telemetry. */
  contextTokens?: number | null;
  contextWindow?: number;
  grantedSkills?: readonly string[];
  droppedSkills?: readonly string[];
  toolUses: number;
  currentTool?: string;
  currentToolInput?: string;
  toolRunning: boolean;
  lastToolError?: boolean;
  trail: ToolTrailEntry[];
  error?: string;
  prompt?: string;
  interaction?: ChildInteraction;
}

const UNSETTLED: ReadonlySet<TaskPhase> = new Set<TaskPhase>(['queued', 'waiting', 'running']);

/** A row's static content equals another's; elapsed time is excluded for unsettled rows (it ticks). */
function sameRow(a: SpawnTaskRow, b: SpawnTaskRow): boolean {
  return (
    a.index === b.index &&
    a.label === b.label &&
    a.agent === b.agent &&
    a.action === b.action &&
    a.phase === b.phase &&
    (UNSETTLED.has(a.phase) || a.elapsedMs === b.elapsedMs) &&
    a.model === b.model &&
    a.thinkingLevel === b.thinkingLevel &&
    a.contextTokens === b.contextTokens &&
    a.contextWindow === b.contextWindow &&
    sameList(a.grantedSkills, b.grantedSkills) &&
    sameList(a.droppedSkills, b.droppedSkills) &&
    a.toolUses === b.toolUses &&
    a.currentTool === b.currentTool &&
    a.currentToolInput === b.currentToolInput &&
    a.toolRunning === b.toolRunning &&
    a.lastToolError === b.lastToolError &&
    a.trail === b.trail &&
    a.error === b.error &&
    a.prompt === b.prompt &&
    a.interaction === b.interaction
  );
}

function sameList(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

/** Cached, width-bound layout of one row; only the elapsed text and spinner glyph are recomputed per tick. */
interface RowCache {
  row: SpawnTaskRow;
  isLast: boolean;
  width: number;
  expanded: boolean;
  headerPrefix: string;
  lead: string[];
  activityBefore: string;
  activityAfter: string;
  activityColor: ThemeColor;
  /** Set when the activity symbol is static; otherwise the spinner frame is spliced in per tick. */
  staticSymbol?: string;
  tail: string[];
  /** Lines in `tail` whose spinner glyph tracks the tick, with the glyph's string index (never searched at tick time). */
  spinnerLines: Array<{ offset: number; index: number }>;
  /** Memoized header line for the last elapsed text; settled rows never recompute it. */
  headerElapsed?: string;
  headerLine?: string;
  /** Memoized activity line when its symbol is static. */
  activityLine?: string;
  /** Memoized spinning activity line (pre-truncated once) and the glyph's index; -1 when the glyph was truncated away. */
  spin?: { line: string; index: number };
}

/** Notified when a component starts or stops owning a live timer, so a host can dispose it at session boundaries. */
export interface SpawnTimerLifecycle {
  started: (component: SpawnResultComponent) => void;
  stopped: (component: SpawnResultComponent) => void;
}

const SPINNER_PLACEHOLDER = SPINNER_FRAMES[0];

/**
 * Stateful spawn tool row, reused across renders through `context.lastComponent`.
 *
 * It drives its own repaint interval rather than rendering only on child events, because a
 * child sitting inside one long tool call emits nothing: an event-driven view would freeze
 * its timer and spinner exactly when the user most wants motion.
 *
 * Layout is cached per row by content, width, expansion, and theme. A tick recomputes only the
 * elapsed text and spinner glyph. The host calls `invalidate()` on theme changes and on every
 * `context.invalidate()` (including ours); caches are cleared for host calls but not for the
 * component's own timer-driven render requests.
 *
 * Everything here is presentation only. Nothing rendered reaches model context.
 */
export class SpawnResultComponent implements Component {
  private rows: SpawnTaskRow[] = [];
  private expanded = false;
  private tick = 0;
  private boundaryNonce?: string;
  private sharedContext?: string;
  private timer: ReturnType<typeof setInterval> | undefined;
  private sampledAt: number;
  private selfRender = false;
  private disposed = false;
  private output?: { width: number; lines: string[] };
  private dataVersion = 0;
  private rowCaches: Array<RowCache | undefined> = [];
  private chromeCache?: { key: string; width: number; title?: string; footer: string };
  private sharedCache?: { text: string | undefined; width: number; lines: string[] };
  private expandedCache?: { version: number; width: number; lines: string[] };

  public constructor(
    private theme: SpawnTheme,
    private readonly requestRender: () => void,
    private readonly clock: () => number = Date.now,
    private readonly lifecycle?: SpawnTimerLifecycle,
  ) {
    this.sampledAt = clock();
  }

  /** Swap the theme (host passes the current one on every render); cached output is dropped. */
  public setTheme(theme: SpawnTheme): void {
    if (theme === this.theme) return;
    this.theme = theme;
    this.clearCaches();
  }

  public setExpanded(expanded: boolean): void {
    if (this.expanded === expanded) return;
    this.expanded = expanded;
    this.output = undefined;
  }

  public update(options: SpawnResultUpdateOptions): void {
    this.output = undefined;
    this.boundaryNonce = options.boundaryNonce;
    this.sharedContext = options.sharedContext;
    this.expanded = options.expanded;
    const previous = this.rows;
    let changed = previous.length !== options.rows.length;
    // Decide cache validity once per update (never per tick). A surviving cache adopts the new
    // row so its elapsed base and `sampledAt` always come from the same update (time never rewinds).
    options.rows.forEach((row, index) => {
      const cache = this.rowCaches[index];
      if (cache && sameRow(cache.row, row)) {
        cache.row = row;
      } else {
        this.rowCaches[index] = undefined;
      }
      if (!changed && !sameRow(previous[index] as SpawnTaskRow, row)) changed = true;
    });
    this.rowCaches.length = options.rows.length;
    if (changed) this.dataVersion += 1;
    this.rows = options.rows;
    this.sampledAt = this.clock();
    const started = (options.live ?? true) && !this.disposed && options.rows.some(row => row.phase === 'waiting' || row.phase === 'running');
    if (started) this.startTimer();
    else this.stopTimer();
  }

  public render(width: number): string[] {
    const safeWidth = Math.max(1, width);
    try {
      // Parents reuse an unchanged array by identity, so settled output keeps one array until it changes.
      if (this.output && this.output.width === safeWidth) return this.output.lines;
      const lines = this.renderRows(safeWidth);
      this.output = this.timer ? undefined : { width: safeWidth, lines };
      return lines;
    } catch {
      // A render failure must degrade to plain text, never take down the parent TUI.
      return this.rows.map(row => truncateToWidth(sanitizeSingleLine(`${row.index + 1}. ${row.agent} · ${row.phase}`), safeWidth, ''));
    }
  }

  /** Host invalidation (theme/resize): drop width and theme dependent caches, keep data. */
  public invalidate(): void {
    if (this.selfRender) return;
    this.clearCaches();
  }

  /**
   * Idempotent and final: the component is discarded, so no later `update()` or stale host
   * callback may start a timer again. Rendering still works for replay.
   */
  public dispose(): void {
    this.disposed = true;
    this.stopTimer();
  }

  private startTimer(): void {
    if (this.timer) return;
    const timer: ReturnType<typeof setInterval> = setInterval(() => {
      // A captured/stale callback from a stopped or replaced timer must be inert.
      if (this.timer !== timer || this.disposed) return;
      this.tick += 1;
      this.selfRender = true;
      try {
        this.requestRender();
      } finally {
        this.selfRender = false;
      }
    }, SPINNER_INTERVAL_MS);
    timer.unref?.();
    this.timer = timer;
    this.lifecycle?.started(this);
  }

  private clearCaches(): void {
    this.output = undefined;
    this.rowCaches = [];
    this.chromeCache = undefined;
    this.sharedCache = undefined;
    this.expandedCache = undefined;
  }

  private renderRows(safeWidth: number): string[] {
    const lines: string[] = [];
    const chrome = this.cachedChrome(safeWidth);
    if (chrome.title) lines.push(chrome.title);
    if (this.expanded) lines.push(...this.cachedSharedContext(safeWidth));
    const visibleCount = this.expanded ? this.rows.length : Math.min(this.rows.length, MAX_VISIBLE_TASK_ROWS);
    const frame = spinnerFrame(this.tick);
    for (let position = 0; position < visibleCount; position += 1) {
      const row = this.rows[position] as SpawnTaskRow;
      const isLast = position === this.rows.length - 1;
      this.pushRow(lines, this.cachedRow(position, row, isLast, safeWidth), frame, safeWidth);
    }
    const hidden = this.rows.length - visibleCount;
    if (hidden > 0) {
      lines.push(truncateToWidth(this.theme.fg('dim', `${treeConnector(true)}… ${hidden} more task${hidden === 1 ? '' : 's'}`), safeWidth, ''));
    }
    if (chrome.footer) lines.push(chrome.footer);
    if (this.expanded) lines.push(...this.cachedExpanded(safeWidth));
    return lines;
  }

  private cachedChrome(safeWidth: number): { title?: string; footer: string } {
    const key = `${this.dataVersion}:${this.boundaryNonce ?? ''}`;
    const cached = this.chromeCache;
    if (cached && cached.width === safeWidth && cached.key === key) return cached;
    const title = this.boundaryNonce
      ? truncateToWidth(
          `${this.theme.fg('toolTitle', this.theme.bold('spawn'))} ${this.theme.fg('muted', sanitizeSingleLine(this.boundaryNonce))} ${this.theme.fg('syntaxNumber', `(${this.rows.length})`)}`,
          safeWidth,
          '',
        )
      : undefined;
    this.chromeCache = { key, width: safeWidth, title, footer: this.renderFooter(safeWidth) };
    return this.chromeCache;
  }

  private pushRow(lines: string[], cache: RowCache, frame: string, safeWidth: number): void {
    const elapsed = this.elapsedText(cache.row);
    if (cache.headerElapsed !== elapsed || cache.headerLine === undefined) {
      cache.headerElapsed = elapsed;
      cache.headerLine = truncateToWidth(cache.headerPrefix + this.theme.fg('dim', elapsed), safeWidth, '');
    }
    lines.push(cache.headerLine);
    for (const line of cache.lead) lines.push(line);
    if (cache.staticSymbol !== undefined) {
      cache.activityLine ??= truncateToWidth(cache.activityBefore + cache.staticSymbol + cache.activityAfter, safeWidth, '');
      lines.push(cache.activityLine);
    } else {
      cache.spin ??= this.buildSpinLine(cache, safeWidth);
      const { line, index } = cache.spin;
      lines.push(index < 0 || frame === SPINNER_PLACEHOLDER ? line : line.slice(0, index) + frame + line.slice(index + SPINNER_PLACEHOLDER.length));
    }
    const base = lines.length;
    for (const line of cache.tail) lines.push(line);
    if (frame === SPINNER_PLACEHOLDER) return;
    for (const { offset, index } of cache.spinnerLines) {
      const line = lines[base + offset] as string;
      lines[base + offset] = line.slice(0, index) + frame + line.slice(index + SPINNER_PLACEHOLDER.length);
    }
  }

  /** Truncates the spinning activity line once with the placeholder glyph and records where ticks splice. */
  private buildSpinLine(cache: RowCache, safeWidth: number): { line: string; index: number } {
    const styled = this.theme.fg(cache.activityColor, SPINNER_PLACEHOLDER);
    const line = truncateToWidth(cache.activityBefore + styled + cache.activityAfter, safeWidth, '');
    const index = line.startsWith(cache.activityBefore + styled) ? cache.activityBefore.length + styled.indexOf(SPINNER_PLACEHOLDER) : -1;
    return { line, index };
  }

  private elapsedText(row: SpawnTaskRow): string {
    if (row.phase === 'queued' || row.elapsedMs === undefined) return '—';
    return formatElapsed(UNSETTLED.has(row.phase) && this.timer ? row.elapsedMs + Math.max(0, this.clock() - this.sampledAt) : row.elapsedMs);
  }

  private cachedRow(position: number, row: SpawnTaskRow, isLast: boolean, width: number): RowCache {
    const cached = this.rowCaches[position];
    if (cached && cached.isLast === isLast && cached.width === width && cached.expanded === this.expanded) return cached;
    const built = this.buildRowCache(row, isLast, width);
    this.rowCaches[position] = built;
    return built;
  }

  private buildRowCache(row: SpawnTaskRow, isLast: boolean, safeWidth: number): RowCache {
    const connector = this.theme.fg('dim', treeConnector(isLast));
    const number = this.theme.fg('syntaxOperator', `[${row.index + 1}]`);
    const origin = row.action === 'create' ? 'new' : 'resume';
    const separator = this.theme.fg('dim', ' · ');
    const headerPrefix =
      connector +
      this.theme.fg('text', this.theme.bold(sanitizeSingleLine(row.agent))) +
      ' ' +
      number +
      separator +
      this.theme.fg('muted', origin) +
      separator;

    const indent = treeContinuation(isLast);
    const styledIndent = this.theme.fg('dim', indent);
    const lead: string[] = [];
    if (row.model) {
      const meter = renderThinkingMeter({ ...splitModel(row.model), level: row.thinkingLevel }, this.theme);
      lead.push(truncateToWidth(styledIndent + meter, safeWidth, ''));
    }
    if (row.phase !== 'queued') {
      const settled = row.interaction?.telemetry;
      const tokens = row.interaction ? settled?.contextTokens : row.contextTokens;
      const window = row.interaction ? settled?.contextWindow : row.contextWindow;
      lead.push(truncateToWidth(styledIndent + renderContextMeter({ percent: contextPercent(tokens, window), window }, this.theme), safeWidth, ''));
    }
    const skills = formatSkillsLine(row.grantedSkills, this.theme);
    if (skills) lead.push(truncateToWidth(styledIndent + skills, safeWidth, ''));

    const color = activityColor(row);
    const spinning = isSpinning(row);
    const activityBefore = styledIndent + this.theme.fg('muted', `${row.toolUses} tool${row.toolUses === 1 ? '' : 's'}`) + separator;
    const activityAfter = ` ${this.theme.fg(color, sanitizeSingleLine(describeActivity(row)))}`;

    const tail: string[] = [];
    const spinnerLines: Array<{ offset: number; index: number }> = [];
    if (this.expanded) {
      const add = (text: string, dynamic = false) => {
        let first = true;
        for (const line of wrapTextWithAnsi(sanitizeTerminalText(text), Math.max(1, safeWidth - indent.length))) {
          const rendered = truncateToWidth(this.theme.fg('dim', indent + line), safeWidth, '');
          // Only the glyph we put at the start of the entry is substituted, located once here;
          // a truncated-away glyph is never matched against child text further along.
          if (dynamic && first && dye.strip(rendered).startsWith(`${indent}- ${SPINNER_PLACEHOLDER}`)) {
            spinnerLines.push({ offset: tail.length, index: rendered.indexOf(SPINNER_PLACEHOLDER) });
          }
          first = false;
          tail.push(rendered);
        }
      };
      if (row.droppedSkills?.length) add(`dropped skills: ${formatSkillList(row.droppedSkills)}`);
      add(' tool logs:');
      if (row.toolUses > row.trail.length) add(`… ${row.toolUses - row.trail.length} earlier calls omitted`);
      for (const entry of row.trail) {
        const pending = entry.isError === undefined && UNSETTLED.has(row.phase);
        const symbol = pending
          ? SPINNER_PLACEHOLDER
          : entry.isError === undefined
            ? STATUS_SYMBOLS.pending
            : entry.isError
              ? STATUS_SYMBOLS.failure
              : STATUS_SYMBOLS.success;
        add(`- ${symbol} ${sanitizeSingleLine(entry.tool)}${entry.input ? ` ${sanitizeSingleLine(entry.input)}` : ''}`, pending);
      }
      add('');
      add('󰻞 prompt:');
      add(row.prompt ?? '');
    }

    return {
      row,
      isLast,
      width: safeWidth,
      expanded: this.expanded,
      headerPrefix,
      lead,
      activityBefore,
      activityAfter,
      activityColor: color,
      staticSymbol: spinning ? undefined : this.theme.fg(color, this.activitySymbol(row)),
      tail,
      spinnerLines,
    };
  }

  private cachedSharedContext(safeWidth: number): string[] {
    const cached = this.sharedCache;
    if (cached && cached.width === safeWidth && cached.text === this.sharedContext) return cached.lines;
    const lines = this.renderSharedContext(safeWidth);
    this.sharedCache = { text: this.sharedContext, width: safeWidth, lines };
    return lines;
  }

  private renderSharedContext(safeWidth: number): string[] {
    const indent = treeContinuation(false);
    const lines = [truncateToWidth(this.theme.fg('dim', `${indent}󰦪 shared context:`), safeWidth, '')];
    const body = this.sharedContext?.trim() ? sanitizeTerminalText(this.sharedContext) : 'none';
    const wrapped = wrapTextWithAnsi(body, Math.max(1, safeWidth - indent.length));
    const visible = wrapped.slice(0, MAX_SHARED_CONTEXT_LINES);
    lines.push(...visible.map(line => truncateToWidth(this.theme.fg('dim', indent + line), safeWidth, '')));
    if (wrapped.length > MAX_SHARED_CONTEXT_LINES) {
      const remaining = wrapped.length - MAX_SHARED_CONTEXT_LINES;
      lines.push(truncateToWidth(this.theme.fg('dim', `${indent}… ${remaining} more line${remaining === 1 ? '' : 's'}`), safeWidth, ''));
    }
    lines.push(this.theme.fg('dim', indent));
    return lines;
  }

  private renderFooter(safeWidth: number): string {
    const counts = { replied: 0, failed: 0 };
    for (const row of this.rows) {
      if (row.phase === 'replied') counts.replied += 1;
      else if (row.phase === 'failed') counts.failed += 1;
    }
    const parts: string[] = [];
    if (counts.replied > 0) parts.push(`${counts.replied} ${counts.replied === 1 ? 'reply' : 'replies'}`);
    if (counts.failed > 0) parts.push(`${counts.failed} failed`);
    if (parts.length === 0) return '';
    return truncateToWidth(this.theme.fg('muted', ` ${parts.join(' · ')}`), safeWidth, '');
  }

  private cachedExpanded(safeWidth: number): string[] {
    const cached = this.expandedCache;
    if (cached && cached.width === safeWidth && cached.version === this.dataVersion) return cached.lines;
    const lines = this.renderExpanded(safeWidth);
    this.expandedCache = { version: this.dataVersion, width: safeWidth, lines };
    return lines;
  }

  /**
   * The expanded view holds everything 13.2 removed from model context: prompt, activity
   * trail, child session ID, checkpoints, telemetry, and the response itself.
   */
  private renderExpanded(safeWidth: number): string[] {
    const lines: string[] = [];
    for (const row of this.rows) {
      const interaction = row.interaction;
      if (UNSETTLED.has(row.phase)) continue;
      lines.push('');
      const symbolColor: ThemeColor = row.phase === 'failed' ? 'error' : row.phase === 'replied' ? 'success' : 'accent';
      const symbol = row.phase === 'failed' ? STATUS_SYMBOLS.failure : row.phase === 'replied' ? STATUS_SYMBOLS.success : STATUS_SYMBOLS.pending;
      lines.push(
        truncateToWidth(
          `${this.theme.fg(symbolColor, symbol)} ${this.theme.fg('text', sanitizeSingleLine(row.agent))} ${this.theme.fg('syntaxOperator', `[${row.index + 1}]`)}`,
          safeWidth,
          '',
        ),
      );
      lines.push(truncateToWidth('  ---', safeWidth, ''));
      const child = interaction?.childSessionId || (row.action === 'continue' ? 'unreachable' : 'none');
      lines.push(...this.wrapField(safeWidth, 'childSessionId', child, 'muted'));
      if (interaction) {
        lines.push(...this.wrapField(safeWidth, 'status', interaction.status, 'muted'));
        lines.push(...this.wrapField(safeWidth, 'interactionId', interaction.interactionId, 'muted'));
        lines.push(
          ...this.wrapField(
            safeWidth,
            'checkpoints',
            `${interaction.checkpointBefore ?? 'none'} → ${interaction.checkpointAfter ?? 'none'}`,
            'muted',
          ),
        );
        const telemetry = interaction.telemetry;
        lines.push(
          ...this.wrapField(
            safeWidth,
            'telemetry',
            `${telemetry.model ?? 'unknown'} · ${telemetry.durationMs}ms · ${telemetry.tokensInput}in/${telemetry.tokensOutput}out · $${telemetry.cost.toFixed(4)}`,
            'muted',
          ),
        );
        if (interaction.truncation) {
          lines.push(
            ...this.wrapField(
              safeWidth,
              'truncated',
              `cut from ${interaction.truncation.totalLines} lines / ${interaction.truncation.totalBytes} bytes`,
              'muted',
            ),
          );
        }
      }
      lines.push(truncateToWidth('  ---', safeWidth, ''));
      const body = row.error ?? interaction?.error ?? interaction?.body ?? '';
      if (body) lines.push(...this.wrapBody(safeWidth, body, row.phase === 'failed' ? 'error' : 'toolOutput'));
    }
    return lines;
  }

  private wrapField(safeWidth: number, label: string, value: string, color: ThemeColor): string[] {
    const prefix = `  ${label}: `;
    const bodyWidth = Math.max(1, safeWidth - prefix.length);
    const wrapped = wrapTextWithAnsi(this.theme.fg(color, sanitizeTerminalText(value)), bodyWidth);
    return wrapped.map((line, index) =>
      truncateToWidth((index === 0 ? this.theme.fg('dim', prefix) : ' '.repeat(prefix.length)) + line, safeWidth, ''),
    );
  }

  private wrapBody(safeWidth: number, body: string, color: ThemeColor): string[] {
    const bodyWidth = Math.max(1, safeWidth - 4);
    return wrapTextWithAnsi(this.theme.fg(color, sanitizeTerminalText(body)), bodyWidth).map(line => truncateToWidth(`    ${line}`, safeWidth, ''));
  }

  private activitySymbol(row: SpawnTaskRow): string {
    if (row.phase === 'queued') return STATUS_SYMBOLS.pending;
    if (row.phase === 'replied') return STATUS_SYMBOLS.replied;
    if (row.phase === 'failed') return STATUS_SYMBOLS.failure;
    if (row.phase === 'running' && row.currentTool && !row.toolRunning) return row.lastToolError ? STATUS_SYMBOLS.failure : STATUS_SYMBOLS.success;
    return spinnerFrame(this.tick);
  }

  private stopTimer(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = undefined;
    this.output = undefined;
    this.lifecycle?.stopped(this);
  }
}

/** Splits `provider/model-id` at the first slash; ids without a provider keep the whole string. */
function splitModel(model: string): { provider?: string; model: string } {
  const slash = model.indexOf('/');
  return slash > 0 ? { provider: model.slice(0, slash), model: model.slice(slash + 1) } : { model };
}

function isSpinning(row: SpawnTaskRow): boolean {
  return row.phase === 'waiting' || (row.phase === 'running' && !(row.currentTool && !row.toolRunning));
}

function activityColor(row: SpawnTaskRow): ThemeColor {
  if (row.phase === 'failed') return 'error';
  if (row.phase === 'replied') return 'success';
  if (row.phase === 'queued') return 'dim';
  if (row.currentTool && !row.toolRunning) return row.lastToolError ? 'error' : 'success';
  return 'accent';
}

function describeActivity(row: SpawnTaskRow): string {
  switch (row.phase) {
    case 'queued':
      return 'queued';
    case 'waiting':
      return 'waiting';
    case 'replied':
      return 'replied';
    case 'failed':
      return 'failed';
    default:
      return row.currentTool ? `${row.currentTool}${row.currentToolInput ? ` ${row.currentToolInput}` : ''}` : 'waiting';
  }
}

/**
 * Builds view rows from whatever exists yet.
 *
 * Called before any child event arrives, so a batch's tree appears at dispatch with every
 * task's agent, 1-based number, and new/resume origin already correct.
 */
export function buildSpawnRows(options: {
  args: Partial<SpawnInput> | undefined;
  details: SpawnToolDetails | undefined;
  /** Needed to filter raw grants when the persisted interaction has no display set. */
  definitionSkills?: (agent: string) => readonly string[] | undefined;
  now?: number;
}): SpawnTaskRow[] {
  const now = options.now ?? Date.now();
  const tasks: SpawnTask[] = Array.isArray(options.args?.tasks) ? (options.args?.tasks as SpawnTask[]) : [];
  const progress = options.details?.progress ?? [];
  const interactions = options.details?.interactions ?? [];
  const length = Math.max(tasks.length, progress.length, interactions.length);

  return Array.from({ length }, (_, index) => {
    const task = tasks[index];
    const live = progress[index];
    const interaction = interactions[index];
    const agent = live?.agent ?? interaction?.agent ?? (task?.action === 'create' ? task.agent : 'child');
    const grantedSkills = live?.grantedSkills ?? displayGrants(interaction, options.definitionSkills);
    return {
      index,
      label: live?.label ?? (task ? describeFallbackLabel(task, index) : `task ${index + 1}`),
      agent,
      // Never inferred from `checkpointBefore`: a new child already has its identity marker entry,
      // so real `create` interactions persist a non-null checkpoint too. Without live progress or
      // call args the origin is unknown, and 'create' is the default.
      action: live?.action ?? task?.action ?? 'create',
      phase: live?.phase ?? phaseFromInteraction(interaction),
      elapsedMs: elapsed(live, interaction, now),
      model: live?.model ?? interaction?.telemetry?.model,
      thinkingLevel: live?.thinkingLevel ?? interaction?.telemetry?.thinkingLevel,
      contextTokens: live?.contextTokens,
      contextWindow: live?.contextWindow,
      grantedSkills,
      droppedSkills: live?.droppedSkills ?? interaction?.droppedSkills,
      toolUses: live?.toolUses ?? 0,
      currentTool: live?.currentTool,
      currentToolInput: live?.currentToolInput,
      toolRunning: live?.toolRunning ?? false,
      lastToolError: live?.lastToolError,
      trail: live?.trail ?? [],
      error: live?.error ?? interaction?.error,
      prompt: task?.task,
      interaction,
    } satisfies SpawnTaskRow;
  });
}

function displayGrants(
  interaction: ChildInteraction | undefined,
  definitionSkills: ((agent: string) => readonly string[] | undefined) | undefined,
): string[] | undefined {
  if (!interaction?.grantedSkills?.length) return undefined;
  const declared = new Set(definitionSkills?.(interaction.agent));
  const display = interaction.grantedSkills.filter(name => !declared.has(name));
  return display.length ? display : undefined;
}

function describeFallbackLabel(task: SpawnTask, index: number): string {
  return task.action === 'create' ? `${task.agent} task ${index + 1}` : `continue ${task.childSessionId}`;
}

function phaseFromInteraction(interaction: ChildInteraction | undefined): TaskPhase {
  if (!interaction) return 'queued';
  return interaction.status === 'success' ? 'replied' : 'failed';
}

function elapsed(live: TaskProgress | undefined, interaction: ChildInteraction | undefined, now: number): number | undefined {
  if (live?.startedAt !== undefined) return (live.settledAt ?? now) - live.startedAt;
  return interaction?.telemetry.durationMs;
}
