# Tasks

## 1. Per-interaction telemetry in the child runtime

- [x] 1.1 In `src/extensions/multiverse/runtime/child-runtime.ts`, replace `collectTelemetry(session, startedAt)` with a static helper over the interaction's `events` that sums `message_end` usage (assistant: requests, input, output, `cost.total`; tool result: usage when present), treating missing fields as zero; keep `durationMs` from `started`. Verify `getSessionStats` is no longer referenced in `src/extensions/multiverse` (`grep -rn getSessionStats src/extensions/multiverse` returns nothing) and `bun run type-check` passes.
- [x] 1.2 Update `test/extensions/multiverse/runtime/child-runtime.test.ts`: drop the `getSessionStats` stub and drive the existing telemetry assertion with `message_end` events carrying usage. Verify the test asserts requests, tokens, and cost derived from those events and passes with `bun test test/extensions/multiverse/runtime/child-runtime.test.ts`.
- [x] 1.3 Add a continued-child test: a session manager pre-populated with an earlier assistant message carrying usage, then a run whose events carry different usage. Verify telemetry equals only the new run's usage.
- [x] 1.4 Add a rewound-child test: a session with an abandoned branch carrying usage, run from an earlier checkpoint. Verify telemetry excludes the abandoned branch's usage.
- [x] 1.5 Add an aborted-interaction test: events with one finished assistant `message_end` and no `agent_end`, signal aborted. Verify status is `aborted` and telemetry reports that message's usage.
- [x] 1.6 Add a tool-result usage test: a `message_end` for a tool result with `usage`. Verify its tokens and cost are included and `requests` counts only assistant messages.

## 2. Integration checks

- [x] 2.1 Verify spawn manifest totals stay consistent: existing `summarizeTelemetry` tests under `test/extensions/multiverse/tools/spawn/` pass unchanged, and the child-session modal tests (`calculateUsageTotals`) pass unchanged.
- [x] 2.2 Run `bun test` and `bun run check` and verify both pass with no new lint or type errors.
