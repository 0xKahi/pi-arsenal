# Spec Delta

## ADDED Requirements

### Requirement: Pi member preset forwarding
A Pi launch SHALL forward a configured selector as one `--multiversePreset=<value>` argument alongside existing provider, model and optional thinking flags. The member SHALL resolve the selector in its own workspace. The host SHALL omit the flag for an unspecified selector and for external harnesses.

#### Scenario: Member-specific lineup
- **WHEN** a variant selects a preset defined only in the target workspace
- **THEN** the member uses that lineup while retaining its variant model and reasoning even if the preset requests another parent

#### Scenario: Baseline versus omitted
- **WHEN** one Pi variant specifies `default` and another omits the field
- **THEN** only the first receives the explicit baseline argument and the second follows its own defaultPreset

### Requirement: External Pi documentation guidance
The council SHALL make exactly one copy of the installed Pi documentation section available to each external member, retaining its instructions and resolved paths. Claude SHALL receive the section in its appended system prompt; Gemini SHALL discover a global skill and load its exact stock docs body on demand for relevant requests. It SHALL NOT copy other Pi prompt sections, workspace instructions, or conversation content into that guidance.

#### Scenario: Claude system instructions
- **WHEN** Claude launches
- **THEN** the appended system prompt contains the exact Pi docs guidance once alongside the council role and MCP instructions

#### Scenario: Gemini on-demand documentation
- **WHEN** Gemini launches
- **THEN** the global `pi-docs` skill is installed before launch and its description is discoverable, with no `always_on` rule or duplicate guidance in the initial interactive message
- **WHEN** a relevant Pi request triggers skill loading
- **THEN** Gemini loads the exact installed Pi documentation section, including its resolved README, docs and examples paths

### Requirement: Persistent Gemini documentation skill
The council SHALL manage `~/.gemini/config/skills/pi-docs/SKILL.md` as a persistent global on-demand skill with the exact stock Pi docs body. It SHALL create missing private directories, skip identical bytes by hash, and atomically replace differing content with a private file. Concurrent processes SHALL avoid redundant identical updates. Teardown SHALL preserve the skill. Runtime code SHALL NOT write or remove legacy rules or modify unrelated skills.

#### Scenario: Skill metadata
- **WHEN** the council renders the skill
- **THEN** its YAML frontmatter has `name: pi-docs` and `description: Use when the user asks about the Pi coding agent, its SDK, extensions, themes, skills, or TUI.` and its body is exactly Pi's stock documentation section

#### Scenario: Concurrent first launch
- **WHEN** two Pi processes launch Gemini with identical guidance and no installed skill
- **THEN** only one complete skill is installed and the second writer skips the unchanged file

#### Scenario: Pi documentation changes
- **WHEN** a later launch finds different documentation text or installation paths
- **THEN** the skill is replaced with the current guidance, not appended, and survives council teardown

#### Scenario: Installation unavailable
- **WHEN** the managed skill cannot be safely installed
- **THEN** the affected launch reports an actionable error without damaging the previous skill or preventing unrelated batch members from launching

#### Scenario: Legacy rule migration
- **WHEN** a user has a legacy `~/.gemini/config/rules/PI_DOCS.md`
- **THEN** runtime installation leaves it untouched and documentation instructs the user to remove it manually to stop always-on injection

#### Scenario: Manual skill removal
- **WHEN** the user no longer wants the managed skill
- **THEN** documentation instructs them to delete only `~/.gemini/config/skills/pi-docs/SKILL.md` and explains that an enabled council recreates it on the next Gemini launch
