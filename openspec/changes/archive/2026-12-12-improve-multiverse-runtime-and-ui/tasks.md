# Tasks

## 1. Baseline benchmarks (before any code change)

- [x] 1.1 Add `scripts/bench-multiverse.ts` with scenarios: 25-session projection + child tab render, 5 concurrent fake children streaming 5k deltas each, and spinner-tick row rendering
- [x] 1.2 Run it on the unmodified code and save "before" numbers (time, heap delta, render counts) for the docs

## 2. Shared UI module

- [x] 2.1 Add meter/constants to `constants.ts` (segments 8/6, thresholds 20/50) and a shared `ui` module: context meter, thinking meter, compact tokens, percent formatting, terminal sanitizer, skills line, error formatter
- [x] 2.2 Replace duplicated sanitize/label/skills/format code in spawn component, progress, child sessions tab, result envelope, and `child-interaction.ts`
- [x] 2.3 Unit tests: segment minimum 1, `.0` stripping, raw-percent colors, `?` unknown, thinking levels 0–6, theme color keys, `(1.0M)` window, width truncation

## 3. Runtime

- [x] 3.1 Add the incremental interaction accumulator and remove `events[]`; keep `onEvent` forwarding
- [x] 3.2 Early-cancel before runtime creation and before prompt; ensure dispose and no session writes
- [x] 3.3 Loader options skipping themes/prompt templates/context files; literal prompt delivery (verify SDK option names)
- [x] 3.4 Live context tracker (message_end usage, coalesced `getContextUsage` per tool round, resumed initial usage, compaction → unknown, authoritative settle per child before batch end)
- [x] 3.5 Own-key guard in child index and id lookups; clear sanitized error messages; per-task model attribution in mixed batches
- [x] 3.6 Regression tests in `child-runtime.test.ts` and integration: retries, aborts, early cancel, preserved tools/skills/extensions, literal prompts, compaction, `__proto__`/`constructor` ids, mixed models

## 4. Spawn rows

- [x] 4.1 New row tree layout (header, model meter line, ctx line, skills, count · activity); legacy details render with `?`
- [x] 4.2 Row and expanded-layout caching keyed by version/width/theme/expanded; honor host `invalidate`; advance elapsed on a timer between events with no per-tick static work; label each row with its own task model, never the first task's; advance elapsed on a timer between events without per-tick static work; label each row with its own task model; reduce progress and truncation allocations
- [x] 4.3 Update `spawn-result.component.test.ts` and `spawn-progress.test.ts`: layout, queued omits model/ctx, live ctx updates, ticks don't rebuild, resize/theme, expanded, footer, skills, legacy

## 5. Presets and child sessions tabs

- [x] 5.1 Presets preview lines `agent: model meter level (provider)` with unresolved inheritance preserved; visible-rows-only render and cache; tests (only Preset picker behavior)
- [x] 5.2 Child sessions tab: lazy single snapshot on first activation, single-pass latest-interaction index for list/transcript/continuations, new row layout (id, skills, model line, ctx line, spend without ctx), visible-row rendering
- [x] 5.3 Update `child-sessions-tab`, projection, summary, and modal tests (including lazy load, no writes, placeholders, 20+ sessions)

## 6. Megamind prompt

- [x] 6.1 Cache static prompt parts; render real concurrency and batch limit (`MAX_SPAWN_TASKS`) and thread config through the call site
- [x] 6.2 Update `megamind-prompt.test.ts` for limits, static reuse, identical output

## 7. Docs, benchmarks, validation

- [x] 7.1 Update `docs/multiverse.md` (rows, meters, ctx, child tab, presets preview, limits); no CHANGELOG or changeset edits
- [x] 7.2 Re-run the benchmark after changes; record before/after in docs
- [x] 7.3 Run `bun test`, `bun run lint`, `bun run type-check` (not the auto-fixing `check`), and `openspec validate improve-multiverse-runtime-and-ui --strict`
