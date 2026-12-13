# Spec Delta

## ADDED Requirements

### Requirement: Subagent prompt injection tags
Subagent prompt bodies SHALL support self-closing `<pi-arsenal insert="<target>" [wrap=true|false] />` tags for targets `pi-tools`, `pi-tool-guidelines`, and `pi-docs` (accepting single or double quotes, defaulting `wrap` to `true`). At child prompt assembly time, valid tags SHALL expand from the child's active non-hidden tool snippets, active tool guidelines (including Pi's fallback bash rule when applicable), and Pi's native documentation paths.

#### Scenario: Wrapped pi-tools and pi-docs expansion
- **WHEN** a subagent prompt contains `<pi-arsenal insert="pi-tools" />` and `<pi-arsenal insert="pi-docs" />`
- **THEN** the child prompt receives `<tools>...</tools>` listing only the child's active non-hidden tools with Pi's snippets and `<docs>...</docs>` with Pi's documentation paths

#### Scenario: Unwrapped pi-tool-guidelines inside custom rules
- **WHEN** a subagent prompt contains `<pi-arsenal insert="pi-tool-guidelines" wrap=false />` inside a `<rules>` block
- **THEN** the tag expands to bare guideline bullet lines for the child's active non-hidden tools without adding a nested `<rules>` wrapper

#### Scenario: Empty expansion collapses cleanly
- **WHEN** a valid `<pi-arsenal insert="pi-tool-guidelines" />` tag resolves to no guidelines for the child's active tools
- **THEN** the tag expands to empty text without emitting an empty `<rules></rules>` wrapper

#### Scenario: Prompts without tags remain unchanged
- **WHEN** a subagent prompt contains no `<pi-arsenal ...>` tags
- **THEN** the prompt body is used verbatim

### Requirement: Invalid prompt injection tags warn and are omitted
During enabled session activation, the system SHALL scan each enabled subagent's prompt body for `<pi-arsenal ...>` tags and notify the user once per invalid or unknown tag (identifying the definition file and problem) without making the subagent unavailable. At prompt render time, invalid or unrecognized `<pi-arsenal ...>` tags SHALL be omitted from the rendered prompt rather than passed literally to the model.

#### Scenario: Unknown insert target warns at activation and is stripped at render
- **WHEN** an enabled subagent prompt contains `<pi-arsenal insert="unknown-block" />`
- **THEN** activation notifies the user with a warning naming the file and problem, the subagent remains available, and the invalid tag is omitted from the child's system prompt

#### Scenario: Malformed tag attribute warns once and does not repeat
- **WHEN** an enabled subagent prompt contains `<pi-arsenal insert="pi-tools" wrap=maybe />` across multiple turns
- **THEN** activation emits the warning once without repeating on subsequent turns, and the malformed tag is omitted at render time

### Requirement: Bundled subagents use prompt injection tags
The bundled `explorer`, `fixer`, and `visualizer` prompt definitions SHALL use `<pi-arsenal insert="pi-tools" />`, `<pi-arsenal insert="pi-tool-guidelines" wrap=false />` inside their `<rules>` block, and `<pi-arsenal insert="pi-docs" />`, replacing hardcoded copies of Pi's native tool list and tool guidelines while retaining agent-specific instructions.

#### Scenario: Bundled definitions declare injection tags
- **WHEN** `explorer`, `fixer`, and `visualizer` definitions are loaded
- **THEN** each prompt includes `pi-tools`, unwrapped `pi-tool-guidelines`, and `pi-docs` tags and expands them dynamically from the child's active tools

## MODIFIED Requirements

### Requirement: Enabled child prompt fully replaces the host prompt
While Multiverse is enabled, the resolved child prompt SHALL replace the host base prompt without including default host instructions, project or user appended prompt files, command-line appended prompt content, or Megamind parent content. Pi's structured non-host sections (`<skills>`, `<model>`, `<cwd>`, and active extension sections such as `<codemode>`) SHALL be preserved in the child's effective system prompt, and other loaded extensions MAY contribute prompt changes after the replacement.

#### Scenario: Host content is removed
- **WHEN** an enabled child runs with ambient host and appended prompts
- **THEN** its base system prompt consists of its resolved subagent body without that host content

#### Scenario: Parent persona is excluded
- **WHEN** an enabled session is classified as a child
- **THEN** parent persona selection does not affect its base prompt

#### Scenario: Structured non-host sections survive replacement
- **WHEN** an enabled child runs with declared or granted skills, a selected model, a working directory, and active `codemode`
- **THEN** the provider request includes the resolved subagent prompt together with `<skills>`, `<model>`, `<cwd>`, and `<codemode>` sections
