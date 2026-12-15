# Design

## Context

The host already mints a per-member MCP config, launches a command array through Rex or tmux and correlates authenticated MCP activity with pending external members. ExternalMemberManager currently branches between Gemini and Claude, including a Claude fallback. Codex CLI 0.177.4 accepted a process-local Streamable HTTP server with bearer_token_env_var in a read-only mcp get check. That check did not exercise interactive authentication.

## Goals / Non-Goals

**Goals:** Reuse the external lifecycle and preserve the user's Codex environment while isolating each member's council connection.

**Non-Goals:** Profiles, permission overrides, workspace auto-trust, permanent server or skill installation, synchronous RPC, Codex thread tracking or queue delivery.

## Decisions

1. **Explicit launch branches.** Separate harness-specific command preparation from shared readiness and cleanup. Extend the harness catalog, protocol guards and recovery predicates rather than allowing Codex to fall through to Claude. Keep pane splitting serialized and readiness concurrent. Use interactive codex rather than exec so users can see and operate the same pane across turns.
2. **Native HTTP instead of a Gemini-style bridge.** Invoke a packaged `.mjs` launcher by absolute path with `process.execPath` through the mux command array. Pass the registry path and expected endpoint, not secrets. Inside the launcher, reject missing or malformed credentials or a URL that differs from the expected loopback host, port, /mcp path and member. Run `codex --no-daemon` so an existing daemon cannot determine the token environment. Never retry without isolation. Read the token inside the launcher, set a dedicated variable only in the Codex child environment, and pass a TOML-encoded per-invocation mcp_servers.p2p-council override containing the member URL and bearer_token_env_var name. Never pass an env KEY=secret argument. Spawn without a shell, inheriting cwd and terminal streams. Keep the wrapper alive on foreground group SIGINT so Codex handles Ctrl+C; forward termination and hangup, reap the child and mirror its exit status. Missing binaries or invalid input must exit nonzero with sanitized diagnostics. No global mcp add or alternate CODEX_HOME. Use the existing server's token checks and two-tool surface. On promotion recover the member token from the registry config just like Gemini. If absent or unreadable, skip restoration, close the pane and clean up; never use the Claude `session.token` fallback.
3. **Inherit policy and defaults.** Use a Codex-specific effort schema rather than Gemini's max setting. Forward explicit model via --model and effort via -c model_reasoning_effort only. For display, read top-level model and model_reasoning_effort from CODEX_HOME/config.toml (default ~/.codex/config.toml) with `smol-toml` rather than a Bun-only API, and render Codex defaults and variants in Setup identically to Claude and Gemini (omitting unset fields). Share an injectable resolver between Setup and ExternalMemberManager. For roster metadata prefer the explicit model, then the Codex file value, then `default`, never Claude defaults. Never replay display values as flags. Model-specific support remains Codex's decision.
4. **Pane delivery instead of codex queue.** Include identity, role, MCP instructions, wait guidance and renderPiDocs() once in the positional prompt. Reuse attributed pane submission, spill tracking, reply reminders and liveness checks; no session UUID lookup. In tmux, serialize pane sends per external member so two-step `send-keys` paste + Enter sequences never interleave, and apply a 1000 ms submit delay for Codex so its TUI does not treat Enter as a pasted newline. Unify `isPaneAlive` across all harnesses to verify a running child process (`block call -b <id> process` in Rex, `#{pane_dead}` in tmux) rather than merely pane existence. Submission is not proof of execution.
5. **Local image asset.** Copy pi-qol's openai-codex PNG from src/libs/subscription-usage/provider-icons.ts into a lazy widget icon module. Verify SHA-256 91ab1a6c51667bed2d320e23b606a628dab313ea9c3656200e2bcdc3271dfb65. Reuse existing slot lifecycle and catalog color rather than importing a sibling checkout.

## Risks / Trade-offs

- CLI override syntax may change (-c is deprecated) → isolate it and smoke-test actual startup, tool discovery and replies before claiming a supported version.
- Login, trust or MCP approvals can stall startup → preserve prompts and apply the live-pane deadline policy; document manual intervention.
- Child environments can be inherited → scope the token to one member, avoid logging the environment, revoke on removal and test cross-member rejection. This is not OS-level isolation.
- A same-name user MCP entry may merge with CLI overrides → test using a disposable config and reject unsafe conflicts before sending credentials. Preserve unrelated servers.
- Sandbox rules may prevent reading temporary spill files → exercise long and multiline messages and document any approval needed; never widen sandbox access.
- Older peers may reject unknown harnesses → upgrade participating Pi sessions before enabling Codex.

## Migration Plan

Ship disabled by default. Enable codex in externalHarnesses after installing and authenticating the CLI. To roll back, kick Codex members and remove the allowlist entry and variants before downgrading. No global Codex cleanup is required.
