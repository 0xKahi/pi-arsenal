import type { MiniVimInput } from '@0xkahi/pi-vim-keys/mini';
import type { Theme } from '@earendil-works/pi-coding-agent';
import type { TUI, TuiMouseEvent, TuiMouseEventResult } from '@earendil-works/pi-tui';
import { MiniVimViewport, type ModalVim } from '../../../libs/mini-vim';
import { fitLine, type Hint, hintRow, type ModalLayer } from '../../../libs/modal';

export type SubmitResult = { success: true; value?: string } | { success: false; error: string };

export interface TextFieldLayerOptions {
  theme: Theme;
  tui: TUI;
  vim: ModalVim;
  heading: string;
  initialText?: string;
  /** Muted line shown under the input. */
  hint?: string;
  confirmLabel: string;
  busyLabel: string;
  busyMessage: string;
  normalize?: (value: string) => string;
  validate: (value: string) => string | undefined;
  onSubmit?: (value: string) => Promise<SubmitResult>;
  onAccepted: (value: string) => void | Promise<void>;
}

export class TextFieldLayer implements ModalLayer {
  public readonly inputPolicy = 'text-focused';
  public readonly rendersHints = true;
  private readonly input: MiniVimInput;
  private readonly viewport = new MiniVimViewport();
  private busy = false;
  private error: string | undefined;
  private active = true;

  public constructor(private readonly options: TextFieldLayerOptions) {
    this.input = options.vim.createInput({
      initialMode: 'insert',
      modePrefix: true,
      initialText: options.initialText ?? '',
      cursor: 'end',
      onSubmit: () => void this.submit(),
      onChange: () => {
        this.error = undefined;
      },
      onModeChange: () => options.tui.requestRender(),
    });
  }

  public get focused(): boolean {
    return this.input.focused;
  }

  public set focused(value: boolean) {
    this.input.focused = value;
  }

  public hints(): Hint[] {
    const { busyLabel, confirmLabel } = this.options;
    return [this.busy ? ['...', busyLabel] : ['Enter', confirmLabel], ['Esc', this.input.getMode() === 'normal' ? 'Back' : 'Normal']];
  }

  public handleInput(data: string): void {
    if (this.active && !this.busy) this.input.handleInput(data);
  }

  public handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (!this.active || this.busy) return;
    return this.viewport.handleMouse(event, this.input);
  }

  public handleEscape(): boolean {
    return this.input.handleEscape();
  }

  public handleNavigation(): void {
    // Text-focused routing sends Enter and editing keys through handleInput.
  }

  public render(width: number, height: number | undefined): string[] {
    const { theme, heading, busyMessage, hint } = this.options;
    const lines = [theme.fg('mdHeading', heading), ''];
    const inputTop = lines.length;
    const inputRows = this.input.render(width);
    const room = height === undefined ? inputRows.length : height - inputTop;
    lines.push(...this.viewport.crop(inputRows, inputTop, room));
    if (hint) lines.push(theme.fg('muted', hint));
    if (this.busy) lines.push('', theme.fg('muted', busyMessage));
    else if (this.error) lines.push('', theme.fg('error', this.error));
    lines.push('', hintRow(theme, this.hints()));
    const rendered = lines.map(line => fitLine(line, width));
    if (height === undefined) return rendered;
    const bounded = rendered.slice(0, height);
    while (bounded.length < height) bounded.push('');
    return bounded;
  }

  public invalidate(): void {
    this.input.invalidate();
  }

  public dispose(): void {
    this.active = false;
    this.input.dispose();
  }

  private async submit(): Promise<void> {
    if (!this.active || this.busy) return;
    const { tui, normalize, validate, onSubmit, onAccepted } = this.options;
    const raw = this.input.getValue();
    let value = normalize ? normalize(raw) : raw;
    this.error = validate(value);
    if (this.error) {
      tui.requestRender();
      return;
    }

    this.busy = true;
    if (onSubmit) tui.requestRender();
    try {
      if (onSubmit) {
        const result = await onSubmit(value);
        if (!this.active) return;
        if (!result.success) {
          this.error = result.error;
          return;
        }
        if (result.value !== undefined) {
          value = result.value;
          this.input.setValue(value);
          this.input.handleInput('\x1b[F'); // keep the caret at the end for edits after Back
        }
      }
      const accepted = onAccepted(value);
      if (accepted) await accepted;
    } catch (error) {
      if (this.active) this.error = error instanceof Error ? error.message : String(error);
    } finally {
      this.busy = false;
      if (this.active) tui.requestRender();
    }
  }
}
