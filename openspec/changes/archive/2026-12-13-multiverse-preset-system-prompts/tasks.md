# Tasks

## 1. Discover and validate preset Markdown

- [x] 1.1 Add optional global and trusted-project system-prompts directory resolution alongside user agent paths. Test missing directories, exact case-sensitive stems, non-Markdown entries, traversal-shaped preset names and no project reads without trust.
- [x] 1.2 Parse strict YAML with required section and boolean enabled. Test missing and extra fields, malformed names, quoted booleans, blank enabled bodies and ignored disabled bodies.
- [x] 1.3 Cache the winning file per configured name at activation. In activation tests verify project shadowing even for invalid or disabled files, isolated read failures, once-only warnings and refreshed content after reload.
- [x] 1.4 Document both locations, trust, precedence and reload behavior in docs/multiverse.md. Check the codex-megamind.md example against the parser.

## 2. Apply additive instructions

- [x] 2.1 Extend the parent before_agent_start hook in multiverse.extension.ts using the normalized named selection and active persona. Test baseline versus a preset named default, disabled Multiverse, Default persona and child exclusion.
- [x] 2.2 Reject core, reserved and occupied targets without modifying them. Test preservation of orchestrator_role and third-party text, one warning per file and reason, and successful use of an unused orchestrator_role_hint.
- [x] 2.3 Extend system-prompt.integration.test.ts to verify provider-visible text appears once across turns and disappears or changes on preset and persona switches, including switches to presets without files.
- [x] 2.4 Update the prompt policy in docs/multiverse.md and check that it distinguishes a named preset from the Megamind persona and describes collision handling.

## 3. Display the current selection

- [x] 3.1 Publish a sanitized named preset through a dedicated footer key. Test both personas, absent or disabled Markdown, startup configuration, CLI selection and restoration before the first turn.
- [x] 3.2 Refresh on confirmed selection and clear on baseline, removed preset fallback, child sessions and disabled Multiverse. Test preview cancellation, immediate replacement without duplicates and preservation of unrelated status keys.
- [x] 3.3 Document the footer in docs/multiverse.md. Verify 🧠 codex-megamind in an interactive session alone and alongside another extension's status, with Pi controlling spacing.
