# Design

## Context

See `proposal.md` for motivation and scope. Relevant current-state constraints in the codebase:

- **Child prompt pipeline**: `ChildRuntime.resourcePolicy()` (`src/extensions/multiverse/runtime/child-runtime.ts`) sets `systemPromptOverride: () => definition.prompt`, `appendSystemPromptOverride: () => []`, and `noContextFiles: true`. Inside the child session, `multiverse.extension.ts`'s `before_agent_start` handler currently returns `{ systemPrompt: runtime.registeredSubAgentSession.prompt }`, which causes Pi's `ExtensionRunner` to set `forceSystemPrompt` and collapse all structured system sections (`<skills>`, `<model>`, `<cwd>`, `<codemode>`) out of provider requests.
- **Pi prompt API**: `@earendil-works/pi-coding-agent` passes `event.systemPromptOptions` (`selectedTools`, `hiddenTools`, `toolSnippets`, `toolGuidelines`, `promptGuidelines`, `customPrompt`, `appendSystemPrompt`, `contextFiles`, `sections`, `skills`, `model`, `cwd`) into `before_agent_start`, and exports `getReadmePath()`, `getDocsPath()`, and `getExamplesPath()` from its root entry point. `buildSystemPromptSections` itself is not exported.
- **Modal library**: `src/libs/modal/` is vendored from `pi-qol` (documented in `src/libs/modal/UPSTREAM.md`) and already includes `SearchablePreview` and `CopyStatus`, but does not yet include `pi-qol`'s `SectionedModal`, `section-strip.ts`, `label-window.ts`, `frame: 'none'`, or `setExtraHints()`.
- **Local storage**: Multiverse already stores durable child sessions under `~/.arsenal/subagent_sessions/`.

## Goals / Non-Goals

**Goals:**
- Resolve `<pi-arsenal>` injection tags dynamically from Pi's live tool metadata and exported docs paths so bundled and user-defined subagents never drift from Pi's native tools and guidelines.
- Preserve Pi's structured non-host sections (`<skills>`, `<model>`, `<cwd>`, `<codemode>`) in child provider requests while continuing to exclude all host base/appended/project/Megamind prompt content.
- Provide an in-modal `Debug` -> `[System Prompt]` inspector with global caching (`~/.arsenal/cached_prompts/*`), relative `updatedAt` timestamps, raw clipboard copy (`y`), and zero-token on-demand refresh (`r`).
- Keep `src/libs/modal/` clean and upstream-compatible with `pi-qol` when porting `SectionedModal`.

**Non-Goals:**
- Supporting arbitrary user-defined custom template macros or general-purpose templating beyond the three `<pi-arsenal>` targets (`pi-tools`, `pi-tool-guidelines`, `pi-docs`).
- Auto-invalidating `~/.arsenal/cached_prompts/*` on every turn or file edit; refresh is explicit via `r` (and automatic on cache miss or corrupt cache).
- Removing `MULTIVERSE_DEBUG` file logging if still useful for low-level debugging, though the modal replaces the need to edit source to inspect prompts.

## Decisions

### D1. Prompt tag grammar, validation, and rendering (`agents/prompt-tags.ts`)

- **Syntax**: Self-closing `<pi-arsenal ... />` tags with attributes:
  - `insert` (required): `'pi-tools' | 'pi-tool-guidelines' | 'pi-docs'` (single or double quotes).
  - `wrap` (optional): `true | false` (unquoted or quoted; defaults to `true`).
