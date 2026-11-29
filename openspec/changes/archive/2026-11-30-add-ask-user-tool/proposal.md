# Proposal

## Why

The agent has no structured way to put a consequential or ambiguous decision in front of the user: it either guesses or asks in free-form chat, which yields unstructured answers and no way to say "decide for me" or "not yet". A dedicated `ask_user` tool — modeled on `@saifymatteo/pi-agent-ask` but scoped to a blocking v1 and built on pi-arsenal's own modal library — gives the model a typed question form and a predictable answer contract.

## What Changes

- Add an opt-in `ask_user` tool that opens a blocking, multi-question form in the editor slot and returns structured answers to the model.
- Question types: `single`, `multi`, `preview` (option preview pane), and `text` (free-text only). Choice questions always offer a "Type your own" row.
- Per-question outcomes with explicit model semantics:
  - **answered** — use the answer.
  - **skipped** — user has no preference; the model chooses (preferring a `recommended` option) and states its choice.
  - **deferred** (`d`) — user has not decided; the model continues independent work, does not assume, and asks the deferred questions by hand at the end of its turn.
- Question notes (`Shift+N`) and option notes (`n`), plus a Review tab with **Submit**, **Elaborate** (clarify, then re-ask unresolved questions), and **Cancel** (stops the agent; never approval).
- Keymap built on the shared Vim navigation scheme used by the other pi-arsenal modals (Tab/Shift+Tab tabs, ↑/↓ and `j`/`k` options, Enter, Space, Esc/`q`, `1`–`9`).
- Non-TUI fallback: outside interactive TUI mode the tool returns a cancelled result plus the full question text so the model can ask by hand.
- Add an `ask_user` config section (`enabled`, default `false`) using the same layered global/trusted-project config and session-start tool activation as `tmux_popup`, `p2p_council`, and `multiverse`.
- Extend the shared modal presenter so a mounted modal can report pi as blocked on user input (OSC 7501 program status).

### Non-goals (v1)

- Background/non-blocking forms, `wait_for_answers`, answer queues, editor-slot recovery.
- Clipboard image paste (file paths typed as text cover this).
- Enforced `required` questions (any question can be skipped).
- User-switchable question type, `@` file autocomplete, settings command, notifications, configurable keymaps, remote answering, re-opening interrupted forms on resume.

## Capabilities

### New Capabilities
- `ask-user`: The `ask_user` tool — input schema and validation, form interaction and keymap, per-question outcomes (answered/skipped/deferred), notes, review actions, result contract, transcript rendering, and non-TUI fallback.
- `ask-user-config`: The `ask_user` configuration section, its disabled default, layered merge, and session-start activation/deactivation of the tool.

### Modified Capabilities
<!-- None: the modal presenter `blocked` option is a shared-library extension with no existing spec. -->

## Impact

- New: `src/extensions/ask-user/` (extension, tool, form state, rendering), `src/schemas/ask-user.config.schema.ts`, `test/extensions/ask-user/`.
- Modified: `src/schemas/config.schema.ts`, `src/config/config-loader.ts` (`getAskUser`, merge), `index.ts` (register), `src/libs/modal/presenter.ts` (optional `blocked`), `assets/config.schema.json` (regenerated), `README.md`.
- No new runtime dependencies; uses `@earendil-works/pi-coding-agent` / `pi-tui` already in the project.
