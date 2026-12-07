# p2p_council — In-Depth Guide

## Architecture

p2p_council connects local Pi sessions over a **hub-and-spoke WebSocket network** on `127.0.0.1`. One Pi agent acts as the **host**, and other Pi sessions connect as clients. If the host disconnects, a Pi client can **promote** itself to host, preserving the council. The host can also manage Claude Code sessions as external members via MCP and terminal panes.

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
    "externalHarnesses": ["claude"],
    "variants": {
      "pi": {
        "reviewer": { "provider": "anthropic", "modelId": "claude-sonnet-4", "reasoning": "high" }
      },
      "claude": {
        "reviewer": { "model": "sonnet", "effort": "high" }
      }
    }
  }
}
```

- `enabled` defaults to `false`. Enable it in each Pi session that should use the council.
- `layout` is `"inline"` (default) or `"overlay"`.
- `externalHarnesses` defaults to `[]`. Set it to `["claude"]` to allow Claude Code. Pi is always allowed when the feature is enabled.
- `variants.pi` maps names to Pi variants. Each needs non-empty `provider` and `modelId` strings. Optional `reasoning` is `off`, `minimal`, `low`, `medium`, `high`, or `xhigh`.
- `variants.claude` maps names to Claude variants. `model` is an optional non-empty string; `effort` is optional and accepts `low`, `medium`, `high`, `xhigh`, or `max`.
- Both variant maps default to `{}`. The built-in `default` variant launches a harness without model or reasoning overrides.

The trusted-project config overrides only the council fields it specifies. It replaces the `externalHarnesses` array when supplied (use `[]` to turn off external harnesses). Variant maps merge separately by harness and variant name: a project can add a Pi variant without affecting global Claude variants, and a same-name project variant replaces the entire global entry for that harness rather than merging individual fields.

## Identity

Each agent's identity is resolved from `<cwd>/.arsenal/p2p-role.yml`:

```yaml
name: backend-agent
role: Handles API and database work
```

- **name** — display name in the council roster. Falls back to `basename(cwd)`.
- **role** — optional text shown in `p2p_ls` and the council detail modal. The legacy `description` key supplies the default only if `role` is absent.

If the file is absent or invalid, the directory name is used as the agent name.

### Choosing a name and role at connect time

The resolved name and role are defaults, not fixed identity. Both connect paths in `/p2p-council` include a member-name step followed by an optional role step:

```
create:  create new  →  council name  →  member name  →  member role  →  host the council
join:    council     →  detail view   →  Join         →  member name  →  member role  →  join the council
```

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

`--council` names the council. The optional `--council-member-name` and `--council-member-role` override the resolved identity (pass `--council-member-role ""` to clear the default role). A missing council results in a non-fatal warning. When launching Pi with a named variant, the host passes `provider` as `--provider`, `modelId` as `--model`, and `reasoning`, if set, as `--thinking`.

## Council tools

Pi council tools require `p2p_council.enabled: true` and an active council connection, joined through the modal or CLI.

### Inspect the roster (`p2p_ls`)

Call `p2p_ls` with no arguments. The Pi tool output includes `Your Role`, `Allowed Harnesses`, `allowed_pi_variants`, and `allowed_claude_variants` (when Claude is allowed). Each member entry shows its name, role (if set), harness, working directory (`cwd`), status, and `can_kick` from your perspective. The TUI shows a compact tree; expand it for the full output.

### Manage membership (`p2p_council`)

`p2p_council({ action, members })` is active only when the feature is enabled, Pi is connected, and the terminal is `rex` (detected via `$REX_BLOCK`) or `tmux` (detected via `$TMUX`). Pass `"add"` or `"kick"` as `action` and a non-empty `members` array. The host handles each batch and reports per-member outcomes, so one member's failure does not undo successful operations for others.

- `action: "add"` takes `members: [{ name, harness?, role?, cwd?, variant? }]`. `harness` defaults to `"pi"`, `cwd` to the caller's working directory, and `variant` to `"default"`. The first spawned pane opens to the right of the caller. Later panes open below the most recently spawned pane that is still live in that multiplexer. If no spawned pane is live, the next one opens to the right of the caller again. For Pi, success means the new session has registered with the council.
- `action: "kick"` takes `members: [{ name }]`, using assigned roster names. Kicking closes the target pane and removes the member. Only ancestors in the target's spawn lineage have permission (`can_kick: true` in `p2p_ls`). A grandparent can kick a grandchild even if the intermediate member leaves; a child cannot kick a parent, and manually joined members without spawn lineage cannot be kicked.

### External Claude harness

To add Claude Code members, allow `"claude"` in `externalHarnesses` and have the `claude` executable available in the multiplexer environment. The host serves a stateless Streamable HTTP MCP endpoint at `POST /mcp` on its loopback HTTP server. It requires a council bearer token and rejects requests with an `Origin` header.

The host launches Claude with `--name`, an additive `--mcp-config` file (existing user and project MCP servers stay enabled), `--allowedTools "mcp__p2p-council__*"`, and `--append-system-prompt` with its council identity and role. A named Claude variant supplies `--model` and/or `--effort` when configured.

The council MCP server offers only `p2p_ls` and `p2p_send`. Claude's MCP `p2p_send` accepts `{ to, message, triggerTurn? }`; `triggerTurn` defaults to `true` (requesting a turn on a Pi recipient once idle), and `false` delivers without starting a turn. To send to Claude, use `p2p_send`: the host submits the message to the Claude pane with `rex send` or `tmux send-keys` and includes the sender's name and a reminder to reply via MCP. Pi's steer and idle-queue semantics do not apply to pane delivery. `p2p_ask` rejects external targets. If a Claude pane exits or is kicked, the host removes the member and cleans up its temporary MCP config.

## Message delivery

The Pi tool requires `p2p_send({ to, message, triggerTurn })` with an explicit boolean `triggerTurn` (`true` to request a turn once idle, `false` to deliver as a steer without starting a turn).

### Steer messages (`triggerTurn: false`)

Delivered immediately as a non-turn message. The recipient sees the message but does not start a new agent turn. Use for notifications or context injection.

### Trigger-when-idle messages (`triggerTurn: true`)

Queued in an inbox and delivered as a **batch** when the recipient's agent loop is idle. Batches are capped at 20 items or 16,000 characters (whichever is hit first). If the agent is busy, delivery retries every 500ms.

### Membership notices

When a member joins manually or is added by an agent, or when a member is kicked, the host broadcasts a notice. Other Pi members receive it as a steer with `triggerTurn: false`, so it does not start a turn. Notices use the same quote-gutter style as peer messages and remote prompts. The joining member, or the kicked member and the agent who kicked it, do not receive that notice.

### Remote prompts (`p2p_ask`)

`p2p_ask` is a concurrent synchronous batch RPC. Pass a non-empty ordered `requests` array and give each council member its own role-specific prompt:

```json
{
  "requests": [
    { "to": "backend-agent", "prompt": "Review the API design and identify failure modes." },
    { "to": "test-agent", "prompt": "Propose cancellation and timeout tests." }
  ]
}
```

Target names must be unique within the batch (case-sensitive). A duplicate rejects the entire call before any prompt is sent. Distinct requests start concurrently, but progress and final replies always remain in request order. Targets must be Pi peers; external harnesses such as Claude are rejected individually. Each target settles independently, so a failed request does not discard successful sibling replies.

Timeouts apply independently to each request:

| Timeout | Duration | Trigger |
|---------|----------|---------|
| Inactivity | 90 seconds | No status updates from that target |
| Hard ceiling | 30 minutes | Absolute maximum regardless of activity |

A target sends periodic keepalive status updates (every 30s) while processing a remote prompt to prevent inactivity timeouts. Cancelling the tool propagates cancellation to all outstanding requests while retaining outcomes that already settled.

## TUI Widget

When connected in TUI mode, a status widget renders below the editor showing:

- Council name and member count
- Each member with a colored status indicator (green = idle, yellow = thinking, accent color = tool use)
- Model ID and context window usage bar (when available)

The widget updates in real time as members join, leave, or change status.

## Modal Interface

The `/p2p-council` command and its Pi Vim key event open on the **Councils** tab. It lists live councils and their connection status. Choose **create new** to name and host a council, or select a council to view its roster, join, or disconnect.

The **Council Detail** view is a selectable list. Highlight **Join** or **Leave** and press Enter to act on the connection. Member rows show model, harness, working directory, connection type (host or client), and a shortened role (or `no role defined`). Highlight a member and press Enter to see their full details and role.

Use `Tab` or `Shift+Tab` to switch between **Councils**, **Setup**, and **Settings**. When a name or role field is focused, those keys stay with the input instead of switching tabs. The modal uses the configured `p2p_council.layout`: `"inline"` (rendered in-place) or `"overlay"` (floating above content).

**Setup** shows the terminal requirement for agent-managed membership, allowed harnesses, and configured Pi and Claude variants. Without a supported pane it reports `p2p_council: disabled (requires tmux or rex terminal)`. This does not prevent manual connections or use of the messaging tools.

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
| `membership_notice` | host → clients | Non-turn join or kick notice |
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

If two agents join with the same name, the host appends a suffix (e.g. `backend-agent-2`). The **assigned** name (from the `welcome` message) is what `p2p_send` and `p2p_ask` must target. Check `p2p_ls` for actual names.

### One council at a time

An agent can only be connected to one council. Creating or joining a new council silently disconnects from the current one. Creating a council whose name is already live will fail.

### Busy decline

If a `p2p_ask` target is mid-turn or already processing a remote prompt, it declines with a "busy" error. The caller receives the error immediately.

### Reply truncation

The combined model-facing output from a `p2p_ask` batch is capped at 2,000 lines or 50KB (whichever is hit first). The available reply budget is allocated fairly across successful targets so one oversized reply cannot hide all later outcomes. Every affected reply includes an explicit truncation notice, and the expanded TUI retains the same bounded reply text rather than a hidden full copy.

### Batch result display

Collapsed results show target status and aggregate counts only; prompts and reply bodies are omitted:

```text
p2p_ask
├─ ✓ backend-agent
└─ ✗ test-agent
↩ 1 reply · 1 failure
```

Expand the tool row to see each complete soft-wrapped outbound prompt and every settled attributed reply or normalized error:

```text
p2p_ask
├─ ✓ backend-agent
│    Review the API design and identify failure modes.
└─ ✗ test-agent
     Propose cancellation and timeout tests.
↩ 1 reply · 1 failure
✓ backend-agent
  The API should distinguish transport and remote failures...
✗ test-agent
  Agent "test-agent" is busy and declined the prompt
```

Pending targets use an animated Braille status symbol and transition independently to `✓` or `✗`.

### Self-targeting

`p2p_send` and `p2p_ask` cannot target yourself — both return a `self_target` error.

## Session lifecycle

- **`session_start`** — activates council state if enabled, reconciles tool visibility.
- **`session_shutdown`** — on `quit`, fully disposes the connection. On `reload`/`new`/`resume`/`fork`, detaches the runtime but preserves the connection for up to 5 seconds (handoff window) so the new session can reattach.
- **`agent_start` / `agent_end`** — updates status and flushes the inbox on idle.
- **`tool_execution_start` / `tool_execution_end`** — tracks active tool name for status display.
