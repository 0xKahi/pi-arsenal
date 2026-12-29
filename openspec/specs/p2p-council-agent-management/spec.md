# p2p-council-agent-management Specification

## Purpose

Defines agent-driven council membership management: spawning and kicking Pi and external Claude members in rex or tmux panes, enforcing lineage-based kick permissions, auto-joining spawned Pi sessions via CLI flags, and connecting external Claude members via a host Streamable HTTP MCP endpoint.

## Requirements

### Requirement: Agent add member via p2p_council

Connected agents in a supported terminal multiplexer SHALL be able to add one or more members in a single `p2p_council__add({ members: [...] })` codemode call (`tools.p2p_council.add`). Each member entry specifies `name`, optional `harness` (`"pi"`, `"claude"`, `"gemini"`, or `"codex"`, defaulting to `"pi"`), optional `role`, optional `cwd` (defaulting to caller cwd), and optional `variant` (defaulting to `"default"`). Execution SHALL route through the council host and report per-member outcomes.

#### Scenario: Adding a Pi member with default harness and variant
- **WHEN** a connected Pi agent calls `p2p_council__add({ members: [{ name: "worker", role: "implement tests" }] })`
- **THEN** the host spawns a Pi pane configured to auto-join the council as `worker` with role `"implement tests"`, waits until `worker` registers, and returns a success result for `worker`

#### Scenario: Pi join times out after pane spawn
- **WHEN** a spawned Pi process does not complete council registration within the bounded join timeout
- **THEN** the host reports a per-member timeout, clears the pending registration, and closes the spawned pane

#### Scenario: Adding a member with a configured variant
- **WHEN** an agent calls `p2p_council__add({ members: [{ name: "coder", harness: "pi", variant: "variant1" }] })` and `variant1` is configured under `variants.pi`
- **THEN** the spawned Pi process is launched with the variant's configured provider, model ID, and reasoning level

#### Scenario: Adding a Gemini member with a configured variant
- **WHEN** an agent calls `p2p_council__add({ members: [{ name: "gem", harness: "gemini", variant: "fast" }] })` while `"gemini"` is in `externalHarnesses` and `fast` is configured under `variants.gemini`
- **THEN** the host spawns an `agy` pane configured with the `fast` variant's model and effort and registers `gem` with `harness: "gemini"`

#### Scenario: Rejecting disallowed harness or unknown variant
- **WHEN** an agent requests `harness: "claude"`, `harness: "gemini"` or `harness: "codex"` while that harness is not in `externalHarnesses`, or requests a variant name not defined for that harness
- **THEN** that member entry fails with a clear validation error listing allowed harnesses or variants without crashing the batch

#### Scenario: Partial batch failure
- **WHEN** a batch `add` contains one valid member and one member with an invalid variant
- **THEN** the valid member is spawned and registered while the invalid entry returns an error in the per-member batch result

### Requirement: Terminal multiplexer pane layout

Spawning council members SHALL require an active `rex` (`$REX_BLOCK`) or `tmux` (`$TMUX`) environment. Under the default pane layout (or on `tmux` regardless of `councilLayout.layout`), the first spawned member in a council SHALL open in a vertical split to the right of the caller pane, and each subsequent spawned member SHALL open in a horizontal split below the most recently spawned live council pane. Multiplexer commands SHALL have bounded execution times.

#### Scenario: First member splits vertically right
- **WHEN** a council has no live spawned panes, `councilLayout.layout` is `"default"`, and an agent adds `agent1`
- **THEN** `agent1` opens in a vertical split to the right of the caller pane

#### Scenario: Subsequent members stack horizontally on the right
- **WHEN** `councilLayout.layout` is `"default"`, `agent1` is already running in a spawned right-hand pane, and any council agent adds `agent2`, then `agent3`
- **THEN** `agent2` opens in a horizontal split below `agent1`, and `agent3` opens in a horizontal split below `agent2`

#### Scenario: Fallback after last spawned pane closes
- **WHEN** `agent2` is kicked or closed leaving `agent1` alive, and an agent adds `agent3`
- **THEN** `agent3` opens in a split from `agent1` using the active layout's subsequent-member split direction

#### Scenario: Tmux falls back to default tiled layout
- **WHEN** running in `tmux` with `councilLayout.layout` set to `"float"` and an agent adds `agent1` followed by `agent2`
- **THEN** `agent1` splits to the right of the caller pane and `agent2` splits below `agent1`, matching `"default"` layout

