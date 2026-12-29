import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { P2P_COUNCIL_CREATE_TOOL_NAME, P2P_COUNCIL_NAMESPACE } from '../constants.ts';
import { CouncilValidation } from '../council-validation.util.ts';
import { generateFreeCouncilName } from '../generate-free-council-name.ts';
import type { P2pCouncilState } from '../p2p-council-state.ts';
import { detectTerminalMux } from '../terminal-mux.ts';
import { type P2pStateSource, resolveState, textResult, toolErrorResult, toolErrorSchema } from './tool-helpers.ts';

const p2pCouncilCreateSchema = Type.Object({
  memberName: Type.Optional(Type.String()),
  role: Type.Optional(Type.String()),
});

const p2pCouncilCreateOutputSchema = Type.Union([
  Type.Object({
    ok: Type.Literal(true),
    councilName: Type.String(),
    memberName: Type.String(),
    role: Type.Union([Type.String(), Type.Null()]),
  }),
  toolErrorSchema,
]);

// Registrations can be replaced while a codemode call is still running.
const creating = new WeakSet<P2pCouncilState>();

function alreadyConnectedResult() {
  return toolErrorResult('Already connected to a council. Disconnect via /p2p-council before creating another.', 'already_connected');
}

export function createP2pCouncilCreateTool(
  source: P2pStateSource,
  onConnected: () => void,
  exposure: 'hidden' | 'codemode' = 'hidden',
): ToolDefinition<typeof p2pCouncilCreateSchema, Record<string, unknown>> {
  return {
    name: P2P_COUNCIL_CREATE_TOOL_NAME,
    label: 'p2p council create',
    namespace: P2P_COUNCIL_NAMESPACE,
    exposure,
    description: 'Create and host a new council under a generated name',
    promptGuidelines: ['Use p2p_council__create only when not already connected to a council.'],
    parameters: p2pCouncilCreateSchema,
    outputSchema: p2pCouncilCreateOutputSchema,
    async execute(_toolCallId, { memberName, role }) {
      const state = resolveState(source);
      if (!state) return toolErrorResult('Council state is not available yet.', 'unavailable');
      const hasCouncil = () => state.hasCouncilMembership() || state.getCouncilName() !== undefined;
      if (hasCouncil()) return alreadyConnectedResult();
      if (creating.has(state)) return toolErrorResult('Council creation already in progress.', 'create_in_progress');
      if (memberName !== undefined) {
        const error = CouncilValidation.validateMemberName(memberName);
        if (error) return toolErrorResult(error, 'invalid_member_name');
      }

      creating.add(state);
      try {
        const councilName = await generateFreeCouncilName(state);
        if (!councilName) return toolErrorResult('Could not generate a free council name. Try again.', 'name_unavailable');
        // createCouncil drops any prior connection, so re-check after the await.
        if (hasCouncil()) return alreadyConnectedResult();

        const detected = detectTerminalMux();
        const created = await state.createCouncil(councilName, {
          memberName,
          memberRole: role,
          mux: detected?.mux,
          paneId: detected?.paneId,
        });
        if (!created.success) return toolErrorResult(`Could not create council: ${created.error}`, 'create_failed');
        onConnected();

        const details = {
          councilName,
          memberName: state.getSelfName(),
          role: state.getRoster().find(entry => entry.isSelf)?.identity.role ?? null,
        };
        return textResult(`Created council "${councilName}" as ${details.memberName}${details.role ? ` (${details.role})` : ''}.`, details, {
          ok: true,
          ...details,
        });
      } finally {
        creating.delete(state);
      }
    },
  };
}
