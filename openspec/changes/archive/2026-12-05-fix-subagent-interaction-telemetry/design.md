# Design

## Context

`ChildRuntime.run` (`src/extensions/multiverse/runtime/child-runtime.ts`) already subscribes to the child `AgentSession` and collects every `AgentSessionEvent` of the interaction into a local `events` array. Telemetry is then built by `collectTelemetry`, which calls `session.getSessionStats()`. In pi 1.8.0 that method loops `sessionManager.getEntries()`, meaning every entry in the session file (all prior runs, all branches). Continued children are reopened with `SessionManager.open(sessionFile)`, so prior runs are always loaded. See proposal.md for the impact.

## Goals / Non-Goals

**Goals:**
- Telemetry derived solely from the interaction's own events.
- Partial usage preserved for aborted and failed interactions.

**Non-Goals:**
- Recording usage in the parent session (`pi.appendUsage`) or changing the parent footer.
- Changing the `ChildTelemetry` shape (e.g. adding cache tokens) or the child-session modal's totals.

## Decisions

**Sum `message_end` events, not `agent_end` messages or session stats.**
For each `message_end` event in `events`: if the message is an assistant message, increment `requests` and add its `usage` (input, output, `cost.total`); if it is a tool result carrying `usage`, add that usage too (matching pi's own `addUsageToTotals`, which counts `toolResult.usage`).
- *Alternative: `getSessionStats()` restricted to the current branch.* Rejected: `continue` appends to the same branch, so earlier runs would still be counted.
- *Alternative: diff `getSessionStats()` before and after the run.* Rejected: works for continue, but still mixes in anything written outside the run and relies on whole-file scans; the events are already in hand.
- *Alternative: messages from the final `agent_end` event.* Rejected: an aborted or failed run may never emit `agent_end`, losing usage that was actually spent. `message_end` fires per finished message.

**Keep `durationMs` as wall-clock time from `started`.** Unchanged behavior.

**Pure helper.** Replace `collectTelemetry(session, startedAt)` with a static function over `readonly AgentSessionEvent[]`, so it is unit-testable without a session and cannot fail on session state. Missing `usage` or `cost` fields count as zero.

## Risks / Trade-offs

- [A message that streams but never reaches `message_end` (hard abort mid-stream) is not counted] → Acceptable: pi does not persist such a message either, so session-level stats would not count it.
- [Tool-result usage double-counted if pi also folds it into the assistant message] → pi treats them as separate in `getSessionStats`; matching that keeps child telemetry consistent with pi's own accounting.
- [Existing manifests in old sessions keep their inflated numbers] → Historical data only; no migration.
