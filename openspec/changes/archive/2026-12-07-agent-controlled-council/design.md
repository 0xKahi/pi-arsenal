# Design

## Context

See `proposal.md` for motivation and scope, and `specs/` for normative behavior contracts.

Today `p2p_council` (`src/extensions/p2p-council/`) runs a localhost WebSocket hub (`P2pCouncilState`) on `127.0.0.1:<port>/?token=<secret>`, registers three tools (`p2p_ls`, `p2p_send`, `p2p_ask`) gated on connection state, renders inbound messages via `communication-presentation.ts`, and presents a two-tab `/p2p-council` modal (`Councils`, `Settings`) built on `src/libs/modal/` and `src/libs/mini-vim.ts`. There is no terminal multiplexer integration for pane splitting (only detached `tmux display-popup` in `tmux-popup`), no CLI auto-join flags, and no HTTP endpoint on the council host.

## Goals / Non-Goals

**Goals:**
- Enable connected Pi agents to add/kick Pi and Claude members in `rex` or `tmux` panes with zero measurable idle/startup overhead on Pi.
- Keep the council host as the single source of truth for pane layout, external member lifecycle, and Streamable HTTP MCP routing.
- Support multiple concurrent councils with full isolation (separate ephemeral ports, tokens, and temp MCP config files).
- Preserve existing host-failover semantics (`attemptPromotion` on the same port and token) for both Pi and external Claude members, including tracking of Pi-spawned panes.
- Align `p2p_ls` / `p2p_council` tool rendering and prompt guidelines with `multiverse` (`spawn.tool.ts`) and modal styling with `PresetsTab` / `FeatureSettingsView`.

**Non-Goals:**
- Supporting `p2p_ask` (synchronous turn RPC) against external harnesses like Claude.
- Exposing `p2p_council` (add/kick) to Claude members via MCP (Claude gets `p2p_ls` and `p2p_send` only).
- Supporting non-`rex`, non-`tmux` terminals for pane spawning.
- Persisting modal name/role overrides back to `<cwd>/.arsenal/p2p-role.yml`.

## Decisions

### 1. Host-routed management RPC (`manage_request` / `manage_response`)
- **Decision**: When any Pi member (host or client) invokes `p2p_council(action: 'add' | 'kick')`, client sessions send an id-correlated `manage_request` over WebSocket to the host and await `manage_response`; the host executes directly. The host derives caller identity from the authenticated socket rather than trusting client-supplied sender fields.
- **Why**: Keeps pane layout tracking (`spawnedPanes`), lineage validation, temp MCP config files, and external member liveness in one place. Prevents layout races when multiple agents add members concurrently.
- **Alternative considered**: Each calling Pi spawns panes locally. Rejected because clients wouldn't share external-member MCP state or right-column pane ordering.

### 2. Terminal multiplexer adapter (`rex` and `tmux`) & deterministic column layout
- **Decision**: Introduce a small `TerminalMux` abstraction (`src/extensions/p2p-council/terminal-mux.ts`) detecting `$REX_BLOCK` first, then `$TMUX` (pure env lookup at startup, zero subprocesses).
  - `rex`: `rex split -b <target> --split=right|below --focus=false [-c <cwd>] --json -- <cmd...>` (returns `.block_ids[0]`), `rex send --submit -b <paneId>`, `rex block close <paneId>`, `rex block inspect <paneId> --json` (liveness).
  - `tmux`: `tmux split-window -h|-v -d -t <target> -P -F '#{pane_id}' [-c <cwd>] <cmd...>`, `tmux send-keys -t <paneId> -l <text>` + `Enter`, `tmux kill-pane -t <paneId>`, `tmux display-message -p -t <paneId> '#{pane_id}'` (liveness).
  - **Layout rule**: Track ordered live `paneId`s of spawned members in roster metadata. If no live spawned pane exists, split the caller's pane `right` (`-h`); otherwise split the most recently spawned live pane `below` (`-v`).
  - **Timeouts**: Bound multiplexer commands for split, injection, close, and liveness probes so a stuck command cannot indefinitely block management or delivery.
  - **Promotion**: Restore `spawnedPanes` from the replicated roster, including Pi-spawned panes with `paneId` and `mux`, so layout and kick operations continue after failover.
