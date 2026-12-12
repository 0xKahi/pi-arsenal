# Proposal

## Why

Preset selection is currently in-memory only: reopening a session silently reverts to `defaultPreset`, so a user's chosen lineup is lost and spawned children no longer match what that session was using. Meanwhile the parent persona already persists through a session-wide custom entry. Presets should follow the same pattern, and a configured `defaultPreset.megamind` should configure the parent once when a brand-new session begins instead of requiring a manual reconfirmation.

## What Changes

- Persist the effective preset selection as a versioned, non-rendered custom session entry, following the `arsenal-parent-agent` persona pattern (append-only, restored by physical append order regardless of the active branch).
- Append an entry for the initial effective selection of a fresh parent session (including the built-in default, which stays distinct from a configured preset named `default`) and for every successful explicit switch.
- On start, resume, fork, switch or reload, restore the latest well-formed, supported entry. A restored named preset that is no longer configured resolves to the built-in default. Sessions with no entry (legacy) initialize from configuration without writing; malformed or unsupported entries are ignored.
- **BREAKING**: preset selection is no longer "non-persistent". Reopening restores the last recorded selection instead of re-reading `defaultPreset`.
- **BREAKING**: `defaultPreset.megamind` model and reasoning are applied automatically exactly once, on a fresh parent session only. They are never applied on resume, reload, fork or in child sessions. Startup is not always fresh (Pi may start by resuming a session from the CLI), and initial model metadata alone does not mark a session as existing (SDK sessions), so freshness is decided by the absence of conversation content and of a preset entry.
- Parent-action application moves into one shared helper used by the modal confirmation and by fresh-start initialization. Later manual `/model` changes, explicit reconfirmation of the active preset, and failure semantics are unchanged. A failed startup action notifies the user but keeps the selected child lineup and the host settings, and the selection is still recorded; a failed manual confirmation appends nothing.
- Refresh the session context (including the one used by the Vim hotkey) on every session start and prevent selection state leaking across sessions in the same process.
- Update unit tests and `docs/multiverse.md`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `multiverse-presets`: replace the "Non-persistent preset selection" requirement with session-persistent selection and fresh-start initialization; revise "Preset switching interaction" (explicit-only parent-action clause) and "Explicit parent model action" (configured initial selection no longer inert). "Preset picker" and "Parent action preview" are not modified here (another change owns the picker).

## Impact

- `src/extensions/multiverse/multiverse.extension.ts`: session_start handling (reason, freshness, restore, context refresh), shared parent-action helper, append on successful switch.
- `src/extensions/multiverse/agents/subagent-model-resolver.ts` and a new preset-selection persistence module (schema, restore) next to `orchestrator/parent-agent.ts`; `constants.ts` gains the custom type and version.
- Tests: `test/extensions/multiverse/activation.test.ts`, `agents/subagent-model-resolver.test.ts`, new persistence test.
- Docs: `docs/multiverse.md` (Model presets, selection lifecycle, parent action); README unaffected.
- No configuration schema change; no change to child spawn resolution.
