# Design

## Context

- Preset choice lives only in `SubAgentModelResolver` (`selection`); `session_start` calls `reset(config)`, so every start re-reads `defaultPreset`. The parent persona already persists through `ParentAgentState` (`orchestrator/parent-agent.ts`): a zod strict-object, `PARENT_AGENT_CUSTOM_TYPE`/`PARENT_AGENT_VERSION` in `constants.ts`, `pi.appendEntry`, and a physical-order scan that ignores the branch.
- The parent action (model, then thinking level, with failure notifications) is inline in `openModal`'s `select-preset` branch in `multiverse.extension.ts`.
- `session_start` carries `reason: 'startup' | 'reload' | 'new' | 'resume' | 'fork'`. Pi may reach `startup` while resuming an existing session from the CLI, so `startup` alone does not mean fresh. SDK-created sessions can already hold initial `model_change`/`thinking_level_change` entries.
- `activateMultiverse` runs once per extension instance (`activated` guard) and keeps `latestCtx`, which is refreshed only by the command handler. The Vim hotkey therefore opens against a stale context after a later `session_start`.
- Existing tests (`activation.test.ts`) call `session_start` with an empty event `{}`, and assert that `defaultPreset` never touches host setters.
- See `proposal.md` for motivation and `specs/multiverse-presets/spec.md` for requirements.

## Goals / Non-Goals

**Goals:**
- One durable, branch-independent record of the effective selection, mirroring the persona pattern.
- Exactly-once automatic parent action for a fresh parent session, sharing code with the manual path.
- Session context and selection state that cannot leak between sessions.

**Non-Goals:**
- No config schema change, no persona changes, no picker or preview UI changes (the picker requirement belongs to another change).
- No attempt to restore previous parent model or reasoning, and no replay of the parent action on resume.
- No migration or rewriting of legacy sessions.

## Decisions

1. **Record shape.** New constants `PRESET_SELECTION_CUSTOM_TYPE = 'arsenal-multiverse-preset'` and `PRESET_SELECTION_VERSION = 1` in `constants.ts`. Data: `{ version: 1, selection: { kind: 'baseline' } | { kind: 'named', name: string } }`, validated with a zod strict schema (discriminated union, non-empty `name`). A discriminated `kind` keeps the built-in default distinct from a preset literally named `default`; a string sentinel would collide. Alternative: store only a name with `null` for baseline - rejected as easier to confuse.
2. **Persistence module.** A new `agents/preset-selection.ts` (beside the resolver, no extension dependency) exports the schema, `restorePresetSelection(entries)` returning the latest parsed selection or `undefined`, and `recordPresetSelection(selection, append)` that parses before appending. It scans physical order and ignores branches exactly like `restoreParentAgent`. Malformed and unsupported-version entries are skipped. Alternative: fold into `ParentAgentState` - rejected, different lifecycle and consumers.
3. **Resolver stays pure.** `SubAgentModelResolver.reset(config, initial?)` takes an optional restored selection; `currentSelection()` already normalizes a missing named preset to baseline without rewriting the record. It does not touch the session.
4. **Session start flow** (parent sessions only; child sessions never read or write records):
   1. Always refresh `latestCtx` and per-session state, including when `activated` is already true. Move the `latestCtx` assignment out of the once-only activation into a handler that runs on every `session_start`, so the hotkey and command always use the current context.
   2. `restorePresetSelection(entries)`: if present, `reset(config, restored)` and stop (no record, no action).
   3. If absent, decide freshness. A session is fresh only when `event.reason` is `startup` or `new` **and** the entries contain no conversation content: only `model_change`, `thinking_level_change` and `session_info`-style metadata entries are tolerated; any `message`, `compaction`, `branch_summary`, `custom`, `custom_message` or label entry (including a persona record) marks it existing. `reload`, `resume`, `fork`, or an absent/unknown reason are treated as not fresh. Alternative: trust `reason: 'startup'` alone - rejected because CLI resume also reports it; alternative: require zero entries - rejected because SDK sessions pre-seed model metadata.
   4. Not fresh and no record (legacy): `reset(config)` initial selection, no write, no action.
   5. Fresh: `reset(config)` initial selection, then run the shared parent-action helper when the selection is named with a `megamind` override, then record the selection regardless of the helper's outcome. Recording after the attempt guarantees the action cannot repeat on reload; a failed action only notifies and leaves host and lineup as they were.
5. **Shared parent-action helper.** Extract the body of the `select-preset` branch into `applyParentAction(ctx, override): Promise<boolean>` (find model, `pi.setModel`, reapply prior thinking level, notify on failure, return success). The manual confirmation calls it, and on `true` (or no override) calls `modelResolver.select(selection)` then records; on `false` it returns without selecting or recording. The startup path ignores the boolean for selection and recording purposes. `session_start` handlers may await it; the hook becomes async. Host-setting calls and order (model, then level) are unchanged.
6. **Manual switch.** Successful confirmation order: action (if any) → `select` → append record. Baseline confirmation appends a baseline record. Child and stale-result guards stay as is. Reconfirming the active preset still reapplies and appends again (a harmless duplicate that preserves append-order semantics).
7. **Role gating.** Classification currently happens inside `activateMultiverse` once; restore/initialization must run on every start after the role is classified for that session. Keep role classification in a per-start function so each `session_start` recomputes role, persona and selection against the new session's entries, instead of relying on once-only activation. The `before_agent_start`, command, and key handlers continue to be installed once.
8. **Disabled multiverse.** When `enabled` is false nothing is read, written, or applied (current early return retained).
9. **Docs.** Update `docs/multiverse.md` ("Model presets" parent action bullets, "Selection lifecycle", and the `defaultPreset` config line) to describe persistence, fresh-only automatic application, and failure behavior.

## Risks / Trade-offs

- [Freshness heuristic misclassifies a session] → Conservative default: anything with conversation content, a record, or a non-startup/new reason is existing. Worst case a fresh session misses the auto-action and the user confirms manually.
- [Repeated reload re-applies after a failed fresh action] → The record is appended even on failure.
- [Async work in `session_start` delays startup] → The action is a single model lookup and setter; failures notify rather than throw. The helper catches rejections.
- [Appending at `session_start` before the first user message] → Persona records already do this on explicit switches; Pi buffers entries until the first assistant message. If the session is discarded, nothing durable is lost.
- [Existing tests assume `{}` events and reset-on-start] → Update the harness to pass a reason and seed entries; rewrite the "reset on session start" assertions to the restore semantics.
- [Overlap with the picker change in `multiverse-presets` and `openspec/specs`] → This delta touches only lifecycle requirements; it leaves "Preset picker" and "Parent action preview" untouched.

## Migration Plan

No data migration. Sessions without records behave as before until the next explicit switch or the first fresh session start writes one. Rollback: older versions ignore unknown custom entries, so records are inert.
