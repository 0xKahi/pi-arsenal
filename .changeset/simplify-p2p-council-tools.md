---
"@0xkahi/pi-arsenal": minor
---

Simplify `p2p_council` tools and unify TUI presentation:

- **Breaking**: Replace `p2p_send` and `p2p_ask` with a single batched `p2p_chat({ requests: [{ to, message, wait }] })` tool supporting concurrent `wait: true` (synchronous Pi prompt RPC) and `wait: false` (fire-and-forget idle-batched Pi turn or Claude pane delivery) requests with atomic duplicate-target validation.
- **Breaking**: Switch the external Claude Streamable HTTP MCP server from `p2p_send` to batched `p2p_chat({ requests: [{ to, message }] })`.
- **Breaking**: Remove `membership_notice` join/kick steer broadcasts and non-triggering steer chat sends.
- Unify TUI rendering across `p2p_chat`, `p2p_ls`, `p2p_council`, the status widget (colored `[pi]` / `[claude]` harness badges, `spawn`-style trees, elapsed timers, and split footers), and inbound council messages (rounded `p2p-council` border box with `⎸` markdown quote gutter).
