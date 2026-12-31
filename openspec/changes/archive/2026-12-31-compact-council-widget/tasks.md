# Tasks

## 1. Configuration and selection lifetime

- [x] 1.1 Add widget.default_view to runtime and published schemas and nested config merging; test omission, both valid values, invalid values and trusted overrides in test/config.
- [x] 1.2 Initialize process-local selection in the council extension and pass it to the widget; test fresh initialization, reconnect and runtime replacement with isolated process state.
- [x] 1.3 Document the configuration in docs/p2p-council.md and verify the example resolves to compact without enabling the feature implicitly.

## 2. Compact rendering and updates

- [x] 2.1 Build the summary in the widget controller; verify solo +1, mixed counts, peeker exclusion, exact colors, grouping and narrow/wide-character wrapping in controller tests.
- [x] 2.2 Integrate harness image slots and fallback badges; test same-line placement, wrapping, overlay suppression, pending loads and removal without stale images in widget icon tests.
- [x] 2.3 Gate compact invalidation on membership before requesting a paint; instrument tests to verify no requests or layout rebuilds for activity or repeated snapshots and current counts on joins and departures.
- [x] 2.4 Add solo and mixed examples to the status widget guide and compare them with fallback rendering tests.

## 3. Toggle and interaction

- [x] 3.1 Render both toggle prefixes and register current display-width hit regions; test bracket, sign, space and name clicks, hover colors, underline, expiry, overlay protection and stale targets.
- [x] 3.2 Wire switching to process selection and invalidate cached layout, images and kick targets; test expansion after suppressed updates, full live changes, collapse and reconnect without config writes.
- [x] 3.3 Document both click targets and selection lifetime in docs/p2p-council.md; verify the described toggle sequence against the interaction tests.
