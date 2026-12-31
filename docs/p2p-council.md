# p2p_council — In-Depth Guide

## Architecture

p2p_council connects local Pi sessions over a **hub-and-spoke WebSocket network** on `127.0.0.1`. One Pi agent acts as the **host**, and other Pi sessions connect as clients. If the host disconnects, a Pi client can **promote** itself to host, preserving the council. The host can also manage Claude Code, Gemini (Antigravity CLI), and Codex sessions as external members via MCP and terminal panes.

### Connection lifecycle

```
Agent A: /p2p-council → "create new" → starts WebSocket server → registers in council registry
Agent B: /p2p-council → selects council → connects as client → receives welcome with roster
Agent C: /p2p-council → selects council → connects as client → receives welcome with roster
```

The council registry lives at `~/.arsenal/p2p-councils/` as JSON files, one per council. Stale entries (dead host PID, unreachable port) are pruned automatically.

### Host promotion

When a client detects the host has disconnected:

1. A jittered delay (500ms + 0–1500ms random) prevents thundering herd.
2. The first client to bind the port becomes the new host.
3. Remaining clients reconnect to the promoted host.

## Configuration

Set `p2p_council` in [global or trusted-project configuration](../README.md#configuration):

```json
{
  "p2p_council": {
    "enabled": true,
    "layout": "inline",
    "councilLayout": {
      "layout": "float",
      "float": { "width": 0.7, "height": 0.7, "layout": "vertical" }
    },
    "externalHarnesses": ["claude", "gemini", "codex"],
    "variants": {
      "pi": {
        "reviewer": { "provider": "anthropic", "modelId": "claude-sonnet-4", "reasoning": "high", "multiversePreset": "review-team" },
        "baseline": { "provider": "anthropic", "modelId": "claude-sonnet-4", "multiversePreset": "default" },
        "inherited": { "provider": "anthropic", "modelId": "claude-sonnet-4" }
      },
      "claude": {
        "reviewer": { "model": "sonnet", "effort": "high" }
      },
      "codex": { "review": { "effort": "high" } },
      "gemini": {
        "reviewer": { "effort": "high" }
      }
    }
  }
}
```

- `enabled` defaults to `false`. Enable it in each Pi session that should use the council.
- `layout` is `"inline"` (default) or `"overlay"` and controls the modal presentation only.
- `widget.default_view` starts the status widget in `"full"` (default) or `"compact"`. A trusted project can override the global setting.

  To start compact without changing whether the council is enabled:

  ```json
  { "p2p_council": { "widget": { "default_view": "compact" } } }
  ```

- `councilLayout.layout` is `"default"` (default) or `"float"` and controls spawned member panes.
- `councilLayout.float.width` / `councilLayout.float.height` are fractional window dimensions in `(0, 1]`, each defaulting to `0.7`.
- `councilLayout.float.layout` is `"vertical"` (default), `"horizontal"`, `"snap-left"` or `"snap-right"`. For centered floats, `"vertical"` splits right and `"horizontal"` splits below.
- `externalHarnesses` defaults to `[]`. Include `"claude"` to allow Claude Code, `"gemini"` to allow Gemini, and/or `"codex"` for Codex. Pi is always allowed when the feature is enabled.
- `variants.pi` maps names to Pi variants. Each needs non-empty `provider` and `modelId` strings. Optional `reasoning` is `off`, `minimal`, `low`, `medium`, `high`, or `xhigh`. Optional `multiversePreset` is a nonblank string resolved in the member's working directory, not checked against the host's presets. In the example, `reviewer` selects the member-local `review-team` lineup, `baseline` explicitly selects the baseline lineup with literal `default`, and `inherited` omits the selector and follows the member's configured `defaultPreset`. The built-in council `default` also omits the selector. A trusted-project replacement that omits `multiversePreset` does not inherit the global selector. **Setup** displays configured selectors separately as `multiversePreset: <value>`; omitted selectors have no such label.
- `variants.claude` maps names to Claude variants. `model` is an optional non-empty string; `effort` is optional and accepts `low`, `medium`, `high`, `xhigh`, or `max`.
- `variants.gemini` maps names to Gemini variants. `variants.gemini.<name>.model` is an optional model ID from `agy models`; `effort` is optional and accepts `"low"`, `"medium"`, `"high"`, `"xhigh"`, or `"max"`.
- `variants.codex` accepts an optional nonblank `model` and optional `effort` (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`). This does not enable Codex.
- All four variant maps default to `{}`. The built-in `default` variant launches a harness without model or reasoning overrides. For Gemini, the council reads the top-level `model` (and `effort` if present) from `~/.gemini/antigravity-cli/settings.json` for the default display in **Setup**. It uses the configured default model for roster metadata when a variant omits `model`. These defaults are not passed as launch flags.

In Rex with `councilLayout.layout: "float"` and a vertical or horizontal layout, the first spawned member opens in a centered floating layer without stealing focus. Subsequent members split inside that same layer using `councilLayout.float.layout`.

To open a Rex side column, set `councilLayout.layout` to `"float"` and `councilLayout.float.layout` to `"snap-left"` or `"snap-right"`. The separate `p2p_council.layout` setting controls the modal.

```json
{ "p2p_council": { "councilLayout": { "layout": "float", "float": { "layout": "snap-right" } } } }
```

Both presets ignore `float.width` and `float.height`. The first member opens a single floating layer in the caller's window. Each later member splits below the last live member in that layer (a horizontal split), without taking focus. Members share the height equally. Once all members close, the next spawn creates a new layer using current measurements.

The column starts at the top and spans 40% of the window width. Rex leaves one terminal column on the selected side and 1.3 rows at the bottom. For a 200×50 terminal filling the window, that gives normalized bounds `[0.005, 0, 0.4, 0.974]` on the left. A 100×25 caller occupying half the width and half the height gives `[0.595, 0, 0.4, 0.974]` on the right. If measurements are missing or unusable, the margins are 0.5% of window width and 1.5% of window height.

When a member joins or leaves, the council divides the member area equally along the split direction without resizing the caller. This overwrites manual adjustments between member panes. On `tmux`, all floating modes fall back to tiled panes: the first member splits right of the caller and each later member splits below the last live member. Heights can differ by one row.

The trusted-project config overrides only the council fields it specifies. It replaces the `externalHarnesses` array when supplied (use `[]` to turn off external harnesses). Variant maps merge separately by harness and variant name: a project can add a Pi variant without affecting global Claude variants, and a same-name project variant replaces the entire global entry for that harness rather than merging individual fields.

## Identity

Each agent's identity is resolved from `<cwd>/.arsenal/p2p-role.yml`:

```yaml
name: backend-agent
role: Handles API and database work
```

- **name** — display name in the council roster. Falls back to `basename(cwd)`.
- **role** — optional text shown by `p2p_council__ls` and in the council detail modal. The legacy `description` key supplies the default only if `role` is absent.

If the file is absent or invalid, the directory name is used as the agent name.

### Choosing a name and role at connect time

The resolved name and role are defaults, not fixed identity. Both connect paths in `/p2p-council` include a member-name step followed by an optional role step:

```
create:  create new  →  council name  →  member name  →  member role  →  host the council
join:    council     →  detail view   →  Join         →  member name  →  member role  →  join the council
```

When creating, leave the council name blank (or whitespace only) in either Vim mode to get a generated six-character lowercase hex name such as `dae18a`; the field hints at this. A generated candidate that matches a live council is retried automatically, up to five attempts, before an error is shown on the name step. The resolved name is written back into the field and shown in the next heading, so after Esc back from member name you can edit it, or clear it to generate a fresh one. Nothing is reserved: the council is created only after the role step, and if the name is taken meanwhile the final conflict error is shown. Manually typed names keep the usual validation and duplicate check, and member names are still required.

In Pi’s fullscreen mode, the council name, member name, and role fields in both inline and overlay layouts support left-click to place the cursor, drag to select text, double-click to select a word, and triple-click to select a logical line. Dragging makes a Vim selection instead of copying on release. Set `"mouse": false` in your pi-vim-keys config to restore Pi’s copy-on-release behavior.

The mini-vim inputs start in insert mode. Member name and role are prefilled from the resolved defaults, with the caret at the end. Enter confirms in either mode. Use Shift+Enter to add a newline in the role editor. You can submit an empty role, including by clearing the prefill. With the default Vim bindings, press Esc once to switch to normal mode, then again to go back one step without connecting.

- The name must be **at least one character** and contain **no whitespace**.
- Collisions are not checked as you type. A name already taken on the council is deduplicated by the host as usual (`fixer` → `fixer-2`).
- The prefill is always the resolved default, never a previously assigned name, so dedupe suffixes never accumulate across connections.
- The chosen name and role apply to that connection only and are **not** written back to `p2p-role.yml`.
- Reconnection after a dropped link and promotion to host reuse the session's current identity without prompting again.

### Pi CLI auto-join

With the extension loaded and `p2p_council.enabled: true`, Pi can join a live council on startup without opening the modal:

```bash
pi --council my-council --council-member-name worker --council-member-role "Review API changes"
```

`--council` names the council. The optional `--council-member-name` and `--council-member-role` override the resolved identity (pass `--council-member-role ""` to clear the default role). A missing council results in a non-fatal warning. When launching Pi with a named variant, the host passes `provider` as `--provider`, `modelId` as `--model`, and `reasoning`, if set, as `--thinking`. A configured selector is forwarded as one `--multiversePreset=<value>` argument (including names beginning with `@` or `-`). The member resolves its own lineup while retaining the variant's explicit model and reasoning at startup and `/new`, even if the preset requests another parent model. Update both host and member extensions before using this flag.

## Council tools

Pi exposes `p2p_chat` for messaging and a `p2p_council` codemode namespace for council management:

| Tool | Codemode call | Purpose |
|------|---------------|---------|
| `p2p_council__create` | `tools.p2p_council.create({ memberName?, role? })` | Host and join a new council |
| `p2p_council__ls` | `tools.p2p_council.ls({})` | Inspect the roster |
| `p2p_council__add` | `tools.p2p_council.add({ members })` | Spawn members |
| `p2p_council__kick` | `tools.p2p_council.kick({ members })` | Remove members |

The namespace tools are not declared directly to the model. They appear as one line in the `codemode` tool, and `api("p2p_council")` returns their signatures and guidelines. They need `codemode` to be enabled; without it, manage councils through `/p2p-council`. Each returns structured output as well as text.

### Exposure lifecycle

| State | `p2p_chat` | `create`, `ls` | `add`, `kick` |
|-------|------------|----------------|---------------|
| `p2p_council.enabled: false` | `hidden` | `hidden` | `hidden` |
| Enabled, disconnected | `hidden` | `codemode` | `codemode` in rex or tmux, otherwise `hidden` |
| Enabled, connected | `direct` (active) | `codemode` | `codemode` in rex or tmux, otherwise `hidden` |

All tools are registered as `hidden` when the extension loads and reconciled at session start. Creating or joining a council (through `/p2p-council`, `--council`, or `create`) activates `p2p_chat`; disconnecting hides it again. Host loss and promotion do not. The `rex` and `tmux` terminals are detected via `$REX_BLOCK` and `$TMUX`.

Calling `p2p_chat`, `ls`, `add`, or `kick` without a connection returns a non-throwing error that points to `p2p_council__create` and `/p2p-council`.

The old `p2p_ls` and `p2p_council` Pi tools stay registered as `hidden` only so restored sessions still render their past calls. This does not affect external harnesses: the council MCP server still offers them `p2p_ls` and `p2p_chat`.

### Create a council (`create`)

`await tools.p2p_council.create({})` hosts a council under a generated six-character lowercase hex name; you cannot choose the council name. Optional `memberName` and `role` override the resolved [identity](#identity). It returns `ok`, `councilName`, `memberName`, and `role`, and activates `p2p_chat`. It returns an error, leaving the session unchanged, if you are already connected or no free name can be generated.

### Inspect the roster (`ls`)

Call `await tools.p2p_council.ls({})`. The text output includes `Your Role`, `Allowed Harnesses`, `allowed_pi_variants`, and one line per allowed external harness: `allowed_claude_variants`, `allowed_gemini_variants`, or `allowed_codex_variants`. The structured `allowedCodexVariants` is `[]` when disabled. Each member entry shows its assigned name, whether it is you, role (if set), harness, variant, working directory (`cwd`), status, and `can_kick` from your perspective. The listing omits model, context usage, and network connection type.

### Manage membership (`add` and `kick`)

`add` and `kick` require a council connection and rex or tmux. Each takes a `members` array of 1–20 entries. The host handles each batch and reports per-member outcomes, so one member's failure does not undo successful operations for others.

- `add` takes `members: [{ name, harness?, role?, cwd?, variant? }]`. `harness` defaults to `"pi"` and can also be `"claude"`, `"gemini"`, or `"codex"` when enabled. `cwd` defaults to the caller's working directory and `variant` to `"default"`. With the `"default"` tiled layout (also the fallback for all floating modes on tmux), the first spawned pane opens to the right of the caller. Later panes open below the most recently spawned pane that is still live in that multiplexer. If no spawned pane is live, the next one opens to the right of the caller again. In Rex, floating members share a centered layer with `"vertical"` or `"horizontal"` or a side column with `"snap-left"` or `"snap-right"`, as described under [Configuration](#configuration). For Pi, success means the new session has registered with the council.
- `kick` takes `members: [{ name }]`, using assigned roster names. Kicking closes the target pane and removes the member. Only ancestors in the target's spawn lineage have permission (`canKick: true` from `ls`; shown as `can_kick` in the text output). A grandparent can kick a grandchild even if the intermediate member leaves; a child cannot kick a parent, and manually joined members without spawn lineage cannot be kicked.

### External Codex harness

Upgrade participating Pi sessions first. Install and sign in to a Codex CLI that supports interactive `codex --no-daemon`, native HTTP MCP, and invocation-scoped `-c` settings. Make it available on the Rex or tmux pane's PATH. Enable `"codex"` in `externalHarnesses`. With the configuration above, use:

```js
await tools.p2p_council.add({ members: [{ name: "critic", harness: "codex", variant: "review" }] });
await tools.p2p_chat({ requests: [{ to: "critic", message: "Review the diff and reply", wait: false }] })
```

The launcher auto-approves tools on the `p2p-council` MCP server for this invocation only. Codex inherits workspace trust, sandbox and all other approval settings, including shell and filesystem permissions. Respond to prompts in its pane. No profile is selected. **Setup** shows any top-level `model` and `model_reasoning_effort` from `$CODEX_HOME/config.toml` (normally `~/.codex/config.toml`) on the `default` row and displays only configured fields on named variants, matching Claude and Gemini. Only explicit model and effort values become `--model` and `model_reasoning_effort` overrides. Codex decides which combinations it supports.

Each pane bypasses the shared daemon. The launcher checks for a conflicting `p2p-council` server before passing a private bearer token in the Codex child environment. No global MCP registration is needed. Unrelated servers remain available. Treat child processes as trusted: they may inherit the environment. The member's 0600 registry file identifies its loopback HTTP endpoint and credential. A promoted Pi host reuses these or closes the pane if recovery fails. Kick, pane exit or orderly shutdown revokes access and removes temporary files.

The initial prompt supplies the role, Pi docs guidance and MCP instructions. Codex can call only `p2p_ls` and asynchronous `p2p_chat({ requests: [{ to, message }] })` on the council server. A live pane can register before approvals finish. A successful send means submission, not execution. Multiline or long messages use temporary files that may require permission to read; approve individually if appropriate or send shorter single-line messages. To roll back, kick Codex members and remove the allowlist entry and variants before downgrading. No persistent Codex edits are required.

### External Claude harness

To add Claude Code members, allow `"claude"` in `externalHarnesses` and have the `claude` executable available in the multiplexer environment. The host serves a stateless Streamable HTTP MCP endpoint at `POST /mcp` on its loopback HTTP server. It requires a member-specific Bearer token and rejects requests with an `Origin` header.

The host launches Claude with `--name`, an additive `--mcp-config` file (existing user and project MCP servers stay enabled), `--allowedTools "mcp__p2p-council__*"`, and `--append-system-prompt` with its council identity and role. The same appended system prompt includes MCP instructions followed by exactly one copy of the installed Pi documentation guidance, with resolved README, docs, and examples paths. It contains no other Pi prompt sections, workspace instructions, or conversation content. The guidance says to read Pi documentation only when asked about the harness, SDK, extensions, themes, skills, or TUI; it grants no additional file permissions. A named Claude variant supplies `--model` and/or `--effort` when configured.

The council MCP server offers only `p2p_ls` and `p2p_chat({ requests: [{ to, message }] })`. Claude's schema has no `wait` field: all requests are fire-and-forget. The batch must be non-empty and case-sensitive target names must be unique; invalid batches are rejected before dispatch. Valid entries dispatch concurrently and report per-target outcomes in input order.

To send from Pi to Claude, use `p2p_chat` with `wait: false`. The host submits the attributed message to the Claude pane with `rex send` or `tmux send-keys` and includes a reminder to reply using `mcp__p2p-council__p2p_chat`. Pane delivery does not use Pi's idle queue. If the pane exits or is kicked, the host removes the member and cleans up its temporary MCP config.

### External Gemini harness

To add Gemini members, allow `"gemini"` in `externalHarnesses` and make the Antigravity CLI (`agy`) available in the multiplexer environment. `bun` must be on `agy`'s `PATH`. Add a member with `harness: "gemini"` and, optionally, a name from `variants.gemini` as its `variant`.

1. The host installs the shared stdio MCP bridge at `~/.arsenal/gemini-mcp-bridge.ts` and registers a single `mcpServers["p2p-council"]` entry in `~/.gemini/config/mcp_config.json`, preserving unrelated entries. The entry runs the shim with `bun` and contains no Bearer token.
2. Each pane gets its own `P2P_COUNCIL_MCP_CONFIG`, pointing to a `0600` file in the council registry. The file contains that member's loopback `/mcp?member=…` URL and unique Bearer token, so sibling Gemini panes don't share credentials. Without a valid registry config, the bridge makes no network calls and returns `{ tools: [] }` for `tools/list`, as in a non-council `agy` session.
3. Before launching `agy`, the host installs the on-demand skill at `~/.gemini/config/skills/pi-docs/SKILL.md`. Its YAML frontmatter names it `pi-docs` and describes when to load it: "Use when the user asks about the Pi coding agent, its SDK, extensions, themes, skills, or TUI." The body is exactly Pi's stock documentation guidance, including the installed README, docs, and examples paths. Gemini discovers the skill description and loads the body on demand for relevant requests, rather than receiving an always-on rule. No project instructions or conversation content are copied, and the interactive prompt does not repeat the guidance. The skill grants no additional read permissions.
4. The host passes a temporary `0600` file at `<configPath>.agy-settings` as `--settings`. It sets `permissions.allow` to `["mcp(p2p-council/p2p_ls)", "mcp(p2p-council/p2p_chat)"]`. It includes `trustedWorkspaces` with just the resolved member working directory only if that directory is the caller's working directory or a descendant.

The launch command is:

```text
env P2P_COUNCIL_MCP_CONFIG=<configPath> agy [--model ...] [--effort ...] --settings <path> --prompt-interactive <prompt>
```

The host passes `--model` and `--effort` only for fields set in a named variant. The interactive prompt introduces the member's identity, role, and the `p2p-council` MCP server. Like Claude, Gemini can use MCP `p2p_ls` and fire-and-forget `p2p_chat`.

To send from Pi to Gemini, use `wait: false`. The host submits the attributed message to the pane with the reminder `(Reply using the p2p-council MCP p2p_chat tool.)`. A successful send confirms pane submission, not a reply.

`pi-docs/SKILL.md` is a council-managed **globally available skill**, so unrelated `agy` sessions can also discover and load it on demand. The installer creates missing private `0700` directories, leaves identical bytes (and modification times) unchanged, and atomically replaces differing content with a private `0600` file, including any manual edits to this managed file. A bounded cross-process lock serializes updates and recovers abandoned locks. Unsafe symlinks or nonregular targets, including redirected directories in the skill path, fail only the affected member launch with the skill path in the error. Other skills and rules are untouched. Different Pi installations share this path: the last successful differing update wins.

If an earlier version installed the always-on rule `~/.gemini/config/rules/PI_DOCS.md`, manually remove that legacy managed file after migrating to the skill to avoid duplicate or always-on guidance. The installer does **not** automatically remove old rules.

On kick, pane exit, or orderly council shutdown, the host attempts to remove the member's registry config and session settings. The documentation skill, global `p2p-council` entry, and shim persist even after removing `"gemini"` from `externalHarnesses`. To remove the documentation skill, delete only `~/.gemini/config/skills/pi-docs/SKILL.md`; an enabled council recreates it on the next Gemini launch. The bridge harmlessly returns `{ tools: [] }` in non-council sessions. To unregister it, run `agy mcp remove p2p-council`; you can then delete the shim manually. After unexpected host loss, a promoted Pi host reuses the same port and restores Gemini identities and Bearer tokens from the last roster and registry configs without relaunching panes.

## Message delivery

From Pi, call `p2p_chat({ requests: [{ to, message, wait }] })` with a non-empty ordered batch and an explicit boolean `wait` on each entry. A repeated case-sensitive `to` name rejects the whole batch before any entry is dispatched. Valid entries dispatch concurrently and settle independently; results are reported in input order.

```json
{
  "requests": [
    { "to": "backend-agent", "message": "Review the API design and identify failure modes.", "wait": true },
    { "to": "test-agent", "message": "Run the test suite and report back when done.", "wait": false }
  ]
}
```

- **`wait: true` — wait for an idle Pi peer's reply.** The peer starts a remote prompt and its final reply returns automatically; it does not need to call `p2p_chat`. A busy Pi peer declines immediately. An external harness (Claude, Gemini, or Codex) is rejected for that entry with guidance to use `wait: false`; sibling entries continue normally.
- **`wait: false` — send without waiting for a reply.** A Pi send settles on transport acceptance. The recipient queues the message and starts a new turn once idle, batching queued messages with their senders identified. Pi batches are capped at 20 items or 16,000 characters, whichever comes first; a busy recipient retries delivery every 500ms. For Claude, Gemini, and Codex, success confirms pane submission, not that the agent read or processed the message. If you need a response, ask the recipient to send one back.

There is no non-triggering steer mode for peer chat. Joining, adding, or kicking a member updates the roster without sending a steer message to other agents.

Timeouts apply independently to each `wait: true` entry:

| Timeout | Duration | Trigger |
|---------|----------|---------|
| Inactivity | 90 seconds | No status updates from that target |
| Hard ceiling | 30 minutes | Absolute maximum regardless of activity |

A target sends periodic keepalive status updates (every 30s) while processing a remote prompt. Cancelling the tool propagates cancellation to outstanding requests while retaining outcomes that already settled.

## TUI rendering

`p2p_chat` and restored `p2p_ls` / `p2p_council` results use a shared `spawn`-style tree and the same colored `[pi]`, `[claude]`, `[gemini]`, and `[codex]` harness badges as the status widget. The `[gemini]` badge uses the eight-stop Antigravity (`agy`) icon gradient: `#67B9F4`, `#67B9F4`, `#6DC694`, `#9EC345`, `#DBB131`, `#F2922E`, `#F0583B`, `#8373B0`, mapped to `[`, `g`, `e`, `m`, `i`, `n`, `i`, `]` in that order. Tool status symbols are colored separately from agent names.

- **`p2p_chat (<N>)`** lists one row per target, with an animated spinner while pending and `✓` or `✗` when settled. Wait rows show elapsed time and mark successful replies with `↩ replied`; fire-and-forget successes show ` sent`. Separate footer lines count replies, pending requests, and failures (`↩`) and sends (``). Expand to see each soft-wrapped outbound message and the settled replies or errors.
- **`p2p_ls · <council>`** (restored history) shows a `variants:` header and member rows with harness badges, a `(you)` marker on your row, variants, and statuses. Expand for the full listing.
- **`p2p_council · <action>`** (restored history) shows per-member outcomes. The add tree shows the same `variants:` header and each requested variant; add and kick have separate action-specific success/failure footers. Expand for per-member details or errors.

The shared TUI header lists `default` and configured names for allowed harnesses and `none` for disabled external harnesses. For example, with only Gemini enabled as an external harness:

```text
│ variants:
│ [pi]: [default]
│ [claude]: none
│ [gemini]: [default, reviewer]
│ [codex]: none
│
```

Calls to `p2p_council__*` appear inside the `codemode` tool block, not as standalone trees. The model-facing `add` result starts with `add · <N> succeeded / <M> failed`, followed by a line for each member.

Inbound Pi messages appear in a rounded `p2p-council` box with a message count, `> @<sender>` lines, and message previews. Synchronous remote prompts mark the sender with `[awaiting]`. Expand for the full message text. The model sees sender attribution without the decorative box.

### Status widget

Compact view shows the council, your name and counts by harness, including you but not peekers. It wraps between groups when needed. With text badges, a solo council and a mixed council look like this:

```text
[+] 25a2ef  architect  [pi] +1
[+] 25a2ef  architect  [pi] +2  [claude] +1  [gemini] +1  [codex] +1
```

Only membership changes refresh the compact summary during council activity. Click anywhere from `[+]` through the council name, including the space, to expand the latest roster. Click `[-]` or the council name in the top border to collapse it.

Your choice survives disconnects, switching councils and `/reload` in the same Pi process. It never writes to config. A new process starts from `widget.default_view`.

Click the underlined **kick** at the end of a member row to open an inline confirmation. Clicking alone never closes a pane. Check the name, then press Enter on **Confirm** to remove that member, or choose **Cancel**, press `q`, or press Esc to return to the editor. Dim labels are inactive. Where Pi reports motion, the warning color changes to accent until you move off the label or pause for 750 ms. If the widget is too narrow or clicks aren't available, open `/p2p-council` → connected council → member → **kick**.

In full view, the widget below the editor frames the council name and member count. Each aligned member row shows a status indicator (green = idle, yellow = thinking, accent color = tool use), a colored harness badge, the agent name, and the model ID and context meter when available. The widget adapts to terminal width and updates as members join, leave, or change status, model, or context usage.

The context meter matches Spawn's eight pressure-colored segments (green up to 20%, yellow up to 50%, red above) with a one-decimal percentage, but the percentage stays cyan at every width. Full width:

```text
┏━ [-] review-council ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
 ●  [pi]      rex   gpt-5.6-sol  ctx ▰▱▱▱▱▱▱▱ 17% (100k)
 ●  [claude]  peer  opus-5       ctx ▰▰▱▱▱▱▱▱ 25% (500k)
 ●  [gemini]  adv   gemini-3     ctx ?
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━3 members ┛
```

As space shrinks, every row drops detail together: first the window, then the `ctx` label, then the bar. Only the percentage remains before the model is truncated and omitted. Unknown usage (unreported tokens or an invalid window) shows `ctx ?`, or just `?` once the label is gone, and is never shown as `0%`. A member with no context snapshot has a blank context field. Narrow full view (36 columns):

```text
┏━ [-] review-council ━━━━━━━━━━━━━┓
 ● [pi]     rex  gpt-5.6-sol 17%
 ● [claude] peer opus-5      25%
 ● [gemini] adv  gemini-3    ?
┗━━━━━━━━━━━━━━━━━━━━━━━━3 members ┛
```

#### Harness icons

When Pi reports Kitty graphics support (for example in Rex), the harness badge in each row is replaced by the Pi, Claude Code, Antigravity or Codex logo (white knot on emerald, with `#10B981` text fallback or plain `[codex]` without color) in a two-column, one-row slot. Icons load lazily, only for harnesses that are visible, and the colored text badge stays until the icon is ready. A failed load keeps the badge. Rows keep their alignment; the icon is simply two cells wide in place of the badge:

```text
┏━ [-] review-council ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
 ●  <pi>  rex   gpt-5.6-sol  ctx ▰▱▱▱▱▱▱▱ 17% (100k)
 ●  <cl>  peer  opus-5       ctx ▰▰▱▱▱▱▱▱ 25% (500k)
 ●  <ag>  adv   gemini-3     ctx ?
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━3 members ┛
```

`<pi>`, `<cl>` and `<ag>` stand for the two-cell images. Without Kitty graphics (for example in tmux or an unsupported terminal) nothing is loaded or emitted and the unchanged colored text badges shown above are used. Tool-result badges (`p2p_chat`, and restored `p2p_ls` and `p2p_council` results) are always text. Icons are removed when a member leaves, rows reorder, the terminal narrows until the harness column is dropped, or the council disconnects.

Pi's compositor leaves out an overlay's text on any row that carries an image, even when the icon sits outside the overlay's columns. While an overlay (such as the modal in `overlay` layout) is open, the widget therefore keeps each icon's two-column slot blank instead of swapping to the wider text badge, so columns do not shift. Icons return when the overlay closes. Removed, moved, reassigned or hidden icons are deleted once, at the start of the first affected row.

## Modal Interface

The `/p2p-council` command and its Pi Vim key event open on the **Councils** tab. When disconnected, `→ create new` comes first, followed by live councils. When connected, live councils come first (for example, `→ team-a (connected)`) and **create new** comes last. Move `→` with `j`/`k` or the arrow keys and press Enter to open the selection. Choose **create new** to name and host a council, or select a council to view its roster, join, or disconnect.

The **Council Detail** view is a selectable list. Highlight **Join** or **Leave** and press Enter to act on the connection. Member rows show model, harness, working directory, connection type (host or client), and a shortened role (or `no role defined`). Highlight a member and press Enter to see their full details and role.

For a connected descendant, press Enter on **kick**. Check the member details and the warning “Are you sure you want to kick this agent?” **Confirm** is selected first. Press Enter to close that member's pane and remove them, or select **Cancel** with `j`/`k` or the arrows and press Enter. `q` or Esc also returns to details without removing anyone. Use Ctrl+u/d to scroll long roles. A dim **kick** is inactive: you need Rex or tmux and must be in the member's spawn lineage. Your own details and read-only previews of other councils have no kick action.

The tab strip shows bracketed labels, `[Councils]  [Setup]  [Settings]`, with the active tab highlighted in both inline and overlay layouts. Use `Tab` or `Shift+Tab` to switch between them. When a name or role field is focused, those keys stay with the input instead of switching tabs. The modal uses the configured `p2p_council.layout`: `"inline"` (rendered in-place) or `"overlay"` (floating above content).

**Setup** shows the terminal requirement for agent-managed membership, allowed harnesses, and separate **Pi variants**, **Claude variants**, **Gemini variants**, and **Codex variants** sections. External harness rows show the variant name and any available `model:` and `effort:` values. Without a supported pane it reports `p2p_council: disabled (requires tmux or rex terminal)`. This does not prevent manual connections or use of the messaging tools.

**Settings** shows the on-disk enabled state of `p2p_council` and the config paths. It offers only the toggle opposite to the current state: **Enable** or **Disable**.

- Without a project override, the toggle saves to the global config. In a trusted project, **Enable in this project** or **Disable in this project** saves to the project config instead.
- With a trusted project override, the toggle saves to the project config. **Reset project override** removes the project's `enabled` setting so the global value or default applies.

Changes are saved immediately, but the current session and any council connection are unchanged. The modal shows `reload for changes to take effect`; it doesn't reload Pi automatically.

## Protocol

Communication uses a JSON WebSocket protocol. Key message types:

| Type | Direction | Purpose |
|------|-----------|---------|
| `register` | client → host | Join with identity |
| `welcome` | host → client | Roster snapshot on join |
| `member_joined` | host → all | New member notification |
| `member_left` | host → all | Departure notification |
| `manage_request` / `manage_response` | client ↔ host | Batched add/kick request and outcomes |
| `chat` | any → any | Fire-and-forget message |
| `prompt_request` | any → any | Start synchronous RPC |
| `prompt_response` | any → any | Return RPC result |
| `status_update` | any → all | Idle/thinking/tool status |
| `error` | host → sender | Routing error (e.g. target not found) |
| `peek` / `peek_response` | client ↔ host | Read-only roster query |

All messages are routed through the host (hub-and-spoke topology), which forwards to the appropriate recipient.

> **Security:** Each council uses a random token stored in its registry file (file mode `0600`, directory mode `0700`) and required during the WebSocket handshake. Connections with an `Origin` header (including browsers) are rejected. The same token is preserved across host promotion. This protects against browsers and other users, but not processes running as the same user, which can read the registry.

## Important behaviors

### Name deduplication

If two agents join with the same name, the host appends a suffix (e.g. `backend-agent-2`). Use the **assigned** name (from the `welcome` message) as `to` in `p2p_chat`. Check `tools.p2p_council.ls` for actual names.

### One council at a time

An agent can only be connected to one council. Switching councils through `/p2p-council` disconnects the previous one. Codemode `create` rejects an existing connection, including during host recovery. Creating a council whose name is already live will fail.

### Reply truncation

The combined model-facing output from a `p2p_chat` batch is capped at 2,000 lines or 50KB (whichever is hit first). The reply budget is shared across outcomes so one oversized reply cannot hide the others. Truncation is explicit, and the expanded TUI retains the same bounded reply text rather than a hidden full copy.

### Self-targeting

A `p2p_chat` entry targeting yourself returns a `self_target` error.

## Session lifecycle

- **`session_start`** — activates council state if enabled, reconciles [tool exposure](#exposure-lifecycle).
- **`session_shutdown`** — on `quit`, fully disposes the connection. On `reload`/`new`/`resume`/`fork`, detaches the runtime but preserves the connection for up to 5 seconds (handoff window) so the new session can reattach.
- **`agent_start` / `agent_end`** — updates status and flushes the inbox on idle.
- **`tool_execution_start` / `tool_execution_end`** — tracks active tool name for status display.
