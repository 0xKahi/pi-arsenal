import type { AgentToolResult, Theme, ToolRenderResultOptions } from '@earendil-works/pi-coding-agent';
import type { Component } from '@earendil-works/pi-tui';
import { fitLine } from '../../../libs/modal/text';
import type { AskUserInput } from '../schema';
import { ASK_USER_TOOL_NAME, type AskUserDetails } from '../types';
import { statusLine } from './ask-style';

function transcript(lines: string[]): Component {
  return {
    render: width => lines.map(line => fitLine(line.replace(/[\r\n]+/g, ' '), width)),
    invalidate: () => undefined,
  };
}

export function renderAskUserCall(args: AskUserInput, theme: Theme, _context?: unknown): Component {
  const questions = Array.isArray(args?.questions) ? args.questions : [];
  const labels = Array.from(questions, (question, index) => (typeof question?.label === 'string' && question.label.trim()) || `Q${index + 1}`);
  const title = theme.fg('toolTitle', theme.bold(ASK_USER_TOOL_NAME));
  return transcript([`${title} ${questions.length} question(s)${labels.length ? ` (${labels.join(', ')})` : ''}`]);
}

export function renderAskUserResult(
  result: AgentToolResult<AskUserDetails>,
  options: ToolRenderResultOptions,
  theme: Theme,
  _context?: unknown,
): Component {
  if (options.isPartial) return transcript([theme.fg('muted', 'Waiting for answers…')]);

  const { details } = result;
  if (!details || (details.cancelled && details.cancelReason === 'invalid_input')) {
    const count = details?.issues?.length;
    const suffix = count === undefined ? '' : ` (${count} ${count === 1 ? 'issue' : 'issues'})`;
    return transcript([theme.fg('warning', `Invalid input${suffix}`)]);
  }
  if (details.cancelled) {
    const suffix = details.cancelReason === 'non_interactive' ? ' (interactive input unavailable)' : '';
    return transcript([theme.fg('warning', `Cancelled${suffix}`)]);
  }

  const lines = details.mode === 'elaborate' ? [theme.fg('muted', 'Elaborate requested')] : [];
  for (const { id, label, status } of details.questions) {
    switch (status) {
      case 'answered': {
        const answer = Object.hasOwn(details.answers, id) ? details.answers[id] : undefined;
        const labels = [...(answer?.labels ?? [])];
        if (answer?.customText) labels.push(answer.customText);
        lines.push(statusLine(theme, status, label, answer?.text ?? labels.join(', ')));
        break;
      }
      case 'skipped':
        lines.push(statusLine(theme, status, label, 'skipped'));
        break;
      case 'deferred':
        lines.push(statusLine(theme, status, label, 'deferred'));
        break;
      case 'needs_clarification':
        lines.push(statusLine(theme, status, label, 'needs clarification'));
        break;
    }
  }
  return transcript(lines);
}
