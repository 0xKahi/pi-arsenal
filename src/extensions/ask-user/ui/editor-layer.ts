import type { MiniVimEditor } from '@0xkahi/pi-vim-keys/mini';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { Key, matchesKey, type TUI, type TuiMouseEvent, type TuiMouseEventResult, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { MiniVimViewport, type ModalVim } from '../../../libs/mini-vim';
import { type Hint, hintRow, type ModalLayer, singleLine } from '../../../libs/modal';

export interface EditorLayerOptions {
  tui: TUI;
  theme: Theme;
  vim: ModalVim;
  title: string;
  header?: () => string[];
  initialText: string;
  onSubmit(text: string): void;
  onDraft(text: string): void;
  onTabMove(delta: 1 | -1): void;
}

export class EditorLayer implements ModalLayer {
  public readonly inputPolicy = 'text-focused';
  public readonly rendersHints = true;
  private readonly editor: MiniVimEditor;
  private readonly viewport = new MiniVimViewport();
  private closed = false;

  public constructor(private readonly options: EditorLayerOptions) {
    this.editor = options.vim.createEditor({
      initialMode: 'insert',
      initialText: options.initialText,
      cursor: 'end',
      onSubmit: text => {
        this.closed = true;
        this.editor.dispose();
        options.onSubmit(text);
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

  public getText(): string {
    return this.editor.getExpandedText();
  }

  public handleInput(data: string): void {
    if (this.closed) return;
    const backwards = matchesKey(data, Key.shift('tab'));
    if (backwards || matchesKey(data, Key.tab)) {
      this.options.onDraft(this.getText());
      this.options.onTabMove(backwards ? -1 : 1);
      return;
    }
    this.editor.handleInput(data);
  }

  public handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (this.closed) return;
    return this.viewport.handleMouse(event, this.editor);
  }

  public handleEscape(): boolean {
    return this.editor.handleEscape();
  }

  public handleNavigation(): void {}

  public invalidate(): void {
    this.editor.invalidate();
  }

  public dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.editor.dispose();
    this.options.onDraft(this.getText());
  }

  public hints(): Hint[] {
    return [
      ['Enter', 'Save'],
      ['Shift+Enter', 'Newline'],
      ['Tab', 'Next'],
      ['Esc', this.editor.getMode() === 'normal' ? 'Back' : 'Normal'],
    ];
  }

  public render(width: number, height?: number): string[] {
    const { theme, title, header } = this.options;
    const heading = (header?.() ?? []).flatMap(line => wrapTextWithAnsi(line, width));
    const titleLine = theme.fg('dim', singleLine(title, width));
    const footer = singleLine(hintRow(theme, this.hints()), width);
    const editor = this.editor.render(width);
    if (height === undefined) return [...heading, titleLine, ...this.viewport.crop(editor, heading.length + 1), footer];
    if (height < 1) {
      this.viewport.crop(editor, 0, 0);
      return [];
    }

    // Reserve the active editing line even when the shell gives us very little room.
    const chrome = Math.min(heading.length + 2, Math.max(0, height - Math.min(3, editor.length)));
    const visibleHeading = chrome >= 2 ? [...heading.slice(0, chrome - 2), titleLine] : [];
    const rows = this.viewport.crop(editor, visibleHeading.length, height - chrome);
    return [...visibleHeading, ...rows, ...(chrome > 0 ? [footer] : [])];
  }
}
