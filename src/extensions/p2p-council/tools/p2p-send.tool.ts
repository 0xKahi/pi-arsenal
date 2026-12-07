import { dye } from '@0xkahi/cli-dye';
import type { AgentToolResult } from '@earendil-works/pi-agent-core';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Text } from '@earendil-works/pi-tui';
import { Type } from 'typebox';
import { formatPreview } from '../communication-presentation.ts';
import { memberNames, notConnectedResult, type P2pStateSource, resolveState, textResult } from './tool-helpers.ts';

export interface P2pSendDetails {
  to: string;
  triggerTurn: boolean;
  deliveredToPane?: boolean;
  error?: string;
}

export const P2pSendToolName = 'p2p_send';

export const p2pSendSchema = Type.Object({
  to: Type.String({ description: 'Target agent name (see p2p_ls for connected members)' }),
  message: Type.String({ description: 'Message content' }),
  triggerTurn: Type.Boolean({
    description: 'Set true to start an agent turn on the receiver once idle; set false to deliver as a steer without starting a turn.',
  }),
});

export function createP2pSendTool(source: P2pStateSource): ToolDefinition<typeof p2pSendSchema, P2pSendDetails | Record<string, unknown>> {
  return {
    name: P2pSendToolName,
    label: 'p2p send',
    description: 'Send a message to a connected council peer without waiting for a reply.',
    promptSnippet: 'p2p_send({to, message, triggerTurn}): fire-and-forget message to any council peer',
    promptGuidelines: [
      'Need autonomous work done? → `p2p_send(triggerTurn: true)` • Need to notify or steer without starting a turn? → `p2p_send(triggerTurn: false)`',
    ],
    parameters: p2pSendSchema,
    async execute(_toolCallId, params): Promise<AgentToolResult<Record<string, unknown>>> {
      const state = resolveState(source);
      if (!state?.isConnected()) return notConnectedResult();

      const triggerTurn = params.triggerTurn;
      const result = state.sendChat(params.to, params.message, triggerTurn);
      if (!result.success) {
        if (result.error === 'self_target') {
          return textResult('Cannot send to yourself', { to: params.to, triggerTurn, error: result.error });
        }
        if (result.error === 'not_found') {
          const available = memberNames(state).filter(name => name !== state.getSelfName());
          return textResult(`Agent "${params.to}" not found. Connected: ${available.join(', ') || '(none)'}`, {
            to: params.to,
            triggerTurn,
            error: result.error,
          });
        }
        return textResult(`Failed to send to "${params.to}"`, { to: params.to, triggerTurn, error: result.error });
      }

      if (result.delivery) {
        try {
          const delivery = await result.delivery;
          if (!delivery.success) return textResult(delivery.error, { to: params.to, triggerTurn, error: delivery.error });
        } catch (cause) {
          const error = cause instanceof Error ? cause.message : String(cause);
          return textResult(`Failed to deliver to "${params.to}": ${error}`, { to: params.to, triggerTurn, error: 'delivery_failed' });
        }
        return textResult(`Delivered message to "${params.to}" (external pane).`, { to: params.to, triggerTurn, deliveredToPane: true });
      }

      const confirmation = triggerTurn
        ? `Accepted message for transport to "${params.to}"; a turn was requested once the recipient is idle.`
        : `Accepted message for transport to "${params.to}" as a steer; no turn was requested.`;
      return textResult(confirmation, { to: params.to, triggerTurn });
    },
    renderCall(args, theme, context) {
      const mode = args.triggerTurn ? 'trigger when idle' : 'steer';
      const body = context.expanded ? dye.strip(args.message) : formatPreview(args.message);
      let text = theme.fg('toolTitle', theme.bold('p2p_send '));
      text += theme.fg('text', args.to);
      text += theme.fg('muted', ` · ${mode}`);
      text += `\n${theme.fg('dim', body)}`;
      return new Text(text, 0, 0);
    },
    renderResult(result, { isPartial }, theme) {
      if (isPartial) return new Text(theme.fg('warning', 'Sending…'), 0, 0);
      const details = result.details as P2pSendDetails | undefined;
      const content = result.content[0];
      const message = content?.type === 'text' ? content.text : '';
      if (details?.error) return new Text(theme.fg('error', `✗ ${message}`), 0, 0);
      if (details?.deliveredToPane) return new Text(theme.fg('success', `✓ Delivered to ${details.to} (external pane)`), 0, 0);
      const delivery = details?.triggerTurn ? 'trigger when idle' : 'steer (no turn)';
      return new Text(theme.fg('success', '✓ Accepted for transport') + theme.fg('muted', ` · ${details?.to ?? ''} · ${delivery}`), 0, 0);
    },
  };
}
