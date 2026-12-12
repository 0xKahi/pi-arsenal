# Tasks

## 1. Multiverse startup precedence

- [x] 1.1 Register the string flag at extension load and detect explicit models using Pi's parser with injectable argv. Test ordinary models, thinking suffixes, scoped models, positional text and disabled registration.
- [x] 1.2 Resolve the selector only for fresh parents. Test omitted, named, configured default versus literal default, blank and unknown selectors, warnings, and exactly one effective selection record.
- [x] 1.3 Guard the automatic parent action without changing manual confirmation. Extend activation tests for both flags across startup and /new, explicit reasoning, child inheritance, failure recording, legacy sessions, resume, reload, fork and child isolation.
- [x] 1.4 Update docs/multiverse.md with the precedence table and verify each example against the activation cases.

## 2. Council Pi variants

- [x] 2.1 Extend PiVariantSchema and regenerate assets/config.schema.json with bun run buildSchema. Test nonblank values, invalid types, required model fields and trusted project replacement.
- [x] 2.2 Forward one equals-form selector in PiMemberSpawner without host lookup. Assert launch argv for omitted, literal default, named, @ and hyphen-prefixed values alongside provider, model and thinking.
- [x] 2.3 Display selectors in Setup and test that explicit default differs from omission. Add matching examples in docs/p2p-council.md and verify them against the schema.

## 3. External documentation guidance

- [x] 3.1 Render only Pi's stock docs section using installed paths. Compare byte-for-byte with the installed Pi default section and test exclusion of project and conversation content.
- [x] 3.2 Append that section once for Claude; assert launch arguments retain role, MCP instructions and existing permissions. Document the placement in docs/p2p-council.md.
- [x] 3.3 Implement the Gemini on-demand skill installer at `~/.gemini/config/skills/pi-docs/SKILL.md` with `name: pi-docs`, description `Use when the user asks about the Pi coding agent, its SDK, extensions, themes, skills, or TUI.`, and the exact stock docs body. Retain bounded cross-process locking, hash comparison and private atomic replacement. In isolated homes test concurrent processes, no-op modification times, changed content, unsafe targets, stale locks and failure cleanup.
- [x] 3.4 Install before agy launch and exclude the skill from teardown. Verify no interactive duplicate, unaffected sibling launches on error and persistence after kick and disconnect. Document globally available on-demand scope rather than always_on injection, managed-file replacement and manual skill removal in docs/p2p-council.md. Leave legacy rules untouched at runtime and document manual removal of `~/.gemini/config/rules/PI_DOCS.md`.
- [ ] 3.5 Smoke-test actual agy skill discovery and on-demand loading with an isolated home; verify the exact guidance and installed docs paths load once for relevant requests without changing the user's home or rules. Successful live council-member and direct agy checks under the regular home confirmed on-demand discovery and docs paths, but do not satisfy this isolated-home check.

## 4. Integration verification

- [x] 4.1 Exercise a council Pi member with a conflicting preset in a different working directory. Confirm the variant model and reasoning survive startup and /new, the requested children resolve locally, and resume restores the saved lineup.
- [x] 4.2 Run bun test and repeat schema generation; verify the suite passes and generation produces no further changes.