### Requirement: Rex floating layer pane layout

Under `rex` when `p2p_council.councilLayout.layout` is `"float"`, the first spawned member SHALL open in a new centered floating layer in the caller's window using `float.width` and `float.height` without stealing focus. Each subsequent spawned member SHALL split inside that floating layer from the most recently spawned live council pane without stealing focus (`right` for `"vertical"`, `below` for `"horizontal"`).

#### Scenario: First member in Rex opens a centered floating layer
- **WHEN** running in `rex`, `councilLayout` is `{ layout: "float", float: { width: 0.7, height: 0.7, layout: "vertical" } }`, the council has no live spawned panes, and an agent adds `agent1`
- **THEN** `agent1` opens in a new Rex floating layer in the caller's window with centered bounds `[0.15, 0.15, 0.7, 0.7]` and `focus: false`

#### Scenario: Subsequent members split inside the Rex floating layer
- **WHEN** running in `rex` with `councilLayout.layout` set to `"float"` and `agent1` is live in the floating layer, and an agent adds `agent2`
- **THEN** `agent2` splits to the right of `agent1` (`--split=right`, `--focus=false`) when `float.layout` is `"vertical"`, or below `agent1` (`--split=below`, `--focus=false`) when `float.layout` is `"horizontal"`

#### Scenario: Floating layer recreates after all floating members close
- **WHEN** running in `rex` with `councilLayout.layout` set to `"float"`, all previously spawned council panes have closed, and an agent adds a new member
- **THEN** the new member opens in a new centered Rex floating layer with the configured `float.width` and `float.height`

#### Scenario: Minimized floating layer remains usable
- **WHEN** running in `rex` with `councilLayout.layout` set to `"float"` and the user minimizes the floating layer while `agent1` is running
- **THEN** liveness checks, message delivery, kicking, and adding `agent2` continue to operate on that floating layer without stealing focus

### Requirement: Pi CLI auto-join flags

The extension SHALL register Pi CLI flags for council auto-join (`--council`, `--council-member-name`, `--council-member-role`, and internal lineage/pane metadata). When Pi starts with `--council <name>` while `p2p_council` is enabled, it SHALL automatically join that live council under the provided name and role without opening `/p2p-council` or prompting for the modal member name and role.

#### Scenario: Spawned Pi auto-joins on startup
- **WHEN** a Pi process starts with `--council my-council --council-member-name worker --council-member-role "build UI"`
- **THEN** the session connects to `my-council` as `worker` with role `"build UI"` at session start, bypasses both modal prompts, and activates the eligible p2p tools

#### Scenario: Auto-join flag with missing council
- **WHEN** a Pi process starts with `--council nonexistent`
- **THEN** the session reports a non-fatal notice that the council was not found and remains usable without crashing

### Requirement: Scoped Claude workspace auto-trust

The host SHALL update `~/.claude.json` to auto-trust a spawned Claude workspace only when the resolved target cwd is equal to or inside the caller's workspace.

#### Scenario: Claude target is inside the caller workspace
- **WHEN** a caller spawns Claude in its own workspace or a directory contained within it
- **THEN** the host may pre-accept the trust prompt for that target in `~/.claude.json`

#### Scenario: Claude target is outside the caller workspace
- **WHEN** the resolved Claude target cwd is outside the caller's workspace
- **THEN** the host does not modify `~/.claude.json` for the spawn and leaves trust prompting to Claude

### Requirement: Agent kick member and lineage hierarchy

Connected agents in a supported terminal multiplexer SHALL be able to kick one or more members via `p2p_council__kick({ members: [{ name }] })` (`tools.p2p_council.kick`). Each spawned member SHALL record its full `lineage` of ancestor agent names. An agent SHALL be permitted to kick a target if and only if the caller's name appears in the target's `lineage`. Kicking a member SHALL close its pane, clean up any temp MCP config and session settings files, remove it from the council, and report the kicked member's harness in the per-member result without broadcasting a kick steer notice.

#### Scenario: Transitive lineage kick succeeds
- **WHEN** `agent1` adds `agent2` and `agent2` adds `agent3`, and `agent1` kicks `agent3`
- **THEN** `agent3`'s pane is closed, `agent3` is removed from the council, the kick result includes `agent3`'s harness, and no kick steer notice is sent to remaining members

