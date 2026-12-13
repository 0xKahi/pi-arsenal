# Design

## Context

See proposal.md for motivation. Multiverse already activates named presets, resolves user agents from global and trusted-project locations, and composes the Megamind parent prompt via Pi's system prompt diff. Pi owns the footer: `ctx.ui.setStatus(key, text)` entries are sorted by key and joined with spaces. Multiverse must not manage cross-extension separators.

## Goals / Non-Goals

**Goals:**
- Resolve at most one optional prompt file per configured preset at extension activation, deterministically and without scanning unrelated files.
- Keep prompt application and footer display independent: the footer reflects the named selection even with no prompt.
- Fail safe: any invalid input is skipped with one warning, never breaks activation.

**Non-Goals:**
- No file watching, hot reload, or per-turn rescans.
- No prompt for child agents, Default persona, or baseline.
- No new preset config, model resolution, or session format changes.

## Decisions

1. **Exact stem scan on activation.** On extension activation, list `system-prompts/` in each source directory and match files whose stem equals the preset name exactly (`<preset>.md`). No glob or case folding, and no path built from the preset name, so preset names cannot escape the directory. Alternative: read `<preset>.md` directly. Rejected because it treats arbitrary preset names as paths and makes stem matching platform-dependent.

2. **Trusted project shadows global, even if disabled or invalid.** Lookup order is trusted project, then global. If the project has a matching file, it is the only candidate, whatever its state (disabled, invalid). Global is never a fallback. This lets a project opt out without surprise inheritance. Untrusted projects are ignored entirely.

3. **Strict frontmatter.** Only `section` and `enabled` are accepted. Unknown keys, wrong types, or a missing `section` mark the file invalid. `enabled` is a required boolean; omission is invalid. An enabled file needs a non-empty body. A disabled file may have an empty body.

4. **Warn once, skip.** Invalid files, reserved section names, core section names and sections already occupied by another extension each produce one warning per activation (deduped by file and reason). The prompt is skipped and activation continues. Alternative: fail activation. Rejected as too disruptive for an optional feature.

5. **Additive Megamind parent prompt via Pi diff.** The prompt is added as a custom section in the parent system prompt only when persona is Megamind. It is recomputed each run through Pi's system prompt diff and never mutates built-in or third-party sections. Alternative: persist it into stored state. Rejected because stale content could outlive a preset change.

6. **Independent persona footer.** The footer is shown only for a named selection, for either persona, regardless of prompt state. It uses its own `ctx.ui.setStatus` key (e.g. `multiverse-preset`) with text like `🧠 codex-megamind`. Do not use `appendStatus` or add separators; Pi sorts and joins entries. A bullet is allowed only inside a composite status that Multiverse itself owns, if one exists.

7. **Clear on baseline, child and disabled.** Baseline selection, child sessions and a disabled or absent prompt clear the prompt state. Baseline, child sessions and disabled Multiverse clear the footer. Refresh it at session start and on confirmed selection, using the normalized selection rather than picker previews. A disabled prompt still shows the footer when a named preset is selected.

## Risks / Trade-offs

- [Edits need reactivation] → Scan runs on activation only. Document this in `docs/multiverse.md`.
- [Project shadowing hides a valid global prompt] → Document precedence and warn with the file path only on errors.
- [Status key collision] → Use a Multiverse-specific key and test that other statuses are preserved.
- [Prompt section name clashes with a future core section] → Validate against the core and reserved list at apply time, and warn once.

## Migration Plan

Additive and opt-in. With no `system-prompts/` files, behavior is unchanged except for the new footer. Rollback means reverting the change. No data migration.
