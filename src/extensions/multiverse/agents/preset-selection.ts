import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import { PRESET_SELECTION_CUSTOM_TYPE, PRESET_SELECTION_VERSION } from '../constants.ts';
import type { PresetSelection } from './subagent-model-resolver.ts';

export { PRESET_SELECTION_CUSTOM_TYPE, PRESET_SELECTION_VERSION };

const SelectionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('baseline') }),
  z.strictObject({ kind: z.literal('named'), name: z.string().min(1) }),
]);

const RecordSchema = z.strictObject({
  version: z.literal(PRESET_SELECTION_VERSION),
  selection: SelectionSchema,
});

export type PresetSelectionRecord = z.infer<typeof RecordSchema>;

/** Restore from physical append order, deliberately ignoring active tree branch. */
export function restorePresetSelection(entries: readonly SessionEntry[]): PresetSelection | undefined {
  let restored: PresetSelection | undefined;
  for (const entry of entries) {
    if (entry.type !== 'custom' || entry.customType !== PRESET_SELECTION_CUSTOM_TYPE) continue;
    const parsed = RecordSchema.safeParse(entry.data);
    if (parsed.success) restored = parsed.data.selection;
  }
  return restored;
}

/** Validates then appends a selection record; compatible with `pi.appendEntry`. */
export function recordPresetSelection(selection: PresetSelection, append: (customType: string, data: PresetSelectionRecord) => void): void {
  const data = RecordSchema.parse({ version: PRESET_SELECTION_VERSION, selection });
  append(PRESET_SELECTION_CUSTOM_TYPE, data);
}

const METADATA_ENTRY_TYPES: ReadonlySet<string> = new Set(['model_change', 'thinking_level_change', 'session_info']);

/**
 * A session is fresh only on `startup`/`new`, with no selection record and no entries beyond
 * model/thinking/session metadata. CLI resume also reports `startup`, so content disqualifies.
 */
export function isFreshSession(reason: string | undefined, entries: readonly SessionEntry[]): boolean {
  if (reason !== 'startup' && reason !== 'new') return false;
  return entries.every(entry => METADATA_ENTRY_TYPES.has(entry.type));
}
