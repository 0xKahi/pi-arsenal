/**
 * Modal dialog shell. Owns everything about being a modal — framing, tab
 * strip, tab cycling, per-tab input layers, optional shared filter input,
 * notices, focus plumbing, and the help footer — so tab strategies only
 * implement content. See `types.ts` for the tab/layer/scheme contracts.
 *
 * Input routing order:
 *   1. A text-focused top layer receives every raw key except shell-reserved
 *      Esc, which pops the layer unless its optional Escape hook consumes it.
 *   2. Tab/Shift+Tab cycles tabs (wrapping, scheme reset).
 *   3. The navigation scheme maps a key to a semantic action; `dismiss` pops
 *      the active tab's top layer, or completes the dialog with the cancel
 *      value when no layer is open, unless the dismiss request is vetoed.
 *      Other actions go to the top layer, or the active tab when no layer is open.
 *   4. Unhandled raw keys go to the top layer, else the filter input, else
 *      the active tab.
 */
import type { KeybindingsManager, Theme } from '@earendil-works/pi-coding-agent';
import {
  type Component,
  type Focusable,
  Input,
  Key,
  matchesKey,
  type TUI,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from '@earendil-works/pi-tui';
import { PiKeybindingsScheme } from './navigation/pi-scheme';
import { renderTabStrip } from './tab-strip';
import { fitToTerminalHeight, hintRow, normalizeTerminalRows, padLine, singleLine } from './text';
import type { Hint, ModalLayer, ModalTab, NavigationScheme } from './types';

/** Framing style: inline rules, or a rounded border for host-centered overlays. */
export type ModalFrame = 'inline' | 'bordered' | 'none';

/** Height policy: natural content, padded half-terminal, or unpadded half-terminal height. */
export type ModalHeight = 'auto' | 'half' | 'fit';

export interface ModalDialogFilterOptions {
  /** Query seeded into the filter input and applied to tabs on open. */
  initialQuery?: string;
}

export interface ModalDialogOptions<TResult> {
  tabs: ModalTab[];
  initialTabIndex?: number;
  /** Navigation scheme; defaults to the host keybindings scheme. */
  navigation?: NavigationScheme;
  frame?: ModalFrame;
  extraHints?: Hint[] | (() => Hint[]);
  bracketTabs?: boolean;
  height?: ModalHeight;
  /** Optional title line rendered above the tab strip. */
  title?: string | (() => string);
  /** Warning-styled notice lines. */
  notices?: readonly string[] | (() => readonly string[]);
  /** Place notices below the tab strip (default) or at the bottom, before any shell hints. */
  noticePlacement?: 'top' | 'bottom';
  /** Cap on rendered notice lines; overflow is summarized. Defaults to unlimited. */
  maxNoticeLines?: number;
  /** Optional shared text filter between the tab strip and content. */
  filter?: ModalDialogFilterOptions;
  /** Value passed to `onComplete` when the dialog is dismissed. */
  cancelValue: TResult;
  /** Return false to keep the dialog open when dismissal has no layer to pop. */
  onDismissRequest?: () => boolean;
  onComplete: (result: TResult) => void;
}

export class ModalDialog<TResult> implements Component, Focusable {
  private readonly scheme: NavigationScheme;
  private readonly frame: ModalFrame;
  private readonly height: ModalHeight;
  private readonly filterInput: Input | undefined;
  private readonly layerStacks = new Map<ModalTab, ModalLayer[]>();
  private region?: { layer: ModalLayer; left: number; top: number; width: number; height: number };
  private activeTabIndex: number;
  private _focused = false;
  private disposed = false;
  private extraHints: Hint[] | (() => Hint[]) | undefined;

  public constructor(
    private readonly tui: TUI,
    private readonly theme: Theme,
    private readonly keybindings: KeybindingsManager,
    private readonly options: ModalDialogOptions<TResult>,
  ) {
    if (options.tabs.length === 0) throw new Error('ModalDialog requires at least one tab');
    this.scheme = options.navigation ?? new PiKeybindingsScheme(keybindings);
    this.frame = options.frame ?? 'inline';
    this.height = options.height ?? 'auto';
    this.extraHints = options.extraHints;
    this.activeTabIndex = Math.min(Math.max(0, options.initialTabIndex ?? 0), options.tabs.length - 1);

    for (const tab of options.tabs) {
      tab.attach?.({
        pushLayer: layer => this.pushLayer(tab, layer),
        popLayer: () => this.popLayer(tab),
      });
    }

    if (options.filter !== undefined) {
      this.filterInput = new Input();
      this.filterInput.setValue(options.filter.initialQuery ?? '');
      this.filterInput.focused = this._focused;
      this.applyQuery(this.filterInput.getValue());
    }

    this.activeTab.onActivate?.();
  }

  public get focused(): boolean {
    return this._focused;
  }

  public set focused(value: boolean) {
    this._focused = value;
    if (this.filterInput) this.filterInput.focused = value;
    this.syncLayerFocus();
  }

  public get activeTab(): ModalTab {
    const tab = this.options.tabs[this.activeTabIndex];
    if (tab === undefined) throw new Error('ModalDialog requires at least one tab');
    return tab;
  }

  public get activeIndex(): number {
    return this.activeTabIndex;
  }

  /** Move by an integer number of tabs, wrapping at either end. */
  public moveTab(delta: number): void {
    const count = this.options.tabs.length;
    const index = (this.activeTabIndex + (delta % count) + count) % count;
    this.selectTab(index);
  }

  /** Select a tab by index. Invalid indexes and the active index are ignored. */
  public selectTab(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.options.tabs.length || index === this.activeTabIndex) return;

    const previousLayer = this.topLayer();
    this.activeTabIndex = index;
    if (previousLayer?.focused !== undefined) previousLayer.focused = false;
    this.syncLayerFocus();
    this.scheme.reset();
    this.activeTab.onActivate?.();
    this.tui.requestRender();
  }

  public setExtraHints(hints: Hint[] | (() => Hint[]) | undefined): void {
    this.extraHints = hints;
  }

  public resetNavigation(): void {
    this.scheme.reset();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.focused = false;
    for (const stack of this.layerStacks.values()) {
      for (const layer of stack) layer.dispose?.();
    }
    this.layerStacks.clear();
    this.scheme.reset();
  }

  public invalidate(): void {
    this.filterInput?.invalidate();
    for (const tab of this.options.tabs) tab.invalidate?.();
    for (const stack of this.layerStacks.values()) {
      for (const layer of stack) layer.invalidate?.();
    }
  }

  /** Complete the dialog with an explicit result (for example a selection). */
  public complete(result: TResult): void {
    this.options.onComplete(result);
  }

  public handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    const region = this.region;
    if (!region || region.layer !== this.topLayer()) return;
    const { left, top, width, height } = region;
    const x = event.x - left;
    const y = event.y - top;
    if (event.type !== 'drag' && event.type !== 'release' && (x < 0 || x >= width || y < 0 || y >= height)) return;
    return region.layer.handleMouse?.({ ...event, x, y, width, height });
  }

  public handleInput(data: string): void {
    const layer = this.topLayer();
    if (layer?.inputPolicy === 'text-focused') {
      if (matchesKey(data, Key.escape)) {
        if (!layer.handleEscape?.()) this.dismiss();
      } else layer.handleInput(data);
      this.tui.requestRender();
      return;
    }

    if (this.options.tabs.length > 1) {
      if (matchesKey(data, Key.shift('tab'))) {
        this.moveTab(-1);
        return;
      }
      if (this.keybindings.matches(data, 'tui.input.tab') || matchesKey(data, Key.tab)) {
        this.moveTab(1);
        return;
      }
    }

    const navigation = this.scheme.consume(data);
    if (navigation.action === 'dismiss') {
      this.dismiss();
    } else if (navigation.action !== undefined) {
      this.content().handleNavigation(navigation.action);
    } else if (!navigation.handled) {
      const layer = this.topLayer();
      if (layer !== undefined) {
        layer.handleInput(data);
      } else if (this.filterInput !== undefined) {
        this.filterInput.handleInput(data);
        this.applyQuery(this.filterInput.getValue());
      } else {
        this.activeTab.handleInput(data);
      }
    }
    this.tui.requestRender();
  }

  public render(width: number): string[] {
    const safeWidth = Math.max(3, width);
    if (this.frame === 'bordered') {
      const inner = safeWidth - 2;
      let lines = this.buildContentLines(inner, this.contentHeight());
      const borderColor = (str: string) => this.theme.fg('border', str);
      const horizontal = '─'.repeat(inner);
      const side = borderColor('│');
      if (this.height === 'fit') {
        const innerBudget = Math.max(1, (this.heightBudget() ?? 3) - 2);
        if (lines.length > innerBudget) {
          lines = [...lines.slice(0, innerBudget - 1), ''];
          this.clipRegion(innerBudget);
        }
      }
      return [borderColor(`╭${horizontal}╮`), ...lines.map(line => `${side}${padLine(line, inner)}${side}`), borderColor(`╰${horizontal}╯`)];
    }

    const rule = this.theme.fg('border', '─'.repeat(safeWidth));
    const lines = [rule, ...this.buildContentLines(safeWidth, this.contentHeight()), rule];
    const budget = this.heightBudget();
    const fitted = budget === undefined ? lines : fitToTerminalHeight(lines, budget, rule);
    this.clipRegion(fitted.length - 1 - (this.frame === 'none' ? 1 : 0));
    return this.frame === 'none' ? fitted.slice(1, -1) : fitted;
  }

  // === Input routing internals ===

  private dismiss(): void {
    if (this.popLayer(this.activeTab)) return;
    if (this.options.onDismissRequest?.() === false) return;
    this.options.onComplete(this.options.cancelValue);
  }

  private popLayer(tab: ModalTab): boolean {
    const stack = this.layerStacks.get(tab);
    if (stack === undefined || stack.length === 0) return false;
    const popped = stack.pop();
    if (popped?.focused !== undefined) popped.focused = false;
    popped?.dispose?.();
    this.syncLayerFocus();
    this.scheme.reset();
    return true;
  }

  private pushLayer(tab: ModalTab, layer: ModalLayer): void {
    if (this.disposed) {
      layer.dispose?.();
      return;
    }
    const stack = this.layerStacks.get(tab) ?? [];
    const previous = stack.at(-1);
    if (previous?.focused !== undefined) previous.focused = false;
    stack.push(layer);
    this.layerStacks.set(tab, stack);
    this.syncLayerFocus();
    this.scheme.reset();
  }

  private syncLayerFocus(): void {
    const layer = this.topLayer();
    if (layer?.focused !== undefined) layer.focused = this._focused;
  }

  private topLayer(): ModalLayer | undefined {
    const stack = this.layerStacks.get(this.activeTab);
    return stack === undefined || stack.length === 0 ? undefined : stack[stack.length - 1];
  }

  /** The input target for navigation actions: top layer, else active tab. */
  private content(): ModalLayer | ModalTab {
    return this.topLayer() ?? this.activeTab;
  }

  private applyQuery(query: string): void {
    for (const tab of this.options.tabs) tab.applyFilter?.(query);
  }

  // === Rendering internals ===

  /** Total framed-line budget for bounded dialogs; undefined when natural. */
  private heightBudget(): number | undefined {
    if (this.height !== 'half' && this.height !== 'fit') return undefined;
    return Math.max(3, Math.floor(normalizeTerminalRows(this.tui.terminal.rows) / 2));
  }

  /**
   * Exact content-region height handed to the active tab or layer, computed
   * from the budget minus chrome (frame, strip, notices, filter, footer).
   */
  private contentHeight(): number | undefined {
    const budget = this.heightBudget();
    if (budget === undefined) return undefined;
    const titleLines = this.titleText() === undefined ? 0 : 1;
    const noticeLines = this.renderedNoticeCount();
    const captionLines = this.filterInput === undefined ? 0 : (this.activeTab.filterCaption?.().length ?? 0);
    // frame rules (2) + strip (1) + blanks around content (2) + footer (1) + filter input row (1 when present)
    const chrome =
      2 + 1 + 2 + (this.topLayer()?.rendersHints ? 0 : 1) + titleLines + noticeLines + captionLines + (this.filterInput === undefined ? 0 : 1);
    return Math.max(1, budget - chrome);
  }

  /** Exclusive end row in the rendered dialog, in the same coordinates as region.top. */
  private clipRegion(end: number): void {
    if (!this.region) return;
    this.region.height = Math.min(this.region.height, end - this.region.top);
    if (this.region.height <= 0) this.region = undefined;
  }

  private buildContentLines(width: number, contentHeight: number | undefined): string[] {
    const lines: string[] = [];
    const title = this.titleText();
    if (title !== undefined) lines.push(singleLine(title, width));

    const labels = this.options.tabs.map(tab => tab.label);
    lines.push(renderTabStrip(this.theme, labels, this.activeTabIndex, width, { bracketTabs: this.options.bracketTabs }));
    const bottomNotices = this.options.noticePlacement === 'bottom';
    if (!bottomNotices) lines.push(...this.noticeLines(width));

    lines.push('');
    if (this.filterInput !== undefined) {
      for (const caption of this.activeTab.filterCaption?.() ?? []) {
        lines.push(singleLine(caption, width));
      }
      lines.push(...this.filterInput.render(width), '');
    }

    const layer = this.topLayer();
    if (layer?.rendersHints) {
      const trail: Hint[] = this.options.tabs.length > 1 ? [['Tab', 'Switch']] : [];
      trail.push(...this.resolvedExtraHints(), ['Esc', 'Back']);
      layer.setShellHints?.(this.scheme.hints('Scroll'), trail);
    }
    const content = this.content().render(width, contentHeight);
    if (contentHeight !== undefined) {
      if (this.height !== 'fit') while (content.length < contentHeight) content.push('');
      content.length = Math.min(content.length, contentHeight);
    }
    this.region =
      layer && content.length
        ? {
            layer,
            left: this.frame === 'bordered' ? 1 : 0,
            top: lines.length + (this.frame === 'none' ? 0 : 1),
            width,
            height: content.length,
          }
        : undefined;
    lines.push(...content, '');

    if (bottomNotices) lines.push(...this.noticeLines(width));
    if (!layer?.rendersHints) lines.push(singleLine(hintRow(this.theme, this.footerHints()), width));
    return lines;
  }

  private titleText(): string | undefined {
    const title = this.options.title;
    if (title === undefined) return undefined;
    return typeof title === 'function' ? title() : title;
  }

  private noticeLines(width: number): string[] {
    const all = this.allNotices();
    const shown = all.slice(0, this.options.maxNoticeLines ?? all.length);
    const lines = shown.map(notice => singleLine(this.theme.fg('warning', `⚠ ${notice}`), width));
    if (all.length > shown.length) {
      lines.push(singleLine(this.theme.fg('warning', `⚠ ${all.length - shown.length} more warning(s)`), width));
    }
    return lines;
  }

  /** Notice count as rendered, including the overflow summary line. */
  private renderedNoticeCount(): number {
    const all = this.allNotices();
    const cap = this.options.maxNoticeLines ?? all.length;
    return Math.min(all.length, cap) + (all.length > cap ? 1 : 0);
  }

  private allNotices(): readonly string[] {
    const notices = this.options.notices;
    if (notices === undefined) return [];
    return typeof notices === 'function' ? notices() : notices;
  }

  private resolvedExtraHints(): Hint[] {
    return (typeof this.extraHints === 'function' ? this.extraHints() : this.extraHints) ?? [];
  }

  private footerHints(): Hint[] {
    const layer = this.topLayer();
    const target = layer ?? this.activeTab;
    const hints: Hint[] = [...this.scheme.hints(layer === undefined ? 'Navigate' : 'Scroll'), ...target.hints()];
    if (this.options.tabs.length > 1) hints.push(['Tab', 'Switch']);
    hints.push(...this.resolvedExtraHints(), ['Esc', layer === undefined ? 'Close' : 'Back']);
    return hints;
  }
}
