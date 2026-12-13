# Proposal

## Why

Users can switch model presets, but cannot attach instructions to a lineup or see the current selection without opening the picker. A matching Markdown file lets users customize Megamind without editing its built-in role.

## What Changes

- Discover optional `system-prompts/<preset>.md` files alongside user agents globally and in trusted projects. Match the exact preset name and validate strict `section` and `enabled` frontmatter.
- Add enabled instructions to an unused custom section for Megamind parents only. Preserve built-in and third-party sections, Default persona prompts and child prompts.
- Show the selected named preset as `🧠 codex-megamind` in the parent footer for either persona, independent of prompt availability. Preserve other statuses and defer cross-extension separators to Pi.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `multiverse-orchestrator`: Discover, validate and apply one optional additive prompt for the selected preset.
- `multiverse-presets`: Keep the parent footer synchronized with the effective named selection.

## Impact

Affects Multiverse activation, path discovery, prompt composition, status updates, tests and `docs/multiverse.md`. No changes to preset configuration, model resolution, session formats or dependencies.