#### Scenario: Kicking a Gemini member cleans up its MCP config and session settings
- **WHEN** an authorized ancestor kicks a `gemini` member
- **THEN** its pane is closed, its temp session settings file and registry MCP config file are deleted, and the kick result reports `harness: "gemini"`

#### Scenario: Ancestor kick survives intermediate departure
- **WHEN** `agent1` adds `agent2`, `agent2` adds `agent3`, `agent2` leaves the council, and `agent1` kicks `agent3`
- **THEN** `agent1` is still permitted to kick `agent3` because `agent1` remains in `agent3`'s lineage

#### Scenario: Unauthorized kick is rejected
- **WHEN** `agent3` attempts to kick `agent1`, `agent2`, or a manually joined member
- **THEN** the kick is rejected with a permission error and no pane is closed

### Requirement: External Claude harness via host Streamable HTTP MCP with p2p_chat

The council host SHALL expose stateless Streamable HTTP MCP (`POST /mcp`) on localhost, reject requests with an `Origin` header, authenticate callers by per-member Bearer token, return HTTP `403` for a mismatched `?member=`, store tokens in additive `0600` member MCP configs recovered on promotion, and expose `p2p_ls` and batched `p2p_chat({ requests: [{ to, message }] })` to Claude members.

#### Scenario: Launching Claude with council configuration
- **WHEN** the host launches a Claude member
- **THEN** it passes the additive `--mcp-config`, `--allowedTools "mcp__p2p-council__*"`, `--append-system-prompt` (referencing `mcp__p2p-council__p2p_ls` and `mcp__p2p-council__p2p_chat`), `--name`, and the configured variant's `--model` and `--effort` flags

#### Scenario: Claude member receives native p2p_ls and p2p_chat MCP tools
- **WHEN** a Claude member is added to a council
- **THEN** the host MCP endpoint exposes `p2p_ls` and batched `p2p_chat({ requests: [{ to, message }] })` (without `wait` and without exposing `p2p_council`), and Claude's existing user and project MCP servers remain enabled

#### Scenario: Claude member registers and becomes ready
- **WHEN** the host spawns the Claude pane and receives authenticated MCP startup activity within the readiness window
- **THEN** the member is registered without a WebSocket handshake, visible in the roster under its assigned name, and the add completes successfully

#### Scenario: Claude readiness window expires
- **WHEN** a spawned Claude member has not contacted MCP by the readiness deadline
- **THEN** the host keeps the member registered if its pane remains live, or removes it and reports an add failure if the pane exited

#### Scenario: Multiple councils isolate their MCP endpoints
- **WHEN** two councils each spawn a Claude member named `reviewer`
- **THEN** each Claude process receives its own unique temp `--mcp-config` file targeting its own council port with its own member token, and neither can see or message the other council

#### Scenario: Unauthorized MCP request rejected
- **WHEN** a request to `POST /mcp` omits a valid bearer token or includes an `Origin` header
- **THEN** the host rejects the request with an HTTP error status

#### Scenario: Valid token cannot impersonate another member
- **WHEN** a Claude member sends a request with its valid Bearer token but selects another member's name with `?member=`
- **THEN** the host returns HTTP `403` without acting as the selected member

### Requirement: Outbound p2p_chat delivery and liveness for external members

The host SHALL inject attributed `p2p_chat` messages into an external member's pane with a reply reminder referencing that harness's council MCP `p2p_chat` tool (`mcp__p2p-council__p2p_chat` for Claude; the `p2p-council` MCP `p2p_chat` tool for Gemini and Codex). On `tmux`, the host SHALL serialize outbound deliveries per external member and pause before submitting `Enter` for Codex so paste bursts do not swallow submission. It SHALL verify liveness after delivery errors and periodically by checking that the pane still has a running process (rather than merely an existing dead pane); a dead pane SHALL cause roster removal, MCP config and session settings cleanup, and departure propagation. The host SHALL track spill files as soon as written and delete them on member removal or host disconnect.

#### Scenario: Delivering p2p_chat to Claude pane
- **WHEN** a Pi agent calls `p2p_chat({ requests: [{ to: "claude-rev", message: "Review auth.ts", wait: false }] })`
- **THEN** the host injects the attributed message into `claude-rev`'s multiplexer pane with a reminder to reply via `mcp__p2p-council__p2p_chat`

