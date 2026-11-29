import { describe, expect, test } from 'bun:test';
import { Value } from 'typebox/value';
import { normalizeAskUserInput } from '../../../src/extensions/ask-user/normalize';
import { type AskUserInput, askUserSchema } from '../../../src/extensions/ask-user/schema';

const choice = {
  id: 'db',
  prompt: 'Which database?',
  options: [
    { value: 'sqlite', label: 'SQLite' },
    { value: 'postgres', label: 'Postgres' },
  ],
} satisfies AskUserInput['questions'][number];

function issuesFor(input: unknown) {
  const result = normalizeAskUserInput(input);
  if (result.ok) throw new Error('Expected invalid input');
  return result.issues;
}

function issuePaths(input: unknown) {
  return issuesFor(input).map(issue => issue.path);
}

describe('askUserSchema', () => {
  test('accepts all supported types and leaves choice and preview semantics to normalization', () => {
    expect(Value.Check(askUserSchema, { questions: [choice] })).toBe(true);
    for (const type of ['single', 'multi', 'preview', 'text']) {
      expect(Value.Check(askUserSchema, { questions: [{ id: 'x', prompt: 'Choose', type }] })).toBe(true);
    }
    expect(Value.Check(askUserSchema, { questions: [{ ...choice, type: 'preview' }] })).toBe(true);
  });

  test('requires at least one question and rejects unknown types', () => {
    expect(Value.Check(askUserSchema, {})).toBe(false);
    expect(Value.Check(askUserSchema, { questions: [] })).toBe(false);
    expect(Value.Check(askUserSchema, { questions: [{ ...choice, type: 'other' }] })).toBe(false);
  });
});

describe('normalizeAskUserInput', () => {
  test('defaults a minimal choice to single and does not recommend its options', () => {
    expect(normalizeAskUserInput({ questions: [choice] })).toEqual({
      ok: true,
      form: { questions: [{ ...choice, label: 'Q1', type: 'single', options: choice.options.map(option => ({ ...option, recommended: false })) }] },
    });
  });

  test('uses one-based default labels, trims keys and labels, and retains supplied metadata', () => {
    expect(
      normalizeAskUserInput({
        title: 'Project setup',
        questions: [
          { id: ' name ', prompt: 'Name?', type: 'text' },
          { ...choice, id: 'db-group', label: ' \t', type: 'multi', options: [{ ...choice.options[0], value: 'sqlite ', description: 'Local DB' }] },
          {
            ...choice,
            id: ' db ',
            label: ' Database ',
            type: 'preview',
            options: [{ value: ' sqlite ', label: 'SQLite', preview: 'file:\n  dev.db\n', recommended: true }],
          },
        ],
      }),
    ).toEqual({
      ok: true,
      form: {
        title: 'Project setup',
        questions: [
          { id: 'name', label: 'Q1', prompt: 'Name?', type: 'text', options: [] },
          {
            id: 'db-group',
            label: 'Q2',
            prompt: choice.prompt,
            type: 'multi',
            options: [{ value: 'sqlite', label: 'SQLite', description: 'Local DB', recommended: false }],
          },
          {
            id: 'db',
            label: 'Database',
            prompt: choice.prompt,
            type: 'preview',
            options: [{ value: 'sqlite', label: 'SQLite', preview: 'file:\n  dev.db\n', recommended: true }],
          },
        ],
      },
    });
  });

  test('omits a blank title and allows explicit empty options for text', () => {
    const question = { id: 'name', prompt: 'Name?', type: 'text', options: [] } satisfies AskUserInput['questions'][number];
    expect(normalizeAskUserInput({ title: ' \n', questions: [question] })).toEqual({
      ok: true,
      form: { questions: [{ ...question, label: 'Q1' }] },
    });
  });

  test('requires a non-empty questions array even for malformed inputs', () => {
    for (const input of [undefined, null, 1, 'input', [], {}, { questions: null }, { questions: {} }, { questions: [] }]) {
      expect(issuePaths(input)).toEqual(['questions']);
    }
  });

  test('reports each later duplicate id by name after trimming', () => {
    const issues = issuesFor({ questions: [choice, { ...choice, id: ' db ' }, choice] });
    expect(issues.map(issue => issue.path)).toEqual(['questions[1].id', 'questions[2].id']);
    for (const issue of issues) expect(issue.message).toContain('"db"');
  });

  test('rejects text questions with supplied choices', () => {
    expect(issuePaths({ questions: [{ ...choice, type: 'text' }] })).toEqual(['questions[0].options']);
  });

  test('reports a blank prompt, a missing preview, and whitespace-only preview together', () => {
    const [first, second] = choice.options;
    expect(issuePaths({ questions: [{ ...choice, prompt: ' \n', type: 'preview', options: [first, { ...second, preview: ' \t' }] }] })).toEqual([
      'questions[0].prompt',
      'questions[0].options[0].preview',
      'questions[0].options[1].preview',
    ]);
  });

  test('rejects blank ids and choice questions with missing or empty options', () => {
    expect(
      issuePaths({
        questions: [
          { id: ' \t', prompt: 'Default single?' },
          { id: 'multi', prompt: 'Multiple?', type: 'multi', options: [] },
          { id: 'preview', prompt: 'Preview?', type: 'preview' },
        ],
      }),
    ).toEqual(['questions[0].id', 'questions[0].options', 'questions[1].options', 'questions[2].options']);
  });

  test('rejects blank option values and labels and duplicate option values after trimming', () => {
    const issues = issuesFor({
      questions: [
        choice,
        {
          ...choice,
          id: 'other',
          options: [choice.options[0], { value: ' sqlite ', label: 'Also SQLite' }, { value: ' \t', label: ' \n' }],
        },
      ],
    });
    expect(issues.map(issue => issue.path)).toEqual([
      'questions[1].options[1].value',
      'questions[1].options[2].value',
      'questions[1].options[2].label',
    ]);
    expect(issues[0]?.message).toContain('"sqlite"');
  });

  test('rejects unknown or malformed question types without silently defaulting', () => {
    for (const type of ['other', '', null, 1]) {
      expect(issuePaths({ questions: [{ ...choice, type }] })).toEqual(['questions[0].type']);
    }
  });

  test('reports malformed nested entries and fields without throwing', () => {
    expect(
      issuePaths({
        title: 1,
        questions: [
          null,
          [],
          { options: 'no', label: 2 },
          { ...choice, options: [null, { value: 1, label: false, description: [], preview: 10, recommended: 'yes' }] },
        ],
      }),
    ).toEqual([
      'title',
      'questions[0]',
      'questions[1]',
      'questions[2].id',
      'questions[2].prompt',
      'questions[2].label',
      'questions[2].options',
      'questions[3].options[0]',
      'questions[3].options[1].value',
      'questions[3].options[1].label',
      'questions[3].options[1].description',
      'questions[3].options[1].preview',
      'questions[3].options[1].recommended',
    ]);
  });
});
