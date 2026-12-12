import { describe, expect, it } from 'bun:test';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import {
  isFreshSession,
  PRESET_SELECTION_CUSTOM_TYPE,
  PRESET_SELECTION_VERSION,
  recordPresetSelection,
  restorePresetSelection,
} from '../../../../src/extensions/multiverse/agents/preset-selection.ts';

const base = { id: 'x', parentId: null, timestamp: '2026-01-01T00:00:00.000Z' };
const custom = (data: unknown, customType = PRESET_SELECTION_CUSTOM_TYPE): SessionEntry => ({ ...base, type: 'custom', customType, data });
const rec = (selection: unknown, version: number = PRESET_SELECTION_VERSION) => custom({ version, selection });
const entryOf = (type: string) => ({ ...base, type }) as unknown as SessionEntry;

describe('restorePresetSelection', () => {
  it('returns undefined when empty or absent', () => {
    expect(restorePresetSelection([])).toBeUndefined();
    expect(restorePresetSelection([custom({ version: 1, selection: { kind: 'baseline' } }, 'other')])).toBeUndefined();
  });

  it('latest appended record wins regardless of branch', () => {
    const entries = [
      { ...rec({ kind: 'named', name: 'smart' }), id: 'a', parentId: null },
      { ...rec({ kind: 'named', name: 'fast' }), id: 'b', parentId: 'a' },
      { ...rec({ kind: 'named', name: 'cheap' }), id: 'c', parentId: 'a' },
    ] as SessionEntry[];
    expect(restorePresetSelection(entries)).toEqual({ kind: 'named', name: 'cheap' });
  });

  it('distinguishes baseline from a preset named default', () => {
    expect(restorePresetSelection([rec({ kind: 'baseline' })])).toEqual({ kind: 'baseline' });
    expect(restorePresetSelection([rec({ kind: 'named', name: 'default' })])).toEqual({ kind: 'named', name: 'default' });
  });

  it('skips malformed and unsupported-version records', () => {
    const entries = [
      rec({ kind: 'named', name: 'smart' }),
      rec({ kind: 'named', name: '' }),
      rec({ kind: 'other' }),
      rec({ kind: 'baseline', extra: 1 }),
      custom('garbage'),
      rec({ kind: 'baseline' }, 2),
    ];
    expect(restorePresetSelection(entries)).toEqual({ kind: 'named', name: 'smart' });
    expect(restorePresetSelection(entries.slice(1))).toBeUndefined();
  });
});

describe('recordPresetSelection', () => {
  it('appends a versioned record that round-trips', () => {
    const calls: Array<[string, unknown]> = [];
    recordPresetSelection({ kind: 'named', name: 'smart' }, (type, data) => calls.push([type, data]));
    expect(calls).toEqual([[PRESET_SELECTION_CUSTOM_TYPE, { version: PRESET_SELECTION_VERSION, selection: { kind: 'named', name: 'smart' } }]]);
    expect(restorePresetSelection([custom(calls[0]?.[1])])).toEqual({ kind: 'named', name: 'smart' });
  });

  it('refuses to append an invalid selection', () => {
    const calls: unknown[] = [];
    expect(() => recordPresetSelection({ kind: 'named', name: '' }, (...a) => calls.push(a))).toThrow();
    expect(calls).toEqual([]);
  });
});

describe('isFreshSession', () => {
  const meta = [entryOf('model_change'), entryOf('thinking_level_change'), entryOf('session_info')];
  it.each([
    ['startup', [], true],
    ['new', [], true],
    ['startup', meta, true],
    ['startup', [entryOf('message')], false],
    ['startup', [...meta, entryOf('message')], false],
    ['startup', [entryOf('compaction')], false],
    ['startup', [rec({ kind: 'baseline' })], false],
    ['startup', [custom({}, 'arsenal-parent-agent')], false],
    ['reload', [], false],
    ['resume', [], false],
    ['fork', [], false],
    [undefined, [], false],
    ['bogus', [], false],
  ] as const)('reason=%s entries=%#', (reason, entries, expected) => {
    expect(isFreshSession(reason, entries)).toBe(expected);
  });
});
