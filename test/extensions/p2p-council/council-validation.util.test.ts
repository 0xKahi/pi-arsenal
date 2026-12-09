import { describe, expect, test } from 'bun:test';
import { CouncilValidation } from '../../../src/extensions/p2p-council/council-validation.util.ts';
import { safeParseP2pMessage } from '../../../src/extensions/p2p-council/protocol.types.ts';

describe('CouncilValidation', () => {
  test('rejects missing, whitespace-containing, and overlong local member names', () => {
    expect(CouncilValidation.validateMemberName('worker')).toBeUndefined();
    for (const name of ['', 'two words', 'name\twith-tab', 'x'.repeat(65)]) {
      expect(CouncilValidation.validateMemberName(name)).toBeDefined();
    }
    expect(CouncilValidation.validateMemberName('x'.repeat(64))).toBeUndefined();
  });

  test('the wire retains a larger name allowance for assigned identities', () => {
    const parse = (name: string) => safeParseP2pMessage(JSON.stringify({ type: 'register', name }));
    expect(parse('x'.repeat(128))).toBeDefined();
    expect(parse('x'.repeat(129))).toBeUndefined();
    expect(parse('two words')).toBeUndefined();
  });

  test('allows spaces in council names but rejects blank, overlong, and path-like names', () => {
    expect(CouncilValidation.validateCouncilName('Planning council')).toBeUndefined();
    for (const name of ['', '  ', '../other', 'sub\\name', 'nul\0name', 'x'.repeat(257)]) {
      expect(CouncilValidation.validateCouncilName(name)).toBeDefined();
    }
  });
});
