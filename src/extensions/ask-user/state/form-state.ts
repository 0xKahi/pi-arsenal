import type { FormState, NormalizedForm, NormalizedQuestion, QuestionAnswerState, TransitionResult } from '../types';

/** Pure, immutable `ask_user` form transitions; every transition returns a new state. */
export class AskUserFormState {
  private constructor() {}

  static create(form: NormalizedForm): FormState {
    return {
      ...form,
      answers: Object.fromEntries(
        form.questions.map(question => [question.id, { selected: [], optionNotes: {}, deferred: false } satisfies QuestionAnswerState]),
      ),
      dismissArmed: false,
    };
  }

  private static updateAnswer(
    state: FormState,
    qid: string,
    update: (answer: QuestionAnswerState, question: NormalizedQuestion) => [QuestionAnswerState, boolean] | undefined,
  ): TransitionResult {
    const question = state.questions.find(question => question.id === qid);
    const answer = state.answers[qid];
    const change = question && answer && update(answer, question);
    if (!change) return { state, advance: false };
    const [nextAnswer, advance] = change;
    return { state: { ...state, answers: { ...state.answers, [qid]: nextAnswer } }, advance };
  }

  private static selectOnlyOption(answer: QuestionAnswerState, value: string): QuestionAnswerState {
    return {
      ...answer,
      selected: [value],
      ...(answer.custom && { custom: { ...answer.custom, selected: false } }),
      deferred: false,
    };
  }

  static selectSingle(state: FormState, qid: string, value: string): TransitionResult {
    return AskUserFormState.updateAnswer(state, qid, answer => [AskUserFormState.selectOnlyOption(answer, value), true]);
  }

  static toggleSingle(state: FormState, qid: string, value: string): TransitionResult {
    return AskUserFormState.updateAnswer(state, qid, answer => [
      answer.selected.length === 1 && answer.selected[0] === value ? { ...answer, selected: [] } : AskUserFormState.selectOnlyOption(answer, value),
      false,
    ]);
  }

  static toggleMulti(state: FormState, qid: string, value: string): TransitionResult {
    return AskUserFormState.updateAnswer(state, qid, (answer, question) => [
      {
        ...answer,
        selected: question.options.filter(option => answer.selected.includes(option.value) !== (option.value === value)).map(option => option.value),
        deferred: false,
      },
      false,
    ]);
  }

  static saveCustom(state: FormState, qid: string, text: string): TransitionResult {
    return AskUserFormState.updateAnswer(state, qid, (answer, question) => {
      if (!text.trim()) {
        const { custom, ...rest } = answer;
        return [rest, false];
      }
      const multi = question.type === 'multi';
      return [{ ...answer, selected: multi ? answer.selected : [], custom: { text, selected: true }, deferred: false }, !multi];
    });
  }

  static toggleCustomSelected(state: FormState, qid: string): TransitionResult {
    return AskUserFormState.updateAnswer(state, qid, (answer, question) => {
      if (!answer.custom) return;
      const selected = !answer.custom.selected;
      return [
        {
          ...answer,
          custom: { ...answer.custom, selected },
          selected: selected && question.type !== 'multi' ? [] : answer.selected,
          deferred: selected ? false : answer.deferred,
        },
        false,
      ];
    });
  }

  static saveText(state: FormState, qid: string, text: string): TransitionResult {
    return AskUserFormState.updateAnswer(state, qid, answer => {
      if (text.trim()) return [{ ...answer, text, deferred: false }, true];
      const { text: previous, ...rest } = answer;
      return [rest, false];
    });
  }

  static saveNote(state: FormState, qid: string, text: string): TransitionResult {
    return AskUserFormState.updateAnswer(state, qid, answer => {
      if (text.trim()) return [{ ...answer, note: text }, false];
      const { note, ...rest } = answer;
      return [rest, false];
    });
  }

  static saveOptionNote(state: FormState, qid: string, value: string, text: string): TransitionResult {
    return AskUserFormState.updateAnswer(state, qid, answer => {
      if (text.trim()) return [{ ...answer, optionNotes: { ...answer.optionNotes, [value]: text } }, false];
      const optionNotes = { ...answer.optionNotes };
      delete optionNotes[value];
      return [{ ...answer, optionNotes }, false];
    });
  }

  static toggleDefer(state: FormState, qid: string): TransitionResult {
    return AskUserFormState.updateAnswer(state, qid, answer => {
      if (answer.deferred) return [{ ...answer, deferred: false }, false];
      const { custom, text, ...rest } = answer;
      return [{ ...rest, selected: [], deferred: true }, true];
    });
  }

  static hasAnswer(answer: QuestionAnswerState): boolean {
    return answer.selected.length > 0 || answer.custom?.selected === true || Boolean(answer.text);
  }

  static isDirty(state: FormState): boolean {
    return Object.values(state.answers).some(
      answer =>
        AskUserFormState.hasAnswer(answer) || Boolean(answer.custom || answer.note) || Object.keys(answer.optionNotes).length > 0 || answer.deferred,
    );
  }

  static setDismissArmed(state: FormState, armed: boolean): FormState {
    return { ...state, dismissArmed: armed };
  }
}
