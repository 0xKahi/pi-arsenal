# Proposal

## Why

A Multiverse preset can change which model a subagent uses, but not whether the subagent is available. Users who want a lineup without, say, `visualizer` must disable it for every preset through `subagents`, and adding `enabled` to a preset entry today fails validation and disables Multiverse.

## What Changes

- Subagent entries in a preset accept an optional `enabled` boolean alongside `provider`, `modelId` and `reasoning`.
- Presets can only turn agents off. An agent is available when its `subagents` settings allow it and the active preset does not set `enabled: false`. `enabled: true` lets a project undo a global `false` in the same preset, but never enables an agent disabled in `subagents`.
- The reserved `megamind` entry accepts but ignores `enabled`; its model fields still apply.
- The effective roster follows the active preset in the Megamind prompt, `spawn` create and continue tasks, and the Debug System Prompt tab. Switching presets affects the next Megamind turn and later spawn calls, not dispatched batches.
- The Presets tab shows agents a preset turns off as `<agent>: disabled`.
- When a preset turns off every agent, Megamind and `spawn` stay active, and the prompt tells Megamind that no subagents are available and to work directly.
- Child sessions ignore preset availability, so a directly reopened child depends only on its `subagents` settings.

Existing configurations behave as before.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `multiverse-config`: all preset entries accept `enabled`, `megamind` ignores it, and layering and the published schema cover it.
- `multiverse-presets`: the active preset can turn subagents off, only for the parent, and the picker shows it.
- `multiverse-orchestrator`: the Megamind roster follows the active preset, including when it is empty.
- `multiverse-runtime`: each spawn call captures availability together with its preset.
- `multiverse-prompt-debug`: the System Prompt tab lists the effective roster.

## Impact

- **Code:** `src/schemas/multiverse.config.schema.ts`, `src/config/config-loader.ts` (typing only, if needed), and under `src/extensions/multiverse/`: `agents/subagent-model-resolver.ts`, `multiverse.extension.ts`, `modal/multiverse-agent-preset-tab.ts` and `orchestrator/orchestrator-prompts/megamind.ts`.
- **Published files:** `assets/config.schema.json` (regenerated), `docs/multiverse.md`, and a changeset.
- **Compatibility:** additive configuration, with no new dependencies or session-record changes. Older versions reject the new field.
