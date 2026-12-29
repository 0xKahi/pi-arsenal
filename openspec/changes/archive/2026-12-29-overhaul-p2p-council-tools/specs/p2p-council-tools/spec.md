# Spec Delta

## ADDED Requirements

### Requirement: Programmatic council creation via p2p_council__create

The `p2p_council` namespace SHALL provide a `p2p_council__create` tool (`tools.p2p_council.create`) accepting optional `memberName` and `role` strings. It SHALL reject calls if the session is already connected to a council, generate an unused random lobby name automatically, host and join the council with detected `rex`/`tmux` pane metadata when available, activate `p2p_chat` on success, and return structured output containing the created `councilName`, `memberName`, and `role`.

#### Scenario: Creating a council with defaults
- **WHEN** an enabled, disconnected session calls `p2p_council__create({})` via codemode
- **THEN** the extension generates an unused random lobby name, starts hosting the council using the default member name and role, activates `p2p_chat` for the session, and returns `structuredContent` with `ok: true`, `councilName`, `memberName`, and `role`

#### Scenario: Creating a council with custom member name and role
- **WHEN** an enabled, disconnected session calls `p2p_council__create({ memberName: "lead", role: "coordinator" })`
- **THEN** the extension hosts the council under a generated lobby name as member `"lead"` with role `"coordinator"`, activates `p2p_chat`, and returns the resolved identity in `structuredContent`

#### Scenario: Creating a council while already connected is rejected
- **WHEN** a session already connected to a council calls `p2p_council__create({})`
- **THEN** the tool returns a non-throwing error result without disconnecting from the current council

#### Scenario: Lobby name generation exhaustion
- **WHEN** random lobby name generation fails to find an unused council name within the retry limit
- **THEN** `p2p_council__create` returns a non-throwing error result and leaves the session disconnected with `p2p_chat` still hidden

## MODIFIED Requirements

### Requirement: p2p_ls member listing

`p2p_council__ls` (`tools.p2p_council.ls` in the `p2p_council` codemode namespace) SHALL list the connected council's name, caller role, allowed harnesses, allowed Pi/Claude/Gemini/Codex variants (always including `default` for enabled harnesses), and per-member `name`, `isSelf`, `role`, `harness`, `variant`, `cwd`, `status`, and `canKick`. Output SHALL omit model, context usage, context bars, and connection type. The legacy `p2p_ls` TUI renderer SHALL remain registered while hidden so restored history renders a compact `spawn`-style tree with badge-labeled variant headers and colored harness badges when collapsed and full structured output when expanded.

#### Scenario: Listing members
- **WHEN** `p2p_council__ls` is called while connected to a council with `claude` and `gemini` enabled, configured Pi/Claude/Gemini variants, and members `agent1` (self), `agent2` (added by `agent1`), `claude-rev` (added by `agent2`), and `gem-rev` (added by `agent1`)
- **THEN** the result includes `Your Role`, `allowed harnesses: pi, claude, gemini`, `allowed_pi_variants`, `allowed_claude_variants`, `allowed_gemini_variants`, and each member's `name`, `role`, `harness`, `variant`, `cwd`, and `can_kick` (`true` for `agent2`, `claude-rev`, and `gem-rev`, `false` for `agent1`)

#### Scenario: Listing as a client
- **WHEN** `p2p_council__ls` is called by a client in a council with one host and two clients
- **THEN** all members are listed without network connection classifications, and only the calling client is marked as the local member

#### Scenario: Listing as the host
- **WHEN** `p2p_council__ls` is called by the council host with connected clients
- **THEN** all members are listed without network connection classifications, and only the calling host is marked as the local member

#### Scenario: Structured member connection type
- **WHEN** `p2p_council__ls` returns structured member details
- **THEN** every member omits `connectionType`

#### Scenario: Listing structured member details
- **WHEN** `p2p_council__ls` returns structured member details
- **THEN** each member exposes `name`, `isSelf`, `harness`, `canKick`, and available `variant`, `status`, `role`, and `cwd` fields, and omits `model`, `context`, and `connectionType`

#### Scenario: Listing omits diagnostics
- **WHEN** roster identities contain model and context data and network connection classifications
- **THEN** the `p2p_council__ls` human-readable output contains none of those diagnostics or context progress bars

