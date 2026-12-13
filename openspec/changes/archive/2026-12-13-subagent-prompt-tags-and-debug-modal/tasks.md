# Tasks

## 1. Subagent Prompt Injection Tags & Bundled Prompts

- [x] 1.1 Create `src/extensions/multiverse/agents/prompt-tags.ts` implementing `validatePromptTags` and `renderSubagentPrompt` for `<pi-arsenal insert="pi-tools|pi-tool-guidelines|pi-docs" [wrap=true|false] />` (including single/double quotes, default `wrap=true`, fallback bash guideline, Pi docs via exported `getReadmePath()`/`getDocsPath()`/`getExamplesPath()`, empty-block collapse, and stripping invalid tags), and verify with unit tests in `test/extensions/multiverse/agents/prompt-tags.test.ts` covering valid/unwrapped/empty/malformed/unknown tags
- [x] 1.2 Wire activation-time tag warnings in `src/extensions/multiverse/multiverse.extension.ts` (once per activation per enabled definition, matching unknown-tool warnings) and verify in `test/extensions/multiverse/activation.test.ts` that invalid tags warn once without disabling the agent
- [x] 1.3 Update `src/extensions/multiverse/multiverse.extension.ts`'s `before_agent_start` child handler to mutate `event.systemPromptOptions.customPrompt` (via `renderSubagentPrompt`), clear `appendSystemPrompt`/`contextFiles`/`sections.orchestrator_role`, and stop returning `{ systemPrompt }`; update and run `test/extensions/multiverse/agents/child-prompt.test.ts` and `test/extensions/multiverse/integration/system-prompt.integration.test.ts` to verify host/Megamind exclusion alongside preserved `<skills>`, `<model>`, `<cwd>`, and `<codemode>` sections
- [x] 1.4 Update bundled `src/extensions/multiverse/agents/subagent-prompts/{explorer,fixer,visualizer}.md` to use `<pi-arsenal insert="pi-tools" />`, `<pi-arsenal insert="pi-tool-guidelines" wrap=false />`, and `<pi-arsenal insert="pi-docs" />`, and verify all bundled definition and prompt tests pass

## 2. Shared Sectioned Modal & Bracketed Tab Strip

- [x] 2.1 Port `SectionedModal` (`src/libs/modal/sectioned-modal.ts`), `renderSectionRule` (`src/libs/modal/section-strip.ts`), and `label-window.ts` from `pi-qol` into `src/libs/modal/`, add `frame: 'none'`, `setExtraHints()`, and opt-in `bracketTabs` (`[<tab_name>]`) to `ModalDialog`/`renderTabStrip`, update `src/libs/modal/index.ts` and `src/libs/modal/UPSTREAM.md`, and verify with unit tests in `test/libs/modal/sectioned-modal.test.ts` and `test/libs/modal/tab-strip.test.ts` (including `ctrl+l`/`ctrl+h` wrapping, Backspace `\x08` preservation, and `[<tab_name>]` rendering)
- [x] 2.2 Add optional `onRefresh` support (triggering on `r` outside search-edit mode, showing refresh status, updating raw text/meta/search matches, and guarding against stale completions on close) to `src/libs/modal/searchable-preview.ts` and verify with unit tests in `test/libs/modal/searchable-preview.test.ts`

## 3. Global Prompt Cache & Zero-Token Prompt Resolver

- [x] 3.1 Create `src/extensions/multiverse/debug/prompt-cache.ts` for reading/writing `{ version: 1, agent, updatedAt, prompt }` under `~/.arsenal/cached_prompts/` (with injectable base dir, safe filename sanitization, atomic writes, corrupt-file recovery, and relative `updatedAt` formatting such as `4d 2h 3m` / `just now`), and verify with unit tests in `test/extensions/multiverse/debug/prompt-cache.test.ts`
- [x] 3.2 Create `src/extensions/multiverse/debug/prompt-resolver.ts` to resolve `Megamind` (live parent prompt or host prompt + `orchestrator_role`) and any enabled subagent (ephemeral `SessionManager.inMemory(cwd)` hydration + `renderSubagentPrompt` with disposal and zero LLM calls / zero disk sessions), and verify with unit/integration tests in `test/extensions/multiverse/debug/prompt-resolver.test.ts`

## 4. Multiverse Modal `Debug` Section & `[System Prompt]` Tab

- [x] 4.1 Create `src/extensions/multiverse/modal/system-prompt-tab.ts` implementing the `[System Prompt]` tab listing `Megamind` and enabled subagents, opening `SearchablePreview` with cached prompt + `updatedAt` header, `y` raw clipboard copy, and `r` on-demand refresh, and verify with unit tests in `test/extensions/multiverse/modal/system-prompt-tab.test.ts`
- [x] 4.2 Refactor `src/extensions/multiverse/modal/open-multiverse-modal.ts` and `src/extensions/multiverse/multiverse.extension.ts` to wrap the modal in `SectionedModal` (`Multiverse` and `Debug` sections), enable `[<tab_name>]` tab labels, track live parent prompt via `context_with_system`, and wire the `[System Prompt]` tab; verify existing and new modal tests in `test/extensions/multiverse/modal/` pass

## 5. End-to-End Verification

- [x] 5.1 Run full test suite (`bun test`), type-check (`bun run type-check`), and lint (`bun run lint`) and confirm all checks pass with zero regressions
