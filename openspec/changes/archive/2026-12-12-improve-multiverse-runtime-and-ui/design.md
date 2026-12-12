# Design

## Context

Observed in `src/extensions/multiverse/`:
- `runtime/child-runtime.ts` pushes every `AgentSessionEvent` into `events[]` and post-processes it with `lastAssistantMessage`, `hasAgentEnd`, and `interactionUsage`; it builds a `DefaultResourceLoader` with full `reload()` per interaction and calls `session.prompt(input.prompt)`; `getContextUsage()` is read once at dispose.
- `orchestrator/orchestrator-prompts/megamind.ts` `buildMegamindPrompt` ignores `_maxConcurrency` (limit logic commented out) and rebuilds static text each turn; `MAX_SPAWN_TASKS` lives in `spawn.schema.ts`.
- `tools/spawn/spawn-progress.ts`, `spawn-result.component.ts` (448 lines) render rows and probably re-layout on each tick; `child-sessions/*` and `modal/child-sessions-tab.ts` build snapshots with per-entry path walks; `modal/multiverse-agent-preset-tab.ts` renders previews.
- Existing tests under `test/extensions/multiverse/**` (child-runtime, spawn-progress, spawn-result.component, child-sessions-tab, megamind-prompt, child-session-projection/summary). No benchmark script exists (`scripts/` has only schema builders).
- The sibling change `persist-multiverse-presets` also touches `multiverse-presets`, but different requirements; this change edits only `Preset picker`.

## Goals / Non-Goals

**Goals:**
- Bounded memory per interaction regardless of event count; identical results/telemetry for retries and aborts.
- Live and settled context data, rendered with shared meters on three surfaces.
- Render and snapshot work proportional to what changed or is visible.
- Measurable before/after benchmarks.

**Non-Goals:**
- Changing persisted `ChildInteraction`/manifest versions beyond optional additive fields (legacy details must render).
- Any model-facing envelope change; any preset persistence/inheritance/lifecycle change.

## Decisions

