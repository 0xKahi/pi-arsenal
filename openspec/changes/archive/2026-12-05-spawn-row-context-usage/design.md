# Design

## Context

See proposal.md for motivation and specs/multiverse-tools/spec.md for required behavior.

- `ChildRuntime` (`src/extensions/multiverse/runtime/child-runtime.ts`) runs one interaction against a child `AgentSession`, then calls `runtime.session.dispose()` in `finally` and returns `telemetry` (duration, requests, per-interaction tokens/cost, model, thinking level).
- `ChildTelemetry` (`src/extensions/multiverse/results/child-interaction.ts`) is user-only and persisted in spawn tool details; settled rows are rebuilt from it on reload via `buildSpawnRows()`.
- `SpawnResultComponent.renderRow()` (`src/extensions/multiverse/tools/spawn/spawn-result.component.ts`) renders the activity line `N tools · <symbol> <status>`; the elapsed timer uses `theme.fg('dim', ...)`.
- pi's `AgentSession.getContextUsage()` returns `{ tokens: number | null, contextWindow, percent: number | null }` or `undefined`. It already implements footer semantics: latest trusted assistant usage on the current branch, reset to unknown after compaction until the next response.
- The child-sessions modal formats the same figure in `buildSpendLineSegments()` (`child-sessions/child-session-summary.ts`) with 70/90 thresholds.

## Goals / Non-Goals

**Goals:**
- Capture context occupancy once per interaction, at settle time, from the source of truth pi itself uses.
- Persist it so reload renders identically.

**Non-Goals:**
- Live updates while a task runs.
- Changing the modal's formatting or thresholds.

## Decisions

1. **Capture via `session.getContextUsage()` before `dispose()`.**
   Read it in the `finally` block before disposal (guarded by try/catch so a failure only drops the segment). It reflects the child's whole current branch, so continuing a child naturally shows cumulative occupancy.
   - *Alternative:* recompute from the child session file with `buildChildSessionSummary()` at render time. Rejected: requires file IO in a render path and a model-registry lookup, and duplicates pi's compaction-aware logic.
   - *Alternative:* sum `interactionUsage` tokens. Rejected: that is per-interaction spend, not occupancy (and was the rejected option (2) during exploration).

2. **Persist as optional `ChildTelemetry` fields: `contextTokens?: number | null`, `contextWindow?: number`.**
   Percent is derived at render time (`contextTokens / contextWindow * 100`) so stored data stays minimal and cannot disagree with itself. Fields are optional so details persisted by older versions load unchanged; absent or `null` tokens, or a non-positive window, mean "unknown" and the segment is omitted.

3. **Render on settled rows only, appended to the activity line.**
   `buildSpawnRows()` exposes the telemetry through the existing `interaction` field; `renderRow()` appends `separator + fg(tone, text)` when `phase` is `replied` or `failed` and usage is known. Text is `${percent.toFixed(1)}%/${formatTokens(window)}` using the shared `libs/format/tokens.ts`, matching pi's footer and the modal.

4. **Separate threshold function for spawn rows (30/70).**
   A small pure helper (e.g. `contextUsageTone(percent): 'dim' | 'warning' | 'error'`) local to the spawn component. Not shared with `buildSpendLineSegments()` because the thresholds intentionally differ; sharing would either change the modal or need a parameter for a single caller.

5. **Not added to the expanded `telemetry:` field line.** The collapsed row already shows it; keeping the expanded telemetry line unchanged avoids churn in existing tests. (Easy to add later.)

## Risks / Trade-offs

- [Same child shows different colors in spawn row vs modal (e.g. 75%: error vs warning)] → Deliberate, recorded as a non-goal; revisit if users find it confusing.
- [Usage unknown right after a compaction inside the interaction] → Segment omitted rather than showing a stale number; matches pi footer behavior minus its `?` placeholder.
- [Aborted interactions where `getContextUsage()` throws on a half-torn session] → Wrapped in try/catch; segment omitted.
- [Test doubles for the session lack `getContextUsage`] → Call it optionally (`session.getContextUsage?.()`), keeping existing runtime tests valid.
