import type { P2pCouncilState, P2pRosterEntry } from './p2p-council-state.ts';

export function kickAvailability(state: P2pCouncilState | undefined, member: Pick<P2pRosterEntry, 'identity' | 'isSelf'>) {
  if (!state || member.isSelf || member.identity.name === state.getSelfName()) return 'hidden';
  return state.canManageMembers() && member.identity.lineage?.includes(state.getSelfName()) ? 'enabled' : 'disabled';
}
