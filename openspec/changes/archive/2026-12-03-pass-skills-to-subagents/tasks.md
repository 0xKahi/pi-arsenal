# Tasks

## 1. Data model and schema

- [x] 1.1 Add optional `grantedSkills?: string[]` and `droppedSkills?: string[]` to `ChildInteraction` and optional `thinkingLevel?` to `ChildTelemetry` in `results/child-interaction.ts`; confirm `isSpawnToolDetails` still accepts details without them and verify via `test/extensions/multiverse/results/child-interaction.test.ts` (old-shape fixture still parses)
- [x] 1.2 Add optional `skills: string[]` to both task variants in `spawn.schema.ts` (TypeBox schema, `SpawnCreateTask`/`SpawnContinueTask`, `rejectUnknownFields` allow-list) and extend `validateSpawnInput` options with `availableSkills`: reject non-string/empty/unknown names per task naming task and skill, dedupe in first-occurrence order; verify with new cases in `spawn.schema.test.ts`
- [x] 1.3 Confirm `buildResultEnvelope` output is unchanged when interactions carry `grantedSkills`/`droppedSkills`; verify with a case in `result-envelope.test.ts`

## 2. Parent skill pool capture

- [x] 2.1 In `multiverse.extension.ts`, capture `event.systemPromptOptions.skills` on parent `before_agent_start` into runtime state as a name→`Skill` map; expose it via the spawn execution context (`parentSkills`) and as `availableSkills` to the spawn tool host; verify in `multiverse-wiring.test.ts` that a captured skill is reported available and a child session does not capture
- [x] 2.2 Pass `availableSkills` from the host into `validateSpawnInput` in `spawn.tool.ts`; verify in `spawn-tool.test.ts` that an unknown skill rejects the call with no dispatch and no manifest

## 3. Runtime: loading granted skills

- [x] 3.1 Add `grantedSkills: Skill[]` to `RunChildInteractionInput` and merge into `skillsOverride` (definition-filtered base skills plus granted, deduped by name, definition copy wins); set `telemetry.thinkingLevel`; verify in `child-runtime.test.ts` that the override yields definition ∪ granted with no duplicates and a bundled definition with no grants yields no skills
- [x] 3.2 Extend `child-runtime.integration.test.ts` so a child granted a parent-only skill lists it in its system prompt skills section

## 4. Orchestrator: sticky grants

- [x] 4.1 In `spawn-orchestrator.ts`, have `resolveTarget` return the previous interaction's `grantedSkills`; compute requested = dedupe(previous ++ task.skills), resolve against `parentSkills`, split into resolved and dropped; pass resolved `Skill[]` to the runtime and record `grantedSkills`/`droppedSkills` on the interaction; placeholders carry forward previous grants; verify in `spawn-orchestrator.test.ts` for create-with-grant, continue-restores, continue-extends, stale-dropped-not-failed, dropped-not-restored-later, and failed-continue-preserves-grants
- [x] 4.2 Add `SpawnOrchestratorDependencies.parentSkills` and thread it from `getExecutionContext`; verify typecheck (`bun run type-check`) and an integration case in `spawn.integration.test.ts` where a continued child keeps a skill granted at create

## 5. Progress and rendering

- [x] 5.1 Add `model?`, `thinkingLevel?`, `grantedSkills?` (display set = granted minus definition skills), and `droppedSkills?` to `TaskProgress`, with `SpawnProgress.resolveModel(index, model, thinkingLevel)` and `resolveSkills(index, granted, dropped)` called from `runTask` after resolution; verify in `spawn-progress.test.ts` that snapshots carry them and queued tasks have none
- [x] 5.2 Extend `SpawnTaskRow`/`buildSpawnRows` to take model and thinking level from live progress, falling back to `interaction.telemetry`, and display skills from progress or `interaction.grantedSkills` minus the agent's definition skills; verify in `spawn-result.component.test.ts` for live and persisted-only rows
- [x] 5.3 Render the header model segment `· provider/id (level)` in `muted`, omitted while unresolved; render the `+ skills · [a, b]` line between header and activity (`muted` text, `+` in `toolDiffAdded`, `dim` separator, sanitized and width-truncated) only when non-empty; list dropped skills in the expanded section; verify in `spawn-result.component.test.ts` with a theme stub asserting colors, omission cases, sanitization, and narrow widths
- [x] 5.4 Project additive granted skills (latest active-branch interaction's `grantedSkills` minus definition skills) onto `ChildSessionSnapshot` in `child-session-projection.ts`, wired with a `definitionSkills` lookup from `multiverse.extension.ts`, and render the `+ skills · [...]` line under the session id in `child-sessions-tab.ts` with per-row block heights; verify in `child-session-projection.test.ts` and `child-sessions-tab.test.ts`

## 6. Prompt guidance and docs

- [x] 6.1 Replace the skill-path guidance in `megamind.ts` with `tasks[].skills` guidance (names from available skills, sticky on continue) and update the spawn tool `promptSnippet`/`promptGuidelines`; verify in `megamind-prompt.test.ts` that the new guidance is present and the path-in-prompt line is absent
- [x] 6.2 Update `docs/multiverse.md` skill section and spawn parameters to describe `skills`, stickiness, stale-drop behavior, and the new row display; verify the doc matches the schema field names

## 7. Integration check

- [x] 7.1 Run `bun test` and `bun run check`; both pass with no new lint or type errors
