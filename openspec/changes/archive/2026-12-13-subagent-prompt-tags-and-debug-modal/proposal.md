# Proposal

## Why

Bundled and user-defined subagent prompts currently hardcode copy-pasted Pi tool lists and tool guidelines, causing them to drift from Pi's native tool metadata and preventing subagents from easily opting into Pi's native documentation block. At the same time, child sessions currently replace the system prompt via `before_agent_start`'s `systemPrompt` override (`forceSystemPrompt`), which unintentionally strips Pi's structured `<skills>`, `<model>`, `<cwd>`, and `<codemode>` sections from provider requests, and inspecting the effective system prompts for Megamind and subagents requires manually toggling debug file logging in source code.

## What Changes

- **Inline prompt injection tags for subagents**: Support `<pi-arsenal insert="pi-tools|pi-tool-guidelines|pi-docs" [wrap=true|false] />` tags in subagent markdown bodies, resolved dynamically in `before_agent_start` from Pi's active tool snippets/guidelines and exported Pi documentation paths. Invalid or unknown tags emit a one-time warning during session activation and are stripped at render time so malformed markup never leaks to the model.
- **Preserve structured sections on child prompt replacement**: Switch enabled child prompt replacement from returning `{ systemPrompt }` (`forceSystemPrompt`) to mutating `event.systemPromptOptions` (`customPrompt`, clearing `appendSystemPrompt`, `contextFiles`, and `sections.orchestrator_role`) so host base/appended/project/Megamind content is still fully excluded while `<skills>`, `<model>`, `<cwd>`, `<codemode>`, and other extension sections reach the model.
- **Adopt tags in all three bundled subagents**: Update `explorer.md`, `fixer.md`, and `visualizer.md` to use `<pi-arsenal insert="pi-tools" />`, `<pi-arsenal insert="pi-tool-guidelines" wrap=false />`, and `<pi-arsenal insert="pi-docs" />` instead of hardcoded tool lists and duplicate Pi tool rules.
- **Sectioned Multiverse modal & bracketed tab labels**: Port `SectionedModal` (`ctrl+l` / `ctrl+h` section switching) into `src/libs/modal/`, wrap the Multiverse modal in `Multiverse` and `Debug` sections, and render Multiverse tab labels using `[<tab_name>]` formatting.
- **Debug `[System Prompt]` viewer with global cache**: Add a `[System Prompt]` tab under the `Debug` section listing `Megamind` and every enabled subagent. Selecting an agent opens a searchable preview displaying its cached system prompt from `~/.arsenal/cached_prompts/*` along with relative `updatedAt` age, `y` to copy raw prompt text, and `r` to refresh on demand (via live/in-memory hydration with no LLM calls) and update the cache.

## Capabilities

### New Capabilities
- `multiverse-prompt-debug`: Interactive inspection of Megamind and enabled subagent system prompts inside the Multiverse modal's `Debug` section (`[System Prompt]` tab), backed by global caching under `~/.arsenal/cached_prompts/*`, relative `updatedAt` display, clipboard copy (`y`), and zero-token on-demand refresh (`r`).

### Modified Capabilities
- `multiverse-agents`: Support `<pi-arsenal>` prompt injection tags (`pi-tools`, `pi-tool-guidelines`, `pi-docs`) with activation warnings and render-time stripping of invalid tags; preserve structured non-host sections (`<skills>`, `<model>`, `<cwd>`, `<codemode>`) when replacing the host prompt for enabled children; update bundled `explorer`, `fixer`, and `visualizer` prompts to use the tags.
- `multiverse-orchestrator`: Organize the Multiverse modal into `Multiverse` and `Debug` sections navigable with `ctrl+l` / `ctrl+h`, and render Multiverse modal tabs with `[<tab_name>]` formatting.

## Impact

- **Subagent prompt pipeline**: `src/extensions/multiverse/agents/subagent-prompts/{explorer,fixer,visualizer}.md`, new prompt-tag parser/renderer module, `src/extensions/multiverse/multiverse.extension.ts`, and `src/extensions/multiverse/runtime/child-runtime.ts`.
- **Shared modal library**: `src/libs/modal/` (`sectioned-modal.ts`, `section-strip.ts`, `label-window.ts`, `modal-dialog.ts`, `tab-strip.ts`, `UPSTREAM.md`).
- **Multiverse modal & debug cache**: `src/extensions/multiverse/modal/open-multiverse-modal.ts`, new Debug `[System Prompt]` tab, prompt resolver/hydrator, and global cache store under `~/.arsenal/cached_prompts/`.
- **Tests**: Unit and integration tests covering tag parsing/rendering/warnings, structured child prompt sections against the fake model server, `SectionedModal` and bracketed tab rendering, and the Debug `[System Prompt]` tab + cache + refresh behavior.
