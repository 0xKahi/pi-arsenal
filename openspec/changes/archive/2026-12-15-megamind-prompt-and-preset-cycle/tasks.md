# Tasks

## 1. Megamind Prompt & Subagent Metadata Refinement

- [x] 1.1 Update `MEGAMIND_INTRO`, `MEGAMIND_WORKFLOW`, `MEGAMIND_SPAWN_TOOL_GUIDE`, and `availableAgentsSection` in `src/extensions/multiverse/orchestrator/orchestrator-prompts/megamind.ts` using the exact revised text in `proposal.md`, and add unit tests in `test/extensions/multiverse/orchestrator/megamind-prompt.test.ts` verifying `<delegation_gate>`, `<lane_fitness>`, `<delegation_contract>`, binding permission/AVOID WHEN wording, and absence of unconditional parallel-delegation mandates (`bun test test/extensions/multiverse/orchestrator/megamind-prompt.test.ts`).
- [x] 1.2 Update the `**USE WHEN:**` frontmatter metadata in `src/extensions/multiverse/agents/subagent-prompts/fixer.md` and `src/extensions/multiverse/agents/subagent-prompts/explorer.md` per `proposal.md`, and verify bundled definition parsing and metadata loading pass (`bun test test/extensions/multiverse/agents/subagent-definition.test.ts test/extensions/multiverse/agents/subagent-registry.test.ts`).

## 2. Pi Vim Preset Cycling Key Event

- [x] 2.1 Export `PI_VIM_CYCLE_PRESET_KEY_EVENT_ID = piVimKeyEventId(COMMAND_NAME, ['cycle_preset'])` from `src/extensions/multiverse/constants.ts`, extract shared `buildPresetSelections` / `nextPresetSelection` helpers (distinguishing `{ kind: 'baseline' }` from a named preset called `"default"`), and verify unit tests cover ordering, wrap-around, and named-`"default"` collision (`bun test test/extensions/multiverse/agents/subagent-model-resolver.test.ts`).
- [x] 2.2 In `src/extensions/multiverse/multiverse.extension.ts`, extract a shared `applyPresetSelection(ctx, selection)` helper used by both modal confirmation and a new `PI_VIM_CYCLE_PRESET_KEY_EVENT_ID` listener with re-entrancy (`presetCycleInFlight`) and stale-session (`latestCtx === ctx`) guards, toast notifications on switch and empty presets, and failure preservation; add tests in `test/extensions/multiverse/` covering forward wrap-around cycling, both parent personas, parent-model failure preservation, empty presets notice, re-entrant event suppression, child/disabled/non-TUI no-ops, and session-switch context refresh (`bun test test/extensions/multiverse/activation.test.ts test/extensions/multiverse/multiverse-wiring.test.ts`).

## 3. Full Verification

- [x] 3.1 Run the full Multiverse test suite and project typecheck/lint checks (`bun test test/extensions/multiverse` and `bun run typecheck` / configured check scripts) and confirm all tests and checks pass without regressions.