#### Scenario: Delivering p2p_chat to Gemini pane
- **WHEN** a Pi agent calls `p2p_chat({ requests: [{ to: "gem-rev", message: "Review auth.ts", wait: false }] })`
- **THEN** the host injects the attributed message into `gem-rev`'s multiplexer pane with a reminder to reply via the `p2p-council` MCP `p2p_chat` tool

#### Scenario: Transient delivery failure leaves a live member registered
- **WHEN** pane injection fails but a liveness check confirms the external pane is still live
- **THEN** the host treats the send as a delivery failure without removing the member or deleting its MCP config

#### Scenario: Spill files are removed with the member or council
- **WHEN** the host removes an external member with tracked spill files, or disconnects from the council
- **THEN** it deletes the affected spill files, including files written before an injection failure

#### Scenario: Manually closed Claude pane is cleaned up
- **WHEN** a user manually closes a Claude member's pane and another agent sends it a message (or a liveness check detects the dead pane)
- **THEN** the host removes the Claude member from the roster, removes its temp MCP config file, and broadcasts that the member left

#### Scenario: Manually closed Gemini pane is cleaned up
- **WHEN** a user manually closes a Gemini member's pane and another agent sends it a message (or a liveness check detects the dead pane)
- **THEN** the host removes the Gemini member from the roster, deletes its registry MCP config and temp session settings files, and broadcasts that the member left

#### Scenario: Delivering to Codex
- **WHEN** a sender submits an asynchronous message to Codex
- **THEN** the host submits the attributed message to its pane with a reminder to reply using the p2p-council MCP p2p_chat tool

### Requirement: External Gemini harness via Antigravity CLI and host MCP

The council host SHALL support `harness: "gemini"` backed by Antigravity CLI (`agy`) over the host's authenticated Streamable HTTP MCP endpoint (`POST /mcp`) via a single managed `p2p-council` stdio MCP bridge registered in `~/.gemini/config/mcp_config.json`. For each spawned Gemini member, the host SHALL store a private `0600` per-member MCP config file in the council registry, ensure the `p2p-council` stdio bridge entry is registered in `~/.gemini/config/mcp_config.json` without writing Bearer tokens there, and launch `agy` with `P2P_COUNCIL_MCP_CONFIG=<configPath>` in its environment, a `0600` `--settings` file allowing `mcp(p2p-council/*)`, optional `--model` and `--effort`, and `--prompt-interactive` with role and `p2p-council` MCP instructions.

#### Scenario: Launching Gemini via Antigravity CLI with council configuration
- **WHEN** the host spawns a `gemini` member named `gem-rev` in council `aa` with a configured variant specifying `model` and `effort`
- **THEN** the host ensures the single `p2p-council` stdio bridge entry is registered in `~/.gemini/config/mcp_config.json` without disturbing unrelated entries, writes a `0600` per-member registry MCP config file and a `0600` session settings file allowing `mcp(p2p-council/*)`, and launches `agy` with `P2P_COUNCIL_MCP_CONFIG=<configPath>`, `--model`, `--effort`, `--settings <path>`, and `--prompt-interactive` referencing the `p2p-council` MCP server's `p2p_ls` and `p2p_chat` tools

#### Scenario: Multiple Gemini members isolate MCP credentials
- **WHEN** two `gemini` members are spawned in the same council or workspace
- **THEN** both share the single `p2p-council` stdio bridge entry in `~/.gemini/config/mcp_config.json`, each pane receives its own `P2P_COUNCIL_MCP_CONFIG` pointing to its own `0600` file with a unique Bearer token and `?member=` URL, and neither pane sees the other member's MCP server or credentials

#### Scenario: Non-council Antigravity session sees no council tools
- **WHEN** `agy` spawns the `p2p-council` stdio bridge outside a council pane (with `P2P_COUNCIL_MCP_CONFIG` unset or missing)
- **THEN** the bridge completes MCP `initialize` cleanly without error and returns an empty tool list (`tools: []`)

#### Scenario: Gemini member registers and becomes ready
- **WHEN** the host spawns the `agy` pane and receives authenticated MCP startup activity within the readiness window
- **THEN** the member is registered without a WebSocket handshake, visible in the roster under its assigned name with `harness: "gemini"`, and the add completes successfully

