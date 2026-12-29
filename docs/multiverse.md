# Multiverse

Multiverse adds durable parent-owned subagents, initially shipping `explorer`, `fixer`, and `visualizer`, and additionally discovers user-supplied definitions from two conventional directories. The registry uses each definition's declared string name, independent of filename; no bundled-name enum limits registration. Definitions load once per activation and roll forward on reload/reopen, not on each turn or spawn lookup.

## Configuration

```json
{
  "multiverse": {
    "enabled": true,
    "defaultAgent": "megamind",
    "maxConcurrency": 5,
    "subagents": {
      "explorer": { "enabled": true },
      "fixer": { "enabled": true },
      "visualizer": { "enabled": true }
    },
    "defaultPreset": "smart",
    "presets": {
      "smart": {
        "megamind": { "modelId": "claude-opus-4-5", "reasoning": "high" },
        "explorer": { "provider": "anthropic", "modelId": "claude-sonnet-4-5", "reasoning": "high" },
        "fixer": { "reasoning": "high" }
      },
      "cheap": {
        "explorer": { "modelId": "claude-haiku-4-5" },
        "visualizer": { "enabled": false }
      }
    }
  }
}
```

- `enabled`: disabled by default. While disabled, Multiverse adds no persona prompt or child tool restrictions and `spawn` cannot execute. Directly opening an existing marked child uses ordinary Pi behavior, subject to other active extensions. Markers remain stored and take effect again after enabling and reloading.
- `defaultAgent`: `default` or `megamind`, restored by append-only `arsenal-parent-agent` entries.
- `maxConcurrency`: one batch-wide pool, `1..10`, default `5`.
- `subagents`: settings keyed by registered agent name; names without settings default to enabled with parent-model fallback. Configuration alone does not register an agent.
- `defaultPreset`: optional name of the preset a fresh parent session starts on. When it names a preset with a `megamind` entry, that parent action is also applied once on a fresh session. A name that matches no preset is not an error; the session simply starts on the built-in default. Once a session records its selection, `defaultPreset` no longer overrides it.
- `presets`: optional map of preset name -> agent name -> partial settings (`provider`, `modelId`, `reasoning`, and `enabled`). Every field is optional, empty presets and empty agent entries are valid, and presets never register or enable an agent.
- Nested global and trusted-project settings merge by name; invalid Multiverse settings disable only that feature.

## User-defined agents

Place definition files in one of two conventional directories to extend the roster:

- **global:** `<agent-dir>/extensions/pi-arsenal/agents/` — always scanned.
- **project:** `<cwd>/.pi/extensions/pi-arsenal/agents/` — scanned only when the project is trusted.

Each directory is scanned for `.md` files, sorted alphabetically. An absent directory is silently skipped. A registered user agent is indistinguishable from a bundled one: it appears in the parent roster, accepts spawn, and runs under the same child prompt and tool policy.

### Definition format

A definition is a markdown file with YAML frontmatter followed by a non-empty prompt body:

````markdown
---
name: reviewer
tools:
  - read
  - grep
  - bash
skills: []
color: "#7FDB9E"
metadata:
  - "Lane: Review a change for correctness and style"
  - "**Delegate when:** A change is ready for a focused second pass"
  - "**Don't delegate when:** You need the change written, not reviewed"
---
You are Reviewer — a focused code review specialist.

**Role**: Inspect a change and report concrete, actionable findings.

Guidelines:
- Read the relevant files before commenting.
- Prefer specific issues over general advice.
- Return findings with file paths and line numbers.
````

Required frontmatter fields: `name` (non-empty string), `tools` (array), `skills` (array), `metadata` (non-empty array). Optional: `color` (`#RRGGBB`). The filename is decorative and never required to match `name`.

You may list `codemode` in `tools`. It loads into the child only for agents that declare it, independent of the user's codemode settings. Scripts can only call that agent's other declared tools.

### Precedence

Definitions register in the order bundled → project → global, alphabetical within each directory. The first registration wins:

- A bundled agent (`explorer`, `fixer`, `visualizer`) always beats a user definition of the same name. Choose a different `name`.
- A project definition beats a global definition of the same name.

A losing file is skipped and the conflict is reported, naming both the winning agent and the skipped file.

### Model and availability

A user agent's model is set through the same `subagents` map as bundled agents:

```json
"subagents": {
  "reviewer": {
    "enabled": true,
    "model": { "provider": "anthropic", "modelId": "claude-sonnet-4", "reasoning": "high" }
  }
}
```

Omitted fields inherit from the active preset and then the parent session model. `subagents["<name>"].enabled` disables a user agent without removing its file.

### Failure handling

A file that cannot be read, fails frontmatter validation, or loses a name conflict is skipped individually — Multiverse stays enabled and every other agent remains available. An unreadable directory is reported once at activation. Problems are not repeated per turn or per spawn call.

### Limitation

Definitions load once per activation. Editing or adding a file takes effect only after a reload or reopen; there is no hot-reload.

## Model presets

A preset can change subagent models and turn agents off. In the example above, `cheap` disables `visualizer`. Only `enabled: false` removes an agent. A trusted project can set `enabled: true` to undo a global preset's `false` for the same agent; a model-only patch preserves it. Neither a preset nor the built-in default can enable an agent disabled in `subagents`.

