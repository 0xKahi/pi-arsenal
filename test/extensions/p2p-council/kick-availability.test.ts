import { expect, test } from 'bun:test';
import { kickAvailability } from '../../../src/extensions/p2p-council/kick-availability.ts';
import type { P2pCouncilState } from '../../../src/extensions/p2p-council/p2p-council-state.ts';

test('only managed descendants can be removed from the connected view', () => {
  let mux = true;
  const state = { getSelfName: () => 'me', canManageMembers: () => mux } as P2pCouncilState;
  const peer = { identity: { name: 'other', lineage: ['parent', 'me', 'child'] }, isSelf: false };
  expect(kickAvailability(undefined, peer)).toBe('hidden');
  expect(kickAvailability(state, { ...peer, isSelf: true })).toBe('hidden');
  expect(kickAvailability(state, { identity: { name: 'me' }, isSelf: false })).toBe('hidden');
  for (const lineage of [undefined, [], ['parent']])
    expect(kickAvailability(state, { identity: { name: 'other', lineage }, isSelf: false })).toBe('disabled');
  expect(kickAvailability(state, peer)).toBe('enabled');
  mux = false;
  expect(kickAvailability(state, peer)).toBe('disabled');
});
