# Tasks

## 1. Configuration Schema & Loader

- [x] 1.1 Extend `src/schemas/p2p-council.config.schema.ts` and `src/schemas/config.schema.ts` with `externalHarnesses` (`['claude']`, default `[]`) and `variants` (`pi` with `provider`/`modelId`/`reasoning`, `claude` with `model`/`effort`), regenerate `assets/config.schema.json`, and verify schema build and validation unit tests pass.
- [x] 1.2 Update `src/config/config-loader.ts` to deep-merge `p2p_council.variants.pi` and `p2p_council.variants.claude` across global and trusted-project configs, and verify with unit tests in `test/config/config-loader.test.ts`.

## 2. Identity, Protocol & Membership Notices

- [x] 2.1 Update `src/extensions/p2p-council/identity.util.ts` and `src/extensions/p2p-council/protocol.types.ts` to unify `role` (reading `role` with `description` alias from `.arsenal/p2p-role.yml`), add `harness`, `variant`, `lineage`, `paneId`, `mux` fields to `P2pIdentity`, and add `manage_request`/`manage_response` plus membership notice schemas; verify with unit tests in `test/extensions/p2p-council/identity.util.test.ts` and `test/extensions/p2p-council/protocol.types.test.ts`.
- [x] 2.2 Update `src/extensions/p2p-council/p2p-council-state.ts` and `src/extensions/p2p-council/communication-presentation.ts` to support per-connection `role` overrides (including empty string), broadcast `triggerTurn: false` join/kick steer notices (excluding the joiner on join and the kicker on kick), fix the duplicate host join/leave notify bug, and render join/kick notices in `P2pQuoteBlock`; verify with state and presentation unit tests.

## 3. Terminal Multiplexer Adapter & Pane Layout

- [x] 3.1 Create `src/extensions/p2p-council/terminal-mux.ts` implementing `$REX_BLOCK` / `$TMUX` detection, pane splitting (`right` for first spawned pane, `below` last live spawned pane for subsequent panes), text injection (`rex send --submit` / `tmux send-keys` with temp-file spill for large/multiline payloads), pane close, and async pane liveness checks; verify with mocked-process unit tests in `test/extensions/p2p-council/terminal-mux.test.ts`.

## 4. Host HTTP/MCP Server & External Claude Lifecycle

- [x] 4.1 Refactor host startup in `src/extensions/p2p-council/p2p-council-state.ts` to attach `WebSocketServer` to an explicit Node `http.Server` on `127.0.0.1:<port>` and add `src/extensions/p2p-council/council-mcp-server.ts` serving stateless Streamable HTTP MCP at `POST /mcp?member=<name>` (Bearer token auth, Origin rejection, exposing `p2p_ls` and `p2p_send` only); verify with loopback HTTP/MCP tests in `test/extensions/p2p-council/council-mcp-server.test.ts`.
- [x] 4.2 Implement external Claude member registration, `0600` temp `--mcp-config` file lifecycle (unique per council/member/nonce, cleaned up on kick/disconnect/prune), additive `--mcp-config` + `--allowedTools "mcp__p2p-council__*"` + `--append-system-prompt` + variant flags spawning, outbound `p2p_send` pane delivery, lazy + 30s external-only liveness cleanup, and failover preservation across host promotion; verify with integration tests in `test/extensions/p2p-council/p2p-council-state.test.ts`.

## 5. Pi CLI Auto-Join Flags & Host-Routed Management

- [x] 5.1 Register Pi CLI flags (`--council`, `--council-member-name`, `--council-member-role`, and spawn metadata) in `src/extensions/p2p-council/p2p-council.extension.ts` so spawned Pi processes auto-join at `session_start` and handle missing councils gracefully; verify with extension lifecycle tests in `test/extensions/p2p-council/p2p-council.extension.test.ts`.
- [x] 5.2 Implement host-routed `manage_request`/`manage_response` handling in `P2pCouncilState` for batch `add` (validating harness/variants, spawning Pi with variant `--provider`/`--model`/`--thinking` and waiting for WS registration, or spawning Claude) and batch `kick` (enforcing `target.lineage.includes(caller)`, closing panes, cleaning up temp files, broadcasting kick notice); verify with multi-client loopback tests in `test/extensions/p2p-council/p2p-council-state.test.ts`.

