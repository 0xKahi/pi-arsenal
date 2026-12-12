## Why

Multiverse children currently retain every SDK event for the whole interaction, rediscover unused host resources on each spawn, show no live context usage while running, and rebuild TUI rows and child snapshots on every tick or modal event. With 20+ child sessions and 5 concurrent children this wastes memory and CPU, and the parent cannot see context pressure or model/thinking settings at a glance. Duplicated sanitization, labels, and constants have drifted, and the Megamind prompt ignores the real concurrency and batch limits.

## What Changes

- **Runtime**: replace per-interaction `events[]` retention with incremental accounting (requests, tokens, cost, last assistant message, agent_end, stop reason) that still counts retried and aborted responses; cancel early (before runtime creation and before prompt) when already aborted; skip headless-irrelevant loader discovery (themes, prompt templates, context files) while preserving extensions, tools, and skills; send child prompts literally (no template/command expansion).
- **Live child context**: from a valid assistant `message_end` usage, publish context tokens; coalesce SDK `getContextUsage()` reads after tool rounds (never per token or per tick); seed from the resumed branch's usage; report unknown after compaction until fresh usage; settle authoritatively once per child before the batch ends. No model-facing content changes.
- **Spawn rows**: tree header `agent [n] · new/resume · elapsed`, then `gpt-6.1-sol ▮▮▮▯▯▯ medium (openai-codex)`, then `ctx ▰▰▱▱▱▱▱▱ 25% (500k)`, then `count · activity`. Skills line, expansion, footer, and legacy persisted details keep working. Row/expanded layout is cached across spinner ticks (accounting for host invalidation), visible-modal-rows only, resize/theme safe.
- **Presets tab**: preview lines render `explorer: model ▮▮▮▮▯▯ high (provider)`. Only the Preset picker requirement changes.
- **Child sessions tab**: row = timestamp/agent, id, optional skills, provider/model + thinking meter + level, ctx line, then spend line without ctx. Snapshots built lazily once on tab activation; one pass finds the latest usable interaction per branch index for modal and continuations.
- **Shared meters** (new capability): 8-segment context meter (any positive value shows ≥1 segment; raw ≤20 success, ≤50 warning, else error, applied to filled segments only; label, empty segments and percentage dim; percentage to one decimal with `.0` stripped; muted window such as `(1.0M)`; unknown renders `?`, never zero) and 6-segment thinking meter (off 0, minimal..max 1..6, colored via Pi `thinkingMinimal`..`thinkingMax`; dim empty/model/level; muted `(provider)`; child tab dims both provider/model).
- **Cleanup/perf**: fewer allocations in progress and truncation; one shared module for error/terminal sanitization, labels, skills formatting, constants; own-key guard on child index lookups; clear error messages; correct per-task model attribution in mixed-model batches; Megamind static prompt cached and real concurrency/batch limits rendered.
- **Tests/docs/benchmarks**: regression tests, `docs/multiverse.md` updates (no CHANGELOG/changeset), and a before/after benchmark (20+ sessions listing, 5 concurrent children, streaming).
- Non-goals: persisted data format changes, other preset behavior (inheritance, persistence, lifecycle, parent actions), model-facing envelope content.

## Capabilities

### New Capabilities
- `multiverse-usage-meters`: shared context and thinking meter rendering rules used by spawn rows, presets preview, and child sessions tab.

### Modified Capabilities
- `multiverse-runtime`: incremental per-interaction accounting, early cancel, headless loader discovery, literal prompts, live context usage, own-key index guard, mixed-model attribution, clear errors.
- `multiverse-tools`: spawn row layout, live and settled context rows, model rows, skills line placement, render caching and sanitization.
- `multiverse-presets`: Preset picker preview format only (shares the capability with `persist-multiverse-presets`, which must not modify this requirement).
- `multiverse-child-session-view`: row content, spend line without ctx, lazy single-pass snapshot.
- `multiverse-orchestrator`: cached static Megamind prompt with real limits.

## Impact

- Code: `src/extensions/multiverse/{runtime/child-runtime.ts, runtime/child-session-repository.ts, tools/spawn/*, modal/child-sessions-tab.ts, modal/multiverse-agent-preset-tab.ts, child-sessions/*, results/child-interaction.ts, orchestrator/orchestrator-prompts/megamind.ts, constants.ts}` plus a new shared UI/meter module.
- Tests under `test/extensions/multiverse/**`; docs `docs/multiverse.md`; benchmark script under `scripts/`.
- No new dependencies; Pi SDK `getContextUsage` and theme tokens only.