#### Scenario: Collapsed and expanded tree rendering
- **WHEN** a restored `p2p_ls` result is rendered in TUI mode
- **THEN** collapsed mode displays `p2p_ls · <council>`, the `variants:` header with `[pi]`, `[claude]`, `[gemini]`, and `[codex]` badge lines (showing `[default, ...]` for enabled harnesses and `none` for disabled external harnesses) followed by a blank `│` separator line, and tree rows for each member with colored harness badges, variant, and status, and expanded mode additionally displays the full structured text output

#### Scenario: Codex discovery
- **WHEN** Codex is enabled
- **THEN** the text line `allowed_codex_variants` and structured array `allowedCodexVariants` include default and configured names

#### Scenario: Disabled Codex and older history
- **WHEN** Codex is disabled
- **THEN** `p2p_council__ls` omits the text line and returns `allowedCodexVariants: []`, while `p2p_council__add` may omit the optional array
- **AND** restored results from legacy `p2p_ls` or `p2p_council` lacking this field render without errors or inferred Codex availability

### Requirement: Tool activation gated on council connection

All p2p tools SHALL be registered with `exposure: "hidden"` at extension load and SHALL remain `hidden` whenever `p2p_council.enabled` is `false`. When `p2p_council.enabled` is `true`, `p2p_council` namespace tools (`p2p_council__create`, `p2p_council__ls`, and — when inside `rex` (`$REX_BLOCK`) or `tmux` (`$TMUX`) — `p2p_council__add` and `p2p_council__kick`) SHALL use `exposure: "codemode"` regardless of connection state, while `p2p_chat` SHALL be `exposure: "hidden"` when disconnected and `exposure: "direct"` (active) when connected. Legacy `p2p_ls` and `p2p_council` tool definitions or renderers SHALL remain `hidden` so restored history continues to render.

#### Scenario: Fresh session with no council connection
- **WHEN** a session starts with `p2p_council.enabled: true` inside `rex` or `tmux` and the process holds no council connection
- **THEN** `p2p_chat` is `hidden` and absent from the model's tool list, while `p2p_council__create`, `p2p_council__ls`, `p2p_council__add`, and `p2p_council__kick` are registered with `exposure: "codemode"` under namespace `p2p_council` and not declared directly to the model

#### Scenario: Connected without tmux or rex
- **WHEN** a session is connected to a council outside both `tmux` and `rex`
- **THEN** `p2p_chat` is active with `exposure: "direct"`, `p2p_council__create` and `p2p_council__ls` have `exposure: "codemode"`, and `p2p_council__add` and `p2p_council__kick` remain `exposure: "hidden"`

#### Scenario: Connected inside tmux or rex
- **WHEN** a session is connected to a council inside `tmux` or `rex`
- **THEN** `p2p_chat` is active with `exposure: "direct"`, and `p2p_council__create`, `p2p_council__ls`, `p2p_council__add`, and `p2p_council__kick` are registered with `exposure: "codemode"` under namespace `p2p_council`

#### Scenario: Restored history renders while tools are inactive
- **WHEN** a session restores history containing prior `p2p_chat`, `p2p_ls`, or `p2p_council` tool calls and no council connection exists (or the feature is disabled)
- **THEN** those tool calls render with their own renderers rather than Pi's fallback rendering, while hidden tools stay unreachable to the model and codemode scripts

#### Scenario: Disabled feature
- **WHEN** a session starts with `p2p_council.enabled: false`
- **THEN** `p2p_chat`, all `p2p_council__*` namespace tools, and legacy `p2p_ls`/`p2p_council` remain `exposure: "hidden"` regardless of any connection state

### Requirement: Tool activation follows user connection actions

Joining or creating a council (via `/p2p-council`, CLI auto-join flags, or `p2p_council__create`) SHALL promote `p2p_chat` to `exposure: "direct"` and activate it, and manually disconnecting from a council SHALL withdraw `p2p_chat` back to `exposure: "hidden"`. The `p2p_council` namespace tools SHALL remain `exposure: "codemode"` (subject to enablement and multiplexer availability). Automatic connection churn such as host-loss promotion SHALL NOT deactivate `p2p_chat`.

