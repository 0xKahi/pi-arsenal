# @0xkahi/pi-arsenal

## 0.11.1

### Patch Changes

- 93ed87c: Add a compact council widget with per-harness member counts. Click the council name to switch views, or set `p2p_council.widget.default_view` to `"compact"` to start collapsed. Compact mode skips redraws for activity-only updates.

## 0.11.0

### Minor Changes

- 2a74310: Pi agents can now create a council without opening the connection dialog. Migrate standalone `p2p_ls` and `p2p_council` calls to the `p2p_council` codemode namespace (`create`, `ls`, `add`, and `kick`). Once connected, agents can still call `p2p_chat` directly. External MCP clients are unchanged.

## 0.10.15

### Patch Changes

- 78ae90f: Multiverse presets can now set `enabled: false` on subagents to hide them from Megamind and block new and continued spawns. Presets cannot enable agents disabled in `subagents`, and the reserved `megamind` entry ignores `enabled`.
  
  Requires pi-arsenal 0.10.15 or later. Remove the new field before downgrading: older versions reject it and disable Multiverse.

## 0.10.14

### Patch Changes

- cfe113a: Prompt Megamind to consider delegation before investigating each task and reassess as the scope becomes clearer. Clarify how to grant skills and verify subagent results. Update `@0xkahi/pi-vim-keys` to 2.1.4.

## 0.10.13

### Patch Changes

- 2131be6: Add `snap-left` and `snap-right` presets for floating Rex councils. Members stack vertically in a side layer and share its height equally without resizing the caller's pane.

## 0.10.12

### Patch Changes

- a7421c8: Enable click, drag, double-click, and triple-click in fullscreen `ask_user` and `/p2p-council` mini-vim fields. Dragging now selects text in Vim instead of copying on release. Set `"mouse": false` in pi-vim-keys to restore copy-on-release.

## 0.10.11

### Patch Changes

- 20660ee: Remove eligible council members from the status widget or member details with explicit confirmation. Align the council cursor with Settings and show **create new** first when disconnected.

## 0.10.10

### Patch Changes

- 1cff7fd: Keep council member panes evenly sized in Rex and tmux when members join or leave, without resizing the caller or stealing focus.

## 0.10.9

### Patch Changes

- d46abb0: Show live councils sooner, preserve selection during discovery, and protect registry entries from transient read errors. Improve burst message delivery, parallel tool status, and rendering efficiency. Council-launched Codex sessions now auto-approve council chat and listing calls without changing other approval settings.

## 0.10.8

### Patch Changes

- a19feb6: Add opt-in Codex CLI external harness support to `p2p_council` with invocation-scoped native HTTP MCP access, variant configuration, unified pane liveness checks, Setup/roster/widget presentation, and documentation.

## 0.10.7

### Patch Changes

- 8322ef6: Refine Megamind orchestration prompt, subagent metadata, spawn/p2p_chat tool guidelines, and add the `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset` Pi Vim key event for forward-cycling Multiverse presets.

## 0.10.6

### Patch Changes

- 8b0d798: Show responsive context meters and harness icons in the Council roster, with text badges on terminals without Kitty graphics. Use bracketed Council tabs, leave a council name blank to generate one, and press 1–4 in Arsenal to open a feature directly.

## 0.10.5

### Patch Changes

- 8386da7: Add optional `p2p_council.councilLayout` configuration to spawn council members in a centered Rex floating layer (`layout: "float"`) with configurable dimensions and split orientation, falling back to the default tiled layout on `tmux`.

## 0.10.4

### Patch Changes

- f0df779: Add optional Markdown instructions for named Megamind presets and show the active Multiverse preset in the parent session footer. Clarify tool descriptions and usage guidance for `ask_user`, `spawn`, council tools, and `tmux_popup`.
- 77b8059: Add `<pi-arsenal>` subagent prompt injection tags (`pi-tools`, `pi-tool-guidelines`, `pi-docs`), preserve Pi structured sections (`<skills>`, `<model>`, `<cwd>`, `<codemode>`) on child prompt replacement, update bundled subagent prompts, and add a sectioned Multiverse modal with a `Debug` -> `[System Prompt]` viewer backed by global caching and zero-token refresh.

## 0.10.3

### Patch Changes

- 5d2dcb0: Preserve explicit Pi model and thinking settings when Multiverse selects a preset at startup or on `/new`. Pi council variants can now choose a member-local preset with `multiversePreset`. Claude receives Pi documentation guidance in its system prompt, and Gemini can load it on demand through the `pi-docs` skill.

## 0.10.2

### Patch Changes

- 1090723: Show live context usage and per-task model and thinking levels in Multiverse. Load child sessions on demand, preserve literal task prompts, and improve cancellation and error reporting.

## 0.10.1

### Patch Changes

- 65566f0: Clean up p2p-council: concurrent batch member readiness for `p2p_council` add, structured codemode output (`outputSchema`/`structuredContent`) for `p2p_ls`, `p2p_chat`, and `p2p_council`, a 20-entry cap on `p2p_chat` requests, and internal refactors (state module, harness catalog, validation utils, shared formatters).

