# Tasks

## 1. Councils tab and member sizing

- [x] 1.1 Update list construction, discovery refresh and connection transitions in open-p2p-council-modal.ts. Test create-first selection when disconnected, unchanged connected order, filter preservation and aligned accent `→` navigation.
- [x] 1.2 Cap MemberDetailLayer by wrapped body length and available height. Extend member-detail-layer tests for short content without padding, full long-role scrolling, resizing and tiny terminals.
- [x] 1.3 Update docs/p2p-council.md with list ordering and navigation; compare the examples with connected and disconnected render tests.

## 2. Shared removal flow

- [x] 2.1 Introduce shared UI eligibility using live identity, management availability and lineage. Test self, peek, manual peers, siblings, descendants and missing multiplexer support.
- [x] 2.2 Add the member detail option and shared confirmation mode. Test warning text, pinned choices, initial Confirm selection, keyboard navigation, long-role scrolling and Cancel/q/Esc in inline and overlay layouts.
- [x] 2.3 Connect confirmation to manageMembers with live target checks and a pending guard. Test one submission on repeated Enter, no submission after observed replacement or disconnect, host errors and return to the live roster on success.
- [x] 2.4 Document keyboard removal, disabled states and pane closure in docs/p2p-council.md; verify the instructions match the confirmation tests.

## 3. Widget entry point

- [x] 3.1 Render the responsive kick column and cache display-cell bounds with widget rows. Test self omission, disabled dim labels, warning underline, wide names, icon and badge layouts, and narrow widths without partial controls.
- [x] 3.2 Handle clicks and supported hover changes in the status widget. Test accent and reset, click without motion, inert regions, roster reorder, resize, modal coverage and disposal.
- [x] 3.3 Wire widget activation to inline confirmation through the council UI lifecycle. Test that a click alone never kicks, concurrent activation cannot stack dialogs, and cancellation or success returns to the editor with current roster state.
- [x] 3.4 Document pointer behavior and the keyboard fallback in docs/p2p-council.md; check both routes against the documented labels.

## 4. Integration checks

- [x] 4.1 Run `bun test test/extensions/p2p-council` and `bun run type-check`; resolve regressions and record results.
- [x] 4.2 Exercise both paths with disposable members in available Rex/tmux sessions. Verify hover where supported, cancellation, single-pane removal and live roster refresh; record unavailable environments.

## Verification

- `bun test test/extensions/p2p-council`: 475 passed, 0 failed (35 files). `bun run type-check`: passed.
- Rex and tmux: exercised both UI routes via injected Pi component events with real disposable council clients in separate panes. Cancel left panes intact; confirmation removed only the target and refreshed the roster. Verified motion accent and timeout via injected motion in the Rex run; tmux uses click-only reporting. Physical pointer input was not tested.