#### Scenario: Gemini readiness window expires
- **WHEN** a spawned `gemini` member has not contacted MCP by the readiness deadline
- **THEN** the host keeps the member registered if its pane remains live, or removes it, deletes its registry MCP config and session settings files, and reports an add failure if the pane exited

### Requirement: Scoped Gemini workspace auto-trust via session settings

The host SHALL include the resolved target cwd in `trustedWorkspaces` inside the temporary `--settings` file passed to `agy` only when the resolved target cwd is equal to or inside the caller's workspace, without mutating `~/.gemini/antigravity-cli/settings.json`.

#### Scenario: Gemini target is inside the caller workspace
- **WHEN** a caller spawns a `gemini` member in its own workspace or a directory contained within it
- **THEN** the temporary `--settings` file includes that target cwd in `trustedWorkspaces` and `~/.gemini/antigravity-cli/settings.json` is not modified

#### Scenario: Gemini target is outside the caller workspace
- **WHEN** the resolved `gemini` target cwd is outside the caller's workspace
- **THEN** the temporary `--settings` file omits `trustedWorkspaces` for that target and leaves trust prompting to `agy`

### Requirement: Concurrent batch member readiness

When a `p2p_council(action: "add", members: [...])` call adds multiple members, the host SHALL serialize only multiplexer pane splits and pane recording to preserve column ordering and SHALL await member readiness concurrently across the batch.

#### Scenario: Batch add awaits readiness concurrently
- **WHEN** a connected agent adds multiple members in a single `p2p_council(action: "add", members: [...])` call
- **THEN** the host opens and records each pane sequentially in split order without waiting for earlier members to finish registering, and awaits readiness for all spawned members concurrently

#### Scenario: Failed member cleans up its recorded pane without blocking siblings
- **WHEN** one member in a concurrent batch `add` times out or fails readiness while sibling members succeed
- **THEN** the host closes and removes the failed member's recorded pane while reporting success for the sibling members

### Requirement: Pi member preset forwarding
A Pi launch SHALL forward a configured selector as one `--multiversePreset=<value>` argument alongside existing provider, model and optional thinking flags. The member SHALL resolve the selector in its own workspace. The host SHALL omit the flag for an unspecified selector and for external harnesses.

#### Scenario: Member-specific lineup
- **WHEN** a variant selects a preset defined only in the target workspace
- **THEN** the member uses that lineup while retaining its variant model and reasoning even if the preset requests another parent

#### Scenario: Baseline versus omitted
- **WHEN** one Pi variant specifies `default` and another omits the field
- **THEN** only the first receives the explicit baseline argument and the second follows its own defaultPreset

### Requirement: External Pi documentation guidance
The council SHALL make exactly one copy of the installed Pi documentation section available to each external member, retaining its instructions and resolved paths. Claude SHALL receive the section in its appended system prompt; Gemini SHALL discover a global skill and load its exact stock docs body on demand for relevant requests. It SHALL NOT copy other Pi prompt sections, workspace instructions, or conversation content into that guidance.

#### Scenario: Codex startup guidance
- **WHEN** the council starts an interactive Codex member
- **THEN** its initial prompt contains the exact installed Pi docs guidance once alongside role and MCP instructions

#### Scenario: Claude system instructions
- **WHEN** Claude launches
- **THEN** the appended system prompt contains the exact Pi docs guidance once alongside the council role and MCP instructions

#### Scenario: Gemini on-demand documentation
- **WHEN** Gemini launches
- **THEN** the global `pi-docs` skill is installed before launch and its description is discoverable, with no `always_on` rule or duplicate guidance in the initial interactive message
- **WHEN** a relevant Pi request triggers skill loading
- **THEN** Gemini loads the exact installed Pi documentation section, including its resolved README, docs and examples paths

### Requirement: Persistent Gemini documentation skill
The council SHALL manage `~/.gemini/config/skills/pi-docs/SKILL.md` as a persistent global on-demand skill with the exact stock Pi docs body. It SHALL create missing private directories, skip identical bytes by hash, and atomically replace differing content with a private file. Concurrent processes SHALL avoid redundant identical updates. Teardown SHALL preserve the skill. Runtime code SHALL NOT write or remove legacy rules or modify unrelated skills.

