import type { AgentToolResult, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { normalizeAskUserInput } from './normalize';
import { askUserSchema } from './schema';
import { AskUserFormatter } from './state/format';
import { buildCancelledDetails, buildDetails, buildInvalidDetails } from './state/result';
import { ASK_USER_TOOL_NAME, type AskUserDetails } from './types';
import type { OpenAskForm } from './ui/form-host';
import { openAskForm } from './ui/open-ask-form';
import { renderAskUserCall, renderAskUserResult } from './ui/render-transcript';

export interface AskUserToolDependencies {
  isEnabled: () => boolean;
  openForm?: OpenAskForm;
}

function textResult(text: string, details: AskUserDetails): AgentToolResult<AskUserDetails> {
  return { content: [{ type: 'text', text }], details };
}

export function createAskUserTool(deps: AskUserToolDependencies): ToolDefinition<typeof askUserSchema, AskUserDetails> {
  return {
    name: ASK_USER_TOOL_NAME,
    label: 'Ask User',
    description: 'Ask the user to own consequential or ambiguous decisions through a structured form with single, multi, preview, or text questions.',
    promptSnippet: 'ask_user({title?, questions[]}): ask the user to make consequential or ambiguous decisions',
    promptGuidelines: [
      'Use ask_user for consequential or ambiguous decisions the user should own, not for trivial questions or facts you can determine yourself.',
      'Batch related questions in one ask_user call and mark a sensible option as recommended.',
    ],
    parameters: askUserSchema,
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      if (!deps.isEnabled()) throw new Error('ask_user is disabled');

      const normalized = normalizeAskUserInput(params);
      if (!normalized.ok) {
        return textResult(AskUserFormatter.invalidText(normalized.issues), buildInvalidDetails(normalized.issues));
      }

      const { form } = normalized;
      if (ctx.mode !== 'tui') {
        return textResult(AskUserFormatter.fallbackText(form), buildCancelledDetails(form, 'non_interactive'));
      }

      const { outcome, state } = await (deps.openForm ?? openAskForm)(ctx, form, signal);
      if (outcome === 'submit' || outcome === 'elaborate') {
        const details = buildDetails(state, outcome);
        return textResult(AskUserFormatter.resultText(state, details), details);
      }

      const reason = outcome === 'cancel' ? 'user' : 'aborted';
      if (outcome === 'cancel') ctx.abort();
      return textResult(AskUserFormatter.cancelledText(reason), buildCancelledDetails(form, reason));
    },
    renderCall: renderAskUserCall,
    renderResult: renderAskUserResult,
  };
}
