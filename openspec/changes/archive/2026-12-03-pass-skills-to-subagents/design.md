# Design

## Context

See proposal.md for motivation; requirements are in the delta specs.

Current state:

- `spawn.schema.ts` validates tasks strictly (`rejectUnknownFields`) and has no skill field.
- `ChildRuntime.create()` builds a fresh `DefaultResourceLoader` per interaction and its `skillsOverride` keeps only `base.skills` whose names are in `definition.skills`. The child loader runs with no parent extensions (only codemode), so skills an extension contributes to the parent via `resources_discover` are absent from the child's `base.skills`.
- The parent's real skill set is observable in `before_agent_start` as `event.systemPromptOptions.skills` (full `Skill` objects with `filePath`). `multiverse.extension.ts` already handles that event.
- `runTask` resolves the continuation target once (`resolveTarget`) from the active-branch `ChildInteraction`, reading `agent` and `checkpointAfter`; model and thinking level are resolved only after the task takes a slot.
- `SpawnProgress` already supports late resolution via `resolveAgent(index, agent)`; `buildSpawnRows` merges args, live progress, and settled interactions.

```
 before_agent_start --> parentSkills: Map<name, Skill>   (captured each parent turn)
        |
 spawn(tasks[i].skills) --validateSpawnInput(availableSkills)--> reject unknown names
        |
 runTask
   resolveTarget(task) --> previous ChildInteraction { agent, checkpointAfter, grantedSkills }
   requested = dedupe(previous.grantedSkills ++ task.skills)
   resolved  = requested ∩ parentSkills      dropped = requested \ parentSkills
   progress.resolveModel(i, model, thinking); progress.resolveSkills(i, display names)
   ChildRuntime.run({ ..., grantedSkills: resolved Skill[] })
        skillsOverride: filter(base, definition.skills) ∪ grantedSkills  (dedupe by name)
        |
 ChildInteraction { ..., grantedSkills: names(resolved), droppedSkills?, telemetry.thinkingLevel }
```

## Goals / Non-Goals

**Goals:**
- Grant parent skills to children by name, with pre-dispatch validation and branch-consistent persistence.
- Show model, thinking level, and granted skills in the spawn row with the specified colors.

**Non-Goals:**
- Granting arbitrary skill file paths that the parent has not loaded.
- Revoking a sticky grant explicitly (rewinding the parent branch is the only way to un-grant).
- Validating or warning about unknown skills declared in agent definitions (still deferred).
- Changing what the model sees in the result envelope.

## Decisions

**D1. Skills are referenced by name from the parent's loaded set.** The orchestrator already sees `<available_skills>` by name, names render cleanly, and unknown names can be rejected pre-dispatch like unknown agents. Alternative (raw paths / either) rejected: needs filesystem validation, synthesized `Skill` objects, and name derivation for display.

**D2. The parent skill pool is captured from `before_agent_start`.** Store `event.systemPromptOptions.skills` in extension runtime state on every parent turn and expose it through the spawn execution context (e.g. `parentSkills(): ReadonlyMap<string, Skill>`) and to `validateSpawnInput` as `availableSkills`. The spawn call happens within the turn that captured it, so it is current. Alternative: re-run skill discovery from the child loader — rejected because it misses extension-provided skills and may diverge from what the parent was shown.

**D3. Children receive the parent's `Skill` objects directly.** `RunChildInteractionInput` gains `grantedSkills: Skill[]`; `skillsOverride` returns definition-filtered `base.skills` plus granted skills, deduped by name (definition copy wins). Passing objects keeps `filePath` pointing at the exact file the parent uses.

**D4. Grants are sticky through the parent-side `ChildInteraction`.** Add optional `grantedSkills?: string[]` to `ChildInteraction`. `resolveTarget` already reads the previous interaction for agent and checkpoint; it also returns its `grantedSkills`. This makes grants follow parent branching exactly like checkpoints and avoids writing new entries into the child session. Alternative: a custom entry in the child session — rejected because it is not parent-branch-aware and creates a second source of child state. Placeholders (pre-dispatch failures) carry forward the previous grants so a failed continue does not erase them.

**D5. Stale restored grants are dropped, new grants are validated.** Names named in the current call were already validated pre-dispatch. Restored names that no longer resolve are removed from the effective set, recorded in `droppedSkills?: string[]` on the interaction (user-facing only, not rendered by the result envelope), and are not written to `grantedSkills`, so they are not restored later.

**D6. Stored grants include definition-declared names; display filters them.** `grantedSkills` records what the orchestrator asked for (resolved). The `+ skills` line shows `grantedSkills \ definition.skills`, computed at dispatch and carried in `TaskProgress.grantedSkills`. Storing the raw grant keeps it meaningful if a definition later stops declaring the skill.

**D7. Model and thinking level reach the row through progress and telemetry.** `SpawnProgress.resolveModel(index, model, thinkingLevel)` is called right after resolution in `runTask`; `TaskProgress` gains `model?` and `thinkingLevel?`. `ChildTelemetry` gains optional `thinkingLevel`, set by the runtime alongside the existing `model`, so rows rebuilt from persisted interactions keep both. Queued rows omit the segment.

**D8. Rendering.** Header appends `· <provider/id> (<level>)` in `muted` (the color of `new`/`resume`). When display skills are non-empty, a line `+ skills · [a, b]` is inserted between header and activity using the tree continuation indent: `+` in `toolDiffAdded`, `skills` and the list in `muted` (the tool-count color), separator in `dim`. Names pass through `plain()` and the line is truncated to width. Expanded rows list dropped skills, if any.

**D9. Schema.** `skills` is an optional `Type.Array(Type.String({ minLength: 1 }))` on both task variants; `SpawnCreateTask`/`SpawnContinueTask` gain `skills?: string[]`; `rejectUnknownFields` allows it; validation dedupes in first-occurrence order and reports unknown names per task.

**D10. Prompt guidance.** Replace the "pass the skill path in the task prompt" line in `megamind.ts` with guidance to grant missing skills via `tasks[].skills` using names from `<available_skills>`, and note that grants persist on `continue`. Update the spawn tool's `promptSnippet`/`promptGuidelines` and the spawn tool guide text accordingly.

## Risks / Trade-offs

- [Parent skill pool captured before the turn could be stale if resources reload mid-turn] → Acceptable; the next turn recaptures. Validation and resolution use the same snapshot within one call.
- [Skill objects from a parent extension reference files the child cannot read in some sandbox] → Children share the parent's filesystem; no mitigation needed now.
- [Persisted details from older versions lack the new fields] → All new fields are optional; rows without them simply omit model/skills segments.
- [`+ skills` line adds a row per task, increasing collapsed height] → Only shown when non-empty; existing 10-row cap still applies.
- [Sticky grants cannot be revoked except by rewinding] → Documented non-goal; can add explicit revoke later without changing the storage model.

## Migration Plan

No data migration. Fields are additive and optional; rollback is reverting the code — older code ignores the extra fields in tool details and manifests.