#### Scenario: Skill metadata
- **WHEN** the council renders the skill
- **THEN** its YAML frontmatter has `name: pi-docs` and `description: Use when the user asks about the Pi coding agent, its SDK, extensions, themes, skills, or TUI.` and its body is exactly Pi's stock documentation section

#### Scenario: Concurrent first launch
- **WHEN** two Pi processes launch Gemini with identical guidance and no installed skill
- **THEN** only one complete skill is installed and the second writer skips the unchanged file

#### Scenario: Pi documentation changes
- **WHEN** a later launch finds different documentation text or installation paths
- **THEN** the skill is replaced with the current guidance, not appended, and survives council teardown

#### Scenario: Installation unavailable
- **WHEN** the managed skill cannot be safely installed
- **THEN** the affected launch reports an actionable error without damaging the previous skill or preventing unrelated batch members from launching

#### Scenario: Legacy rule migration
- **WHEN** a user has a legacy `~/.gemini/config/rules/PI_DOCS.md`
- **THEN** runtime installation leaves it untouched and documentation instructs the user to remove it manually to stop always-on injection

#### Scenario: Manual skill removal
- **WHEN** the user no longer wants the managed skill
- **THEN** documentation instructs them to delete only `~/.gemini/config/skills/pi-docs/SKILL.md` and explains that an enabled council recreates it on the next Gemini launch

### Requirement: Interactive Codex launch
The host SHALL spawn interactive `codex --no-daemon` in the requested workspace with member identity, role, council tool instructions and Pi guidance. It SHALL set `default_tools_approval_mode="approve"` only for the invocation’s `p2p-council` MCP server. It SHALL inherit workspace trust, sandbox and all other approval policies without selecting a profile or modifying persistent settings.

#### Scenario: Default launch
- **WHEN** an enabled Codex member is added without a variant
- **THEN** the pane receives no model or reasoning override and council MCP tools are auto-approved while all other trust and approval prompts remain under user control

#### Scenario: Named launch
- **WHEN** a named Codex variant supplies model or effort
- **THEN** only supplied fields override Codex defaults via --model and model_reasoning_effort respectively

### Requirement: Private Codex MCP access
Each Codex invocation SHALL use native Streamable HTTP to the host's loopback /mcp endpoint with its own member URL and bearer credential. The council server SHALL expose only p2p_ls and batched asynchronous p2p_chat. Credentials SHALL stay out of command arguments, prompts, logs and global settings.

#### Scenario: Unsafe or unavailable launch
- **WHEN** the registry config is missing, malformed, points outside the expected member endpoint, or Codex cannot start
- **THEN** the add fails without disclosing credentials or leaving stale member files or registration

#### Scenario: Concurrent members
- **WHEN** two Codex members join from one workspace with an existing shared daemon
- **THEN** each authenticates as its own identity, mismatched member and token pairs receive HTTP 403, and unrelated MCP servers remain configured

### Requirement: Codex readiness and removal
Codex SHALL follow external pane readiness, lineage and liveness rules. The host SHALL maintain private 0600 registry credentials while active and revoke access and clean member files on removal or orderly teardown.

#### Scenario: Authenticated startup
- **WHEN** authenticated MCP activity arrives during startup
- **THEN** the add succeeds without waiting for a WebSocket join

#### Scenario: Startup deadline
- **WHEN** no authenticated activity arrives by the external readiness deadline
- **THEN** a live pane stays registered but an exited pane fails its add and loses its registration and credentials

#### Scenario: Removal
- **WHEN** an authorized ancestor kicks Codex or the host detects pane exit
- **THEN** the host closes any remaining pane, removes credentials and spill files, and propagates departure

### Requirement: Equal council member pane sizes

After a council member pane is spawned or a member leaves the council, the extension SHALL resize the live spawned member panes so each receives an equal share of the council area along the layout's stacking axis. This SHALL apply to `"float"` and `"default"` council layouts in Rex and tmux. Resizing SHALL NOT change the caller pane's size, SHALL NOT steal focus, and failures SHALL NOT fail the add or kick.

#### Scenario: Four members in a Rex floating layer share width equally
- **WHEN** running in `rex` with `councilLayout` `{ layout: "float", float: { layout: "vertical" } }` and an agent adds `agent1`, `agent2`, `agent3`, then `agent4`
- **THEN** each of the four member panes occupies one quarter of the floating layer's width