The reserved `megamind` entry ignores `enabled` and applies only model fields. To disable a subagent named `megamind`, use `subagents.megamind.enabled`.

### Field-level inheritance

Each field resolves independently:

```
selected preset field  ->  subagents.<agent>.model field  ->  current parent session value
```

In the example above, `smart` gives `fixer` only `"reasoning": "high"`. The fixer keeps whatever `provider` and `modelId` its subagent settings define, and if those are absent too, it inherits the parent session's model. An agent omitted from a preset (`visualizer` in `smart`) behaves exactly as it does with no preset selected. The built-in default contributes no child overrides at all, so switching back to it restores plain subagent behavior for children; it does not restore a previous parent model or reasoning (see below). Selecting a preset never rewrites configuration.

### Parent action (`megamind`)

The reserved entry `megamind` in a named preset is ordinary model settings (`provider`, `modelId`, `reasoning`, all optional) that also describes the **parent** session, the live Pi session running the orchestrator, in either persona. It is applied on an explicit confirmation of that named preset in the picker (`Enter`), and once automatically when a fresh parent session selects it through `--multiversePreset` or `defaultPreset`, unless Pi received an explicit `--model`:

- A missing `provider` or `modelId` takes the parent's current value, so `{ "modelId": "x" }` keeps the current provider. Omitted `reasoning` keeps the current level, as far as the new model supports it; a level the model cannot support is clamped by Pi.
- Order: the model is looked up in the host model registry and switched first, then reasoning is set. A `reasoning`-only entry changes only the thinking level, with no model lookup or switch.
- Confirming the already active preset applies it again, which is how you re-sync the parent after changing the model by hand.
- Nothing is applied by the built-in `[default]`, by a preset with no `megamind` entry or an empty one, by reload, resume, fork, or reopening an existing session (including a CLI start that resumes one), by persona switches, or by cancelling. Child sessions never apply it or record a selection. Earlier parent settings are never restored automatically.
- A session is fresh only when it starts as `startup` or `new`, has no selection record, and holds no conversation content (initial model or thinking-level metadata is tolerated).
- If the parent action fails on confirmation, the user is notified and nothing changes: the previous lineup stays selected and no selection is recorded. If it fails at fresh startup, the user is notified, host settings stay unchanged, the child lineup is still selected, and the selection is recorded so it is not retried.
- Manual host model changes (Pi's own model picker or `/model`) are independent of presets: they change the model and reasoning of the next parent turn, and are never reverted or reapplied by a later reload or reopen.
- Children spawned afterward that leave fields unset inherit the new parent model and reasoning. An explicitly configured child, such as `fixer` with its own `modelId`, keeps ordinary resolution. A child agent literally named `megamind` is also configured by this same entry through ordinary child resolution, so confirmation sets both the parent and that child.

Example with the `smart` preset above: confirming `smart` in a parent switches the parent to `claude-opus-4-5` (current provider) at `high` reasoning, selects the lineup, and a later `fixer` spawn that has no model of its own runs on `claude-opus-4-5` with `high` reasoning. Setting `defaultPreset` to `smart` does the same once when a fresh parent session starts without an explicit `--model`; existing sessions keep their recorded selection and parent model.

### CLI precedence

`--multiversePreset <name>` is a string flag recognized even when Multiverse is disabled. For each fresh enabled parent, including `/new` in the same process, the selector is resolved against that session's current configuration. It selects the child lineup independently of permission to change the host model.

| Session / arguments | Effective lineup | Automatic parent action |
| --- | --- | --- |
| Fresh, selector omitted | Valid `defaultPreset`, else built-in baseline | Selected preset's `megamind`, if present |
| Fresh, `--multiversePreset smart` | Configured `smart` | Selected preset's `megamind`, if present |
| Fresh, `--multiversePreset default` | Built-in baseline, even with a configured preset named `default` | None |
| Fresh, blank or unknown selector | Built-in baseline, with warning (not `defaultPreset`) | None |
| Fresh, explicit `--model`, with or without selector | Same lineup rules above | None, including no reasoning changes |
| Fresh, only `--models` | Same lineup rules above | Normal automatic action |
| Existing / resume / reload / fork | Saved selection, or legacy configuration fallback | None; selector ignored |
| Child or disabled Multiverse | Selector ignored | None; no selection record |

Examples using the `smart` preset above:

```sh
pi --multiversePreset smart                          # smart lineup and parent action
pi --model anthropic/claude-sonnet-4-5:low --multiversePreset smart
# smart lineup; Pi's explicit host model and reasoning survive startup and /new
pi --model anthropic/claude-sonnet-4-5 --thinking low --multiversePreset smart
# same protection, including the explicit thinking level
pi --multiversePreset default                        # baseline, not a named default
pi --models 'anthropic/*' --multiversePreset smart    # scoped models do not suppress the action
```

Positional text containing `--model` is not an explicit model option. Pi handles missing flag values. Blank and unknown selector strings warn once per fresh session and record the baseline. Literal `default` is reserved only in the CLI selector: `defaultPreset: "default"` and the picker can still select a configured preset named `default`. Every fresh parent records exactly one effective initial selection, even if its automatic action fails or is suppressed. Manual picker confirmation remains independent and can apply the parent action despite CLI flags; a later `/new` resolves the process's original flags again. This is startup precedence, not a continuous model lock, and standalone `--thinking` precedence is unchanged.

### Selection is session-persistent

The effective selection is recorded in the parent session and restored on reopen:

- A fresh parent session uses the CLI selector when supplied, otherwise `defaultPreset` when it names an existing preset, otherwise the built-in default, and records that selection (the built-in default is recorded distinctly from a configured preset named `default`).
- Each successful explicit switch appends a new record. Failed or cancelled confirmations record nothing.
- Starting, resuming, forking, switching to a session, or reloading restores the latest well-formed record, regardless of conversation branch; malformed or unsupported-version records are ignored. Changing `defaultPreset` later does not affect a session that has a record.
- A session with no record (for example, created before persistence) initializes from configuration without writing a record.
- Selection never carries over between sessions in the same process, and the hotkey and command always use the current session.
- Switching persona or navigating conversation branches does not change the selected preset.
- If the selected preset is removed from configuration, resolution and the picker fall back to the built-in default without rewriting the record.
- Selection never writes config files. Child sessions neither read nor write records.

If a preset turns off every available agent, Megamind remains selectable and `spawn` stays active. The prompt tells Megamind to work directly without calling `spawn`. If no valid agent is enabled in `subagents` to begin with, Multiverse warns you, falls back to Default and leaves `spawn` inactive.

### When a switch takes effect

The next Megamind turn lists only agents available under the new preset. Each `spawn` call captures the active preset, available agents and composed per-agent settings once, before dispatch:

- A create targeting an unavailable agent rejects the whole call before dispatch. Continuing a disabled agent's child fails only that task and preserves the child and its checkpoint. Switch back to continue it. Directly opened children ignore presets, including `defaultPreset`, and use their own `subagents` settings.

- **Create and continue alike** use the capture of the call that dispatched them, so a continued child keeps its conversation checkpoint but runs the new interaction under the currently selected preset.
- **Already-dispatched batches are unaffected** by a later switch, including tasks still queued behind `maxConcurrency`. A switch applies from the next `spawn` call onward.

### Requested versus runtime model

The picker shows configured intent, not a guarantee. It performs no authentication or availability probe. This applies to child rows; the parent action is different and is checked only when it runs: on confirmation, or once when a fresh parent session initializes from its CLI/configured preset without an explicit `--model`. At run time the effective configured child model is tried first and the parent model remains the fallback, so an unavailable or unauthenticated preset model falls back to the parent model — a preset does not add a retry of the underlying subagent model. Likewise the reasoning shown is the *requested* level; runtime clamps it to what the model actually chosen supports. Because fields are inherited individually, a partial override can produce a provider/model pair that does not exist; the parent fallback covers it.

### Preset system prompts

A named preset may add instructions to the Megamind parent prompt through an optional Markdown file named after it. The built-in `[default]` baseline never matches a file, even `default.md`.

Locations, matched by exact, case-sensitive filename stem (`<preset-name>.md`) directly in the directory:

- **global:** `<agent-dir>/extensions/pi-arsenal/system-prompts/`
- **project:** `<cwd>/.pi/extensions/pi-arsenal/system-prompts/`, read only when the project is trusted.

A matching trusted-project file shadows the global file, even if the project file is disabled or invalid; global is never a fallback, so a project can opt out. Untrusted projects are ignored. Absent directories and non-matching names are silent.

Example `codex-megamind.md`:

````markdown
---
section: orchestrator_role_hint
enabled: true
---
Prefer small, verifiable delegations and review each child's result before continuing.
````

- Frontmatter is strict: `section` (string matching `^[a-z][a-z0-9_-]*$`) and `enabled` (a real boolean, not quoted) are both required, and no other keys are allowed. An enabled file needs a non-blank body; a disabled file may have an empty one and contributes nothing.
- Files are scanned once per activation. After editing, adding or removing one, reload the extension (or reopen the session); there is no hot-reload.
- Unreadable or invalid files are skipped with one warning per file and reason per activation; Megamind and other prompts keep working.

### Footer

While Multiverse is enabled, an interactive parent session shows `🧠 <preset-name>` in the footer for the effective named preset, in either persona and whether or not a prompt file exists. It uses its own status entry, so other extensions' statuses are untouched and Pi controls spacing between entries. It appears at session start (from configuration, CLI or a restored selection) and changes on a confirmed picker selection; previews and persona switches leave it unchanged. It is absent for the built-in `[default]`, a removed preset that fell back to baseline, child sessions, and when Multiverse is disabled.

## Durable children

New and continued children are ordinary Pi JSONL sessions beneath `~/.arsenal/subagent_sessions/<cwd-key>/<parent-session-id>`. Each gets one `arsenal-subagent` identity entry. Derived `index.json` is only a lookup cache and can be rebuilt from JSONL headers and markers.

Continuation resolves the latest valid child reference from branch-scoped parent tool-result details, validates ownership by the durable parent session ID, and branches the child from that checkpoint. Cross-parent import is rejected.

## Prompt and capability policy

While enabled, a child prompt fully replaces the host prompt, appended files, CLI prompt additions, and Megamind content. At `session_start`, the registered subset of the definition's tools becomes active; undeclared tools are removed. Unknown tools produce a file-specific warning without disabling the agent. Duplicate tools and skills are silently deduplicated. Malformed YAML, missing required fields (`name`, `tools`, `skills`, `metadata`), and empty prompts still fail parsing.

Base availability is resolved at session start after arsenal config initialization. `before_agent_start` applies the registered child prompt or builds/appends Megamind's prompt from the in-memory roster and current config. On parent turns, it also captures the loaded skills for `spawn`; it does not reload files or mutate tools. Megamind roster entries contain names and authored metadata, not generated tool lists or child prompt bodies.

A preset system prompt (see [Preset system prompts](#preset-system-prompts)) is distinct from the Megamind persona: it is additive, and only applies when the persona is Megamind, a named preset is selected and its file is enabled. It is added once as its declared custom section and recomputed each run, so it changes or disappears when the preset or persona changes. It never replaces the built-in `orchestrator_role` or other sections. A target naming a Pi core section, `orchestrator_role`, or a section supplied by another extension is left unchanged and the preset prompt is skipped with one warning. Default parents, children and disabled Multiverse never receive it.

### Skills

SDK children load their definition's skills plus any explicit `spawn` grants, deduplicated by name. Unknown skill names in definitions are ignored; this does not apply to `spawn` grants, which are validated. Bundled definitions declare no skills, and SDK children receive no ambient skills. Multiverse does not enforce skill commands in directly reopened child sessions.

Grants are sticky on the active parent branch: each `ChildInteraction` records the resolved names in `grantedSkills`, and `continue` restores them from that branch and can add more. If a restored name is no longer loaded in the parent, the child runs without it. The interaction records the name in `droppedSkills` instead of `grantedSkills`, so it appears in the expanded row, not in the model-facing result. Later continuations do not restore it even if it becomes available again, unless explicitly granted again.

## The `/multiverse` command

When Multiverse is enabled, `/multiverse` and its Pi Vim key event open the same Vim-navigable modal. Its tabs are **Switch Agents**, **Presets**, **Child Sessions**, and **Settings**, in that order. It always opens on **Switch Agents**.

The **Switch Agents** tab selects Default or Megamind and starts on the currently active persona. A successful selection is persisted in an `arsenal-parent-agent` entry, updates the displayed agent name, and applies the matching prompt/tool policy to the next turn. In a child session both choices are visibly disabled. The **Child Sessions** tab browses recorded child transcripts.

Press `Ctrl+l` to open **Debug → System Prompt** and `Ctrl+h` to return. Debug lists Megamind and the agents available under the active preset. The Megamind preview uses that same roster.

The **Presets** tab lists the built-in `[default]` first, then every configured preset, with one row per registered agent enabled in `subagents`. Each preset shows the agents it turns off as `<agent>: disabled`, without model details:

```
  [default]
    explorer: claude-sonnet-4-5 ▮▮▯▯▯▯ low (anthropic)
    fixer: inherits parent model ▯▯▯▯▯▯ off (inherits parent provider)
    visualizer: inherits parent model ▯▯▯▯▯▯ off (inherits parent provider)

> [cheap] (active)
    explorer: claude-haiku-4-5 ▮▮▯▯▯▯ low (anthropic)
    fixer: inherits parent model ▯▯▯▯▯▯ off (inherits parent provider)
    visualizer: disabled
```

Each enabled agent’s line reads `<agent>: <modelId> <thinking meter> <level> (<provider>)` after inheritance; an unresolved part is replaced by `inherits parent model`, `inherits parent reasoning`, or `(inherits parent provider)` instead of an invented value. It uses the shared [thinking meter](#usage-meters). The meter has six segments (`off` fills none, `minimal` through `max` fill one to six) and the level is the *requested* one. Preview rendering is limited to the visible rows and cached per width and theme, so long preset lists stay responsive on resize and theme change.

The effective selection is marked `(active)` and focused when the tab opens. A preset with parent fields adds one separately labeled line directly under its heading, before the agent rows:

```
> [smart] (active)
    Parent (on confirm, requested): model claude-opus-4-5 (anthropic) / reasoning high
    megamind: ...   <- only if a child agent named megamind exists
    fixer: claude-opus-4-5 ▮▮▮▮▯▯ high (anthropic)
```

Read the `Parent (on confirm, requested)` line as the model and reasoning that pressing `Enter` would request for the parent; it names only the fields the preset supplies (a missing provider or model ID shows the current parent value). It is a request, not a claim that the model exists or is authorized, and highlighting or scrolling past it changes nothing. The agent rows are children and keep their own labels, so a child named `megamind` is a separate row from the parent line. Children that inherit a field show the value they would get after the proposed parent switch rather than the old parent value; only without a parent action do they show the current parent's values.

Rows show the values after field inheritance; unresolved fields say `inherits parent …` rather than inventing a value, a meter fill, or a provider. Only registered agents enabled in `subagents` appear — naming other agents adds no row and no spawn target — and an empty roster shows `No available agents.` instead of fabricated entries. A configured preset literally named `default` stays selectable and is distinguished as `[default] (configured)` from the built-in `[default] (built-in)`.

Controls follow the rest of the modal: `Tab`/`Shift+Tab` cycle tabs, `j`/`k` (and page/first/last motions) move between presets, `Enter` activates the focused preset and closes the modal, `Esc` cancels and leaves the selection unchanged. When a preset's agent rows exceed the viewport, scrolling reaches every row. Preset switching is disabled in child sessions, where confirmation has no effect: the tab controls what the parent dispatches, not the current child's own model. Switching a preset can change agent availability but not the persona. It changes the parent model or reasoning only through its `megamind` parent action, which runs on confirmation or once at fresh-session initialization.

If the requested parent model cannot be found in the model registry, the host refuses it, or authorization is missing, the user gets an error notification (`parent model … was not found` or `could not switch parent … missing authorization or refused`), and the picker closes with no partial change: the parent keeps its prior model and reasoning, reasoning is not applied, and the previously active lineup stays selected and no selection is recorded. (At fresh-session startup the failure is notified too, but the initial lineup is kept and recorded.) This failure handling applies only to the parent action; child runs keep the fallback described above.

The **Settings** tab shows Multiverse's effective on-disk state and config paths. It offers only the action that would change that state: **Enable** if disabled or **Disable** if enabled. With no trusted project override, that action writes the global `config.json`. A trusted project with no override also offers **Enable in this project** or **Disable in this project**, which writes the project `config.json`.

When a trusted project's config already sets `multiverse.enabled`, **Enable** or **Disable** writes to the project config instead. The separate **in this project** action is replaced by **Reset project override**, which removes only `multiverse.enabled` from the project file so the global setting or default takes effect after reload.

After a successful write, the modal shows `reload for changes to take effect` in the warning color until it closes. Disabling Multiverse does not deactivate it in the current session or reload Pi automatically. The command and key-event handler are activated only when Multiverse is enabled at `session_start`; if it starts disabled, use `/open-arsenal` to change its settings.

## Child Sessions

Lists this parent's children with resumable checkpoints reachable on the active parent branch, once each. Abandoned-branch and other-parent children are excluded. Newest checkpoint first; ties sort by child session id. Each row has up to six lines:

```
[DD-MM-YYYY HH:MM:SS] [fixer]
      child-session-id
      + skills · [example-skill]
      anthropic/claude-sonnet-4-5 ▮▮▮▯▯▯ medium
      ctx ▰▰▱▱▱▱▱▱ 25% (500k)
      ↑12k ↓3.4k  [ 20k 5.1k 61.0%] $0.123
```

1. Last use (local date and 24-hour time, dim) and agent.
2. Session id.
3. `+ skills · [...]` only for granted skills the definition does not already declare.
4. Dim `provider/model-id`, the thinking meter, and level; `?/? ?` (meter omitted) when no assistant reply exists on the active path.
5. The [context meter](#usage-meters) of the latest reply (`ctx ?` when unknown).
6. The spend line.

Missing or corrupt files are marked unavailable; opening them shows an error.

Spend-line legend: `↑` input, `↓` output, ` [ READ  WRITE hit%]` cache read/write tokens and latest reply's one-decimal hit rate (Nerd Font glyphs ` `, ` `, ` `), then `$` total cost. Counts use `k`/`M`; zero segments may be omitted. Cost has three decimals. Segments are dim. Context occupancy is **not** part of the spend line; it lives on the context line above.

**Loading.** Snapshots are built lazily, once, the first time the Child Sessions tab is activated after the modal opens. Opening the modal on another tab reads no child file, and switching away and back reads nothing again. One pass over the active parent branch records each child's latest usable interaction, shared by the list, the transcript opener, and continuation lookup. Only rows visible in the modal are rendered, so 20+ children stay responsive.

Keys: `Tab`/`Shift+Tab` cycle tabs; `j/k` or arrows navigate, `Ctrl+u/d` page, `gg/G` jump to bounds. `Enter` **Transcript** opens the selected child (no action in an empty list). The transcript uses dim bracketed timestamps followed by `[kind] [title]` breadcrumbs: the first label is bold heading-colored, later labels use the `toolTitle` color, and brackets dim. A tool-call header shows the tool-call id after the labels. Errors add an `[error]` breadcrumb, not a red body. Selection colors only the arrow gutter. Bodies use terminal-default text indented six columns; long bodies wrap and show a dim hidden-line counter. Recorded order is preserved through the checkpoint. Transcript hints show the Vim scrolling motions first, then `Enter` **View Content** on a truncated item, `y` **Copy**, `Tab` **Switch**, and `Esc` **Back**. `Enter` opens the full preview; `y` copies a transcript item or preview. Copy uses Pi's clipboard helper, normalizing CRLF to LF and trimming leading newlines and trailing whitespace. A transient notice replaces the hint row: **Copied N characters** in success color, **Nothing to copy** in warning color for empty content, or **Copy failed: message** in error color. Hint keys and separators are dim; descriptions muted.

Preview hints show the same Vim scrolling motions first, then `/` **Search**, `n/N` **Next/Previous**, `y` **Copy**, `Tab` **Switch**, and `Esc` **Back**. While entering a search, `Enter` **Confirm** keeps the query and `Esc` **Clear** clears it. Otherwise `Esc` (or `q`) returns to the transcript, then the list, retaining selection; at the list it closes the modal.

Everything is read-only and snapshot-based: viewing never writes session files or the index. Reopen the modal to refresh; an in-flight spawn appears only after its result is recorded on the parent branch.

## The `spawn` tool

`spawn` is registered once and is only callable from a parent session whose active persona is an eligible Megamind. Default parents, ineligible Megamind parents, and child sessions never receive it.

```json
{
  "context": "shared context for every task",
  "tasks": [
    { "action": "create", "agent": "fixer", "task": "implement narrowly", "skills": ["example-skill"] },
    { "action": "continue", "childSessionId": "<id from an earlier spawn>", "task": "follow up" }
  ]
}
```

Both `create` and `continue` tasks accept an optional `skills: string[]`. Each name must be loaded in the parent session. An unknown name rejects the entire call before dispatch, and repeated names are collapsed in first-occurrence order.

The call blocks until every task settles. All tasks share one concurrency pool sized by `maxConcurrency`, failures are isolated, and exactly one ordered entry is returned per input. One call carries at most 10 tasks.

Model-facing content is exactly a header line plus one frame per task, bounded by a per-call random nonce that is never disclosed to a child, so child output can never forge or terminate a neighbouring frame:

```
Spawn results (1) · boundary a4f9c2

--TASK_1_START-a4f9c2--
agent: fixer
childSessionId: 018f2c7a-1d3e-4b90-9c11-5a7e0b2d4f86
status: success
--TASK_1_RESPONSE-a4f9c2--
<the child's final assistant message, verbatim>
--TASK_1_END-a4f9c2--
```

Header fields are computed by the runtime; everything after the RESPONSE boundary is the child's own untrusted report, reproduced byte-for-byte. `error` appears only when the runtime failed to obtain a usable response, and a `truncated:` notice only when the body tripped the output cap. The cap is a circuit breaker sized far above any legitimate report (20,000 lines / 256 KB), so tripping it means a child looped or dumped a file; the notice states the cut and proposes no remedy, because re-running a child that ignored its conciseness instructions tends to reproduce the same output. Boundary numbers are 1-based.

Every task produces one `ChildInteraction` in the tool-result details: interaction ID, task index, agent, status, child session ID and file, before/after checkpoints, truncation size, skill grants (`grantedSkills` and `droppedSkills`), and user-only telemetry (including `thinkingLevel`). Continuation reads exactly that record from the active parent branch.

Model-facing content deliberately excludes interaction IDs, task names and indices, checkpoints, file and session-file paths, skill grant details, model name, thinking level, duration, request counts, tokens, and cost; those live in details, the manifest, and the expanded TUI view only. While a call is pending, partial updates carry only a fixed receipt line in model-facing content and keep live progress in details.

### What you see while it runs

The tool row is live. Each task renders as a tree: header, model line, context line, an optional skills line, and a `count · activity` line.

```
├─ fixer [1] · new · 12.4s
│  gpt-6.1-sol ▮▮▮▯▯▯ medium (openai-codex)
│  ctx ▰▰▱▱▱▱▱▱ 25% (500k)
│  + skills · [example-skill]
│  22 tools · ↩ replied
└─ explorer [2] · resume · —
   0 tools · ○ queued
 1 reply
```

- **Header**: `agent [n] · new|resume · elapsed` with the 1-based task number and whether the task started a new child or resumed one.
- **Model line**: the [thinking meter](#usage-meters) for the model *that task* resolved. Mixed-model batches show each row's own model and level, never the first task's. Settled rows keep the model recorded on their interaction. Queued tasks omit the line.
- **Context line**: the [context meter](#usage-meters) for every started task. See [Live context](#live-context) below. Queued rows omit it; legacy persisted details with no recorded context show `ctx ?`. The `new`/`resume` origin comes from live progress, then from the call arguments; for legacy persisted details that have neither, the row falls back to `new`.
- **Skills line**: `+ skills · [...]`, only for grants the agent definition does not already declare; omitted otherwise.
- **Activity line**: observed tool-use count and current activity: `queued` (admitted but holding no concurrency slot, so no timer runs), `waiting` (started, no tool call yet), a running tool call with its name and summarized input, or a terminal `↩ replied` / `✗ failed`. A finished tool call shows `✓` or `✗` from its own error flag. It carries no context segment.

The elapsed time and spinner repaint on the row's own timer, so a child sitting inside one long shell command still shows motion. Static rows and the expanded layout are cached by row data, width, theme, and expansion; a timer tick only re-renders the elapsed and spinner segments, and a host `invalidate()` or a resize/theme change rebuilds the width- and theme-dependent output.

### Live context

Context occupancy is progress data, never model-facing content:

- Updates from each valid assistant response's usage, and is refined from the session's reported usage at most once per completed tool round. It is never queried per streamed token or per UI tick.
- A continued child shows its resumed branch's occupancy before its first new response, so the value is cumulative across resumes.
- After compaction occupancy is unknown (`?`) until fresh usage arrives.
- One authoritative reading is taken as each child settles (including failed and aborted children), before the batch result returns, and persisted in telemetry so reloaded rows show the same meter.

Expanding a settled row shows, per task, the recorded activity trail, the task prompt, the child session ID, checkpoints, telemetry, any dropped skills, and the child's response or error. Envelope boundary markup is never shown.

This display is observed activity, not an account of record: it makes no completeness claim, tool outputs are never recorded, and the trail is capped. For what a child actually did, read its session file or the working tree.

All child-authored text reaching the renderer, including tool arguments the child chose, is stripped of ANSI and control characters and width-bounded before it is styled. This is the terminal-side counterpart of the envelope's boundary nonce.

### The run manifest

Every dispatched batch also appends exactly one `arsenal-spawn-manifest` custom entry to the parent session (none when the call is rejected before dispatch). Custom entries never enter model context, and no renderer is registered for this type, so it stays invisible in the transcript while remaining recoverable from the session JSONL by filtering custom entries of that type.

The manifest holds **references, not content**: batch outcome and counts, the input task list, and per task the child session ID, subagent, terminal status, checkpoints, error, and telemetry. It never copies a child's response body — that lives uncapped in the child's own session, reachable by the ID the manifest records. A task that failed before any child existed is still recorded, with its input and error.

Multiverse reports no account of which files a child changed. All bundled subagents have `bash`, so any tool-argument ledger would silently miss shell-mediated writes and its empty result would be unsound. To see what a child did, read the child's own session file (which records every tool call) or inspect the working tree with `git status` / `git diff`.

## Usage meters

Spawn rows, the Presets preview, and the Child Sessions tab share one renderer (`src/extensions/multiverse/ui/`).

**Context meter**: `ctx ▰▰▱▱▱▱▱▱ 25% (500k)`
- Eight segments, filled proportionally; any positive value fills at least one.
- Percentage shows one decimal with a trailing `.0` removed (`25%`, `0.4%`); the window uses compact units (`500k`, `(1.0M)`).
- Only filled segments are colored, by the *raw* percentage: up to 20% success, up to 50% warning, above that error. The label, empty segments, and percentage are dim, and the window is muted.
- Unknown occupancy or window renders `?`, never zero.

**Thinking meter**: `gpt-6.1-sol ▮▮▮▯▯▯ medium (openai-codex)`
- Six segments: `off` fills none, `minimal` through `max` fill one to six, colored with the matching Pi theme token `thinkingMinimal` … `thinkingMax` (dim when the theme lacks it).
- Empty segments, model id, and level are dim; the provider is muted in parentheses (dim on the Child Sessions tab).

Meter lines are truncated to the available width without splitting escape sequences. Child-authored text, errors, and skill names are sanitized by the same shared module before display.

## Runtime behavior

- **Accounting.** Each interaction folds SDK events into a small accumulator instead of retaining every event, so memory stays bounded regardless of stream length. Retried and aborted responses are still counted exactly once, and the final reply comes from the last assistant response. `onEvent` still forwards every event.
- **Early cancel.** If the abort signal is already set, the child is cancelled before its runtime is created and again before the prompt is sent. No prompt is sent and nothing is written to the child session.
- **Loader.** Child resource loading skips themes, prompt templates, and project context files. Extensions, extension-provided tools and providers, and declared and granted skills load as before.
- **Literal prompts.** The task text reaches the child as one literal user message; text that looks like a slash command, skill command, prompt template, or `@file` reference is not expanded.
- **Lookups.** Child session IDs are resolved with own-key checks only, so IDs such as `constructor` or `__proto__` are unknown children rather than inherited members.
- **Errors.** Failures carry one readable, sanitized reason (model request failure, missing response, or abort) without escape sequences, stack traces, or raw error objects.
- **Megamind prompt.** Static prompt text is built once and reused. Each turn inserts only the roster and the real limits: the effective `maxConcurrency` and the per-call batch limit of 10 tasks.

## Benchmarks

`scripts/bench-multiverse.ts` is an offline, deterministic benchmark (no network; fake SDK session, temp files, injected fake clock). It is not part of `bun test`.

```
bun run scripts/bench-multiverse.ts --runs 5      # add --json, --label <text>, or --scenario projection|streaming|ticks|resize
```

Scenarios (figures are the median of 5 runs after one discarded warm-up):

1. **projection**: modal open for 25 child sessions (60 entries each) behind a 450-entry parent branch of 150 spawn results (5 children appear only at the start), then tab activation, first render, 25 navigation steps, resizes, 20 idle repaints, re-activation and opening a transcript. With lazy loading the tab is built with a loader and nothing is read until activation; the baseline builds snapshots eagerly at open. The comparable metric is open → first render. The script fails if re-activation reloads anything.
2. **streaming**: 5 concurrent children, each streaming about 5,000 deltas over 41 assistant responses (40 tool rounds plus a final reply) with usage, `turn_end`, a 200k context window and a counted `getContextUsage()`, feeding progress, live context updates and the spawn row component.
3. **ticks**: steady-state spinner ticks at a fixed width. The component's real `setInterval` callback is captured and fired synchronously against a fake clock (+80 ms per tick) with `live: true` (the update option that lets the component own its timer; it defaults to true, and the baseline ignores it), and the script verifies the rendered output changes on at least 90% of ticks and that the interval is disposed. Collapsed and expanded layouts, 10 rows (8 running, 1 replied, 1 queued), 2,000 ticks.
4. **resize**: the same driver with the width changing every 25 ticks, so resize renders are timed separately from steady ticks (microseconds per render).

Environment: Apple M4 Max ×16, 64 GB, darwin/arm64, bun 1.4.5. Before = commit `8a74bbb` (the unmodified multiverse code, run from a `git archive` copy with the revised script). After = the changed code with the same command, script and machine.

Workload differences between Before and After are intentional and come from the feature under test, not the script: the baseline reads children eagerly at modal open, has no live context (`contextUpdates` stays 0), and its rows are shorter (24 collapsed / 80 expanded lines per tick against the new multi-line layout), so line counts are not comparable. In the baseline, row elapsed time only moves when rows are rebuilt, while the new component advances it per tick from its clock.

| Scenario / metric | Before (`8a74bbb`) | After (working tree) |
|---|---|---|
| Projection: modal open (ms) | 1.49 | 0.01 |
| Projection: file reads at open / total | 25 / 25 | 0 / 25 |
| Projection: open → first render (ms) | 1.64 | 1.50 |
| Projection: interaction, 49 renders + re-activate + transcript (ms) | 4.05 | 1.98 |
| Projection: entries parsed | 1,525 | 1,525 |
| Projection: retained heap (MB) | 0.45 | 0.50 |
| Streaming: wall time (ms) | 11.88 | 8.10 |
| Streaming: peak heap delta (MB) | 15.22 | 0.10 |
| Streaming: retained heap after (MB) | 0.03 | 0.05 |
| Streaming: events / publishes / component renders | 26,240 / 405 / 405 | 26,240 / 615 / 615 |
| Streaming: component render time (ms) | 8.48 | 5.34 |
| Streaming: live context updates / `getContextUsage` reads | 0 / 5 | 210 / 210 |
| Ticks: collapsed, 2,000 ticks (ms) | 71.85 | 10.42 |
| Ticks: expanded, 2,000 ticks (ms) | 163.24 | 11.32 |
| Ticks: p95 collapsed / expanded (ms) | 0.04 / 0.14 | 0.01 / 0.02 |
| Resize: steady render collapsed / expanded (µs) | 35.37 / 81.95 | 4.55 / 4.83 |
| Resize: first render after resize collapsed / expanded (µs) | 37.37 / 80.78 | 64.09 / 110.25 |

Both trees perform 50 tab renders in projection (1 first render + 49 timed interaction renders: 25 navigation steps, 3 resizes, 20 idle repaints, 1 after re-activation), so the render count is unchanged and the gains are not from rendering less often.

Tradeoffs visible in the numbers:
- **Resize is slower per render, steady ticks are faster.** The first render after a width change rebuilds the cached row layout (64 / 110 µs collapsed / expanded versus 37 / 81 µs before) because rows now carry more lines and meters. Steady ticks reuse the cache (4.5 / 4.8 µs versus 35 / 82 µs). Resizes are rare next to the 12.5 ticks per second, so net cost falls.
- **More publishes during streaming.** Live context adds 210 updates, so publishes and component renders rise from 405 to 615 (+52%). Total render time still falls (8.48 to 5.34 ms) because unchanged rows are reused.
- **More `getContextUsage` reads.** The coalesced per-tool-round reads raise 5 to 210 in this workload (one per tool round per child plus baseline and settle), in exchange for live occupancy; none happen per token or per tick.
- **Lazy loading moves cost, it does not remove it.** Opening the modal reads nothing; the 25 child reads happen on first activation (open → first render is roughly equal, 1.64 to 1.50 ms), so the win is for sessions where the tab is never opened.
- **Taller rows.** Collapsed rows render 42 lines per tick instead of 24 (expanded 98 instead of 80), which is the new tree layout.

Limitations: the fake workload is small, so millisecond timings are noisy; compare the heap, read-count, and render-count rows first and treat timing differences under ~10% as noise. Streaming heap is sampled while children interleave, so it measures retention (the removed `events[]`), not CPU. A fake session cannot show real model latency. Render timings exclude terminal output, and the Presets tab and Megamind prompt are not benchmarked.

## V1 limitations

- No mid-interaction steer/status/cancel/revive.
- No tmux child attachment, live SDK stream viewing, or cross-process writer lease.
- No second `tool_call` guard: an enabled council may still connect even if its tools are inactive.
- No file-touch reporting at all: use the child's session file or the working tree.
- Parent crashes may leave an interaction without a reference; it is preserved but not imported.
- Child Sessions is a read-only snapshot taken on first tab activation; attaching to children and live refresh are not supported.

The approved Megamind content and builder live together in `src/extensions/multiverse/orchestrator/orchestrator-prompts/megamind.ts`. Megamind eligibility depends on enabled Multiverse and the base roster, before preset filtering. Spawn execution reads the current model, thinking level, config, and active parent branch while reusing registry lookups.
