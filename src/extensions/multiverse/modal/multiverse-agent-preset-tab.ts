import type { Theme } from '@earendil-works/pi-coding-agent';
import type { Hint, ModalTab, NavigationAction } from '../../../libs/modal';
import { fitLine } from '../../../libs/modal';
import type { ModelConfig, ReasoningLevel } from '../../../schemas/shared-config.schema.ts';
import type { PresetSelection } from '../agents/subagent-model-resolver.ts';
import { renderThinkingMeter, sanitizeSingleLine } from '../ui/index.ts';

export interface MultiverseAgentPresetTabState {
  selection: PresetSelection;
  options: readonly {
    selection: PresetSelection;
    agents: readonly { name: string; disabled?: boolean; model: Partial<ModelConfig> }[];
    /** Parent switch requested on confirmation; preview only, never applied by the tab. */
    parentOverride?: Partial<ModelConfig>;
  }[];
  parentModel?: { provider: string; id: string };
  parentReasoning?: ReasoningLevel;
}

type PresetOption = MultiverseAgentPresetTabState['options'][number];

export class PresetsTab implements ModalTab {
  public readonly label = 'Presets';
  private readonly options: readonly PresetOption[];
  private selected: number;
  private scrollOffset = 0;
  private lastHeight = 1;
  private preserveHeadingContext = false;
  private readonly optionStarts: number[] = [];
  private readonly bodyCounts: number[] = [];
  private readonly totalRows: number;
  private readonly rowCache = new Map<number, string>();
  private cachedWidth: number | undefined;

  public constructor(
    private readonly theme: Theme,
    private readonly state: MultiverseAgentPresetTabState,
    private readonly disabled: boolean,
    private readonly onConfirm: (selection: PresetSelection) => void,
  ) {
    this.options = state.options;
    let rows = 0;
    for (const option of this.options) {
      const body = (this.parentParts(option).length > 0 ? 1 : 0) + Math.max(1, option.agents.length);
      this.optionStarts.push(rows);
      this.bodyCounts.push(body);
      rows += 1 + body;
    }
    this.totalRows = rows;
    this.selected = Math.max(
      0,
      this.options.findIndex(option => sameSelection(option.selection, state.selection)),
    );
  }

  public handleInput(_data: string): void {}

  public handleNavigation(action: NavigationAction): void {
    if (action === 'confirm') {
      const selected = this.options[this.selected];
      if (selected !== undefined && !this.disabled) this.onConfirm(selected.selection);
      return;
    }
    if (this.options.length === 1) {
      if (this.options[0] === undefined) return;
      const { bodyHeight, maxOffset } = this.singlePresetViewport(this.lastHeight, this.bodyLength(0));
      if (action === 'step-back') this.scrollOffset = Math.max(0, this.scrollOffset - 1);
      if (action === 'step-forward') this.scrollOffset = Math.min(maxOffset, this.scrollOffset + 1);
      if (action === 'page-back') this.scrollOffset = Math.max(0, this.scrollOffset - bodyHeight);
      if (action === 'page-forward') this.scrollOffset = Math.min(maxOffset, this.scrollOffset + bodyHeight);
      if (action === 'first') this.scrollOffset = 0;
      if (action === 'last') this.scrollOffset = maxOffset;
      return;
    }
    const previous = this.selected;
    switch (action) {
      case 'step-back':
        this.selected = Math.max(0, this.selected - 1);
        break;
      case 'step-forward':
        this.selected = Math.min(this.options.length - 1, this.selected + 1);
        break;
      case 'page-back':
        this.selected = Math.max(0, this.selected - Math.max(1, this.lastHeight - 1));
        break;
      case 'page-forward':
        this.selected = Math.min(this.options.length - 1, this.selected + Math.max(1, this.lastHeight - 1));
        break;
      case 'first':
        this.selected = 0;
        break;
      case 'last':
        this.selected = this.options.length - 1;
        break;
    }
    if (this.selected !== previous) {
      this.scrollOffset = 0;
      this.preserveHeadingContext = false;
    } else {
      this.preserveHeadingContext = true;
      const maxOffset = Math.max(0, this.totalLines() - Math.max(1, this.lastHeight - 1));
      if (action === 'step-back' || action === 'page-back' || action === 'first')
        this.scrollOffset = Math.max(0, action === 'page-back' ? this.scrollOffset - Math.max(1, this.lastHeight - 1) : 0);
      if (action === 'step-forward' || action === 'page-forward' || action === 'last')
        this.scrollOffset = Math.min(maxOffset, action === 'page-forward' ? this.scrollOffset + Math.max(1, this.lastHeight - 1) : maxOffset);
    }
  }

