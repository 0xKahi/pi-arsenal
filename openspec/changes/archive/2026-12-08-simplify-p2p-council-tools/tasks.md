# Tasks

## 1. Protocol, State, and Membership Notice Removal

- [x] 1.1 Remove `membership_notice` from `src/extensions/p2p-council/protocol.types.ts` and simplify `ChatMsg` for idle-batched delivery; update `test/extensions/p2p-council/protocol.types.test.ts` and verify it passes with `bun test test/extensions/p2p-council/protocol.types.test.ts`
- [x] 1.2 Remove `broadcastMembershipNotice`, `deliverMembershipNotice`, and `deliverSteer` handling from `src/extensions/p2p-council/p2p-council-state.ts`, ensure `kick` populates target `harness` on `ManageMemberResult` before member removal, update Claude's `--append-system-prompt` and pane reply reminder to reference `mcp__p2p-council__p2p_chat`, and update `test/extensions/p2p-council/p2p-council-state.test.ts`; verify with `bun test test/extensions/p2p-council/p2p-council-state.test.ts`

## 2. Claude MCP `p2p_chat` Migration

- [x] 2.1 Replace `p2p_send` with batched `p2p_chat({ requests: [{ to, message }] })` in `src/extensions/p2p-council/council-mcp-server.ts` (including atomic empty/duplicate-target validation and concurrent dispatch via `p2p-council-state.ts`), update `test/extensions/p2p-council/council-mcp-server.test.ts`, and verify with `bun test test/extensions/p2p-council/council-mcp-server.test.ts`

## 3. Shared Harness Badges, Inbound Message Box, and Widget

- [x] 3.1 Add shared colored harness badge formatting (`[pi]` with `#4D9ABF`/`#F09082`/`#F1BE58`/`#4D9ABF`, `[claude]` with `#D97757`) and elapsed-time formatting in `src/extensions/p2p-council/format.util.ts`, add unit tests in `test/extensions/p2p-council/format.util.test.ts`, and verify with `bun test test/extensions/p2p-council/format.util.test.ts`
- [x] 3.2 Update `src/extensions/p2p-council/communication-presentation.ts` to remove `membership_notice` and `steer` presentations, update `formatRemotePrompt` to reference `p2p_chat`, render inbound `batch` and `remote_prompt` messages in the rounded `p2p-council` border box (`╭─ p2p-council · <N> message(s) ─╮` with `⎸@<sender> [awaiting]` and `⎸<message>`), update `test/extensions/p2p-council/communication-presentation.test.ts`, and verify with `bun test test/extensions/p2p-council/communication-presentation.test.ts`
- [x] 3.3 Add the colored harness badge column between the status dot and agent name in `src/extensions/p2p-council/widget/status-widget-controller.ts` (accounting for badge width in `resolveLayout`), update `test/extensions/p2p-council/widget/status-widget-controller.test.ts`, and verify with `bun test test/extensions/p2p-council/widget/status-widget-controller.test.ts`

## 4. `p2p_chat` Tool and Unified Tool Renderers

- [x] 4.1 Create `src/extensions/p2p-council/tools/p2p-chat.tool.ts` implementing `p2p_chat({ requests: [{ to, message, wait }] })` with atomic duplicate-target validation, concurrent mixed `wait: true` / `wait: false` execution, per-entry external-harness rejection for `wait: true`, fair-share output budgeting, live spinner + elapsed time tracking, unified `spawn`-style tree rendering (`↩` and `` footers), and concise `promptSnippet` / `promptGuidelines`; add comprehensive unit tests in `test/extensions/p2p-council/tools/p2p-chat.tool.test.ts` and verify with `bun test test/extensions/p2p-council/tools/p2p-chat.tool.test.ts`
- [x] 4.2 Update `src/extensions/p2p-council/tools/p2p-council.tool.ts` to render `p2p_council · <action>` (`syntaxString` action color), variant headers on `add`, separate tick/name coloring with colored harness badges, `(<variant>)` on `add`, and action-specific footers (`` / ``); update `test/extensions/p2p-council/tools/p2p-council.tool.test.ts` and verify with `bun test test/extensions/p2p-council/tools/p2p-council.tool.test.ts`
- [x] 4.3 Update `src/extensions/p2p-council/tools/p2p-ls.tool.ts` to include per-member `variant` in structured details and text output and render `p2p_ls · <council>` with variant header lines and colored harness badges (`<name> [<harness>] (you) · <variant> · <status>`); update `test/extensions/p2p-council/tools/p2p-tools.test.ts` and verify with `bun test test/extensions/p2p-council/tools/p2p-tools.test.ts`
- [x] 4.4 Remove `src/extensions/p2p-council/tools/p2p-ask.tool.ts`, `src/extensions/p2p-council/tools/p2p-send.tool.ts`, and `test/extensions/p2p-council/tools/p2p-ask-batch.test.ts`; wire `p2p_chat` (and remove `p2p_ask`/`p2p_send`/`deliverSteer`/`deliverMembershipNotice`) in `src/extensions/p2p-council/p2p-council.extension.ts`; update `test/extensions/p2p-council/p2p-council.extension.test.ts` and verify with `bun test test/extensions/p2p-council/p2p-council.extension.test.ts`

## 5. Prompts, Documentation, and Full Verification

- [x] 5.1 Update `prompts/p2p_council/council-assign.md` and `docs/p2p-council.md` to document `p2p_chat`, the updated Claude MCP schema, removal of `membership_notice` / steer messages, and updated TUI rendering; verify no stale `p2p_ask`, `p2p_send`, or `membership_notice` references remain in `src/extensions/p2p-council/`, `prompts/p2p_council/`, or `docs/p2p-council.md`
- [x] 5.2 Run the full p2p-council test suite (`bun test test/extensions/p2p-council/`) and typecheck (`bun run typecheck` or project check script) and verify all tests and checks pass cleanly
