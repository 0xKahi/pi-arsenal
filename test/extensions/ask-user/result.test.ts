import { describe, expect, test } from 'bun:test';
import { AskUserFormState } from '../../../src/extensions/ask-user/state/form-state';
import { buildCancelledDetails, buildDetails, buildInvalidDetails } from '../../../src/extensions/ask-user/state/result';
import type { NormalizedForm } from '../../../src/extensions/ask-user/types';

const form: NormalizedForm = {
  title: 'Setup',
  questions: [
    {
      id: 'db',
      label: 'Database',
      prompt: 'Which database?',
      type: 'single',
      options: [
        { value: 'sqlite', label: 'SQLite', recommended: true },
        { value: 'pg', label: 'PostgreSQL', recommended: false },
      ],
    },
    { id: 'name', label: 'Name', prompt: 'Project name?', type: 'text', options: [] },
  ],
};

describe('ask_user result details', () => {
  test('answered single choice has option values and labels; deferred has no answer entry', () => {
    const selected = AskUserFormState.selectSingle(AskUserFormState.create(form), 'db', 'sqlite').state;
    const deferred = AskUserFormState.toggleDefer(selected, 'name').state;
    expect(buildDetails(deferred, 'submit')).toEqual({
      cancelled: false,
      mode: 'submit',
      title: 'Setup',
      questions: [
        { id: 'db', label: 'Database', prompt: 'Which database?', type: 'single', status: 'answered' },
        { id: 'name', label: 'Name', prompt: 'Project name?', type: 'text', status: 'deferred' },
      ],
      answers: { db: { values: ['sqlite'], labels: ['SQLite'] } },
    });
  });

  test('a question note without an answer is included, but its status is skipped on submit', () => {
    const state = AskUserFormState.saveNote(AskUserFormState.create(form), 'db', 'Check budget').state;
    const details = buildDetails(state, 'submit');
    expect(details.questions[0]?.status).toBe('skipped');
    expect(details.answers).toEqual({ db: { values: [], labels: [], note: 'Check budget' } });
    expect(buildDetails(state, 'elaborate').questions[0]?.status).toBe('needs_clarification');
  });

  test('unselected option notes are dropped on submit and kept on elaborate', () => {
    const start = AskUserFormState.create(form);
    const noted = AskUserFormState.saveOptionNote(start, 'db', 'pg', 'What about hosting?').state;
    expect(buildDetails(noted, 'submit').answers).toEqual({});
    const selected = AskUserFormState.selectSingle(noted, 'db', 'sqlite').state;
    const state = AskUserFormState.saveOptionNote(selected, 'db', 'sqlite', 'Check concurrency').state;
    const submit = buildDetails(state, 'submit');
    expect(submit.answers.db).toEqual({ values: ['sqlite'], labels: ['SQLite'], optionNotes: { sqlite: 'Check concurrency' } });
    const elaborate = buildDetails(state, 'elaborate');
    expect(elaborate.questions.map(question => question.status)).toEqual(['needs_clarification', 'skipped']);
    expect(elaborate.answers.db).toEqual({
      values: ['sqlite'],
      labels: ['SQLite'],
      optionNotes: { pg: 'What about hosting?', sqlite: 'Check concurrency' },
    });
  });

  test('only selected custom answers are serialized and text stays in its own field', () => {
    const text = AskUserFormState.saveText(AskUserFormState.create(form), 'name', 'pi-ask').state;
    const custom = AskUserFormState.saveCustom(text, 'db', 'MySQL').state;
    const elaborate = buildDetails(custom, 'elaborate');
    expect(elaborate.questions.map(question => question.status)).toEqual(['answered', 'answered']);
    expect(elaborate.answers).toEqual({
      db: { values: [], labels: [], customText: 'MySQL' },
      name: { values: [], labels: [], text: 'pi-ask' },
    });
    const selected = AskUserFormState.selectSingle(custom, 'db', 'sqlite').state;
    expect(buildDetails(selected, 'submit').answers.db).toEqual({ values: ['sqlite'], labels: ['SQLite'] });
  });

  test('cancellation retains the question list but never includes answers or notes', () => {
    const selected = AskUserFormState.selectSingle(AskUserFormState.create(form), 'db', 'sqlite').state;
    const noted = AskUserFormState.saveNote(selected, 'name', 'Check naming').state;
    const cancelled = buildCancelledDetails(noted, 'user');
    expect(cancelled).toMatchObject({ cancelled: true, cancelReason: 'user', title: 'Setup', mode: 'submit' });
    expect(cancelled.questions).toEqual(buildCancelledDetails(form, 'aborted').questions);
    expect(cancelled.questions.map(question => question.status)).toEqual(['skipped', 'skipped']);
    expect(cancelled.answers).toEqual({});
  });

  test('invalid results carry issues in place of questions or answers', () => {
    const issues = [{ path: 'questions[0].id', message: 'Must not be blank' }];
    expect(buildInvalidDetails(issues)).toEqual({
      cancelled: true,
      cancelReason: 'invalid_input',
      mode: 'submit',
      questions: [],
      answers: {},
      issues,
    });
  });
});