- **Validation**: `validatePromptTags(prompt, filePath)` scans for any `<pi-arsenal\b[^>]*>` occurrence (including unclosed or malformed forms) and returns structured warnings for unknown `insert` targets, missing `insert`, unknown attributes, invalid `wrap` values, or non-self-closing syntax. Called once per enabled definition during `activateMultiverse`, matching unknown-tool warning behavior.
- **Rendering**: `renderSubagentPrompt(prompt, context)` replaces valid tags and strips invalid `<pi-arsenal\b[^>]*>` tags so malformed markup never reaches the model:
  - `pi-tools`: filters `selectedTools` excluding `hiddenTools` and tools without a snippet in `toolSnippets`, rendering `- <name>: <snippet>` lines. When `wrap=true`, wraps in `<tools>\n...\n</tools>`.
  - `pi-tool-guidelines`: collects deduplicated guidelines for active non-hidden tools from `toolGuidelines` (plus Pi's fallback bash rule when `bash`/`powershell` is active without `grep`/`find`/`ls`). When `wrap=true`, wraps in `<rules>\n...\n</rules>`.
  - `pi-docs`: renders Pi's native docs guidance block referencing `getReadmePath()`, `getDocsPath()`, and `getExamplesPath()`. When `wrap=true`, wraps in `<docs>\n...\n</docs>`.
  - Empty results collapse cleanly (no empty `<tools></tools>` or `<rules></rules>` wrapper).
- **Alternative considered**: Frontmatter flags (`include: [pi-tools, pi-docs]`). Rejected because subagent authors need inline placement to mix `pi-tool-guidelines` (`wrap=false`) directly inside a custom `<rules>` block alongside agent-specific rules.

### D2. Mutate `event.systemPromptOptions` instead of returning `{ systemPrompt }`

- In `multiverse.extension.ts`'s `before_agent_start` handler for `runtime.registeredSubAgentSession`:
  ```ts
  event.systemPromptOptions.customPrompt = renderSubagentPrompt(
    runtime.registeredSubAgentSession.prompt,
    event.systemPromptOptions,
  );
  event.systemPromptOptions.appendSystemPrompt = '';
  event.systemPromptOptions.contextFiles = [];
  delete event.systemPromptOptions.sections.orchestrator_role;
  ```
- **Why**: Pi's `buildSystemPromptSections()` uses `customPrompt` to replace the host preamble, default `<tools>`, `<rules>`, and `<docs>` while preserving `<skills>`, `<model>`, `<cwd>`, and extension-contributed sections such as `<codemode>`. Clearing `appendSystemPrompt`, `contextFiles`, and `sections.orchestrator_role` preserves the existing isolation guarantee without triggering `forceSystemPrompt`.
- **Alternative considered**: Manually re-appending `<skills>`, `<model>`, `<cwd>`, and `<codemode>` onto a `forceSystemPrompt` string. Rejected because it duplicates Pi internals and breaks whenever other extensions contribute named sections.

### D3. Port `SectionedModal` from `pi-qol` and support `[<tab_name>]` labels

- Port `sectioned-modal.ts`, `section-strip.ts`, and `label-window.ts` into `src/libs/modal/`, and add `frame: 'none'` + `setExtraHints()` to `ModalDialog` while preserving `pi-arsenal`'s existing `UPSTREAM.md` enhancements (`inputPolicy`, `rendersHints`, `onDismissRequest`, `onActivate`).
- Preserve the `data !== '\x08' && matchesKey(data, 'ctrl+h')` guard in `SectionedModal.handleInput()` so traditional Backspace is never hijacked.
- Add bracketed tab-label rendering (`[<tab_name>]`) to `renderTabStrip` (opt-in via `ModalDialogOptions.bracketTabs?: boolean`, enabled in `openMultiverseModal`) so Multiverse tabs render as `[Switch Agents]`, `[Presets]`, `[Child Sessions]`, `[Settings]`, and `[System Prompt]` without breaking unrelated modal unit tests.

### D4. Global prompt cache (`~/.arsenal/cached_prompts/`)

- Store one JSON file per agent under `~/.arsenal/cached_prompts/<key>.json` (base directory injectable for tests):
  ```ts
  interface CachedPromptEntry {
    version: 1;
    agent: string;
    updatedAt: number; // epoch ms
    prompt: string;
  }
  ```
- Derive `<key>` by sanitizing the agent name to lowercase `[a-z0-9_-]` (appending a short deterministic hash suffix only if sanitization altered the name, preventing collisions between custom agent names).
- Format relative age from `Date.now() - updatedAt` into concise units (`4d 2h 3m`, `2h 15m`, `5m`, or `just now` under 60s), displayed right-aligned in the preview header as `updatedAt: <age>`.
- Treat missing, unreadable, or schema-invalid files as cache misses and overwrite atomically (temp file + rename) on write.

### D5. Zero-token on-demand prompt resolution for Debug viewer

- **Megamind**:
  - Track the parent's latest observed system prompt via `context_with_system` (or fallback to `ctx.getSystemPrompt()`).
  - If the parent is currently `Megamind`, use the live prompt (which already includes `orchestrator_role`).
  - If the parent is currently `Default` (or before turn 1), assemble the Megamind prompt from the current host prompt (`ctx.getSystemPrompt()`) with the live `<orchestrator_role>` section appended via `buildMegamindPrompt(...)` if not already present.
- **Subagents**:
  - Hydrate an ephemeral in-memory `AgentSession` (`SessionManager.inMemory(cwd)`) using `ChildRuntime.resourcePolicy(definition, [])` and `createAgentSession({ cwd, agentDir, resourceLoader, sessionManager, model, thinkingLevel, tools: definition.tools })`.
  - Bind extensions (`session.bindExtensions({ mode: 'print' })`) and read the session's built system prompt after applying `renderSubagentPrompt` against the session's active tools/snippets/guidelines (or triggering the same prompt assembly path), then immediately `session.dispose()` in a `finally` block.
  - Because `session.prompt()` is never called, zero LLM requests are sent and no persistent child session file is created.
- **Preview refresh UX**:
  - Extend `SearchablePreview` with an optional `onRefresh` callback (or thin wrapper layer) so pressing `r` when not in search-edit mode triggers async refresh, displays a `Refreshing...` status/meta indicator while in flight, updates the raw prompt + `updatedAt` meta on completion, and resets/rebuilds search matches against the new content.

## Risks / Trade-offs

- **Pi docs prose maintenance**: Since Pi does not export its internal docs text string, `pi-docs` mirrors Pi's wording using the exported `getReadmePath()`, `getDocsPath()`, and `getExamplesPath()` helpers. -> Mitigation: keep the block concise and covered by unit tests; paths always resolve dynamically from the installed Pi package.
- **In-memory child hydration latency on `r` / cache miss**: Loading extensions into an ephemeral `AgentSession` can take ~100–300ms. -> Mitigation: results are cached globally under `~/.arsenal/cached_prompts/*` so repeat views are instant, and refresh runs asynchronously with a visible `Refreshing...` indicator and guards against stale results if the user closes the preview mid-refresh.
- **Existing tests asserting exact `forceSystemPrompt` string**: `test/extensions/multiverse/integration/system-prompt.integration.test.ts` and `test/extensions/multiverse/agents/child-prompt.test.ts` currently assert `return { systemPrompt }` / exact equality without `<cwd>`/`<model>`. -> Mitigation: update those tests to verify `event.systemPromptOptions.customPrompt` mutation and assert that host/Megamind content is absent while `<skills>`, `<model>`, `<cwd>`, and `<codemode>` survive.
