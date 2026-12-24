# Proposal

## Why

`@0xkahi/pi-vim-keys` 2.1.3 adds mouse gestures to the mini-vim controls, but pi-arsenal's modals never forward mouse events to them. The upgrade therefore has no visible effect: in Pi's fullscreen mode, users still cannot click to place the cursor or drag to select text in these fields.

## What Changes

- Clicking, dragging, double-clicking and triple-clicking work in the `ask_user` answer and note editors.
- The same gestures work in the `/p2p-council` council-name, member-name and member-role fields.
- Tall editors that show only some of their rows keep their scroll position when the cursor moves within the visible rows, so text does not shift under the pointer.
- The Esc hint reads "Normal" in every mode except normal mode. Today it wrongly reads "Back" in visual mode, which dragging now enters.
- Dragging inside these fields makes a Vim selection instead of Pi's copy-on-release selection. Users can restore the old behavior with `mouse: false` in their pi-vim-keys config.

Out of scope: clickable tabs, options, list rows and buttons, wheel scrolling, and mouse support in inputs that are not mini-vim controls. Keyboard behavior and Pi's regular (non-fullscreen) mode are unchanged.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `ask-user`: adds mouse editing, a stable scroll position and an accurate Esc hint for answer and note editors.
- `p2p-council-command`: adds the same for the council-name, member-name and member-role fields.

## Impact

- **Shared code:** `src/libs/modal/modal-dialog.ts`, `src/libs/modal/types.ts` and `src/libs/mini-vim.ts`. The modal library is shared with pi-qol, so the difference is recorded in `src/libs/modal/UPSTREAM.md`.
- **Features:** `src/extensions/ask-user/ui/` (`open-ask-form.ts`, `editor-layer.ts`) and `src/extensions/p2p-council/modal/` (`text-field-layer.ts`, `member-role-layer.ts`).
- **Docs:** `README.md` and `docs/p2p-council.md`.
- **Dependencies:** needs `@0xkahi/pi-vim-keys` 2.1.3 or later, which is already installed. No pi-arsenal config changes.
