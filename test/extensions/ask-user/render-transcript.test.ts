import { describe, expect, test } from 'bun:test';
import type { AgentToolResult, Theme } from '@earendil-works/pi-coding-agent';
import type { AskUserInput } from '../../../src/extensions/ask-user/schema';
import { AskUserFormState } from '../../../src/extensions/ask-user/state/form-state';
import { buildCancelledDetails, buildDetails, buildInvalidDetails } from '../../../src/extensions/ask-user/state/result';
import type { AskUserDetails, NormalizedForm } from '../../../src/extensions/ask-user/types';
import { renderAskUserCall, renderAskUserResult } from '../../../src/extensions/ask-user/ui/render-transcript';

const theme = {
  bold: (text: string) => `<b>${text}</b>`,
  fg: (color: string, text: string) => `<${color}>${text}</${color}>`,
} as Theme;

const form: NormalizedForm = {
  questions: [
    { id: 'db', label: 'Database', prompt: 'Which database?', type: 'multi', options: [{ value: 'sqlite', label: 'SQLite', recommended: false }] },
    { id: 'deploy', label: 'Deploy', prompt: 'Where to deploy?', type: 'text', options: [] },
  ],
};

function resultLines(details?: AskUserDetails, isPartial = false): readonly string[] {
  const result = { content: [], details } as AgentToolResult<AskUserDetails>;
  return renderAskUserResult(result, { expanded: false, isPartial }, theme).render(120);
}

describe('ask_user transcript', () => {
  test('renders the call count and labels only', () => {
    const call = renderAskUserCall(
      {
        title: 'Not shown',
        questions: [
          { id: 'db', label: ' Database ', prompt: 'Which database?', options: [{ value: 'sqlite', label: 'SQLite' }] },
          { id: 'deploy', prompt: 'Where to deploy?', type: 'text' },
        ],
      },
      theme,
    );
    expect(call.render(120)).toEqual(['<toolTitle><b>ask_user</b></toolTitle> 2 question(s) (Database, Q2)']);
  });

  test('tolerates partial arguments, including missing or incomplete questions', () => {
    expect(renderAskUserCall({} as AskUserInput, theme).render(120)).toEqual(['<toolTitle><b>ask_user</b></toolTitle> 0 question(s)']);
    const partial = { questions: [{ label: 'Working' }, null, { label: 2 }] } as unknown as AskUserInput;
    expect(renderAskUserCall(partial, theme).render(120)).toEqual(['<toolTitle><b>ask_user</b></toolTitle> 3 question(s) (Working, Q2, Q3)']);
  });

  test('renders an answered database and deferred deployment', () => {
    const answered = AskUserFormState.selectSingle(AskUserFormState.create(form), 'db', 'sqlite').state;
    const deferred = AskUserFormState.toggleDefer(answered, 'deploy').state;
    expect(resultLines(buildDetails(deferred, 'submit'))).toEqual([
      '<success>✓ Database:</success> SQLite',
      '<mdHeading>⏸ Deploy:</mdHeading> deferred',
    ]);
  });

  test('renders selected custom text, text answers and skipped questions', () => {
    const selected = AskUserFormState.toggleMulti(AskUserFormState.create(form), 'db', 'sqlite').state;
    const custom = AskUserFormState.saveCustom(selected, 'db', 'Also MySQL').state;
    expect(resultLines(buildDetails(custom, 'submit'))).toEqual([
      '<success>✓ Database:</success> SQLite, Also MySQL',
      '<warning>\uf517 Deploy:</warning> skipped',
    ]);
    const answered = AskUserFormState.saveText(custom, 'deploy', 'EU\nregion').state;
    expect(resultLines(buildDetails(answered, 'submit'))).toEqual([
      '<success>✓ Database:</success> SQLite, Also MySQL',
      '<success>✓ Deploy:</success> EU region',
    ]);
  });

  test('renders elaboration status', () => {
    const state = AskUserFormState.saveNote(AskUserFormState.create(form), 'db', 'What about the license?').state;
    expect(resultLines(buildDetails(state, 'elaborate'))).toEqual([
      '<muted>Elaborate requested</muted>',
      '<accent>? Database:</accent> needs clarification',
      '<warning>\uf517 Deploy:</warning> skipped',
    ]);
  });

  test('renders cancellation as a single warning', () => {
    expect(resultLines(buildCancelledDetails(form, 'user'))).toEqual(['<warning>Cancelled</warning>']);
    expect(resultLines(buildCancelledDetails(form, 'non_interactive'))).toEqual(['<warning>Cancelled (interactive input unavailable)</warning>']);
  });

  test('renders invalid input and missing details as warnings', () => {
    expect(resultLines(buildInvalidDetails([{ path: 'questions', message: 'Expected a non-empty array' }]))).toEqual([
      '<warning>Invalid input (1 issue)</warning>',
    ]);
    expect(resultLines()).toEqual(['<warning>Invalid input</warning>']);
  });

  test('renders partial results as waiting, not invalid', () => {
    expect(resultLines(undefined, true)).toEqual(['<muted>Waiting for answers…</muted>']);
  });
});
