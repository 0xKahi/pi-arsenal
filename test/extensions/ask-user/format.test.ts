import { describe, expect, test } from 'bun:test';
import { AskUserFormState } from '../../../src/extensions/ask-user/state/form-state';
import { AskUserFormatter } from '../../../src/extensions/ask-user/state/format';
import { buildDetails } from '../../../src/extensions/ask-user/state/result';
import type { NormalizedForm, NormalizedQuestion } from '../../../src/extensions/ask-user/types';

const deploy: NormalizedQuestion = {
  id: 'deploy',
  label: 'Deploy',
  prompt: 'Where should we deploy?',
  type: 'multi',
  options: [
    { value: 'fly', label: 'Fly.io', recommended: true },
    { value: 'railway', label: 'Railway', recommended: false },
  ],
};

const name: NormalizedQuestion = { id: 'name', label: 'Name', prompt: 'Project name?', type: 'text', options: [] };
const form: NormalizedForm = { title: 'Setup', questions: [deploy, name] };

describe('ask_user model-facing result text', () => {
  test('skipped questions share one instruction header and list each recommended label and note', () => {
    const state = AskUserFormState.saveNote(AskUserFormState.create(form), 'deploy', 'Avoid prepaid plans.').state;
    expect(AskUserFormatter.resultText(state, buildDetails(state, 'submit'))).toBe(`ask_user: Setup

Skipped - the user has no preference. Choose sensibly, prefer the recommended option, and state your choice:
  Deploy (recommended: Fly.io)
    note: Avoid prepaid plans.
  Name`);
  });

  test('answered, skipped, and deferred sections appear in that order with each instruction stated once', () => {
    const logs: NormalizedQuestion = { ...deploy, id: 'logs', label: 'Logging', type: 'single' };
    let state = AskUserFormState.create({ questions: [name, deploy, logs] });
    state = AskUserFormState.saveText(state, 'name', 'pi-ask').state;
    state = AskUserFormState.toggleDefer(state, 'deploy').state;
    const text = AskUserFormatter.resultText(state, buildDetails(state, 'submit'));
    expect(text.indexOf('Name: pi-ask')).toBeLessThan(text.indexOf('Skipped -'));
    expect(text.indexOf('Skipped -')).toBeLessThan(text.indexOf('Deferred -'));
    expect(text.match(/Skipped -/g)).toHaveLength(1);
    expect(text).toContain('  Logging (recommended: Fly.io)');
  });

  test('answered questions show option labels, custom text, free text, and question notes', () => {
    let state = AskUserFormState.create({ questions: [deploy, name] });
    state = AskUserFormState.toggleMulti(state, 'deploy', 'railway').state;
    state = AskUserFormState.toggleMulti(state, 'deploy', 'fly').state;
    state = AskUserFormState.saveCustom(state, 'deploy', 'Self-hosted').state;
    state = AskUserFormState.saveText(state, 'name', 'pi-ask').state;
    state = AskUserFormState.saveNote(state, 'name', 'Use lowercase.').state;
    expect(AskUserFormatter.resultText(state, buildDetails(state, 'submit'))).toBe(`ask_user
Deploy: Fly.io, Railway, Self-hosted
Name: pi-ask
  note: Use lowercase.`);
  });

  test('deferred questions reproduce the prompt, options and all notes for an end-of-turn manual handoff', () => {
    let state = AskUserFormState.saveText(AskUserFormState.create(form), 'name', 'pi-ask').state;
    state = AskUserFormState.saveNote(state, 'deploy', 'Need to check pricing.').state;
    state = AskUserFormState.saveOptionNote(state, 'deploy', 'railway', 'What is the free tier?').state;
    state = AskUserFormState.toggleDefer(state, 'deploy').state;
    expect(AskUserFormatter.resultText(state, buildDetails(state, 'submit'))).toBe(`ask_user: Setup
Name: pi-ask

Deferred - the user has not decided. Do not assume an answer. Continue only work that does not depend on it, then ask these in chat at the end of your turn:
  deploy: Where should we deploy?
    - fly: Fly.io (recommended)
    - railway: Railway - note: What is the free tier?
    - (or the user's own answer)
    note: Need to check pricing.`);
  });

  test('elaborate lists notes with their context and tells the model to clarify before re-asking', () => {
    let state = AskUserFormState.saveText(AskUserFormState.create(form), 'name', 'pi-ask').state;
    state = AskUserFormState.saveNote(state, 'deploy', 'Compare costs.').state;
    state = AskUserFormState.saveOptionNote(state, 'deploy', 'railway', 'What is the free tier?').state;
    expect(AskUserFormatter.resultText(state, buildDetails(state, 'elaborate'))).toBe(`Clarifications:
- Deploy (Where should we deploy?): Compare costs.
- Deploy (Where should we deploy?), option Railway (railway): What is the free tier?
Answer these clarifications first, then re-ask only unresolved questions with ask_user, preserving answered ones.

ask_user: Setup
Name: pi-ask`);
  });

  test('cancellation and abort do not signal approval', () => {
    expect(AskUserFormatter.cancelledText('user')).toBe('User cancelled the question form. Nothing was approved.');
    expect(AskUserFormatter.cancelledText('aborted')).toBe('The question form was aborted. Nothing was approved.');
  });

  test('non-interactive fallback tells the model to ask every question manually', () => {
    expect(
      AskUserFormatter.fallbackText(form),
    ).toBe(`ask_user: Interactive input is unavailable (not in interactive TUI mode). Ask the user these questions manually in chat:
  deploy: Where should we deploy?
    - fly: Fly.io (recommended)
    - railway: Railway
    - (or the user's own answer)
  name: Project name?
    (free-text answer)`);
  });

  test('invalid input lists every issue and tells the model to retry', () => {
    expect(
      AskUserFormatter.invalidText([
        { path: 'questions[0].id', message: 'Must not be blank' },
        { path: 'questions[1].options', message: 'Must not be provided for text questions' },
      ]),
    ).toBe(`ask_user: invalid input. Fix these issues and call again:
- questions[0].id: Must not be blank
- questions[1].options: Must not be provided for text questions`);
  });
});