## 6. Tools & Prompt Guidelines

- [x] 6.1 Create `src/extensions/p2p-council/tools/p2p-council.tool.ts` with `action: 'add' | 'kick'` and `members[]` schema, `spawn`-style collapsed/expanded result renderer, and wire activation gating in `p2p-council.extension.ts` so `p2p_council` is active only when enabled, connected, and inside `rex` or `tmux`; verify with tool and extension gating tests.
- [x] 6.2 Update `src/extensions/p2p-council/tools/p2p-ls.tool.ts` to include `Your Role`, allowed harnesses, allowed Pi/Claude variants, and per-member `role`, `harness`, `cwd`, and `can_kick`, with the upgraded `spawn`-inspired tree renderer; verify with unit tests in `test/extensions/p2p-council/tools/p2p-tools.test.ts`.
- [x] 6.3 Update `src/extensions/p2p-council/tools/p2p-ask.tool.ts` to reject external-harness targets cleanly without failing sibling Pi targets, update `p2p-send.tool.ts` for external member delivery, and rewrite concise `promptSnippet` and `promptGuidelines` across `p2p_ls`, `p2p_send`, `p2p_ask`, and `p2p_council` modeled on `multiverse` `spawn.tool.ts`; verify with `test/extensions/p2p-council/tools/p2p-ask-batch.test.ts` and `p2p-tools.test.ts`.

## 7. P2P Council Modal Updates

- [x] 7.1 Add `src/extensions/p2p-council/modal/member-role-layer.ts` using `vim.createEditor` (prefilled from `.arsenal/p2p-role.yml`, empty string allowed) and wire it after `MemberNameLayer` in both create and join flows; verify with modal unit tests in `test/extensions/p2p-council/modal/`.
- [x] 7.2 Add `src/extensions/p2p-council/modal/setup-tab.ts` showing `p2p_council` availability (`enabled (rex|tmux)` or `p2p_council: disabled (requires tmux or rex terminal)`), allowed harnesses, and configured Pi/Claude variants, and register it as the `Setup` tab in `open-p2p-council-modal.ts`; verify with modal tests.
- [x] 7.3 Rework `src/extensions/p2p-council/modal/council-detail-layer.ts` into a `PresetsTab`-style selectable list (`> [Join/Leave]`, `> [member_name]` with `model`, `harness`, `cwd`, `type`, `role` truncated or `"no role defined"` and agreed theme colors) and add `src/extensions/p2p-council/modal/member-detail-layer.ts` showing full role, added-by/lineage, harness, variant, model, type, and cwd on Enter; verify with modal tests.

## 8. Integration Verification & Documentation

- [x] 8.1 Update `docs/p2p-council.md` and `README.md` to document `p2p_council`, variants/external harnesses config, Pi/Claude spawning, `Setup` tab, and updated `p2p_ls`/`p2p_ask` behavior, and verify examples match the implemented schemas.
- [x] 8.2 Re-run the full test suite, type check, and lint after the hardening changes land.

## 9. Lifecycle and Authentication Hardening

- [x] 9.1 Verify per-member MCP Bearer token binding, `403` on a mismatched member query, credential recovery on promotion, and workspace-scoped Claude auto-trust.
- [x] 9.2 Verify bounded multiplexer commands, Claude readiness and liveness behavior, and spill-file cleanup on member removal or disconnect.
- [x] 9.3 Verify that promotion restores Pi pane tracking, a timed-out Pi join closes its pane, and CLI auto-join bypasses the modal prompts.
