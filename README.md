# pi-arsenal

A multi-tool Pi extension with opt-in, configurable tools.

## Installation

Add `@0xkahi/pi-arsenal` to your Pi package dependencies and ensure it is listed in your Pi configuration so the extension loads at session start.

```bash
pi install npm:@0xkahi/pi-arsenal
```

## Configuration

pi-arsenal reads layered JSON configuration from the following locations:

1. **Defaults** built into the extension.
2. **Global configuration** at `<agent-dir>/extensions/pi-arsenal/config.json`.
3. **Trusted project configuration** at `<project-root>/.pi/extensions/pi-arsenal/config.json`, applied only when the project is trusted.

Feature objects are shallow-merged, so a project override only replaces the fields it specifies. Council variant maps additionally merge by harness and variant name.

### Manage features in the TUI

Run `/open-arsenal` or emit the Pi Vim key event `pi.vimKeys.event:pi-arsenal.open_arsenal` to open the Arsenal menu, even when every feature is disabled. Each row shows the on-disk enabled state and its base scope (`global` or `default`), followed by `, project override` when the trusted project sets `enabled`. Use `j`/`k` or the arrow keys to move, Enter to select, and Esc or `q` to go back. On the feature list, press `1` Multiverse, `2` P2P Council, `3` Ask User or `4` Tmux Popup to select that row immediately, as if you pressed Enter on it; digits do nothing elsewhere.

If Multiverse or p2p council is active in the current session, selecting it opens its own modal. Other selections open feature settings. Settings offer only **Enable** or **Disable**, whichever changes the current state. Without a project override, that action saves globally, and a trusted project also gets **Enable in this project** or **Disable in this project**. With a project override, **Enable** or **Disable** saves to the project instead, and **Reset project override** restores the global or default value.

Settings save immediately, but they do not change the current session. When the modal shows `reload for changes to take effect`, run `/reload` to apply the changes.

### JSON Schema

The generated schema at `assets/config.schema.json` documents all supported configuration fields and can be referenced from your configuration file:

```json
{
  "$schema": "https://raw.githubusercontent.com/0xKahi/pi-arsenal/main/assets/config.schema.json"
}
```

## `p2p_council` — Peer-to-Peer Agent Communication

Connect local Pi sessions for real-time collaboration. Agents in `rex` or `tmux` can add and kick members, including optional Claude Code, Gemini (Antigravity CLI), and Codex CLI peers that communicate through the council's MCP server.

### Requirements

- Pi TUI mode is required for the modal and status widget, not for CLI auto-join or messaging.

### Configuration

```json
{
  "$schema": "https://raw.githubusercontent.com/0xKahi/pi-arsenal/main/assets/config.schema.json",
  "p2p_council": {
    "enabled": true,
    "layout": "inline"
  }
}
```

- `enabled` (`boolean`, default `false`) — whether p2p_council tools and the `/p2p-council` command are active.
- `layout` (`"inline"` | `"overlay"`, default `"inline"`) — modal presentation style.
- `councilLayout.layout` (`"default"` | `"float"`, default `"default"`) — spawned member pane layout, separate from the modal style.
- `councilLayout.float.width` / `councilLayout.float.height` — fractional window dimensions in `(0, 1]`, each defaulting to `0.7`.
- `councilLayout.float.layout` (`"vertical"` | `"horizontal"` | `"snap-left"` | `"snap-right"`, default `"vertical"`) — for centered floats, `"vertical"` splits right, `"horizontal"` splits below.
- `externalHarnesses` (default `[]`) — include `"claude"` for Claude Code, `"gemini"` for Gemini via `agy`, or `"codex"` for interactive Codex. Combine as needed.
- `variants` — optional named Pi (`provider`, `modelId`, optional `reasoning`), Claude, Gemini, and Codex launch settings. `variants.gemini.<name>.model` takes an optional model ID from `agy models`; each Gemini variant also takes an optional `effort` of `"low"`, `"medium"`, `"high"`, `"xhigh"`, or `"max"`. Variant maps merge by harness and name; a same-name project variant replaces the global entry. For Gemini's **Setup** defaults, the council reads top-level `model` (and `effort` if present) from `~/.gemini/antigravity-cli/settings.json`; the built-in `default` variant adds neither launch flag.

In Rex with `councilLayout.layout: "float"` and a vertical or horizontal layout, the first spawned member opens in a centered floating layer without stealing focus; subsequent members split inside that same layer. On `tmux`, all floating modes use the default tiled layout.

To open a Rex side column, set `councilLayout.layout` to `"float"` and `councilLayout.float.layout` to `"snap-left"` or `"snap-right"`. The separate `p2p_council.layout` setting controls the modal.

```json
{ "p2p_council": { "councilLayout": { "layout": "float", "float": { "layout": "snap-left" } } } }
```

