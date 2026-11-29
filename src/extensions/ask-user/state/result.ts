import type {
  AnswerDetails,
  AskUserDetails,
  CancelReason,
  FormMode,
  FormState,
  NormalizedForm,
  NormalizedQuestion,
  QuestionAnswerState,
  QuestionDetails,
  QuestionStatus,
  ValidationIssue,
} from '../types';
import { AskUserFormState } from './form-state';

function questionDetails({ id, label, prompt, type }: NormalizedQuestion, status: QuestionStatus): QuestionDetails {
  return { id, label, prompt, type, status };
}

function answerDetails(question: NormalizedQuestion, answer: QuestionAnswerState, mode: FormMode): AnswerDetails | undefined {
  const selected = question.options.filter(option => answer.selected.includes(option.value));
  const values = selected.map(option => option.value);
  const notes = Object.entries(answer.optionNotes).filter(([value]) => mode === 'elaborate' || values.includes(value));
  if (!AskUserFormState.hasAnswer(answer) && !answer.note && !notes.length) return;
  return {
    values,
    labels: selected.map(option => option.label),
    ...(answer.custom?.selected && { customText: answer.custom.text }),
    ...(answer.text && { text: answer.text }),
    ...(answer.note && { note: answer.note }),
    ...(notes.length > 0 && { optionNotes: Object.fromEntries(notes) }),
  };
}

export function buildDetails(state: FormState, mode: FormMode): AskUserDetails {
  const answers: [string, AnswerDetails][] = [];
  const questions = state.questions.map(question => {
    const answer = state.answers[question.id];
    if (!answer) return questionDetails(question, 'skipped');
    const detail = answerDetails(question, answer, mode);
    if (detail) answers.push([question.id, detail]);
    let status: QuestionStatus = 'skipped';
    if (mode === 'elaborate' && (detail?.note || detail?.optionNotes)) status = 'needs_clarification';
    else if (AskUserFormState.hasAnswer(answer)) status = 'answered';
    else if (answer.deferred) status = 'deferred';
    return questionDetails(question, status);
  });

  return {
    cancelled: false,
    mode,
    ...(state.title !== undefined && { title: state.title }),
    questions,
    answers: Object.fromEntries(answers),
  };
}

export function buildCancelledDetails(form: NormalizedForm, reason: CancelReason): AskUserDetails {
  return {
    cancelled: true,
    cancelReason: reason,
    mode: 'submit',
    ...(form.title !== undefined && { title: form.title }),
    questions: form.questions.map(question => questionDetails(question, 'skipped')),
    answers: {},
  };
}

export function buildInvalidDetails(issues: ValidationIssue[]): AskUserDetails {
  return { cancelled: true, cancelReason: 'invalid_input', mode: 'submit', questions: [], answers: {}, issues };
}