  /** Host theme/size change: drop width- and theme-dependent rows, never data. */
  public invalidate(): void {
    this.cachedWidth = undefined;
    this.rowCache.clear();
  }

  public hints(): Hint[] {
    return this.disabled ? [['Enter', 'Disabled']] : [['Enter', 'Switch']];
  }

  public render(width: number, height: number | undefined): string[] {
    const viewport = Math.max(1, height ?? this.totalLines());
    this.lastHeight = viewport;
    if (this.options.length === 1) return this.renderSinglePreset(width, viewport);
    const total = this.totalLines();
    const showOverflow = total > viewport;
    const listHeight = showOverflow ? Math.max(1, viewport - 1) : viewport;
    const selectedHeading = this.headingLineIndex(this.selected);
    if (!this.preserveHeadingContext) this.keepHeadingVisible(selectedHeading, listHeight, total);
    const visible = this.visibleLines(this.scrollOffset, listHeight, width);
    if (showOverflow) {
      visible.push(fitLine(this.theme.fg('dim', `  (${this.scrollOffset + 1}-${Math.min(total, this.scrollOffset + listHeight)}/${total})`), width));
    }
    return visible;
  }

  private renderSinglePreset(width: number, height: number): string[] {
    const option = this.options[0];
    if (option === undefined) return [];
    const bodyLength = this.bodyLength(0);
    const { bodyHeight, maxOffset, showOverflow } = this.singlePresetViewport(height, bodyLength);
    this.scrollOffset = Math.min(this.scrollOffset, maxOffset);
    const lines = [this.lineAt(0, width), ...this.visibleLines(1 + this.scrollOffset, bodyHeight, width)];
    if (showOverflow && height > 1) {
      lines.push(
        fitLine(this.theme.fg('dim', `  (${this.scrollOffset + 1}-${Math.min(bodyLength, this.scrollOffset + bodyHeight)}/${bodyLength})`), width),
      );
    }
    return lines;
  }

  private singlePresetViewport(height: number, bodyLength: number): { bodyHeight: number; maxOffset: number; showOverflow: boolean } {
    const showOverflow = bodyLength > Math.max(0, height - 1);
    const bodyHeight = Math.max(0, height - 1 - (showOverflow ? 1 : 0));
    return { bodyHeight, maxOffset: Math.max(0, bodyLength - bodyHeight), showOverflow };
  }

  private totalLines(): number {
    return this.totalRows;
  }

  /** Row count of one option body (parent line + agent lines or the empty-roster line). */
  private bodyLength(index: number): number {
    return this.bodyCounts[index] ?? 0;
  }

  private ensureWidth(width: number): void {
    if (this.cachedWidth === width) return;
    this.cachedWidth = width;
    this.rowCache.clear();
  }

  /** One fitted row by global index; only rows the viewport asks for are built. */
  private lineAt(row: number, width: number): string {
    this.ensureWidth(width);
    let optionIndex = 0;
    for (let low = 0, high = this.optionStarts.length - 1; low <= high; ) {
      const mid = (low + high) >> 1;
      if ((this.optionStarts[mid] ?? 0) <= row) {
        optionIndex = mid;
        low = mid + 1;
      } else high = mid - 1;
    }
    const option = this.options[optionIndex];
    if (option === undefined) return '';
    const bodyIndex = row - (this.optionStarts[optionIndex] ?? 0) - 1;
    if (bodyIndex < 0) return fitLine(this.renderHeading(option, optionIndex === this.selected), width);
    const cached = this.rowCache.get(row);
    if (cached !== undefined) return cached;
    const line = fitLine(this.bodyRow(option, bodyIndex), width);
    this.rowCache.set(row, line);
    return line;
  }

  private visibleLines(start: number, count: number, width: number): string[] {
    const end = Math.min(this.totalLines(), start + count);
    const lines: string[] = [];
    for (let row = Math.max(0, start); row < end; row++) lines.push(this.lineAt(row, width));
    return lines;
  }

