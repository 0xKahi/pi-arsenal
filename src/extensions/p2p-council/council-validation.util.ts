import { COUNCIL_NAME_MAX_LENGTH, MEMBER_NAME_MAX_LENGTH, WIRE_MEMBER_NAME_MAX_LENGTH } from './constants.ts';

export class CouncilValidation {
  static validateMemberName(name: unknown, source: 'local' | 'wire' = 'local'): string | undefined {
    const maxLength = source === 'wire' ? WIRE_MEMBER_NAME_MAX_LENGTH : MEMBER_NAME_MAX_LENGTH;
    if (typeof name !== 'string' || name.length === 0) return 'Member name is required.';
    if (name.length > maxLength) return `Member name must be ${maxLength} characters or fewer.`;
    if (/\s/.test(name)) return 'Member name cannot contain spaces.';
    return undefined;
  }

  static validateCouncilName(name: string): string | undefined {
    if (!name.trim()) return 'Council name is required.';
    if (/[/\\\0]/.test(name)) return 'Council name cannot contain path separators.';
    if (name.length > COUNCIL_NAME_MAX_LENGTH) return `Council name must be ${COUNCIL_NAME_MAX_LENGTH} characters or fewer.`;
    return undefined;
  }
}