#### Scenario: User creates a council
- **WHEN** the user creates a council from the `/p2p-council` modal and hosting starts successfully
- **THEN** `p2p_chat` becomes active (`exposure: "direct"`) without requiring a new session

#### Scenario: Agent creates a council via codemode
- **WHEN** an agent calls `p2p_council__create` and hosting starts successfully
- **THEN** `p2p_chat` becomes active (`exposure: "direct"`) without requiring a new session

#### Scenario: User joins a council
- **WHEN** the user joins an existing council from the `/p2p-council` modal and the join succeeds
- **THEN** `p2p_chat` becomes active (`exposure: "direct"`) without requiring a new session

#### Scenario: User disconnects
- **WHEN** the user disconnects from the connected council in the `/p2p-council` modal
- **THEN** `p2p_chat` is withdrawn to `exposure: "hidden"` and its prompt text is removed, while eligible `p2p_council` namespace tools remain `exposure: "codemode"`

#### Scenario: Failed join leaves tools inactive
- **WHEN** the user attempts to join a council and the connection fails
- **THEN** `p2p_chat` remains `exposure: "hidden"`

#### Scenario: Host loss during promotion
- **WHEN** a connected client loses its host and the extension is retrying the connection or promoting itself to host
- **THEN** `p2p_chat` remains active throughout, because the user did not disconnect

### Requirement: Connection state reconciled at session start

On every session start the extension SHALL reconcile tool exposures and active tool state against the current enablement, connection state, and multiplexer availability (`rex`/`tmux`), so disabled sessions keep all p2p tools `hidden`, enabled disconnected sessions expose only eligible `p2p_council` codemode tools, and preserved or CLI auto-joined connections also activate `p2p_chat`.

#### Scenario: Preserved connection across session replacement
- **WHEN** a session is reloaded, forked, resumed, or replaced while the process-scoped council connection is live
- **THEN** the new session activates `p2p_chat` (`exposure: "direct"`) and exposes eligible `p2p_council` namespace tools (`exposure: "codemode"`) without the user reconnecting

#### Scenario: Session start without a connection
- **WHEN** a session starts with `p2p_council.enabled: true` while the process holds no council connection
- **THEN** `p2p_chat` is `hidden` and excluded from active tools (even if the host runtime pre-activated extension tools during startup), while eligible `p2p_council` namespace tools are `exposure: "codemode"`

### Requirement: Tool behavior while disconnected

Invoking `p2p_chat`, `p2p_council__ls`, `p2p_council__add`, or `p2p_council__kick` without an active council connection SHALL return a non-throwing error directing the caller to create a council (`p2p_council__create`) or connect via `/p2p-council`, including during reconnection or promotion. Outside `rex` and `tmux`, `p2p_council__add` and `p2p_council__kick` SHALL stay `hidden`; a direct/restored invocation outside a supported multiplexer SHALL return a non-throwing error explaining the multiplexer requirement.

#### Scenario: Tool called while disconnected
- **WHEN** `p2p_chat`, `p2p_council__ls`, `p2p_council__add`, or `p2p_council__kick` is invoked and the session is not connected to any council
- **THEN** the tool returns a non-throwing error result indicating no council connection and referencing `p2p_council__create` and `/p2p-council`

#### Scenario: Restored management call outside a supported multiplexer
- **WHEN** a connected session invokes `p2p_council__add` or `p2p_council__kick` outside both `rex` and `tmux`
- **THEN** the tool returns a non-throwing error explaining the multiplexer requirement without throwing or becoming active

#### Scenario: Connection ends while a call is in flight
- **WHEN** the user disconnects while a p2p tool call issued earlier in the same turn is still executing
- **THEN** the call resolves with the no-connection error result instead of failing the turn

### Requirement: p2p_council tool schema and rendering

The system SHALL provide focused tools under the `p2p_council` codemode namespace (`p2p_council__create`, `p2p_council__ls`, `p2p_council__add`, `p2p_council__kick`) with dedicated TypeBox input and output schemas:
- `p2p_council__add` accepts a non-empty `members` array of `{ name, harness?, role?, cwd?, variant? }` entries.
- `p2p_council__kick` accepts a non-empty `members` array of `{ name }` entries.
- The `p2p_council` namespace SHALL declare a concise one-line `description` and short `instructions` for `api("p2p_council")`.
- Legacy `p2p_council` TUI rendering SHALL remain available for restored history, displaying `p2p_council · <action>` (`<action>` in `syntaxString`), colored harness badges, variant headers on `add`, separate tick/name coloring, action-specific summary footers (`` for `add`, `` for `kick`), and full details when expanded.

