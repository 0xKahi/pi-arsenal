# Proposal

## Why

The spawn tool's task rows tell the user how long each child ran and how many tools it called, but not how full the child's context is. That number matters when deciding whether to `continue` a child (reusing its context) or `create` a fresh one, and today it is only visible by opening the child-sessions modal.

## What Changes

- After a task settles, its activity line shows the child's context occupancy for the child's current branch, in pi's footer format: `<percent>%/<window>` (e.g. `9.9%/500k`, `9.9%/1.0M`).
  - The figure is context occupancy (latest trusted assistant usage on the branch divided by the model's context window), which is naturally cumulative across resumes of the same child.
  - It is appended to the activity line after the status, separated by ` · `:
    ```
    ├─ explorer [1] · new · 1m06s
    │  22 tools · ↩ replied · 9.9%/500k
    ```
- The segment is styled `dim` like the elapsed timer, `warning` at >= 30%, and `error` at >= 70%.
- The segment is omitted while a task is queued or running, and omitted when the context window or token count is unknown.
- The value is captured from the child session when its interaction settles and persisted with the interaction's user-only telemetry, so a reloaded session still shows it.
- Non-goals: changing the child-sessions modal's context display or its 70%/90% thresholds; showing the figure live while a task runs; any model-facing change.

## Capabilities

### New Capabilities

_None._

### Modified Capabilities

- `multiverse-tools`: adds a requirement that settled task rows show the child's context occupancy with threshold coloring.

## Impact

- `src/extensions/multiverse/runtime/child-runtime.ts`: read the child session's context usage before disposing it.
- `src/extensions/multiverse/results/child-interaction.ts`: optional context fields on `ChildTelemetry` (backward compatible with persisted details).
- `src/extensions/multiverse/tools/spawn/spawn-result.component.ts`: render the segment on settled rows.
- Tests under `test/extensions/multiverse/runtime/` and `test/extensions/multiverse/tools/spawn/`.
- No change to the model-facing result envelope.
