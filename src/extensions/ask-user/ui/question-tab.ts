import type { Theme } from '@earendil-works/pi-coding-agent';
import { parseKey, type TUI, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import type { ModalVim } from '../../../libs/mini-vim';
import {
  type Hint,
  type ModalTab,
  type ModalTabContext,
  type NavigationAction,
  normalizeTerminalRows,
  PreviewScroller,
  padLine,
  singleLine,
} from '../../../libs/modal';
import { AskUserFormState } from '../state/form-state';
import type { NormalizedOption, NormalizedQuestion, QuestionAnswerState } from '../types';
import { ASK_ICONS } from './ask-style';
import { EditorLayer, type EditorLayerOptions } from './editor-layer';
import type { AskFormHost } from './form-host';

class TextAnswerEditor extends EditorLayer {
  public constructor(
    options: EditorLayerOptions,
    private readonly onClose: () => void,
  ) {
    super(options);
  }

  public override dispose(): void {
    this.onClose();
    super.dispose();
  }
}

export class QuestionTab implements ModalTab {
  private context?: ModalTabContext;
  private cursor = 0;
  private listOffset = 0;
  private pageSize = 1;
  private readonly preview = new PreviewScroller();
  private customDraft?: string;
  private noteDraft?: string;
  private readonly optionNoteDrafts = new Map<string, string>();
  private textEditorOpen = false;

  public constructor(
    private readonly host: AskFormHost,
    private readonly questionIndex: number,
    private readonly deps: { tui: TUI; theme: Theme; vim: ModalVim },
  ) {}

  private get question(): NormalizedQuestion {
    const question = this.host.state.questions[this.questionIndex];
    if (!question) throw new Error(`Missing question at index ${this.questionIndex}`);
    return question;
  }

  private get answer(): QuestionAnswerState {
    const { id } = this.question;
    const answer = this.host.state.answers[id];
    if (!answer) throw new Error(`Missing answer state for question ${id}`);
    return answer;
  }

  public get label(): string {
    const answer = this.answer;
    return `${this.question.label}${AskUserFormState.hasAnswer(answer) ? ' ✓' : ''}${answer.deferred ? ' ⏸' : ''}${answer.note || Object.keys(answer.optionNotes).length ? ' •' : ''}`;
  }

  public attach(context: ModalTabContext): void {
    this.context = context;
  }

  public onActivate(): void {
    if (this.question.type === 'text') this.openTextEditor();
  }

  public render(width: number, height = Math.max(1, normalizeTerminalRows(this.deps.tui.terminal.rows) - 9)): string[] {
    if (height < 1) return [];
    const { theme } = this.deps;
    const prompt = wrapTextWithAnsi(this.question.prompt, width);
    const status = this.statusLines().map(line => theme.fg('dim', singleLine(line, width)));
    const header = [...prompt.slice(0, Math.max(0, height - status.length - 2)), ...status.slice(0, height - 1)];
    if (header.length < height - 1) header.push('');
    const room = height - header.length;
    if (this.question.type === 'text') {
      return [...header, ...wrapTextWithAnsi(this.answer.text ?? theme.fg('dim', '(no answer yet)'), width).slice(0, room)];
    }
    if (this.question.type !== 'preview') return [...header, ...this.renderChoices(width, room)];

    if (width >= 90) {
      const leftWidth = Math.floor((width - 3) / 2);
      const choices = this.renderChoices(leftWidth, room);
      const preview = this.renderPreview(width - leftWidth - 3, room);
      return [
        ...header,
        ...Array.from(
          { length: Math.max(choices.length, preview.length) },
          (_, i) => `${padLine(choices[i] ?? '', leftWidth)}${theme.fg('border', ' │ ')}${preview[i] ?? ''}`,
        ),
      ];
    }
    if (room < 3) return [...header, ...this.renderChoices(width, room)];
    const choices = this.renderChoices(width, Math.ceil((room - 1) / 2));
    return [...header, ...choices, theme.fg('border', '─'.repeat(width)), ...this.renderPreview(width, room - choices.length - 1)];
  }

  private statusLines(): string[] {
    const { deferred, note } = this.answer;
    return [...(deferred ? ['Deferred — press d to undo'] : []), ...(note ? [`Note: ${note}`] : [])];
  }

  private renderChoices(width: number, height: number): string[] {
    const { theme } = this.deps;
    const { options, type } = this.question;
    const { selected, custom, optionNotes } = this.answer;
    const indicator = (checked: boolean) => {
      const icon = type === 'multi' ? (checked ? '[x]' : '[ ]') : checked ? '●' : '○';
      return checked ? theme.fg('accent', icon) : icon;
    };
    const rows = options.map((option, index) => {
      const note = Object.hasOwn(optionNotes, option.value) ? ` ${theme.fg('syntaxString', ASK_ICONS.optionNote)}` : '';
      const marker = option.recommended ? '  (recommended)' : '';
      return {
        text: `${index + 1}. ${option.label}${marker}`,
        suffix: `${note}  ${indicator(selected.includes(option.value))}`,
        description: option.description,
      };
    });
    rows.push({
      text: `Type your own…${custom ? `: ${custom.text}` : ''}`,
      suffix: custom ? `  ${indicator(custom.selected)}` : '',
      description: undefined,
    });
    const lines = rows.map(({ text, suffix, description }, i) => {
      const active = i === this.cursor;
      // Color segments separately: a nested theme.fg reset would end an outer row color early.
      const base = `${active ? '›' : ' '} ${text}`;
      const title = singleLine(`${active ? theme.fg('accent', base) : base}${suffix}`, width);
      return description ? [title, theme.fg('dim', singleLine(`    ${description}`, width))] : [title];
    });

    // Scroll by whole options so a focused row never starts with only its description.
    this.listOffset = Math.min(this.listOffset, this.cursor);
    let needed = lines.slice(this.listOffset, this.cursor + 1).reduce((total, row) => total + row.length, 0);
    while (needed > height && this.listOffset < this.cursor) needed -= lines[this.listOffset++]?.length ?? 0;
    while (this.listOffset > 0) {
      const previous = lines[this.listOffset - 1];
      if (!previous || needed + previous.length > height) break;
      needed += previous.length;
      this.listOffset--;
    }
    const visible: string[] = [];
    let shown = 0;
    for (const row of lines.slice(this.listOffset)) {
      if (visible.length >= height) break;
      visible.push(...row.slice(0, height - visible.length));
      shown++;
    }
    this.pageSize = Math.max(1, shown - 1);
    return visible;
  }

  private renderPreview(width: number, height: number): string[] {
    const option = this.question.options[this.cursor];
    const text = option?.preview ?? this.answer.custom?.text ?? '(no preview)';
    const lines = wrapTextWithAnsi(text, width);
    this.preview.setExtent(lines.length, height);
    return lines.slice(this.preview.offset, this.preview.visibleEnd);
  }

  private moveCursor(index: number): void {
    const next = Math.max(0, Math.min(index, this.question.options.length));
    if (next !== this.cursor) this.preview.reset();
    this.cursor = next;
  }

  public handleNavigation(action: NavigationAction): void {
    if (action === 'confirm') {
      this.confirm();
      return;
    }
    const { type, options } = this.question;
    if (type === 'text') return;
    if (action === 'step-back' || action === 'step-forward') this.moveCursor(this.cursor + (action === 'step-back' ? -1 : 1));
    else if (action === 'first' || action === 'last') this.moveCursor(action === 'first' ? 0 : options.length);
    else if (action === 'page-back' || action === 'page-forward') {
      const direction = action === 'page-back' ? -1 : 1;
      if (type === 'preview') this.preview.page(direction);
      else this.moveCursor(this.cursor + direction * this.pageSize);
    }
  }

  private confirm(): void {
    const { id, type, options } = this.question;
    const option = options[this.cursor];
    if (type === 'text') this.openTextEditor();
    else if (!option) this.openCustomEditor();
    else if (type === 'multi') this.host.moveTab(1);
    else this.host.apply(AskUserFormState.selectSingle(this.host.state, id, option.value));
  }

  public handleInput(data: string): void {
    const { id, options, type } = this.question;
    const option = options[this.cursor];
    const key = parseKey(data);
    if (key === 'N' || key === 'shift+n') this.openNoteEditor();
    else if (key === 'n') {
      if (type !== 'text' && option) this.openNoteEditor(option);
    } else if (key === 'd') {
      const next = AskUserFormState.toggleDefer(this.host.state, id);
      if (next.advance) this.customDraft = undefined;
      this.host.apply(next);
    } else if (type !== 'text') {
      if (key === 'space') {
        if (option) this.toggleOption(option);
        else if (this.answer.custom) this.host.apply(AskUserFormState.toggleCustomSelected(this.host.state, id));
        else this.openCustomEditor();
      } else if (key && /^[1-9]$/.test(key)) {
        const index = Number(key) - 1;
        const numberedOption = options[index];
        if (!numberedOption) return;
        this.moveCursor(index);
        if (type === 'multi') this.toggleOption(numberedOption);
        else this.confirm();
      }
    }
  }

  private toggleOption(option: NormalizedOption): void {
    const { id, type } = this.question;
    const toggle = type === 'multi' ? AskUserFormState.toggleMulti : AskUserFormState.toggleSingle;
    this.host.apply(toggle(this.host.state, id, option.value));
  }

  public hints(): Hint[] {
    const { type, options } = this.question;
    const common: Hint[] = [
      ['N', 'Note'],
      ['d', this.answer.deferred ? 'Undefer' : 'Defer'],
    ];
    if (type === 'text') return [['Enter', 'Edit'], ...common];
    if (this.cursor === options.length) return [['Enter', 'Type'], ['Space', this.answer.custom ? 'Toggle' : 'Type'], ...common];
    const choice: Hint[] =
      type === 'multi'
        ? [
            ['Space/1-9', 'Toggle'],
            ['Enter', 'Next'],
          ]
        : [
            ['Enter', 'Select'],
            ['Space', 'Toggle'],
            ['1-9', 'Pick'],
          ];
    return [...choice, ['n', 'Option note'], ...common];
  }

  private editorOptions(
    options: Omit<EditorLayerOptions, 'tui' | 'theme' | 'vim' | 'onTabMove' | 'header'>,
    option?: NormalizedOption,
  ): EditorLayerOptions {
    return {
      ...this.deps,
      ...options,
      header: () => [this.question.prompt, ...(option ? ['', this.deps.theme.fg('mdHeading', option.label)] : []), ...this.statusLines()],
      onTabMove: delta => this.host.moveTab(delta),
    };
  }

  private openCustomEditor(): void {
    const context = this.context;
    if (!context) return;
    const { id } = this.question;
    context.pushLayer(
      new EditorLayer(
        this.editorOptions({
          title: 'Type your own…',
          initialText: this.customDraft ?? this.answer.custom?.text ?? '',
          onSubmit: text => {
            context.popLayer();
            this.customDraft = undefined;
            this.host.apply(AskUserFormState.saveCustom(this.host.state, id, text));
          },
          onDraft: text => {
            this.customDraft = text;
          },
        }),
      ),
    );
  }

  private openNoteEditor(option?: NormalizedOption): void {
    const context = this.context;
    if (!context) return;
    const { id } = this.question;
    const initialText = option
      ? (this.optionNoteDrafts.get(option.value) ??
        (Object.hasOwn(this.answer.optionNotes, option.value) ? this.answer.optionNotes[option.value] : undefined))
      : (this.noteDraft ?? this.answer.note);
    context.pushLayer(
      new EditorLayer(
        this.editorOptions(
          {
            title: option ? 'Option note' : 'Question note',
            initialText: initialText ?? '',
            onSubmit: text => {
              context.popLayer();
              if (option) {
                this.optionNoteDrafts.delete(option.value);
                this.host.apply(AskUserFormState.saveOptionNote(this.host.state, id, option.value, text));
              } else {
                this.noteDraft = undefined;
                this.host.apply(AskUserFormState.saveNote(this.host.state, id, text));
              }
            },
            onDraft: text => {
              if (option) this.optionNoteDrafts.set(option.value, text);
              else this.noteDraft = text;
            },
          },
          option,
        ),
      ),
    );
  }

  private openTextEditor(): void {
    const context = this.context;
    if (!context || this.textEditorOpen) return;
    const { id } = this.question;
    const editor = new TextAnswerEditor(
      this.editorOptions({
        title: 'Edit answer',
        initialText: this.answer.text ?? '',
        onSubmit: text => {
          context.popLayer();
          this.host.apply(AskUserFormState.saveText(this.host.state, id, text));
        },
        onDraft: text => {
          if (this.answer.text !== (text.trim() ? text : undefined)) this.host.apply(AskUserFormState.saveText(this.host.state, id, text).state);
        },
      }),
      () => {
        this.textEditorOpen = false;
      },
    );
    this.textEditorOpen = true;
    context.pushLayer(editor);
  }
}
