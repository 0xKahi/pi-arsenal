import { describe, expect, test } from 'bun:test';
import { AskUserFormState } from '../../../src/extensions/ask-user/state/form-state';
import type { FormState, NormalizedOption } from '../../../src/extensions/ask-user/types';

const options: NormalizedOption[] = [
  { value: 'sqlite', label: 'SQLite', recommended: true },
  { value: 'pg', label: 'PostgreSQL', recommended: false },
  { value: 'duck', label: 'DuckDB', recommended: false },
];

function createState() {
  return AskUserFormState.create({
    title: 'Setup',
    questions: [
      { id: 'db', label: 'Database', prompt: 'Which database?', type: 'single', options },
      { id: 'targets', label: 'Targets', prompt: 'Which targets?', type: 'multi', options },
      { id: 'name', label: 'Name', prompt: 'Project name?', type: 'text', options: [] },
    ],
  });
}

function answer(state: FormState, id: string) {
  const answer = state.answers[id];
  if (!answer) throw new Error(`Missing answer state for ${id}`);
  return answer;
}

describe('ask_user form state', () => {
  test('initializes each question without selecting even a recommended option', () => {
    const state = createState();
    expect(state.answers).toEqual({
      db: { selected: [], optionNotes: {}, deferred: false },
      targets: { selected: [], optionNotes: {}, deferred: false },
      name: { selected: [], optionNotes: {}, deferred: false },
    });
    expect(state.dismissArmed).toBe(false);
    expect(AskUserFormState.isDirty(state)).toBe(false);
  });

  test('single choice: Enter selects and advances, Space selects or clears without advancing', () => {
    const first = AskUserFormState.toggleSingle(createState(), 'db', 'sqlite');
    expect(first.advance).toBe(false);
    expect(answer(first.state, 'db').selected).toEqual(['sqlite']);
    const second = AskUserFormState.selectSingle(first.state, 'db', 'pg');
    expect(second.advance).toBe(true);
    expect(answer(second.state, 'db').selected).toEqual(['pg']);
    const cleared = AskUserFormState.toggleSingle(second.state, 'db', 'pg');
    expect(cleared.advance).toBe(false);
    expect(answer(cleared.state, 'db').selected).toEqual([]);
  });

  test('multi choice: digits 1 and 3 toggle without advancing and preserve supplied option order', () => {
    const start = createState();
    const one = AskUserFormState.toggleMulti(start, 'targets', 'sqlite');
    const three = AskUserFormState.toggleMulti(one.state, 'targets', 'duck');
    expect(one.advance).toBe(false);
    expect(three.advance).toBe(false);
    expect(answer(three.state, 'targets').selected).toEqual(['sqlite', 'duck']);
    const reversed = AskUserFormState.toggleMulti(AskUserFormState.toggleMulti(start, 'targets', 'duck').state, 'targets', 'sqlite');
    expect(answer(reversed.state, 'targets').selected).toEqual(['sqlite', 'duck']);
    // Enter on a supplied multi-choice option advances in the UI without a state transition.
    expect(answer(AskUserFormState.toggleMulti(three.state, 'targets', 'sqlite').state, 'targets').selected).toEqual(['duck']);
  });

  test('saving single-choice custom text replaces options and advances; selecting an option keeps the custom text', () => {
    const initial = AskUserFormState.selectSingle(createState(), 'db', 'pg').state;
    const saved = AskUserFormState.saveCustom(initial, 'db', 'MySQL');
    expect(saved.advance).toBe(true);
    expect(answer(saved.state, 'db')).toMatchObject({ selected: [], custom: { text: 'MySQL', selected: true } });
    const option = AskUserFormState.selectSingle(saved.state, 'db', 'sqlite').state;
    expect(answer(option, 'db')).toMatchObject({ selected: ['sqlite'], custom: { text: 'MySQL', selected: false } });
    const custom = AskUserFormState.toggleCustomSelected(option, 'db');
    expect(custom.advance).toBe(false);
    expect(answer(custom.state, 'db')).toMatchObject({ selected: [], custom: { text: 'MySQL', selected: true } });
    const deselected = AskUserFormState.toggleCustomSelected(custom.state, 'db').state;
    expect(AskUserFormState.hasAnswer(answer(deselected, 'db'))).toBe(false);
    expect(AskUserFormState.isDirty(deselected)).toBe(true);
  });

  test('multi-choice custom text can coexist with options, be toggled, or be removed with blank text', () => {
    const initial = AskUserFormState.toggleMulti(createState(), 'targets', 'sqlite').state;
    const saved = AskUserFormState.saveCustom(initial, 'targets', 'Custom target');
    expect(saved.advance).toBe(false);
    expect(answer(saved.state, 'targets')).toMatchObject({ selected: ['sqlite'], custom: { text: 'Custom target', selected: true } });
    const deselected = AskUserFormState.toggleCustomSelected(saved.state, 'targets');
    expect(deselected.advance).toBe(false);
    expect(answer(deselected.state, 'targets')).toMatchObject({ selected: ['sqlite'], custom: { text: 'Custom target', selected: false } });
    const cleared = AskUserFormState.saveCustom(saved.state, 'targets', ' \n ');
    expect(cleared.advance).toBe(false);
    expect(answer(cleared.state, 'targets').custom).toBeUndefined();
    expect(answer(cleared.state, 'targets').selected).toEqual(['sqlite']);
  });

  test('option and question notes do not change selections or count as answers; blank notes remove them', () => {
    const initial = createState();
    const optionNote = AskUserFormState.saveOptionNote(initial, 'db', 'pg', 'Check extensions');
    expect(optionNote.advance).toBe(false);
    expect(answer(optionNote.state, 'db')).toMatchObject({ selected: [], optionNotes: { pg: 'Check extensions' } });
    expect(AskUserFormState.hasAnswer(answer(optionNote.state, 'db'))).toBe(false);
    expect(AskUserFormState.isDirty(optionNote.state)).toBe(true);
    const note = AskUserFormState.saveNote(optionNote.state, 'db', 'Check budget');
    expect(note.advance).toBe(false);
    expect(AskUserFormState.hasAnswer(answer(note.state, 'db'))).toBe(false);
    const cleared = AskUserFormState.saveOptionNote(AskUserFormState.saveNote(note.state, 'db', ' ').state, 'db', 'pg', '').state;
    expect(answer(cleared, 'db').note).toBeUndefined();
    expect(answer(cleared, 'db').optionNotes).toEqual({});
    expect(AskUserFormState.isDirty(cleared)).toBe(false);
    expect(AskUserFormState.isDirty(AskUserFormState.saveNote(initial, 'db', 'Note only').state)).toBe(true);
  });

  test('defer clears options and custom text, retains notes, and advances only when deferring', () => {
    let state = AskUserFormState.toggleMulti(createState(), 'targets', 'sqlite').state;
    state = AskUserFormState.saveCustom(state, 'targets', 'Custom target').state;
    state = AskUserFormState.saveNote(state, 'targets', 'Check budget').state;
    state = AskUserFormState.saveOptionNote(state, 'targets', 'sqlite', 'Check extensions').state;
    const deferred = AskUserFormState.toggleDefer(state, 'targets');
    expect(deferred.advance).toBe(true);
    expect(answer(deferred.state, 'targets')).toEqual({
      selected: [],
      deferred: true,
      note: 'Check budget',
      optionNotes: { sqlite: 'Check extensions' },
    });
    const undeferred = AskUserFormState.toggleDefer(deferred.state, 'targets');
    expect(undeferred.advance).toBe(false);
    expect(answer(undeferred.state, 'targets').deferred).toBe(false);
    expect(AskUserFormState.hasAnswer(answer(undeferred.state, 'targets'))).toBe(false);
  });

  test('note edits leave deferred state intact; selecting or saving an answer clears it', () => {
    const deferred = AskUserFormState.toggleDefer(createState(), 'db').state;
    expect(AskUserFormState.isDirty(deferred)).toBe(true);
    const noted = AskUserFormState.saveOptionNote(AskUserFormState.saveNote(deferred, 'db', 'Later').state, 'db', 'pg', 'Check').state;
    expect(answer(noted, 'db').deferred).toBe(true);
    expect(answer(AskUserFormState.selectSingle(noted, 'db', 'pg').state, 'db').deferred).toBe(false);
    expect(answer(AskUserFormState.toggleSingle(noted, 'db', 'pg').state, 'db').deferred).toBe(false);
    expect(answer(AskUserFormState.saveCustom(noted, 'db', 'MySQL').state, 'db').deferred).toBe(false);
    expect(
      answer(AskUserFormState.toggleMulti(AskUserFormState.toggleDefer(noted, 'targets').state, 'targets', 'sqlite').state, 'targets').deferred,
    ).toBe(false);
  });

  test('text saves and advances; defer and blank saves both remove the text', () => {
    const deferred = AskUserFormState.toggleDefer(createState(), 'name').state;
    const saved = AskUserFormState.saveText(deferred, 'name', 'pi-ask\nProject');
    expect(saved.advance).toBe(true);
    expect(answer(saved.state, 'name')).toMatchObject({ text: 'pi-ask\nProject', deferred: false });
    expect(AskUserFormState.isDirty(saved.state)).toBe(true);
    expect(answer(AskUserFormState.toggleDefer(saved.state, 'name').state, 'name').text).toBeUndefined();
    const cleared = AskUserFormState.saveText(saved.state, 'name', ' ');
    expect(cleared.advance).toBe(false);
    expect(answer(cleared.state, 'name').text).toBeUndefined();
    expect(AskUserFormState.isDirty(cleared.state)).toBe(false);
  });

  test('transitions leave the original maps and arrays unchanged', () => {
    const initial = createState();
    const db = answer(initial, 'db');
    Object.freeze(db.selected);
    Object.freeze(db.optionNotes);
    Object.freeze(db);
    Object.freeze(initial.answers);
    Object.freeze(initial);
    const selected = AskUserFormState.selectSingle(initial, 'db', 'pg').state;
    const noted = AskUserFormState.saveOptionNote(selected, 'db', 'pg', 'Check').state;
    const armed = AskUserFormState.setDismissArmed(noted, true);
    expect(selected).not.toBe(initial);
    expect(selected.answers).not.toBe(initial.answers);
    expect(db.selected).toEqual([]);
    expect(answer(selected, 'db').optionNotes).toEqual({});
    expect(armed.dismissArmed).toBe(true);
    expect(noted.dismissArmed).toBe(false);
    expect(AskUserFormState.isDirty(AskUserFormState.setDismissArmed(initial, true))).toBe(false);
  });
});
