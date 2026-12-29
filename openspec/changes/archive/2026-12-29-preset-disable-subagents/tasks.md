# Tasks

## 1. Configuration

- [x] 1.1 Add optional, default-free `enabled` to `PresetModelConfigSchema` in `src/schemas/multiverse.config.schema.ts`, keeping the non-empty name check. Verify `test/config/multiverse.config.schema.test.ts` covers `enabled` true, false and omitted, non-boolean values, boolean `megamind.enabled` accepted, empty names, `constructor` and `__proto__`.
- [x] 1.2 Cover layering in `test/config/config-loader.test.ts`, adjusting `mergePresets` types if needed. Verify a project `true` overrides a global `false`, a project model-only patch keeps the global `false`, and an untrusted project is ignored.
- [x] 1.3 Run `bun run buildSchema`. Verify a test on `assets/config.schema.json` finds `enabled` on all preset entries, and the non-empty name constraint retained.
- [x] 1.4 Document the field, the off-only rule, project overrides and the ignored `megamind.enabled` field in `docs/multiverse.md`, replacing statements that presets never affect availability. Verify the JSON example parses with `MultiverseConfigSchema`.

## 2. Effective availability

- [x] 2.1 Add the preset-disabled query to `SubAgentModelResolver`. Verify `subagent-model-resolver.test.ts` covers the baseline, omitted, true and false values, a removed preset, the ignored `megamind.enabled` flag, prototype-like names, and `enabled` never appearing in `resolveModel` or `presetOverride` results.
- [x] 2.2 Add the effective-roster helper in `multiverse.extension.ts` and use it for the Megamind prompt. Verify `activation.test.ts` shows the roster changing on the next turn after switching to and from a disabling preset, and an agent disabled in `subagents` staying out despite `enabled: true`.
- [x] 2.3 Capture effective availability in the spawn execution context and use it for create validation. Verify tests cover create rejected before dispatch, continue failing with the child preserved, and queued tasks still running after a switch disables their agent.
- [x] 2.4 Verify with a regression test that child activation ignores presets: a child whose agent is disabled by `defaultPreset` still gets its prompt and declared tools.
- [x] 2.5 Document in `docs/multiverse.md` when a switch takes effect, how continue tasks fail, and that directly opened children ignore presets. Check each statement against the tests from 2.2 to 2.4.

## 3. Empty roster

- [x] 3.1 Render the no-subagents instruction in `buildMegamindPrompt` for an empty roster. Verify `megamind-prompt.test.ts` covers it and that non-empty output is unchanged.
- [x] 3.2 Verify with activation tests that a preset disabling every agent keeps Megamind and `spawn` active, both after a switch and from `defaultPreset` in a fresh session, while an empty `subagents` roster still falls back to Default with its warning.
- [x] 3.3 Document both empty-roster cases in `docs/multiverse.md`. Check the text against the tests from 3.2.

## 4. Modal

- [x] 4.1 Add the per-option disabled flag to the Presets tab state and render `<agent>: disabled`. Verify `multiverse-agent-preset-tab.test.ts` covers the row, other options still showing the model, and unchanged scrolling and row counts.
- [x] 4.2 Use the effective roster for the Debug System Prompt tab and its Megamind preview, keeping `megamindAvailable` on the base roster. Verify modal wiring tests cover a disabled agent missing from Debug and Megamind still selectable when a preset empties the roster.
- [x] 4.3 Update the Presets and Debug tab descriptions and the preview example in `docs/multiverse.md`. Check the example row matches the rendered output from 4.1.

## 5. Integration

- [x] 5.1 Add a changeset describing the new preset field. Verify `bunx changeset status` lists the package.
- [x] 5.2 Run `bun run lint`, `bun run type-check` and `bun test`. Verify all pass, and that rerunning `bun run buildSchema` leaves no diff.
