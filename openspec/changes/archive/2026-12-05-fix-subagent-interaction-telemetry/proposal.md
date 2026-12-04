# Proposal

## Why

Per-interaction subagent telemetry (requests, tokens, cost) is currently a running total of the whole child session file, not the interaction it is attached to. A continued child reports the sum of every earlier run, and a rewound child also counts usage from abandoned branches. This was confirmed against pi 1.8.0's `SessionManager`: after a continue, run 2 ($2) reported $3; after a rewind, run 3 ($4) reported $7. The spawn tool output and manifest totals therefore overstate what each interaction spent.

## What Changes

- Each child interaction's telemetry reports only the usage produced during that interaction: requests, input tokens, output tokens, and cost.
- Usage from earlier interactions of the same child session and from abandoned branches is no longer included.
- Interactions that end aborted or failed report the usage actually spent before they stopped.
- Spawn tool presentation details and the per-batch run manifest totals become correct as a consequence; their shape does not change.
- Out of scope: recording subagent usage in the parent session (`pi.appendUsage`), the parent footer, and the child-session modal's totals.

## Capabilities

### New Capabilities
- None.

### Modified Capabilities
- `multiverse-runtime`: adds a requirement that per-interaction usage telemetry covers only the interaction it describes.

## Impact

- `src/extensions/multiverse/runtime/child-runtime.ts`: telemetry collection stops reading whole-session stats and sums this interaction's own events instead.
- `test/extensions/multiverse/runtime/child-runtime.test.ts`: telemetry tests driven by real interaction events instead of a mocked `getSessionStats`; new continue and rewind cases.
- No API, dependency, or persisted-format changes. `ChildTelemetry` keeps its fields.
