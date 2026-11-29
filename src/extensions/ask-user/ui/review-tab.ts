import type { Theme } from '@earendil-works/pi-coding-agent';
import { fitLine } from '../../../libs/modal/text';
import type { Hint, ModalTab, NavigationAction } from '../../../libs/modal/types';
import { AskUserFormState } from '../state/form-state';
import { statusLine, subLine } from './ask-style';
import type { AskFormHost, FormOutcome } from './form-host';

const actions = [
  { label: 'Submit', outcome: 'submit' },
  { label: 'Elaborate', outcome: 'elaborate' },
  { label: 'Cancel', outcome: 'cancel' },
] as const satisfies ReadonlyArray<{ label: string; outcome: FormOutcome }>;

export class ReviewTab implements ModalTab {
  public readonly label = 'Review';
  private cursor = 0;

  public constructor(
    private readonly host: AskFormHost,
    private readonly deps: { theme: Theme },
  ) {}

  public render(width: number, height: number | undefined): string[] {
    const { theme } = this.deps;
    const actionRows = actions.map(({ label }, index) => {
      const text = `${index + 1} ${label}`;
      return index === this.cursor ? theme.fg('accent', `> ${text}`) : `  ${text}`;
    });
    const controls = height !== undefined && height <= actions.length ? [actionRows.join(' ')] : actionRows;
    if (height === undefined || height > controls.length) {
      controls.push(theme.fg('dim', 'Elaborate: send notes back for clarification, then re-ask'));
    }

    const summary = this.summary();
    const available = height === undefined ? summary.length : Math.max(0, height - controls.length);
    const rows =
      summary.length > available && available > 0
        ? [...summary.slice(0, available - 1), theme.fg('dim', `… ${summary.length - available + 1} more`)]
        : summary.slice(0, available);
    return [...rows, ...controls].slice(0, height).map(line => fitLine(line.replace(/[\r\n]+/g, ' '), width));
  }

  public handleNavigation(action: NavigationAction): void {
    if (action === 'confirm') {
      const selected = actions[this.cursor];
      if (selected) this.host.finish(selected.outcome);
    } else if (action === 'step-forward' || action === 'step-back') {
      this.highlight(this.cursor + (action === 'step-forward' ? 1 : -1));
    }
  }

  public handleInput(data: string): void {
    if (data === '1' || data === '2' || data === '3') this.highlight(Number(data) - 1);
  }

  public hints(): Hint[] {
    return [
      ['Enter', 'Run action'],
      ['1-3', 'Highlight'],
    ];
  }

  private highlight(index: number): void {
    const next = Math.max(0, Math.min(actions.length - 1, index));
    if (next === this.cursor) return;
    this.cursor = next;
    this.host.requestRender();
  }

  private summary(): string[] {
    const { theme } = this.deps;
    const { questions, answers } = this.host.state;
    const rows: string[] = [];
    for (const question of questions) {
      const { id, label, options } = question;
      const answer = answers[id];
      if (answer?.deferred) {
        rows.push(statusLine(theme, 'deferred', label, 'deferred'));
      } else if (answer && AskUserFormState.hasAnswer(answer)) {
        const labels = options.filter(option => answer.selected.includes(option.value)).map(option => option.label);
        if (answer.custom?.selected) labels.push(answer.custom.text);
        rows.push(statusLine(theme, 'answered', label, answer.text ?? labels.join(', ')));
      } else {
        rows.push(statusLine(theme, 'skipped', label, 'skipped'));
      }
      if (!answer) continue;
      if (answer.note) rows.push(subLine(theme, 'note', answer.note));
      for (const option of options) {
        if (Object.hasOwn(answer.optionNotes, option.value)) {
          rows.push(subLine(theme, `${option.label} note`, answer.optionNotes[option.value] ?? ''));
        }
      }
    }
    return rows;
  }
}