## 0.10.0

### Minor Changes

- a7b7ba7: Add Antigravity (`agy`) as a first-class `"gemini"` external harness in `p2p_council`:
  
  - Support `"gemini"` in `p2p_council.externalHarnesses` and `p2p_council.variants.gemini` (`model`, `effort`) with nested config merging and default model resolution from `~/.gemini/antigravity-cli/settings.json`.
  - Spawn and manage `gemini` council members via a single shared `p2p-council` stdio-to-HTTP MCP bridge (`~/.arsenal/gemini-mcp-bridge.ts`) registered in `~/.gemini/config/mcp_config.json`, isolating per-member Bearer credentials through per-pane `P2P_COUNCIL_MCP_CONFIG` files and session-scoped `agy --settings` files.
  - Add the eight-stop `[gemini]` gradient badge in `formatHarnessBadge`, unify the `p2p_ls` and `p2p_council` (`add`) TUI `variants:` headers with colored harness badges (`[pi]`, `[claude]`, `[gemini]`), and display Gemini variants in the `/p2p-council` `Setup` tab.

## 0.9.0

### Minor Changes

- a276820: Simplify `p2p_council` tools and unify TUI presentation:
  
  - **Breaking**: Replace `p2p_send` and `p2p_ask` with a single batched `p2p_chat({ requests: [{ to, message, wait }] })` tool supporting concurrent `wait: true` (synchronous Pi prompt RPC) and `wait: false` (fire-and-forget idle-batched Pi turn or Claude pane delivery) requests with atomic duplicate-target validation.
  - **Breaking**: Switch the external Claude Streamable HTTP MCP server from `p2p_send` to batched `p2p_chat({ requests: [{ to, message }] })`.
  - **Breaking**: Remove `membership_notice` join/kick steer broadcasts and non-triggering steer chat sends.
  - Unify TUI rendering across `p2p_chat`, `p2p_ls`, `p2p_council`, the status widget (colored `[pi]` / `[claude]` harness badges, `spawn`-style trees, elapsed timers, and split footers), and inbound council messages (rounded `p2p-council` border box with `⎸` markdown quote gutter).

## 0.8.0

### Minor Changes

- b1b9546: Add agent-controlled P2P council membership management (`p2p_council` tool), Pi and external Claude harness spawning with configured model variants, lineage-based kick permissions, per-member Streamable HTTP MCP authentication for Claude peers, host failover pane preservation, unified member roles with join/kick notices, explicit `triggerTurn` on `p2p_send`, and `/p2p-council` modal updates (role editor, Setup tab, and member detail drill-down).

## 0.7.2

### Patch Changes

- 82c22a3: Show each settled spawn task's child context occupancy on its activity line (e.g. `22 tools · ↩ replied · 9.9%/500k`), dim below 30%, warning from 30%, and error from 70%. The value is captured when the interaction settles, persists across reloads, and never reaches model-facing content.

## 0.7.1

### Patch Changes

- 30eaeb7: Fix multiverse subagent telemetry so each interaction reports only its own requests, tokens, and cost. Continued and rewound children no longer include usage from earlier runs or abandoned branches, and aborted interactions keep the usage they spent.

## 0.7.0

### Minor Changes

- ccd2c46: Add per-task skill grants for multiverse subagents, including persistence of granted skills across child sessions and UI display in the spawn results and child sessions tab.

## 0.6.1

### Patch Changes

- 1b09d40: Add `/open-arsenal` (and the `pi.vimKeys.event:pi-arsenal.open_arsenal` key event), an inline menu that shows each feature's enabled state and the config layer it comes from, and lets you enable or disable features globally or per project. Changes are written to `config.json` and take effect after reload. The `/multiverse` and `/p2p-council` modals gain a Settings tab with the same actions for their own feature.

## 0.6.0

### Minor Changes

- 578ea68: Add Vim editing to the `ask_user` form editors and the `/p2p-council` name inputs, powered by `@0xkahi/pi-vim-keys/mini`. Every editor and input opens in insert mode and shows its current mode. Esc is now two-step: the first Esc switches to normal mode, and the second goes back. Enter submits in both modes. Vim colors and remaps come from your existing pi-vim-keys config.

## 0.5.0

### Minor Changes

- 70fb457: Add an opt-in `ask_user` tool that lets the model put consequential or ambiguous decisions to you through a blocking question form in the editor slot. Questions can be single choice, multi choice, choice with a preview pane, or free text. You can add notes, defer a question, or skip it so the model decides. Review offers Submit, Elaborate, and Cancel. Enable it with `ask_user.enabled`.

## 0.4.1

### Patch Changes

- 00f6365: Preview and apply a Multiverse preset's `megamind` model and reasoning settings when you confirm it in the picker. Selecting a default preset at startup still leaves the parent session unchanged.

## 0.4.0

### Minor Changes