#### Scenario: Horizontal floating layer shares height equally
- **WHEN** running in `rex` with `councilLayout` `{ layout: "float", float: { layout: "horizontal" } }` and an agent adds three members
- **THEN** each member pane occupies one third of the floating layer's height

#### Scenario: Default layout stack shares height equally
- **WHEN** running in `rex` or `tmux` with `councilLayout.layout` set to `"default"` and an agent adds three members
- **THEN** each member pane in the right-hand stack occupies one third of the stack's height, and the caller pane keeps its width

#### Scenario: Caller pane width is preserved in tmux
- **WHEN** running in `tmux` with `councilLayout.layout` set to `"default"`, the caller pane has been resized to 70% of the window width, and an agent adds a second and then a third member
- **THEN** the member panes share the right-hand stack's height equally and the caller pane still occupies 70% of the window width

#### Scenario: Single member is not resized
- **WHEN** the council has exactly one live spawned member pane, either after the first add or after kicking one of two members
- **THEN** no resize is applied and the caller and member panes keep their current sizes

#### Scenario: Remaining members rebalance after a member leaves
- **WHEN** four members are live in the council area and `agent2` is kicked or leaves
- **THEN** the three remaining live member panes each occupy one third of the council area along the stacking axis

#### Scenario: Rebalance after a failed spawn closes its pane
- **WHEN** three members are live and a fourth member's pane is created but the spawn fails and its pane is closed
- **THEN** after the failed pane closes, the three live member panes each occupy one third of the council area along the stacking axis

#### Scenario: Manual resizing is overwritten on the next rebalance
- **WHEN** the user drags a border between member panes and an agent then adds another member
- **THEN** all live member panes are resized to equal shares, discarding the manual adjustment

#### Scenario: Rebalance failure does not fail the operation
- **WHEN** the multiplexer rejects a resize command while an agent adds or kicks a member
- **THEN** the add or kick reports the same result it would have without rebalancing

### Requirement: Snapped Rex council layer

In Rex with `councilLayout.layout` set to `float`, the `councilLayout.float.layout` presets `snap-left` and `snap-right` SHALL open the first live spawned member in a new floating layer in the caller's window without taking focus or resizing tiled panes. The layer SHALL span 40% of window width, start at the top, and leave one terminal column on the selected side and 1.3 rows at the bottom. Centered float settings SHALL NOT affect these presets.

#### Scenario: Left preset
- **WHEN** the first member opens with `snap-left` from a full-window 200-column, 50-row terminal
- **THEN** the normalized layer bounds are [0.005, 0, 0.4, 0.974] and the caller keeps focus

#### Scenario: Right preset from a split caller
- **WHEN** the first member opens with `snap-right` from a 100-column, 25-row pane occupying half the window width and half its height
- **THEN** the normalized layer bounds are [0.595, 0, 0.4, 0.974] and the tiled layout is unchanged

#### Scenario: Unavailable or unusable measurements
- **WHEN** the caller's geometry or terminal size cannot yield valid in-window bounds
- **THEN** the layer opens with a side margin of 0.005 and bottom margin of 0.015 in window fractions on the selected side

#### Scenario: Snapped layer recreation
- **WHEN** all spawned panes close and a member is added again
- **THEN** a fresh layer opens on the configured side using current measurements

#### Scenario: Tmux retains tiled behavior
- **WHEN** either preset is selected in tmux
- **THEN** the first member splits right of the caller and subsequent members split below the last live member

### Requirement: Snapped council stacking

With either snap preset in Rex, subsequent members SHALL split below the most recently spawned live member in the same layer without taking focus, regardless of configured float dimensions. Live member panes SHALL share the layer height equally after additions and removals, including failed-spawn cleanup. Rebalancing SHALL be best-effort and SHALL NOT resize the caller.

#### Scenario: Fixed stacking with custom dimensions
- **WHEN** three members join a snapped council with configured float width 0.8 and height 0.6
- **THEN** the members appear top to bottom in spawn order, each occupying the full layer width and one third of its height

#### Scenario: Member leaves
- **WHEN** the middle member of a three-member snapped layer leaves
- **THEN** the remaining two panes each occupy half the layer height without changing focus
