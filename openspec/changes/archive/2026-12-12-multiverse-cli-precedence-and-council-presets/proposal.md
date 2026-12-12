# Proposal

## Why

Multiverse now applies a preset's parent settings even when Pi started with an explicit model, replacing the model requested by users and council variants. Council members also need independent subagent lineups and external reviewers need the same Pi documentation guidance as Pi sessions.

## What Changes

- Preserve Pi's model and thinking level on explicit `--model` while still selecting and recording the child lineup on startup and `/new`.
- Add `--multiversePreset`: omission uses configured defaults, a name selects a preset, and literal `default` selects no overrides. Keep restoration and manual selection intact.
- Allow Pi council variants to specify this setting, show it in Setup and forward it to the member.
- Supply Pi's exact documentation guidance to Claude's appended system prompt and a persistent, globally available Gemini on-demand skill at `~/.gemini/config/skills/pi-docs/SKILL.md`. Use `name: pi-docs` and description `Use when the user asks about the Pi coding agent, its SDK, extensions, themes, skills, or TUI.` with the exact stock docs body loaded on demand, not an `always_on` rule. Avoid duplicate injection and unchanged writes across sessions.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `multiverse-presets`: fresh parent selection and explicit model precedence.
- `p2p-council-config`: optional Pi variant preset selector.
- `p2p-council-command`: display the configured selector in Setup.
- `p2p-council-agent-management`: forward the selector and provide Pi documentation to external members.

## Impact

Changes Multiverse initialization, Pi CLI flags, council schema and generated JSON schema, Setup, member launch paths, tests and documentation. Gemini's managed `~/.gemini/config/skills/pi-docs/SKILL.md` persists beyond council membership and is discoverable on demand in non-council Gemini sessions. Runtime code does not write or remove legacy rules; users manually remove any legacy `~/.gemini/config/rules/PI_DOCS.md`. No session format migration or new council protocol is required.