- **Why**: Deterministic regardless of whether Main or a right-column agent calls `add`, and naturally recovers when intermediate panes are kicked.
- **Alternative considered**: Inspecting whether the caller has a pane to its left running `pi`/`claude`. Rejected because when Main (on the left) adds a 2nd member, Main still has no pane to its left and would create a 3rd column instead of stacking horizontally.

### 3. Pi auto-join via `pi.registerFlag` + registration wait
- **Decision**: Register Pi CLI flags `--council`, `--council-member-name`, `--council-member-role`, and pass internal spawn metadata (`--council-lineage` JSON or env vars `PI_COUNCIL_LINEAGE`, `PI_COUNCIL_PANE_ID`, `PI_COUNCIL_MUX`, `PI_COUNCIL_VARIANT`) so multiline roles and metadata avoid shell quoting issues. For Pi variants, pass `--provider`, `--model`, and `--thinking` when `variant !== 'default'`. On `add`, the host waits for the spawned Pi to complete its WebSocket `register` handshake (bounded timeout, e.g. 15s) before returning `manage_response`. CLI auto-join bypasses the modal name and role steps. If the join times out, the host releases the pending spawn and closes the pane before reporting failure.
- **Why**: Eliminates the race where the caller immediately calls `p2p_send`/`p2p_ask` before the new Pi finishes booting.

### 4. External Claude integration via Host Streamable HTTP MCP (`POST /mcp`)
- **Decision**: Replace `new WebSocketServer({ host: '127.0.0.1', port })` with an explicit Node `http.createServer` + `new WebSocketServer({ server })` on the same port. Handle `POST /mcp?member=<name>` with a unique per-member Bearer token (timing-safe comparison) and reject any `Origin` header. The token, not the query parameter, determines caller identity; a valid token paired with a different `?member=` returns HTTP `403`. Store the token in that member's `0600` MCP config, not in the replicated roster. On promotion the new host recovers the token from that config file. Implement a minimal stateless JSON-RPC 2.0 Streamable HTTP MCP handler (`initialize`, `notifications/initialized`, `tools/list`, `tools/call`) exposing `p2p_ls` and `p2p_send` only.
  - Spawn Claude with:
    - `--name <memberName>`
    - `--model <variant.model>` and `--effort <variant.effort>` (when configured)
    - `--mcp-config <tempJsonPath>` (additive; no `--strict-mcp-config`, so user/project MCPs remain intact; file mode `0600` in `~/.arsenal/p2p-councils/mcp-<council>-<member>-<nonce>.json`, deleted on kick/shutdown)
    - `--allowedTools "mcp__p2p-council__*"`
    - `--append-system-prompt "<council identity, role, and MCP usage note>"`
  - Workspace auto-trust: update `~/.claude.json` only when the resolved target `cwd` equals or is inside the caller's workspace. An outside workspace can still be used, but Claude handles its own trust prompt there.
  - Registration/readiness: register the Claude member in the host roster after spawning its pane, without a WebSocket handshake. Wait for authenticated MCP startup activity within a bounded window. If the window expires, keep a live pane registered (it may be awaiting trust) and remove a dead pane with an add failure.
  - Outbound `p2p_send` to Claude: inject the attributed message and a brief MCP reply reminder via `mux.sendText`. For large or multiline payloads, send a short prompt referencing a spill file. The mux calls `onSpillFile` immediately after a successful write so the host can track the file even if injection fails later. Clean up tracked files on member removal or host disconnect.
  - Liveness: verify pane liveness after a failed delivery before evicting a member. A transient injection error against a live pane reports a delivery failure but does not remove the member. A periodic 30s check runs only while an external member exists.
- **Why**: Native MCP tools are far more reliable than prompting Claude to invoke `curl` via bash + a skill file, burn zero extra processes, isolate cleanly across concurrent councils, and preserve Claude's existing MCP servers.
- **Alternative considered**: REST endpoints + skill reminder on every `p2p_send`. Rejected due to brittle shell quoting and higher token/tool overhead per reply.

