# multiverse-prompt-debug Specification

## Purpose

Provides an interactive Debug section inside the Multiverse modal for inspecting the resolved system prompts of Megamind and enabled subagents, backed by a global disk cache, relative freshness timestamps, clipboard copy, and zero-token on-demand refresh.

## Requirements

### Requirement: Multiverse modal Debug section and System Prompt tab
While Multiverse is enabled, the Multiverse modal SHALL include a `Debug` section alongside the `Multiverse` section, navigable via `ctrl+l` and `ctrl+h` (preserving Backspace `\x08`). The `Debug` section SHALL contain a `[System Prompt]` tab listing `Megamind` followed by each enabled registered subagent that the active preset does not disable.

#### Scenario: Switching to Debug section with ctrl+l and ctrl+h
- **WHEN** the user opens the Multiverse modal and presses `ctrl+l`
- **THEN** the active section switches to `Debug` and displays its `[System Prompt]` tab, and pressing `ctrl+h` switches back to `Multiverse`

#### Scenario: Debug System Prompt tab lists Megamind and enabled subagents
- **WHEN** the user views the `[System Prompt]` tab in the `Debug` section
- **THEN** the list shows `Megamind` and every enabled registered subagent, excluding invalid definitions and agents disabled in `subagents` or by the active preset

### Requirement: Viewing a cached system prompt with relative updatedAt
Confirming an agent in the `[System Prompt]` tab SHALL open a searchable scrollable preview of that agent's system prompt. When a valid global cache entry exists under `~/.arsenal/cached_prompts/`, the preview SHALL display the cached prompt without recomputing it and SHALL show its relative age (such as `updatedAt: 4d 2h 3m` or `just now`).

#### Scenario: Cached prompt is reused on reopen
- **WHEN** a cache entry already exists for an agent under `~/.arsenal/cached_prompts/` and the user selects that agent
- **THEN** the preview renders the cached prompt text and displays its relative `updatedAt` age without regenerating the prompt

#### Scenario: Cache miss populates the cache on demand
- **WHEN** no cache entry exists for an agent and the user selects that agent
- **THEN** the system resolves the agent's current system prompt without making an LLM request, stores it with the current timestamp under `~/.arsenal/cached_prompts/`, and displays it

### Requirement: Copying and refreshing a viewed system prompt
Within the `[System Prompt]` preview, pressing `y` SHALL copy the raw unrendered prompt string to the clipboard with a transient confirmation status, and pressing `r` SHALL recompute the agent's current system prompt without making an LLM request, overwrite its global cache entry, and update the displayed prompt and `updatedAt` timestamp.

#### Scenario: Copying raw system prompt with y
- **WHEN** the user presses `y` while viewing an agent's system prompt
- **THEN** the raw prompt text is copied to the clipboard and a transient copy confirmation is shown

#### Scenario: Refreshing system prompt with r
- **WHEN** the user presses `r` while viewing an agent's cached system prompt
- **THEN** the system recomputes that agent's current prompt without spending LLM tokens, persists the refreshed prompt and new timestamp to `~/.arsenal/cached_prompts/`, and updates the preview

### Requirement: On-demand prompt resolution accuracy without LLM calls
Refreshing or cold-loading a prompt for `Megamind` SHALL produce the parent session's effective Megamind system prompt (including the `orchestrator_role` section even when `Default` is currently active). Refreshing or cold-loading a subagent SHALL resolve its prompt against its current definition, active tool snippets and guidelines, expanded `<pi-arsenal>` tags, and structured sections without creating a persistent child session or sending a provider request.

#### Scenario: Subagent prompt resolves before first spawn
- **WHEN** the user views or refreshes a subagent that has never been spawned in the current session
- **THEN** the preview shows its resolved prompt with expanded `<pi-arsenal>` tags and active tool context, and no persistent child session file or LLM request is created

#### Scenario: Corrupt cache entry recovers cleanly
- **WHEN** a cache file under `~/.arsenal/cached_prompts/` is unreadable or malformed JSON
- **THEN** selecting that agent treats it as a cache miss, regenerates and overwrites the cache entry, and displays the fresh prompt
