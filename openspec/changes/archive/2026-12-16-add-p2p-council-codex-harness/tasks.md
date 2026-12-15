# Tasks

## 1. Configuration and identity

- [x] 1.1 Extend council schemas, default maps and config-loader merging; test opt-in behavior, partial variants, invalid effort, empty and whitespace-only models and same-name project replacement.
- [x] 1.2 Extend harness catalog, protocol types and guards; test default selection, disabled and unknown variant rejection, roster round trips and host-routed add requests.
- [x] 1.3 Document allowlisting and named variants in README.md and docs/p2p-council.md; run `bun run buildSchema`, check `assets/config.schema.json` for Codex and validate the examples against it.
- [x] 1.4 Add smol-toml and an injectable Codex default resolver. Test under Node with custom CODEX_HOME, missing or malformed TOML and independent model/effort defaults.

## 2. Launch and lifecycle

- [x] 2.1 Verify the packaged `.mjs` launcher runs via process.execPath with `--no-daemon` and invocation-scoped native HTTP MCP settings. Use a fake executable to verify private config handling, child-only token injection, safe argument encoding, terminal inheritance, failure propagation and secret-free logs and argv. Check positional `--` support, missing/malformed files, non-loopback or mismatched URLs, missing executable, Ctrl+C, HUP/TERM and exit status.
- [x] 2.2 Integrate explicit launch branches in external-member-manager.ts. Test cwd, default and partial flags, role, exactly one stock docs section, no trust or policy changes and unchanged Claude/Gemini commands. Assert identity.model uses variant, Codex config, then default in that order.
- [x] 2.3 Extend MCP identity checks and startup handling. Test concurrent members, 403 on mismatched credentials, only two tools, authenticated readiness, live deadline and failed spawn cleanup.
- [x] 2.4 Wire pane messages, spill tracking, recovery and teardown. Test attributed reply reminders, transient send failure, promotion without relaunch, refusal and cleanup on missing/corrupt config without session.token fallback, lineage kicks, pane death and credential revocation.
- [x] 2.5 Document --no-daemon support, spill-file approval limits, inherited approvals, private MCP lifecycle and rollback in docs/p2p-council.md; check instructions require no persistent Codex edits.

## 3. Tools and presentation

- [x] 3.1 Expand tool schemas, prompts, structured and text listings and badge rendering. Test enabled and disabled headers, mixed wait rejection, add and kick results and no-color output. Verify camelCase arrays versus text omission and restore pre-Codex results from both listing and management tools.
- [x] 3.2 Use the shared resolver for display-only Codex defaults and update Setup and detail views. Test CODEX_HOME, missing or malformed TOML, named overrides, disabled Setup and live/peek member detail rows.
- [x] 3.3 Package the pi-qol PNG in widget/icons and extend lazy loading. Verify the design digest, dimensions, independent slot cleanup, narrow terminals and emerald fallback.
- [x] 3.4 Update tool examples and widget behavior in README.md and docs/p2p-council.md; update prompts/p2p_council/council-assign.md for all asynchronous external panes and compare examples against rendered tool fixtures.

## 4. Integration checks

- [x] 4.1 Run bun run type-check and bun test; confirm existing Pi, Claude and Gemini behavior remains covered.
- [x] 4.2 Smoke-test authenticated interactive Codex in Rex and tmux. Start with a running daemon. Record CLI version, two-member isolation, actual HTTP MCP initialization, listing and replies, multiline and long spill-file delivery, inherited permissions, promotion and cleanup; verify no global MCP registration remains.
- [x] 4.3 Test a disposable Codex configuration with an existing same-name MCP server. Verify safe override or rejection before credential transmission, preservation of unrelated servers and no persistent edits.
