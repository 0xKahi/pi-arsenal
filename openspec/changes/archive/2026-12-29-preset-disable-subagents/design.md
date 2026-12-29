# Design

## Context

See proposal.md for motivation and `specs/` for required behavior. The current state that shapes the approach:

- `SubAgentRegistry` resolves availability once at activation from `subagents.<name>.enabled`. `multiverse.extension.ts` reads it for the prompt roster, spawn validation, the modal and persona fallback.
- `SubAgentModelResolver` owns the active preset selection and normalizes removed presets to the baseline. `presetOverride` copies only the three model fields, so a new field cannot leak into model resolution.
- Every child loads pi-arsenal again and checks its own agent through `SubAgentRegistry.getSubAgent` at `session_start`. It does not know the parent's preset; its resolver starts from `defaultPreset`.
- Spawn execution captures models in `getExecutionContext`, then may wait behind the spawn call gate. The orchestrator checks `getSubAgent(name).enabled` when each task starts, possibly after a preset switch.

## Goals / Non-Goals

**Goals:**

- One definition of effective availability, used everywhere the parent consumes the roster.
- No change to child activation, persona selection or session records.

**Non-Goals:**

- Presets that enable agents disabled in `subagents`.
- Automatic fallback to the Default persona when a preset empties the roster.
- Toggling availability from the modal.

## Decisions

### Keep base and preset availability separate

`SubAgentRegistry` stays preset-unaware and remains the base layer. `SubAgentModelResolver` gains a query, such as `isDisabledByPreset(agent, selection = currentSelection())`, using the same own-key lookup and normalization as `presetOverride`. The extension combines them in one helper that returns the effective roster.

| Consumer | Availability |
| --- | --- |
| Megamind prompt, spawn validation and execution, Debug tab | Effective |
| Child activation, persona fallback, `megamindAvailable`, activation warnings | Base |
| Presets tab rows | Base, with each option marked by its own preset |

*Alternative:* re-run `resolveAvailability` on each switch. Rejected because the shared mutable state would change under queued batches and would also affect child activation.

### Capture availability with the spawn context

`getExecutionContext` already captures the selection and models. It also captures the set of effective agent names, and its `getSubAgent` returns `enabled` from that set. Create validation runs synchronously after that call, so it sees the same selection. Tasks waiting on the gate or on concurrency keep the captured result. The orchestrator needs no change: its existing disabled check covers continue tasks.

### Use one schema for all preset entries

Add an optional boolean `enabled` to `PresetModelConfigSchema`. Keeping the existing record preserves non-empty names in both Zod and the published schema. The availability query ignores `enabled` for the reserved `megamind` key, and model resolution copies only model fields.

`enabled` has no schema default. A default would make a project entry that only patches a model field overwrite a global `false` during merging. The existing field-level merge in `ConfigLoader.mergePresets` then handles `enabled` unchanged.

### Empty roster replaces the agent list with an instruction

`buildMegamindPrompt` with an empty roster keeps the `<subagents>` section but replaces the agent list with a short statement that no subagents are available, to execute directly and not call `spawn`. The static workflow text stays shared and unchanged.

*Alternative:* omit the delegation workflow and spawn guide. Rejected because it adds a second prompt variant for a rare case.

### Presets tab marks disabled rows

Each agent row in the tab state gains a `disabled` flag computed for that option's selection. `agentLine` renders `<agent>: disabled` in the muted style. Row counts don't change, so scrolling and viewport logic are unaffected.

## Risks / Trade-offs

- [A new consumer reads the base roster by mistake] → Use the shared helper for parent consumers, and cover prompt, create, continue and Debug in tests.
- [Megamind tries to use an agent it saw earlier in the conversation] → The next prompt omits it, and spawn rejects it by name.
- [Users expect `enabled: true` to enable an agent] → State the off-only rule in the schema description and docs.
- [A subagent named `megamind` cannot be disabled by a preset, because that key is the parent's entry] → Document that `subagents.megamind.enabled` still works.
- [Older versions reject configs using the new field, disabling Multiverse] → Mention the minimum version in the changeset; rolling back means removing the field.
