import { describe, expect, it, mock } from 'bun:test';
import type { ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import { createAskUserTool } from '../../../src/extensions/ask-user/ask-user.tool';
import { type AskUserInput, askUserSchema } from '../../../src/extensions/ask-user/schema';
import { AskUserFormState } from '../../../src/extensions/ask-user/state/form-state';
import type { OpenAskForm } from '../../../src/extensions/ask-user/ui/form-host';
import { renderAskUserCall, renderAskUserResult } from '../../../src/extensions/ask-user/ui/render-transcript';

const input: AskUserInput = {
  title: 'Project setup',
  questions: [
    { id: 'db', label: 'Database', prompt: 'Which database?', options: [{ value: 'sqlite', label: 'SQLite', recommended: true }] },
    { id: 'deploy', prompt: 'When should we deploy?', options: [{ value: 'now', label: 'Now' }] },
  ],
};

function setup({
  enabled = true,
  mode = 'tui',
  outcome = 'submit',
}: {
  enabled?: boolean;
  mode?: ExtensionToolContext['mode'];
  outcome?: Awaited<ReturnType<OpenAskForm>>['outcome'];
} = {}) {
  const abort = mock(() => {});
  const ctx = { mode, abort, ui: {} } as unknown as ExtensionToolContext;
  const openForm = mock<OpenAskForm>(async (_ctx, form) => {
    const { state } = AskUserFormState.selectSingle(AskUserFormState.create(form), 'db', 'sqlite');
    return { outcome, state: AskUserFormState.saveOptionNote(state, 'deploy', 'now', 'What is the rollback plan?').state };
  });
  const tool = createAskUserTool({ isEnabled: () => enabled, openForm });
  return { tool, ctx, abort, openForm };
}

describe('ask_user execute', () => {
  it('throws when disabled before validating or opening a form', async () => {
    const { tool, ctx, abort, openForm } = setup({ enabled: false });
    await expect(tool.execute('call', { questions: [] }, undefined, undefined, ctx)).rejects.toThrow('ask_user is disabled');
    expect(openForm).not.toHaveBeenCalled();
    expect(abort).not.toHaveBeenCalled();
  });

  it('returns all validation issues without opening a form', async () => {
    const { tool, ctx, abort, openForm } = setup();
    const result = await tool.execute(
      'call',
      {
        questions: [{ id: 'preview', type: 'preview', prompt: ' ', options: [{ value: 'one', label: 'One' }] }],
      },
      undefined,
      undefined,
      ctx,
    );
    expect(result.details).toMatchObject({ cancelled: true, cancelReason: 'invalid_input', answers: {} });
    expect(result.details.issues?.map(issue => issue.path)).toEqual(['questions[0].prompt', 'questions[0].options[0].preview']);
    expect(result.content).toEqual([
      {
        type: 'text',
        text: expect.stringMatching(/Fix these issues and call again:[\s\S]*questions\[0\]\.prompt[\s\S]*questions\[0\]\.options\[0\]\.preview/),
      },
    ]);
    expect(openForm).not.toHaveBeenCalled();
    expect(abort).not.toHaveBeenCalled();
  });

  it.each(['print', 'rpc', 'json'] as const)('lists all questions and options for manual asking in %s mode', async mode => {
    const { tool, ctx, abort, openForm } = setup({ mode });
    const result = await tool.execute('call', input, undefined, undefined, ctx);
    expect(result.details).toMatchObject({ cancelled: true, cancelReason: 'non_interactive', answers: {} });
    expect(result.details.questions.map(question => question.id)).toEqual(['db', 'deploy']);
    expect(result.content).toEqual([
      {
        type: 'text',
        text: expect.stringMatching(
          /Interactive input is unavailable[^\n]*Ask the user these questions manually in chat:[\s\S]*Which database\?[\s\S]*sqlite: SQLite[\s\S]*When should we deploy\?[\s\S]*now: Now/,
        ),
      },
    ]);
    expect(openForm).not.toHaveBeenCalled();
    expect(abort).not.toHaveBeenCalled();
  });

  it('uses the default opener in TUI mode and honors a pre-aborted signal', async () => {
    const { ctx, abort } = setup();
    const tool = createAskUserTool({ isEnabled: () => true });
    const result = await tool.execute('call', input, AbortSignal.abort(), undefined, ctx);
    expect(result.details).toMatchObject({ cancelled: true, cancelReason: 'aborted', answers: {} });
    expect(abort).not.toHaveBeenCalled();
  });

  it('submits answers and passes the context, normalized form, and signal to the opener', async () => {
    const { tool, ctx, abort, openForm } = setup();
    const signal = new AbortController().signal;
    const result = await tool.execute('call', input, signal, undefined, ctx);
    expect(openForm).toHaveBeenCalledTimes(1);
    expect(openForm.mock.calls[0]?.[0]).toBe(ctx);
    expect(openForm.mock.calls[0]?.[1].questions[1]).toMatchObject({ id: 'deploy', label: 'Q2', type: 'single' });
    expect(openForm.mock.calls[0]?.[2]).toBe(signal);
    expect(result.details).toMatchObject({ cancelled: false, mode: 'submit', title: 'Project setup' });
    expect(result.details.answers).toEqual({ db: { values: ['sqlite'], labels: ['SQLite'] } });
    expect(result.content).toEqual([{ type: 'text', text: expect.stringContaining('Database: SQLite') }]);
    expect(abort).not.toHaveBeenCalled();
  });

  it('returns clarification instructions and retains notes in elaborate mode', async () => {
    const { tool, ctx, abort } = setup({ outcome: 'elaborate' });
    const result = await tool.execute('call', input, undefined, undefined, ctx);
    expect(result.details).toMatchObject({ cancelled: false, mode: 'elaborate' });
    expect(result.details.questions[1]?.status).toBe('needs_clarification');
    expect(result.details.answers.deploy?.optionNotes).toEqual({ now: 'What is the rollback plan?' });
    expect(result.content).toEqual([
      {
        type: 'text',
        text: expect.stringContaining(
          'option Now (now): What is the rollback plan?\nAnswer these clarifications first, then re-ask only unresolved questions',
        ),
      },
    ]);
    expect(abort).not.toHaveBeenCalled();
  });

  it('discards answers and aborts the run once when the user cancels', async () => {
    const { tool, ctx, abort } = setup({ outcome: 'cancel' });
    const result = await tool.execute('call', input, undefined, undefined, ctx);
    expect(result.details).toMatchObject({ cancelled: true, cancelReason: 'user', answers: {} });
    expect(result.content).toEqual([{ type: 'text', text: 'User cancelled the question form. Nothing was approved.' }]);
    expect(abort).toHaveBeenCalledTimes(1);
  });

  it('discards answers without calling abort again after an external abort', async () => {
    const { tool, ctx, abort } = setup({ outcome: 'abort' });
    const result = await tool.execute('call', input, undefined, undefined, ctx);
    expect(result.details).toMatchObject({ cancelled: true, cancelReason: 'aborted', answers: {} });
    expect(result.content).toEqual([{ type: 'text', text: 'The question form was aborted. Nothing was approved.' }]);
    expect(abort).not.toHaveBeenCalled();
  });
});

it('exposes the schema and keeps prompt guidance to when and how to ask', () => {
  const { tool } = setup();
  expect(tool.parameters).toBe(askUserSchema);
  expect(tool.renderCall).toBe(renderAskUserCall);
  expect(tool.renderResult).toBe(renderAskUserResult);
  expect(tool.promptSnippet).toContain('ask_user');
  expect(tool.description).toContain('consequential or ambiguous decisions');
  const guidance = tool.promptGuidelines?.join('\n') ?? '';
  expect(guidance).toMatch(/consequential or ambiguous decisions the user should own[^\n]*not for trivial[^\n]*determine yourself/);
  expect(guidance).toMatch(/Batch related questions[^\n]*recommended/);
  // Outcome handling (skipped/deferred/elaborate/cancelled) lives in the result text, not the system prompt.
  expect(guidance).not.toMatch(/Skipped|Deferred|Elaborate|Cancelled/);
});