- 624f4f0: multiverse: replace the `/multiverse` Child Sessions placeholder with a read-only view of the child sessions reachable on the active parent branch, newest first. Each row shows last use, agent, session id, provider/model, thinking level and a spend line (tokens, cache, cost, context usage). Enter opens the child's chronological transcript up to its resumable checkpoint; truncated items open a searchable full preview with copy. Adds shared modal components (block list layer, block navigation, searchable preview, token formatting) ported from pi-qol.

## 0.3.13

### Patch Changes

- ab5d860: ci: publish via npm trusted publishing (OIDC)

## 0.3.12

### Patch Changes

- 4276d81: multiverse: condense bundled subagent prompt rules (explorer, fixer, visualizer) to match the main prompt's codemode and edit guidance, keeping the read-only reminder for explorer and visualizer codemode scripts. Streamline spawn tool prompt guidelines with the correct `action: "create"` / `action: "continue"` wording.

## 0.3.11

### Patch Changes

- 762140c: multiverse: enable codemode in children that declare it, independent of user codemode settings and limited to the agent's other tools. Add codemode to bundled subagents with batching and output-filtering guidance, and document opt-in for user definitions.

## 0.3.10

### Patch Changes

- d22ec92: - Move `typebox` from `dependencies` to `peerDependencies` (`*`) so the host-provided copy is used at runtime, avoiding duplicate module instances and the pi extension-loader warning.
  - Upgrade pi dev dependencies (`@earendil-works/pi-ai`, `pi-coding-agent`, `pi-tui`) to `^0.99.1`.
  - Update test mocks to the new `ExtensionToolContext` type passed to tool `execute` in pi v0.99.

## 0.3.9

### Patch Changes

- 2af7c94: p2p-council: require a per-council token and reject browser origins on the websocket handshake, validate all wire messages, create registry entries atomically, fail asks to a lost host immediately, stop replies leaking to a newly joined council, check council liveness in parallel, and reject empty p2p_ask batches

## 0.3.8

### Patch Changes

- ab05eac: multiverse: fix continuations breaking after failed/aborted continues, report child provider errors as failures, serialize parallel spawn calls, and reduce progress update overhead

## 0.3.7

### Patch Changes

- eb36171: subagent system prompt v1

## 0.3.6

### Patch Changes

- 65f922a: updated extension to be compatable with pi v0.86.1

## 0.3.5

### Patch Changes

- 1edbd33: updated subagents metadata

## 0.3.4

### Patch Changes

- 9ba0727: added user defined subagents

## 0.3.3

### Patch Changes

- 2d8bf98: show shared context in spawn tool

## 0.3.2

### Patch Changes

- 4cf7d1e: added subAgent presets to multiverse

## 0.3.1

### Patch Changes

- 734b097: add YAGNI principles to fixer subagents

## 0.3.0

### Minor Changes

- 0570a0c: implemented multiverse subAgent ochestration extension

## 0.2.5

### Patch Changes

- 7bc57cc: p2p_council: choose your member name when connecting

  The council modal now asks for the name this session registers under, immediately before connecting. Creating a council is two steps (council name, then member name); joining from a council's detail view prompts for the member name before it joins.

  The input is prefilled with the name resolved from `<cwd>/.arsenal/p2p-role.yml` (or the cwd basename) with the caret at the end, so pressing Enter straight through behaves exactly as before. Names must be at least one character with no whitespace. Collisions are still deduplicated by the host (`fixer` → `fixer-2`), the prefill always shows the resolved default so suffixes never accumulate, and the chosen name is never written back to `p2p-role.yml`. Reconnection and host promotion reuse the current name without prompting.

## 0.2.4

### Patch Changes

- df812f0: added text-wrap to p2p_council modal and added `council-assign` prompt

## 0.2.3

### Patch Changes

- b042885: added renderer to p2p_ls tool

## 0.2.2

### Patch Changes

- 1d3bd46: added batching to p2p_ask tool

## 0.2.1

### Patch Changes

- 174cf69: lazyload p2p_council tools only activate when connected to a council

## 0.2.0

### Minor Changes

- 0aba50c: rename p2p_hub -> p2p_council

## 0.1.1

### Patch Changes

- 03ad9aa: - imrpove p2p hub tools registration
  - imrpove p2p hub tools preview
  - improve p2p hub tools renders and output formatting

## 0.1.0

### Minor Changes

- 2430c5c: Added p2p_hub: pi-to-pi agent communication over local hub-and-spoke networks. New `p2p_send`, `p2p_ask`, and `p2p_ls` tools, a `/p2p-hub` modal command for creating/browsing/connecting to hubs, per-agent identity via `.arsenal/p2p-role.yml`, and a below-editor connection status widget. Disabled by default (`p2p_hub.enabled: false`).

### Patch Changes

- e4397ed: sanitize p2p_hub role naming convention -> connection type
- 6aedb9c: fix extension registration flow and p2p_hub state management

## 0.0.4

### Patch Changes

- 8725f01: lazy-load tmux_popup prompts

## 0.0.3

### Patch Changes

- 2c3e1a0: added tmux-open prompt

## 0.0.2

### Patch Changes

- cb5ca6c: fix tmux_popup tool registration on new sessions

## 0.0.1

### Patch Changes

- a193386: added tmux_popup tool
