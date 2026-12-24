import type { MiniVimEditor } from '@0xkahi/pi-vim-keys/mini';
import type { Theme } from '@earendil-works/pi-coding-agent';
import type { TUI, TuiMouseEvent, TuiMouseEventResult } from '@earendil-works/pi-tui';
import { MiniVimViewport, type ModalVim } from '../../../libs/mini-vim.ts';
import { fitLine, type Hint, hintRow, type ModalLayer, singleLine } from '../../../libs/modal/index.ts';
import type { SubmitResult } from './text-field-layer.ts';

export interface MemberRoleLayerOptions {
  theme: Theme;
  tui: TUI;
  vim: ModalVim;
  defaultRole: string;
  onSubmit: (role: string) => SubmitResult | Promise<SubmitResult>;
  onAccepted?: () => void;
  onCancel: () => void;
}

export class MemberRoleLayer implements ModalLayer {
  public readonly inputPolicy = 'text-focused';
  public readonly rendersHints = true;
  private readonly editor: MiniVimEditor;
  private readonly viewport = new MiniVimViewport();
  private busy = false;
  private error: string | undefined;
  private active = true;

  public constructor(private readonly options: MemberRoleLayerOptions) {
    this.editor = options.vim.createEditor({
      initialMode: 'insert',
      initialText: options.defaultRole,
      cursor: 'end',
      onSubmit: text => void this.submit(text),
      onChange: () => {
        this.error = undefined;
      },
      onModeChange: () => options.tui.requestRender(),
    });
  }

  public get focused(): boolean {
    return this.editor.focused;
  }

  public set focused(value: boolean) {
    this.editor.focused = value;
  }

  public handleInput(data: string): void {
    if (this.active && !this.busy) this.editor.handleInput(data);
  }

  public handleEscape(): boolean {
    if (!this.busy && !this.editor.handleEscape()) this.options.onCancel();
    return true;
  }

  public handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (!this.active || this.busy) return;
    return this.viewport.handleMouse(event, this.editor);
  }

  public handleNavigation(): void {}

  public hints(): Hint[] {
    if (this.busy) return [['...', 'Connecting']];
    return [
      ['Enter', 'Confirm'],
      ['Shift+Enter', 'Newline'],
      ['Esc', this.editor.getMode() === 'normal' ? 'Back' : 'Normal'],
    ];
  }

  public render(width: number, height: number | undefined): string[] {
    const { theme } = this.options;
    const title = fitLine(theme.fg('mdHeading', 'Member Role (optional)'), width);
    const editor = this.editor.render(width);
    const footer = [
      ...(this.busy ? [fitLine(theme.fg('muted', 'Connecting...'), width)] : []),
      ...(this.error ? [theme.fg('error', singleLine(this.error, width))] : []),
      fitLine(hintRow(theme, this.hints()), width),
    ];
    if (height === undefined || height >= 1 + editor.length + footer.length) return [title, ...this.viewport.crop(editor, 1), ...footer];
    if (height < 1) {
      this.viewport.crop(editor, 0, 0);
      return [];
    }
    const footerCount = Math.min(footer.length, height - 1);
    const room = height - footerCount;
    return [...this.viewport.crop(editor, 0, room), ...footer.slice(footer.length - footerCount)];
  }

  public invalidate(): void {
    this.editor.invalidate();
  }

  public dispose(): void {
    this.active = false;
    this.editor.dispose();
  }

  private async submit(text: string): Promise<void> {
    this.busy = true;
    this.error = undefined;
    const { tui, onSubmit, onAccepted } = this.options;
    tui.requestRender();
    try {
      const result = await onSubmit(text.trim());
      if (!this.active) return;
      if (!result.success) this.error = result.error;
      else onAccepted?.();
    } catch (error) {
      if (this.active) this.error = error instanceof Error ? error.message : String(error);
    } finally {
      this.busy = false;
      if (this.active) tui.requestRender();
    }
  }
}