  private bodyRow(option: PresetOption, index: number): string {
    const parent = this.parentLine(option);
    if (parent !== undefined) {
      if (index === 0) return parent;
      index -= 1;
    }
    if (option.agents.length === 0) return this.theme.fg('muted', '    No available agents.');
    const agent = option.agents[index];
    return agent === undefined ? '' : this.agentLine(option, agent);
  }

  private parentParts(option: PresetOption): string[] {
    const override = option.parentOverride;
    if (override === undefined) return [];
    const parts: string[] = [];
    if (override.provider !== undefined || override.modelId !== undefined) {
      const modelId = override.modelId ?? this.state.parentModel?.id ?? 'current model';
      const provider = override.provider ?? this.state.parentModel?.provider ?? 'current provider';
      parts.push(`model ${sanitizeSingleLine(modelId)} (${sanitizeSingleLine(provider)})`);
    }
    if (override.reasoning !== undefined) parts.push(`reasoning ${sanitizeSingleLine(override.reasoning)}`);
    return parts;
  }

  private parentLine(option: PresetOption): string | undefined {
    const parts = this.parentParts(option);
    return parts.length === 0 ? undefined : this.theme.fg('warning', `    Parent (on confirm, requested): ${parts.join(' / ')}`);
  }

  /** `agent: model ▮▮▮▮▯▯ high (provider)`; unresolved parts state the inheritance instead of inventing values. */
  private agentLine(option: PresetOption, agent: PresetOption['agents'][number]): string {
    if (agent.disabled) return this.theme.fg('muted', `    ${sanitizeSingleLine(agent.name)}: disabled`);
    const override = option.parentOverride;
    // Children inherit the parent as it would be after confirmation.
    const modelId = agent.model.modelId ?? override?.modelId ?? this.state.parentModel?.id;
    const provider = agent.model.provider ?? override?.provider ?? this.state.parentModel?.provider;
    const reasoning = agent.model.reasoning ?? override?.reasoning ?? this.state.parentReasoning;
    const unresolved = (what: string) => this.theme.fg('muted', `inherits parent ${what}`);
    const parts = [
      modelId !== undefined ? renderThinkingMeter({ model: modelId }, this.theme) : unresolved('model'),
      reasoning !== undefined ? renderThinkingMeter({ level: reasoning }, this.theme) : unresolved('reasoning'),
      provider !== undefined ? renderThinkingMeter({ provider }, this.theme) : this.theme.fg('muted', '(inherits parent provider)'),
    ];
    return `    ${this.theme.fg('muted', `${sanitizeSingleLine(agent.name)}:`)} ${parts.join(' ')}`;
  }

  private headingLineIndex(optionIndex: number): number {
    return this.optionStarts[optionIndex] ?? 0;
  }

  private keepHeadingVisible(heading: number, height: number, lineCount: number): void {
    if (heading < this.scrollOffset) this.scrollOffset = heading;
    if (heading >= this.scrollOffset + height) this.scrollOffset = heading - height + 1;
    this.scrollOffset = Math.max(0, Math.min(this.scrollOffset, Math.max(0, lineCount - height)));
  }

  private renderHeading(option: PresetOption, selected: boolean): string {
    const prefix = selected ? this.theme.fg('accent', '> ') : '  ';
    const active = sameSelection(option.selection, this.state.selection);
    const label =
      option.selection.kind === 'baseline'
        ? this.options.some(candidate => candidate.selection.kind === 'named' && candidate.selection.name === 'default')
          ? '[default] (built-in)'
          : '[default]'
        : option.selection.name === 'default'
          ? '[default] (configured)'
          : `[${sanitizeSingleLine(option.selection.name)}]`;
    const styledLabel = selected ? this.theme.fg('accent', label) : label;
    const activeMarker = active ? this.theme.fg('success', ' (active)') : '';
    const disabledMarker = this.disabled ? this.theme.fg('dim', ' (disabled)') : '';
    return `${prefix}${styledLabel}${activeMarker}${disabledMarker}`;
  }
}

function sameSelection(left: PresetSelection, right: PresetSelection): boolean {
  return left.kind === right.kind && (left.kind !== 'named' || right.kind !== 'named' || left.name === right.name);
}
