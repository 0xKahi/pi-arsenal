# Proposal

## Why

Text entry inside the `ask_user` form and the `/p2p-council` modal uses plain pi-tui editors and inputs, so users who edit with Vim lose their motions and modes the moment a modal opens. `@0xkahi/pi-vim-keys/mini` now provides embeddable Vim controls built for Pi custom modals, using the same engine and user config as the main pi-vim-keys editor.

## What Changes

- Replace the `ask_user` multiline editor (custom "Type your own" answers, question and option notes, `text` question answers) with a Vim-enabled multiline editor.
- Replace the `/p2p-council` council-name and member-name inputs with Vim-enabled single-row inputs.
- Every Vim control opens in insert mode, so typing works immediately as it does today.
- **BREAKING (interaction):** Esc in a text view becomes two-step. Esc in insert mode switches to normal mode and keeps the view open; Esc in normal mode closes or pops the view as Esc does today.
- Printable characters are text only in insert mode. In normal mode they are Vim commands, and keys Vim does not use are ignored rather than navigating or dismissing the modal.
- Each control shows its current Vim mode (on the editor's bottom border; as a mode letter before the input), and the Esc key hint reflects what Esc will do in the current mode.
- Enter submits in both insert and normal mode; Shift+Enter still inserts a newline in the multiline editor.
- Vim colors and the normal-mode remap come from the user's existing pi-vim-keys config (global and project). This change adds no new pi-arsenal config.
- Add `@0xkahi/pi-vim-keys` as a runtime dependency.
- The `/multiverse` modal and the vendored modal library (`src/libs/modal`, including its `/` search input) are out of scope.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `ask-user`: "Text questions" and "Editor key precedence" change from a plain editor where Esc always closes and all printable keys are text, to a Vim editor that starts in insert mode, uses two-step Esc, and treats printable keys as text only in insert mode.
- `p2p-council-command`: "Create-council view", "Member-name step before registering", and "Vim navigation" change the name inputs to Vim inputs that start in insert mode, use two-step Esc, and treat printable keys as text only in insert mode.

## Impact

- Code: `src/extensions/ask-user/ui/editor-layer.ts`, `question-tab.ts`, `open-ask-form.ts`; `src/extensions/p2p-council/modal/create-council-layer.ts`, `member-name-layer.ts`, `council-detail-layer.ts`, `open-p2p-council-modal.ts`.
- Unchanged: `src/libs/modal` (the shell already offers the `handleEscape()` hook these layers need), the multiverse extension, and pi-arsenal config and schema.
- Dependencies: adds `@0xkahi/pi-vim-keys` (`./mini` export) to `dependencies`; it resolves the host's `@earendil-works/pi-tui` and `pi-coding-agent`.
- Tests: ask-user and p2p-council modal tests need fake TUIs that support hardware-cursor calls, isolated pi-vim-keys config, and updated Esc and "letters are text" expectations.
- Docs: README `ask_user` key table, `docs/p2p-council.md` member-name section, and a changeset.
