import type { AskUserDetails, CancelReason, FormState, NormalizedForm, NormalizedQuestion, ValidationIssue } from '../types';

interface QuestionNotes {
  note?: string;
  optionNotes?: Record<string, string>;
}

/** Model-facing `ask_user` result text. */
export class AskUserFormatter {
  private constructor() {}

  static questionForManualAsk(question: NormalizedQuestion, extras?: QuestionNotes): string {
    const lines = [`  ${question.id}: ${question.prompt}`];
    for (const option of question.options) {
      const recommended = option.recommended ? ' (recommended)' : '';
      const notes = extras?.optionNotes;
      const note = notes && Object.hasOwn(notes, option.value) ? ` - note: ${notes[option.value]}` : '';
      lines.push(`    - ${option.value}: ${option.label}${recommended}${note}`);
    }
    lines.push(question.type === 'text' ? '    (free-text answer)' : "    - (or the user's own answer)");
    if (extras?.note) lines.push(`    note: ${extras.note}`);
    return lines.join('\n');
  }

  static resultText(form: NormalizedForm | FormState, details: AskUserDetails): string {
    const lines = [details.title ? `ask_user: ${details.title}` : 'ask_user'];
    const clarifications: string[] = [];
    const skipped: string[] = [];
    const deferred: string[] = [];

    for (const { id, label, prompt, status } of details.questions) {
      const question = form.questions.find(question => question.id === id);
      const answer = Object.hasOwn(details.answers, id) ? details.answers[id] : undefined;
      if (status === 'deferred' && question) {
        // Submit details omit unselected option notes; the manual handoff still needs them.
        deferred.push(AskUserFormatter.questionForManualAsk(question, 'answers' in form ? form.answers[id] : answer));
        continue;
      }

      if (status === 'needs_clarification') {
        const context = `${label} (${prompt})`;
        if (answer?.note) clarifications.push(`- ${context}: ${answer.note}`);
        for (const [value, note] of Object.entries(answer?.optionNotes ?? {})) {
          const option = question?.options.find(option => option.value === value);
          clarifications.push(`- ${context}, option ${option ? `${option.label} (${value})` : value}: ${note}`);
        }
      }

      if (status === 'skipped') {
        const recommended = question?.options
          .filter(option => option.recommended)
          .map(option => option.label)
          .join(', ');
        skipped.push(`  ${label}${recommended ? ` (recommended: ${recommended})` : ''}`);
        if (answer?.note) skipped.push(`    note: ${answer.note}`);
        continue;
      }
      if (answer) {
        const response = answer.text ?? [...answer.labels, ...(answer.customText ? [answer.customText] : [])].join(', ');
        if (response) lines.push(`${label}: ${response}`);
      }
      if (answer?.note && status !== 'needs_clarification') lines.push(`  note: ${answer.note}`);
    }

    if (skipped.length) {
      lines.push('', 'Skipped - the user has no preference. Choose sensibly, prefer the recommended option, and state your choice:', ...skipped);
    }
    if (deferred.length) {
      lines.push(
        '',
        'Deferred - the user has not decided. Do not assume an answer. Continue only work that does not depend on it, then ask these in chat at the end of your turn:',
        ...deferred,
      );
    }
    if (details.mode === 'elaborate') {
      lines.unshift(
        'Clarifications:',
        ...clarifications,
        'Answer these clarifications first, then re-ask only unresolved questions with ask_user, preserving answered ones.',
        '',
      );
    }
    return lines.join('\n');
  }

  static cancelledText(reason: CancelReason): string {
    if (reason === 'user') return 'User cancelled the question form. Nothing was approved.';
    if (reason === 'aborted') return 'The question form was aborted. Nothing was approved.';
    return 'The question form was cancelled. Nothing was approved.';
  }

  static fallbackText(form: NormalizedForm): string {
    return [
      'ask_user: Interactive input is unavailable (not in interactive TUI mode). Ask the user these questions manually in chat:',
      ...form.questions.map(question => AskUserFormatter.questionForManualAsk(question)),
    ].join('\n');
  }

  static invalidText(issues: ValidationIssue[]): string {
    return ['ask_user: invalid input. Fix these issues and call again:', ...issues.map(({ path, message }) => `- ${path}: ${message}`)].join('\n');
  }
}
