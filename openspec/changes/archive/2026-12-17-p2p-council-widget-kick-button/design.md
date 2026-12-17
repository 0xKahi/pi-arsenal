# Design

## Context

The widget caches rendered lines and harness icon placements. MemberDetailLayer supplies terminal rows minus eight to PreviewLayer, whose viewport pads missing body rows. The council list mutates its items as discovery completes. See proposal.md for motivation.

## Goals / Non-Goals

**Goals:** Share one permission decision and confirmation experience across two entry points. Keep pointer targets aligned with the rendered roster and keyboard operation independent of mouse support.

**Non-Goals:** No privileged human kick path, direct pane manipulation, global mouse mode changes or shared preview library behavior changes.

## Decisions

1. **Derive availability from live state.** Use a common hidden/disabled/enabled decision in the widget and member layer. Exclude self and peek views first. Match the management tool's runtime gates and the lineage rule used by p2p_ls; the host remains authoritative. Submit a single named kick through P2pCouncilState.manageMembers rather than calling an agent tool or closing panes locally.
2. **Share member content and confirmation state, not a second stacked dialog.** Widget activation opens an inline council view directly at confirmation. Member activation changes the current detail view in place, preserving configured inline/overlay framing. Record origin for dismissal and success. Keep actions separate from the scrolling body; use j/k and arrows for choices, with page navigation for overflowing details. Bound the local preview by wrapped content length and remaining frame space rather than changing PreviewLayer for unrelated callers.
3. **Bind pointer regions to rendered cells.** Reserve a trailing action column in the existing responsive layout. Cache row-local display-cell bounds and assigned member identity alongside rendered lines, accounting for icons and wide names. Use Pi TUI mouse events, not raw terminal escapes. Clear stale regions and hover on invalidation, disposal or modal activation. Pi has no widget leave event. Reset the motion accent immediately on movement off the label within the widget, or after 750 ms without motion (including a stationary pointer or a jump outside the widget); clicks and keyboard access do not depend on it.
4. **Rebuild ordered items from council entries.** Replace the create-last splice assumption with one ordering function for initial display, asynchronous discovery and connection transitions. Update the backing array in place, preserving query and deliberate selection by key when possible. Use the Settings `→` cursor and matching indentation across council views.

## Risks / Trade-offs

- Wrong member after a roster change -> bind confirmation to council, assigned name and available pane identity, invalidate on observed departure or reconnect, and recheck eligibility before submitting. The existing name-based RPC cannot guarantee atomic protection against same-name replacement after dispatch.
- Duplicate destructive action -> consume the opening input, guard against concurrent dialogs and repeated submission, and report failures without optimistic roster mutation.
- Terminal differences -> exercise mouse delivery and hover reset in Rex and tmux where available. Keep the modal keyboard path usable even without pointer events.