### 5. Lineage-based kick hierarchy & unified `role`
- **Decision**: Store `lineage: string[]` (ordered list of ancestor names, e.g. `['agent1', 'agent2']`) on `P2pIdentity` (default `[]` for manual joins). `canKick(caller, target)` is `target.lineage.includes(caller)`. Unify `role` on `P2pIdentity` (reading `role` or legacy `description` from `.arsenal/p2p-role.yml` as default prefill).
- **Why**: Preserves transitive kick rights even if an intermediate agent leaves, and protects manually joined user sessions from being kicked by agents.
- **Trade-off**: Lineage is keyed by council member name, not by a stable principal ID. A later session that reuses a departed ancestor's name inherits that name's kick rights; lineage cannot distinguish those sessions.

### 6. Membership notices & fixing duplicate host notifications
- **Decision**: Add `member_joined_notice` / `member_kicked_notice` (or a unified `membership_notice` details kind) delivered as `triggerTurn: false` steer messages via `P2pQuoteBlock` in `communication-presentation.ts`. Remove the existing duplicate notify in `p2p-council-state.ts` where host `councilBroadcast` triggers `handleIncoming` after already notifying locally.

### 7. Config schema & nested variant merging
- **Decision**: Extend `P2pCouncilConfigSchema` with `externalHarnesses: z.array(z.enum(['claude'])).default([])` and `variants: z.object({ pi: z.record(...).default({}), claude: z.record(...).default({}) }).default({ pi: {}, claude: {} })`. Update `ConfigLoader` to merge `variants.pi` and `variants.claude` maps across global and trusted-project configs instead of clobbering the entire `variants` object on shallow merge, and regenerate `assets/config.schema.json`.

### 8. Modal & Tool UI/Prompt Updates
- **Create/Join flow**: `CreateCouncilLayer` -> `MemberNameLayer` -> `MemberRoleLayer` (uses `vim.createEditor(...)` from `src/libs/mini-vim.ts`, prefilled from `.arsenal/p2p-role.yml`, empty string allowed).
- **Setup tab**: Read-only `ModalTab` (`SetupTab`) added between `Councils` and `Settings`, styled with `BODY_INDENT` / `renderMenuTitle` conventions, showing `p2p_council` availability (`enabled (rex|tmux)` or `disabled (requires tmux or rex terminal)`), allowed harnesses, and Pi/Claude variants.
- **Council Detail view**: Rework `CouncilDetailLayer` into a navigable list (`PresetsTab` style) with `[Join]`/`[Leave]` and `[member_name]` items showing `model` (`syntaxString`), `harness` (`syntaxKeyword`), `cwd` (`mdLinkUrl`), `type` (`warning` host / `muted` client), `role` (`text` truncated / `dim` `"no role defined"`). Pressing Enter on a member pushes `MemberDetailLayer` with full unwrapped role, added-by/lineage, harness, variant, model, type, and cwd.
- **Tool rendering & guidelines**: Upgrade `P2pLsResultComponent` and add `P2pCouncilResultComponent` using `src/libs/tui-glyphs.ts` (`├─`/`└─`, `✓`/`✗`) in `spawn-result.component.ts` style. Rewrite `promptSnippet` and `promptGuidelines` across `p2p_ls`, `p2p_send`, `p2p_ask`, and `p2p_council` to be concise and non-overlapping like `spawn.tool.ts`.

## Risks / Trade-offs

- **Terminal paste mangling on multiline Claude messages** -> Mitigate by spilling long/multiline outbound messages to a temp file and sending a short one-line prompt telling Claude to read it.
- **Orphaned temp MCP config files on crash** -> Mitigate by cleaning up on kick, disconnect, and stale-council prune in `CouncilRegistry`.
- **Host crash while Claude is running** -> Mitigate by syncing full member metadata (`paneId`, `mux`, `harness`, `lineage`, `variant`) to all Pi clients; when a client promotes on the same port and token (`attemptPromotion`), the new host rebuilds external membership and reads member tokens from the existing MCP config files so Claude can continue using the same endpoint and credentials.
- **External CLI flag drift (`claude` `--effort` / `--mcp-config`)** -> Mitigate by validating against installed CLI conventions (`low | medium | high | xhigh | max` for effort) and surfacing stderr cleanly in per-member `add` failures.
