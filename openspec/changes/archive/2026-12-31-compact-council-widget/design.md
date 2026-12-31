# Design

## Context

The below-editor controller currently increments stateVersion and requests a paint for each connected update. Its width cache, icon reconciliation and kick targets share a render pass. The existing roster and kick requirements assume full mode; the widget delta scopes those behaviors to full mode.

## Goals / Non-Goals

**Goals:** Keep one widget registration, avoid unnecessary compact paints and retain the selection independently of the connection.

**Non-Goals:** No changes to roster publication, full-mode activity updates, modal layout, footer or on-disk preferences.

## Decisions

1. **Keep one process-local selection.** Follow the extension's existing globalThis/Symbol.for pattern, storing only the view, initialized on first enabled TUI use from merged configuration. A per-registration field would reset on disconnect; a file would leak across processes. Validate both schema surfaces and nested-merge widget before resolving defaults.
2. **Filter before requesting a paint.** Retain live council state and compare a snapshot of non-peeker member identities independent of order on compact notifications. Do not compare roster object references or serialize activity. Skip version changes, cache eviction and requestRender for unchanged membership. On expansion invalidate the layout and read live rows, not a frozen roster. Preserve normal full updates and clear on disconnect before filtering.
3. **Share the controller, not the row layout.** Compose compact groups using display widths, existing badges and icon passes. Wrap whole groups; reserve the sign and count before shortening long labels where possible. Use distinct group and member slot keys. Track column as well as row moves because several images can share a line. Keep reconciliation on cache hits and reject obsolete load callbacks. Separate widgets would duplicate cleanup and pointer registration.
4. **Compute toggle bounds with the rendered prefix.** Reuse the mouse listener, overlay guard and hover expiry used for kick. Record a distinct toggle target using visible columns, not ANSI string lengths. Only redraw when hover changes. Clear old targets on view or geometry changes and never expose kick targets in compact mode. Include view in cache identity or invalidate on switching.

## Risks / Trade-offs

- Membership comparison still costs a roster scan → keep comparisons independent of model and context formatting; verify render counts rather than just identical strings.
- Async icons can shift wrapping → reconcile old positions on readiness, overlay changes and resize; test multiple images on one row.
- Global selection can leak across tests → isolate or restore the process preference in lifecycle fixtures.

## Migration Plan

Existing configurations start full. To opt in set `p2p_council.widget.default_view` to `compact` before starting Pi. To roll back remove the optional widget setting and restart; no persisted data needs migration.