1. **Incremental interaction accumulator** (`runtime/interaction-accumulator.ts`): a small class fed by `subscribe`, tracking last assistant message, `agentEnded`, request count, tokens, cost, retry/abort state, and last valid usage. `message_end` of assistant messages with finite usage counts once (keyed by message identity/timestamp to avoid double counting on retry events). `onEvent` still forwards. *Alternative*: keep ring buffer of events — rejected, still retains and complicates retries. Tests compare old `interactionUsage` output against the accumulator on recorded event sequences.
2. **Early cancel**: check `signal.aborted` before `create()` (no loader reload, no session) and again before `prompt`; checkpoint selection moves after the check only if it cannot write. Dispose always runs when a runtime exists.
3. **Loader policy**: pass `noThemes`, `noPromptTemplates`, `noContextFiles` (and equivalents that exist in the installed Pi SDK) to `DefaultResourceLoader` while keeping extension/skill options and `skillsOverride` unchanged. Verify option names against `node_modules/@earendil-works/pi-coding-agent` before use; a resource-loader integration test asserts extension tools and granted skills survive. Child prompt: send through the SDK path that disables template/skill-command/`@file` expansion (e.g. `expandPromptTemplates: false`), confirmed by test.
4. **Live context**: `ContextUsageTracker` per task. Sources: (a) assistant `message_end` usage → `usage.totalTokens` or input+output+cacheRead+cacheWrite; (b) a coalesced `session.getContextUsage()` read scheduled on `turn_end`/tool-round end (flag set on tool execution end, flushed once at `turn_end`); (c) initial value from the resumed branch computed during runtime creation; (d) `compaction_end` resets to unknown; (e) one authoritative read in the `finally` before dispose, stored in telemetry (`contextTokens`, `contextWindow`) — already near existing code. Progress listeners are notified only when the value changes. *Alternative*: poll on tick — rejected (spec forbids per tick).
5. **Shared UI module** `ui/` (e.g. `src/extensions/multiverse/ui/meters.ts`, `ui/text.ts`): `renderContextMeter({percent, window}, theme)`, `renderThinkingMeter({level,model,provider}, theme, {dimProvider})`, `formatCompactTokens`, `formatPercent` (one decimal, strip `.0`), `sanitizeTerminalText`, `formatSkillsLine`, `formatError`. Replaces duplicated copies in spawn component, progress, child sessions tab, and result-envelope. Segment math: `filled = clamp(max(1, round(p/100*8)))` for p>0, 0 for p=0; thresholds on raw percent. Thinking map `off:0, minimal:1 … max:6` with theme color keys `thinkingMinimal…thinkingMax`, dim fallback when the key is missing; only filled context segments take pressure color, label/percentage/empty segments are dim; dim fallback if the theme lacks the level color. Constants (`CONTEXT_METER_SEGMENTS=8`, `THINKING_METER_SEGMENTS=6`, thresholds) go to `constants.ts`.
6. **Render caching**: `SpawnResultComponent` keeps a per-row cache keyed by `(rowVersion, width, expanded, themeId)` and the expanded layout cached by `(detailsVersion, width, expandedKey)`. `A single timer (not event-driven) advances elapsed so it moves between events, touching only the elapsed segment. a single timer (not event-driven) advances elapsed between events, touching only the elapsed segment; `SpawnProgress` bumps a `version` on mutation and exposes per-task versions; spinner/elapsed produce only a small tail segment re-render. `invalidate()` from the host clears width/theme caches only (not data). Progress allocation: reuse tool-trail array with cap, avoid per-event object spreads, truncate by slicing once. `capOutput` scans once without `split('\n')` of large strings.
7. **Child sessions tab**: snapshots built on first `onActivate` (guard flag per modal instance); a single `indexLatestInteractions(branchEntries)` pass returns `Map<childId, interaction>` consumed by the projection, transcript opener, and continuation lookup (replacing repeated `latestChildInteraction` scans). Rows are rendered for the visible window only and cached by `(snapshotId, width, theme)`.
8. **Own-key guard**: all id lookups use `Object.hasOwn`/`Map`; repository index reads reject inherited keys.
9. **Megamind prompt**: module-level constant for intro/workflow/spawn guide; `buildMegamindPrompt(roster, maxConcurrency, maxTasks = MAX_SPAWN_TASKS)` inserts only the limits and roster, using the real normalized concurrency (`Math.max(1, floor)`) and batch limit; call sites pass the live config value.
10. **Mixed-model attribution**: telemetry/progress model comes from each task's own resolved model carried in task state; no batch-level model label is derived from the first task.
11. **Benchmarks**: `scripts/bench-multiverse.ts` (bun) with scenarios: (a) project 25 child sessions through projection + tab render; (b) 5 concurrent fake children with scripted streaming events (e.g. 5k deltas each) measuring heap delta, wall time, and render count; (c) row render with spinner ticks. Run on the baseline commit to record "before" and after the change; results recorded in `docs/multiverse.md` (or the change notes) with command, machine, and numbers. Bench is not part of `bun test`.

## Risks / Trade-offs

- [SDK option names differ or change] → verify in installed Pi SDK, cover with integration test using real `DefaultResourceLoader`.
- [Skipping discovery drops something a child needs] → tests for extensions, tools, skills, providers; only themes/prompts/context files skipped.
- [Cache staleness in TUI] → version keys plus width/theme/expanded in every key; tests for tick, resize, theme, invalidate.
- [Retry double counting] → dedupe assistant messages by identity; tests with recorded retry sequence.
- [Context usage inaccurate after tool results] → coalesced SDK read after each tool round plus authoritative settle.
- [Legacy persisted details lacking context] → optional fields, render `?`.

## Migration Plan

Additive optional telemetry fields only; no data migration. Ship behind no flag; no changeset or CHANGELOG edit is part of this change. Rollback by revert; persisted data stays valid.
