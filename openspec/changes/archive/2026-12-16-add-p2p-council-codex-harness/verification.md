# Codex integration checks

Tested Codex CLI 0.177.4 on macOS, signed in with a shared app-server daemon already running. Each run used a disposable council registry, two Pi state instances and two interactive Codex panes in the same worktree.

- Rex and tmux: observed separate member URLs for HTTP initialize, initialized, tools/list, p2p_ls and p2p_chat. Both READY replies arrived under the correct identities. Hook review and MCP approvals remained interactive. Skipped untrusted hooks. One Rex prompt had Always allow highlighted when confirmed; no saved council entry was found and fresh sessions still requested approval.
- Dropped the host transport, observed the Pi peer promote with both Codex identities, then sent a multiline message to one and a >1500-character message to the other. Both read their spill files and replied via the promoted host. Immediate tmux Enter and a 150 ms delay left text unsubmitted; the final Codex-only 1000 ms delay submitted both without intervention.
- Kicked both members after promotion in each run. Both kicks succeeded, spill files were gone and registry directories empty after disconnect. No global council registration appeared in codex mcp list.
- A disposable CODEX_HOME with a competing p2p-council server and an unrelated server showed that CLI overrides can retain old headers. Launcher preflight rejected the collision with status 1 before credential injection. Both servers remained listed and config.toml's checksum was unchanged.