#### Scenario: Managing members via focused namespace tools
- **WHEN** an agent calls `p2p_council__add({ members: [...] })` or `p2p_council__kick({ members: [{ name }] })` via codemode
- **THEN** each tool validates its dedicated schema, executes the add or kick operation, and returns structured results including per-member outcome, harness, and metadata or error reason

#### Scenario: Manage Codex
- **WHEN** an agent specifies `harness: "codex"` on `p2p_council__add` or kicks an eligible Codex member via `p2p_council__kick`
- **THEN** the tool accepts the harness and reports each member's outcome and harness

#### Scenario: Rendering add and kick results
- **WHEN** a restored `p2p_council(action: "add", ...)` or `p2p_council(action: "kick", ...)` result is rendered in TUI mode
- **THEN** the collapsed result shows `p2p_council · <action>`, variant headers for `add`, per-member tree rows with `✓` or `✗` and colored harness badges, and the action-specific footer, while expanded mode shows full per-member details or error reasons

### Requirement: Concise p2p tool prompt guidelines

`p2p_chat` SHALL define a clear `description` (covering `wait: true` for idle Pi peers vs `wait: false` on any harness), a concise single-line `promptSnippet`, and short, action-oriented `promptGuidelines` injected into the system prompt only while connected. Each `p2p_council__*` codemode tool SHALL omit `promptSnippet` and define a clear `description` and concise `promptGuidelines` surfaced via `api("p2p_council")` / `describeTool()` rather than the main system prompt.

#### Scenario: Guidelines stay concise and non-overlapping
- **WHEN** a connected Pi session builds its system prompt with `p2p_chat` active and `p2p_council__*` in `codemode`
- **THEN** `p2p_chat` contributes its `promptSnippet` and brief bulleted `promptGuidelines` to the system prompt, while `p2p_council` contributes only its one-line namespace entry in `<codemode>` and surfaces tool guidelines via `api("p2p_council")`

### Requirement: Structured codemode output for p2p tools

`p2p_chat` and all `p2p_council__*` namespace tools (`p2p_council__create`, `p2p_council__ls`, `p2p_council__add`, `p2p_council__kick`) SHALL declare an `outputSchema` and return matching `structuredContent` alongside formatted text so codemode scripts can inspect created council info, roster entries, permissions, per-target delivery or reply outcomes, and per-member management results without parsing text.

#### Scenario: Codemode script reads structured roster from p2p_ls
- **WHEN** a codemode script invokes `tools.p2p_council.ls({})` while connected to a council
- **THEN** the tool returns `structuredContent` matching its `outputSchema` containing the council name, caller role, allowed harnesses and variants, and per-member `name`, `isSelf`, `role`, `harness`, `variant`, `cwd`, `status`, and `canKick` fields

#### Scenario: Codemode script branches on structured p2p_chat and p2p_council outcomes
- **WHEN** a codemode script invokes `tools.p2p_chat(...)`, `tools.p2p_council.add(...)`, or `tools.p2p_council.kick(...)` while eligible
- **THEN** each tool returns `structuredContent` matching its `outputSchema` with ordered per-target or per-member status, reply or metadata fields, and error reasons alongside the formatted text output

#### Scenario: Codemode script chains create, add, and ls
- **WHEN** a codemode script invokes `tools.p2p_council.create({})`, `tools.p2p_council.add(...)`, and `tools.p2p_council.ls({})` in sequence while `p2p_council.enabled` is `true` inside `rex` or `tmux`
- **THEN** each call returns `structuredContent` matching its `outputSchema`, and `p2p_chat` is activated once `create` succeeds

#### Scenario: Inactive p2p tools remain gated in codemode
- **WHEN** `p2p_council.enabled` is `false` (or disconnected for `p2p_chat`, or outside `rex`/`tmux` for `p2p_council__add` and `p2p_council__kick`)
- **THEN** those tools have `exposure: "hidden"` and cannot be called from codemode scripts or discovered by `tool_search`