When a member joins or leaves, the council divides the member area equally along the split direction without resizing the caller. This overwrites manual adjustments between member panes. In tmux, heights can differ by one row.

### Codex external harness

Install and authenticate a Codex CLI supporting `--no-daemon`. Opt in explicitly; named variants alone do not enable Codex. For example:

```json
{ "p2p_council": { "enabled": true, "externalHarnesses": ["codex"], "variants": { "codex": { "review": { "effort": "high" } } } } }
```

Use `await tools.p2p_council.add({ members: [{ name: "critic", harness: "codex", variant: "review" }] })`, then `p2p_chat({ requests: [{ to: "critic", message: "Review the diff", wait: false }] })`. The widget shows a white knot on emerald or an emerald `[codex]` badge. See the [Codex guide](docs/p2p-council.md#external-codex-harness) for inherited settings and approvals.

### Gemini external harness

Make `agy` (Antigravity CLI) available in the multiplexer environment with `bun` on `agy`'s `PATH`, then add a member with `harness: "gemini"`. The host installs the shared stdio MCP bridge at `~/.arsenal/gemini-mcp-bridge.ts` and registers it as `p2p-council` in `~/.gemini/config/mcp_config.json`. Each pane gets its own `0600` registry config via `P2P_COUNCIL_MCP_CONFIG`, keeping sibling panes' Bearer tokens separate and out of the global MCP config. Without a valid registry config, the bridge uses no network and lists no tools (`{ tools: [] }`).

```text
env P2P_COUNCIL_MCP_CONFIG=<configPath> agy [--model ...] [--effort ...] --settings <path> --prompt-interactive <prompt>
```

The optional model and effort flags come from the named variant. The temporary `0600` settings file sets `permissions.allow` to `["mcp(p2p-council/p2p_ls)", "mcp(p2p-council/p2p_chat)"]` and includes `trustedWorkspaces` only when the resolved member directory is the caller's working directory or a descendant.

Use `wait: false` to send to the Gemini pane. On kick, pane exit, or orderly shutdown, the host removes per-pane files on a best-effort basis. The global MCP entry and shim persist even if you remove `"gemini"` from `externalHarnesses`. To unregister the bridge, run `agy mcp remove p2p-council`; you can then delete the shim manually. A promoted host can recover Gemini identities and credentials without restarting panes. See the [Gemini harness guide](docs/p2p-council.md#external-gemini-harness).

### Agent Identity

Set default `name` and `role` in `<cwd>/.arsenal/p2p-role.yml` (`description` is a legacy fallback for `role`). The name defaults to `basename(cwd)`.

### Command

| Command | Description |
|---------|-------------|
| `/p2p-council` | Open the council modal to browse, create, join, or disconnect from councils |

The extension also listens for a `pi.vimKeys.event:pi-arsenal.p2p_council` event, which external vim-key integrations can emit for quick access.

The **Councils** tab opens a selectable roster with member drill-down. Creating or joining prompts for a name and an optional role in mini-vim. **Setup** shows terminal support, allowed harnesses, and defaults and configured variants for Pi, Claude, Gemini, and Codex. **Settings** offers **Enable** or **Disable** and the [same project actions as Arsenal](#manage-features-in-the-tui); changes apply after reload and do not disconnect the current session.

### Tools

| Tool | Description |
|------|-------------|
| `tools.p2p_council.create({})` | Host a council under a generated name |
| `tools.p2p_council.ls({})` | Show your role, allowed harnesses and variants, and the roster with roles, harnesses, working directories, and kick eligibility |
| `p2p_chat({ requests: [{ to, message, wait }] })` | Message peers in a batch. Use `wait: false` to queue messages for a batched turn when a Pi peer goes idle or deliver them to a Claude, Gemini, or Codex pane without waiting for a reply. Use `wait: true` for synchronous replies from idle Pi peers |
| `tools.p2p_council.add({ members })` / `tools.p2p_council.kick({ members })` | Batch `add` or `kick` in `rex` or `tmux`; only spawn ancestors can kick a target |

With `enabled: true`, Pi exposes the `p2p_council` namespace through codemode even before connection. Only rex and tmux expose add and kick. Connecting via create, the modal, or [`--council`](docs/p2p-council.md#pi-cli-auto-join) activates direct `p2p_chat`. The external MCP server still exposes only `p2p_ls` and `p2p_chat`.

The Pi `p2p_council__ls` text output includes `Allowed Harnesses` and, for each enabled external harness, a line such as `allowed_gemini_variants` or `allowed_codex_variants`. Restored TUI results for `p2p_ls` and `p2p_council` with `action: "add"` share a `variants:` header with `[pi]`, `[claude]`, `[gemini]`, and `[codex]`, showing `none` for disabled external harnesses. The `[gemini]` badge uses the eight-stop Antigravity (`agy`) icon gradient: `#67B9F4`, `#67B9F4`, `#6DC694`, `#9EC345`, `#DBB131`, `#F2922E`, `#F0583B`, `#8373B0`, one color per character from `[` to `]`.

> **Security:** Council endpoints bind to `127.0.0.1` and require a token. Other processes running as the same user can read the token from the council registry.

> 📖 **[Full p2p_council documentation →](docs/p2p-council.md)** — architecture, protocol, message delivery, host promotion, session lifecycle, and more.

---

## `tmux_popup` tool

Open an existing file in a non-blocking tmux popup editor.

### Requirements

- Pi must be running inside a tmux session (`$TMUX` must be set).
- The `tmux` executable must be available on `$PATH`.

### Configuration

```json
{
  "$schema": "https://raw.githubusercontent.com/0xKahi/pi-arsenal/main/assets/config.schema.json",
  "tmux_popup": {
    "enabled": true,
    "width": 50,
    "height": 50,
    "fileCommand": "nvim"
  }
}
```

- `enabled` (`boolean`, default `false`) — whether the tool is registered and visible to the model.
- `width` (`number`, `10`–`100`, default `50`) — popup width as a percentage.
- `height` (`number`, `10`–`100`, default `50`) — popup height as a percentage.
- `fileCommand` (`string`, default `nvim`) — command prefix used to open the file. May include arguments, e.g. `"code --wait"`.

### Path contract

The tool accepts a single `filePath` argument:

- Must resolve to an absolute path.
- Optional leading `@` is stripped (`@/path/to/file` → `/path/to/file`).
- Current-user home paths (`~/...`) are expanded.
- Relative paths and `~other-user` paths are rejected.
- The path must exist and resolve to a file (not a directory).

### Trust boundary

The `fileCommand` prefix is loaded from your trusted global or trusted project configuration and is executed as a shell command prefix. Only enable `tmux_popup` with commands you trust.

### Behavior

The tool spawns `tmux display-popup -E` as a detached process and returns as soon as tmux starts. It does not wait for the editor to exit, so the popup remains open while the agent continues.

---

## `ask_user` tool

> ✨ original fork from [saifymatteo/pi-extensions](https://github.com/saifymatteo/pi-extensions/tree/main/packages/pi-agent-ask)

### Configuration

```json
{
  "ask_user": {
    "enabled": true
  }
}
```

- `enabled` (`boolean`, default `false`) — makes the tool available to the model. Set it in global or trusted project configuration.

### Tool usage

The model can use `ask_user` when a consequential or ambiguous decision is yours to make. Enable it with [`ask_user.enabled`](#configuration-3). In the TUI, the form replaces the input editor and pauses the agent until you finish.

Each question gets its own tab: `single` (default) picks one option, `multi` picks any number, `preview` picks one with a scrollable inline preview, and `text` accepts a multiline answer. Choice questions also let you type your own answer. A recommended option is marked, not preselected.

| Context | Keys | Action |
| --- | --- | --- |
| Form navigation | Tab / Shift+Tab | Switch tabs, wrapping at either end. |
| Form navigation | ↑ / ↓ or `k` / `j` | Move the highlight up / down. |
| Form navigation | `gg` / `G` | Jump to the first / last item. |
| Choice question | Enter | Select and advance on `single` or `preview`; advance without toggling on `multi`. |
| Choice question | Space | Toggle the highlighted option without advancing. |
| Choice question | 1–9 | Select and advance on `single` or `preview`; toggle without advancing on `multi`. |
| Preview question | Ctrl+U / Ctrl+D | Scroll the preview. |
| Question navigation | `n` / Shift+N | Add a note to the highlighted supplied option / the whole question. |
| Question navigation | `d` | Toggle defer. Deferring clears the answer, keeps notes, and advances. |
| Editor | Opening an editor | Starts in Vim insert mode. The bottom border shows the current mode. |
| Editor | Enter; Shift+Enter | Save in insert or normal mode; insert a newline in insert mode. |
| Editor | Tab / Shift+Tab | Keep the draft and switch tabs. |
| Editor | Esc | By default, switch from insert to normal mode, then press Esc again to go back with the draft intact. |
| Review | Enter; 1–3 | Run the highlighted action; digits only move the highlight. |
| Form navigation | Esc / `q` / Ctrl+C | Cancel; press twice if the form has answers or notes. |

In Pi’s fullscreen mode, the answer and note editors support left-click to place the cursor, drag to select text, double-click to select a word, and triple-click to select a logical line. Dragging makes a Vim selection instead of copying on release. Set `"mouse": false` in your pi-vim-keys config to restore Pi’s copy-on-release behavior.

On **Review**, choose **Submit** (partial answers are fine), **Elaborate** (ask the model to address your notes first), or **Cancel** (stop the run; no answers are returned and nothing is approved).

An `answered` question returns your selection or text. A `skipped` question leaves the choice to the model, which should prefer a recommendation and tell you what it chose. A `deferred` question stays undecided: the model should continue only independent work and ask about it in chat at the end of the turn. With **Elaborate**, questions with notes are marked `needs_clarification`: the model should address the notes and re-ask only unresolved questions.

Outside the TUI (for example, print or RPC mode), no form opens. The tool returns a cancelled result listing all questions and options so the model can ask you in chat.

---

## `multiverse` — user-defined subagents

Register your own subagent definitions alongside the bundled `explorer`, `fixer`, and `visualizer`. A user-defined agent is a subagent definition markdown file that you own; once discovered, it is offered to the parent and spawned exactly like a bundled one.

The `/multiverse` modal opens on `[Switch Agents]`. Its `[Settings]` tab offers **Enable** or **Disable** and the [same project actions as Arsenal](#manage-features-in-the-tui), for Multiverse only. Changes take effect after reload.

The rest of this section covers how user-defined agents are discovered and configured.

### Definition locations

Definitions are discovered from two conventional directories in addition to the bundled ones:

- global: `<agent-dir>/extensions/pi-arsenal/agents/`
- project: `<cwd>/.pi/extensions/pi-arsenal/agents/`

Each directory is scanned for `.md` files sorted alphabetically. Neither directory needs to exist: an absent directory is simply empty and produces no warning. The project directory is read only when the project is trusted; the global directory is always read.

### Definition file format

A user agent file uses the same format as the bundled definitions: YAML frontmatter followed by a non-empty prompt body.

```markdown
---
name: reviewer
tools:
  - read
  - grep
  - bash
skills: []
color: "#7FDB9E"
metadata:
  - "Lane: Review a change for correctness and style"
  - "**Delegate when:** A change is ready for a focused second pass"
  - "**Don't delegate when:** You need the change written, not reviewed"
---
You are Reviewer - a focused code review specialist.

**Role**: Inspect a change and report concrete, actionable findings.

Guidelines:
- Read the relevant files before commenting.
- Prefer specific issues over general advice.
- Return findings with file paths and line numbers.
```

- `name` (`string`, required) — the registered agent name. The name always comes from the frontmatter; the filename is decorative and is neither parsed nor required to match. Must be non-empty and must not collide with a bundled agent.
- `tools` (array of strings) — the tool subset this agent may use. May include `codemode`, which loads into the child only for agents that declare it, independent of the user's codemode settings. Scripts can only call that agent's other declared tools.
- `skills` (array of strings) — skills granted to the agent.
- `metadata` (non-empty array of strings, required) — parent-facing routing guidance describing when to delegate.
- `color` (`#RRGGBB`, optional) — display color.
- The prompt body after the frontmatter must be non-empty.

### Precedence

Definitions register in a fixed order: bundled first, then project, then global, with files alphabetical within each directory. The first claim on a name wins, so:

- A bundled agent always wins a name conflict; a user definition can never replace, shadow, or retune `explorer`, `fixer`, or `visualizer`. Pick a different `name`.
- A project definition wins over a global definition declaring the same name.

A losing file is skipped and the conflict is reported, naming the winning agent and the skipped file.

### Trust

The project directory is read only when project trust is active. In an untrusted project, only bundled and global definitions register.

### Configuration

User agent settings use the same name-keyed `subagents` map as bundled agents. There is no per-definition configuration; a user agent's model is set with `subagents["<name>"].model`:

```json
{
  "$schema": "https://raw.githubusercontent.com/0xKahi/pi-arsenal/main/assets/config.schema.json",
  "multiverse": {
    "enabled": true,
    "subagents": {
      "reviewer": {
        "enabled": true,
        "model": { "provider": "anthropic", "modelId": "claude-sonnet-4", "reasoning": "high" }
      }
    }
  }
}
```

A registered user agent is governed by `subagents["<name>"].enabled`, so you can turn it off without deleting its file. Omitted `model` fields fall back to the active preset and then to the parent session's model, exactly as for a bundled agent.

### Failure behavior

An unreadable directory is reported once. An unreadable file, an invalid definition, or a name conflict skips only that file with a warning. Multiverse stays enabled and every other agent remains available. Problems are reported once when the extension activates.

### Limitation

Definitions load once per activation. Adding or editing a user agent's markdown takes effect only after a reload or reopen; there is no hot-reload.

> 📖 **[Full Multiverse documentation →](docs/multiverse.md)** — configuration reference, model presets, durable children, the spawn tool, the `/multiverse` command, and V1 limitations.
