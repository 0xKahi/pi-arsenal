# Design

## Context

See proposal.md for motivation. Pi records initial model metadata for both default and explicit choices. Multiverse correctly treats metadata-only sessions as fresh, but currently calls the parent action unconditionally there. Pi reuses parsed CLI options across runtime replacements. Claude supports appending system instructions; the installed agy exposes an interactive prompt, not an equivalent append flag.

## Goals / Non-Goals

**Goals:** Separate lineup choice from permission to change the host; keep member-specific configuration resolution local; share only Pi's own documentation instructions.

**Non-Goals:** No new session format, continuous model lock, change to standalone thinking-only precedence, preset-only council variants, extra workspace permissions, or global injection of council identities.

## Decisions

1. **Use Pi's parser and lifecycle.** Register the string flag at extension load even when disabled; read it through the extension API. Use exported parseArgs on injectable CLI arguments for explicit model detection, not metadata or substring matching. Pi handles missing flag values; warn and use baseline for blank or unknown strings. Preserve the distinction between omitted, named and explicit baseline; reserve literal default only for the selector. Use own-name checks. Keep the existing restoration and child guards before fresh initialization.
2. **Guard only the automatic call.** On each fresh startup or /new, initialize the resolver from the selector or existing configured fallback. With an explicit model skip the whole megamind action, including reasoning, rather than parsing model suffixes or undoing a switch. Always record the effective selection once, including on automatic failure. Manual confirmation remains independent. No process-global consumed flag or new persistence is needed.
3. **Forward, don't resolve.** Extend only Pi variants and show the configured value in Setup. Use a single equals-form argument so leading hyphens and @ are data. Omit it for unconfigured variants, including the built-in council default. A different member cwd can resolve different presets; host lookup would incorrectly reject valid launches.
4. **Use one trusted docs source.** Match the installed Pi default docs section exactly, including its resolved README, docs and examples paths. Prefer a public isolated default-section API if available; the inspected Pi version exports path helpers but not its section builder. For that version use a version-tested renderer with those helpers and a parity test against Pi's stock docs section. Never scrape a live merged prompt or persist project-controlled prompt sections. Append once alongside Claude's existing instructions. For Gemini render a deterministic UTF-8 skill at `~/.gemini/config/skills/pi-docs/SKILL.md` with YAML `name: pi-docs` and `description: Use when the user asks about the Pi coding agent, its SDK, extensions, themes, skills, or TUI.` The body is exactly that same stock docs section. Gemini discovers the description and loads the body on demand for relevant requests, rather than receiving an `always_on` rule or a second copy in the interactive turn.
5. **Serialize shared updates.** Before agy launch create missing private directories and acquire a bounded cross-process lock for the fixed skill path with stale-lock recovery. In-process serialization alone cannot coordinate independent Pi processes. Under lock, reject unsafe symlink or nonregular targets, compare SHA-256 over complete rendered bytes, skip matches, otherwise write a private (0600) sibling temporary file and atomically rename it. Release and clean temporary resources on all exits. Fail only the affected launch on unsafe or failed installation. Do not register this persistent file for member cleanup.

## Risks / Trade-offs

- Global skill is discoverable on demand in unrelated agy sessions and replaces edits to the managed file → document ownership, removal and on-demand loading. Different Pi installations share one skill; last successful differing update wins. Locking prevents torn and duplicate writes, not version isolation.
- Upstream prompt or agy skill behavior may drift → test exact guidance parity and smoke-test actual skill discovery and on-demand loading in an isolated home. Never grant additional read permissions to make paths accessible.
- Unrecognized CLI options on older extensions → update the launching host and member installations together.

## Migration Plan

Existing configs and selection records need no migration. Publish the generated schema with the extension. Runtime code SHALL NOT write or remove legacy Gemini rules. Users who previously installed the always-on rule must manually remove `~/.gemini/config/rules/PI_DOCS.md` to avoid continued always-on injection. To roll back, remove new selectors and CLI arguments before downgrading, then manually remove only `~/.gemini/config/skills/pi-docs/SKILL.md` if no longer desired. An enabled newer launcher recreates the skill on the next Gemini spawn.
