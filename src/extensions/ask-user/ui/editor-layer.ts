import type { Theme } from '@earendil-works/pi-coding-agent';
import { CURSOR_MARKER, Editor, type EditorTheme, getKeybindings, Key, matchesKey, type TUI, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { type Hint, hintRow, type ModalLayer, singleLine } from '../../../libs/modal';

export interface EditorLayerOptions {
  tui: TUI;
  theme: Theme;
  title: string;
  header?: () => string[];
  initialText: string;
  onSubmit(text: string): void;
  onDraft(text: string): void;
  onTabMove(delta: 1 | -1): void;
}

function editorTheme(theme: Theme): EditorTheme {
  const accent = (text: string) => theme.fg('accent', text);
  const muted = (text: string) => theme.fg('muted', text);
  return {
    borderColor: text => theme.fg('borderMuted', text),
    selectList: { selectedPrefix: accent, selectedText: accent, description: muted, scrollInfo: muted, noMatch: muted },
  };
}

export class EditorLayer implements ModalLayer {
  public readonly inputPolicy = 'text-focused';
  public readonly rendersHints = true;
  private readonly editor: Editor;
  private closed = false;
  private beforeSubmit?: string;

  public constructor(private readonly options: EditorLayerOptions) {
    this.editor = new Editor(options.tui, editorTheme(options.theme));
    this.editor.setText(options.initialText);
    this.editor.onSubmit = text => {
      this.closed = true;
      // Editor clears its buffer and trims its callback value on submit.
      options.onSubmit(this.beforeSubmit ?? text);
    };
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
    if (matchesKey(data, Key.enter) || getKeybindings().matches(data, 'tui.input.submit')) this.beforeSubmit = this.getText();
    try {
      this.editor.handleInput(data);
    } finally {
      this.beforeSubmit = undefined;
    }
  }

  public handleNavigation(): void {}

  public invalidate(): void {
    this.editor.invalidate();
  }

  public dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.options.onDraft(this.getText());
  }

  public hints(): Hint[] {
    return [
      ['Enter', 'Save'],
      ['Shift+Enter', 'Newline'],
      ['Tab', 'Next'],
      ['Esc', 'Back'],
    ];
  }

  public render(width: number, height?: number): string[] {
    const { theme, title, header } = this.options;
    const heading = (header?.() ?? []).flatMap(line => wrapTextWithAnsi(line, width));
    const titleLine = theme.fg('dim', singleLine(title, width));
    const footer = singleLine(hintRow(theme, this.hints()), width);
    const editor = this.editor.render(width);
    if (height === undefined) return [...heading, titleLine, ...editor, footer];
    if (height < 1) return [];

    // Reserve the active editing line even when the shell gives us very little room.
    const chrome = Math.min(heading.length + 2, Math.max(0, height - Math.min(3, editor.length)));
    const visibleHeading = chrome >= 2 ? [...heading.slice(0, chrome - 2), titleLine] : [];
    const room = height - chrome;
    const cursor = editor.findIndex(line => line.includes(CURSOR_MARKER));
    const offset = Math.max(0, cursor - room + 1);
    return [...visibleHeading, ...editor.slice(offset, offset + room), ...(chrome > 0 ? [footer] : [])];
  }
}
