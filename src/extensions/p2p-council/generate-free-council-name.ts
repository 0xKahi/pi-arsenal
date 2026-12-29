import { randomBytes } from 'node:crypto';
import type { P2pCouncilState } from './p2p-council-state';

const GENERATED_NAME_ATTEMPTS = 5;

export async function generateFreeCouncilName(state: P2pCouncilState): Promise<string | undefined> {
  for (let attempt = 0; attempt < GENERATED_NAME_ATTEMPTS; attempt++) {
    const candidate = randomBytes(3).toString('hex');
    if (!(await state.findLiveCouncilConflict(candidate))) return candidate;
  }
  return undefined;
}
