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
        "explorer": { "modelId": "claude-haiku-4-5" }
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
- `presets`: optional map of preset name -> agent name -> partial model settings (`provider`, `modelId`, `reasoning`). Every field is optional, empty presets and empty agent entries are valid, and presets never register or enable an agent.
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

A preset is a named model lineup for the subagents. It is a convenience layer over `subagents.<agent>.model`, not a replacement for it.

### Field-level inheritance

Each field resolves independently:

```
selected preset field  ->  subagents.<agent>.model field  ->  current parent session value
```

In the example above, `smart` gives `fixer` only `"reasoning": "high"`. The fixer keeps whatever `provider` and `modelId` its subagent settings define, and if those are absent too, it inherits the parent session's model. An agent omitted from a preset (`visualizer`, in both presets above) behaves exactly as it does with no preset selected. The built-in default contributes no child overrides at all, so switching back to it restores plain subagent behavior for children; it does not restore a previous parent model or reasoning (see below). Selecting a preset never rewrites configuration.

### Parent action (`megamind`)

The reserved entry `megamind` in a named preset is ordinary model settings (`provider`, `modelId`, `reasoning`, all optional) that also describes the **parent** session, the live Pi session running the orchestrator, in either persona. It is applied on an explicit confirmation of that named preset in the picker (`Enter`), and once automatically when a fresh parent session starts on a `defaultPreset` that names it:

- A missing `provider` or `modelId` takes the parent's current value, so `{ "modelId": "x" }` keeps the current provider. Omitted `reasoning` keeps the current level, as far as the new model supports it; a level the model cannot support is clamped by Pi.
- Order: the model is looked up in the host model registry and switched first, then reasoning is set. A `reasoning`-only entry changes only the thinking level, with no model lookup or switch.
- Confirming the already active preset applies it again, which is how you re-sync the parent after changing the model by hand.
- Nothing is applied by the built-in `[default]`, by a preset with no `megamind` entry or an empty one, by reload, resume, fork, or reopening an existing session (including a CLI start that resumes one), by persona switches, or by cancelling. Child sessions never apply it or record a selection. Earlier parent settings are never restored automatically.
- A session is fresh only when it starts as `startup` or `new`, has no selection record, and holds no conversation content (initial model or thinking-level metadata is tolerated).
- If the parent action fails on confirmation, the user is notified and nothing changes: the previous lineup stays selected and no selection is recorded. If it fails at fresh startup, the user is notified, host settings stay unchanged, the child lineup is still selected, and the selection is recorded so it is not retried.
- Manual host model changes (Pi's own model picker or `/model`) are independent of presets: they change the model and reasoning of the next parent turn, and are never reverted or reapplied by a later reload or reopen.
- Children spawned afterward that leave fields unset inherit the new parent model and reasoning. An explicitly configured child, such as `fixer` with its own `modelId`, keeps ordinary resolution. A child agent literally named `megamind` is also configured by this same entry through ordinary child resolution, so confirmation sets both the parent and that child.

Example with the `smart` preset above: confirming `smart` in a parent switches the parent to `claude-opus-4-5` (current provider) at `high` reasoning, selects the lineup, and a later `fixer` spawn that has no model of its own runs on `claude-opus-4-5` with `high` reasoning. Setting `defaultPreset` to `smart` does the same once when a fresh parent session starts; existing sessions keep their recorded selection and parent model.

### Selection is session-persistent

The effective selection is recorded in the parent session and restored on reopen:

- A fresh parent session starts on `defaultPreset` when it names an existing preset, otherwise on the built-in default, and records that selection (the built-in default is recorded distinctly from a configured preset named `default`).
- Each successful explicit switch appends a new record. Failed or cancelled confirmations record nothing.
- Starting, resuming, forking, switching to a session, or reloading restores the latest well-formed record, regardless of conversation branch; malformed or unsupported-version records are ignored. Changing `defaultPreset` later does not affect a session that has a record.
- A session with no record (for example, created before persistence) initializes from configuration without writing a record.
- Selection never carries over between sessions in the same process, and the hotkey and command always use the current session.
- Switching persona or navigating conversation branches does not change the selected preset.
- If the selected preset is removed from configuration, resolution and the picker fall back to the built-in default without rewriting the record.
- Selection never writes config files. Child sessions neither read nor write records.

### When a switch takes effect

Each `spawn` call captures the active preset and the composed per-agent settings once, before dispatch:

- **Create and continue alike** use the capture of the call that dispatched them, so a continued child keeps its conversation checkpoint but runs the new interaction under the currently selected preset.
- **Already-dispatched batches are unaffected** by a later switch, including tasks still queued behind `maxConcurrency`. A switch applies from the next `spawn` call onward.

### Requested versus runtime model

The picker shows configured intent, not a guarantee. It performs no authentication or availability probe. This applies to child rows; the parent action is different and is checked only when it runs: on confirmation, or once when a fresh parent session initializes from `defaultPreset`. At run time the effective configured child model is tried first and the parent model remains the fallback, so an unavailable or unauthenticated preset model falls back to the parent model — a preset does not add a retry of the underlying subagent model. Likewise the reasoning shown is the *requested* level; runtime clamps it to what the model actually chosen supports. Because fields are inherited individually, a partial override can produce a provider/model pair that does not exist; the parent fallback covers it.

## Durable children

New and continued children are ordinary Pi JSONL sessions beneath `~/.arsenal/subagent_sessions/<cwd-key>/<parent-session-id>`. Each gets one `arsenal-subagent` identity entry. Derived `index.json` is only a lookup cache and can be rebuilt from JSONL headers and markers.

Continuation resolves the latest valid child reference from branch-scoped parent tool-result details, validates ownership by the durable parent session ID, and branches the child from that checkpoint. Cross-parent import is rejected.

## Prompt and capability policy

While enabled, a child prompt fully replaces the host prompt, appended files, CLI prompt additions, and Megamind content. At `session_start`, the registered subset of the definition's tools becomes active; undeclared tools are removed. Unknown tools produce a file-specific warning without disabling the agent. Duplicate tools and skills are silently deduplicated. Malformed YAML, missing required fields (`name`, `tools`, `skills`, `metadata`), and empty prompts still fail parsing.

Availability is resolved at session start after arsenal config initialization. `before_agent_start` applies the registered child prompt or builds/appends Megamind's prompt from the in-memory roster and current config. On parent turns, it also captures the loaded skills for `spawn`; it does not reload files or mutate tools. Megamind roster entries contain names and authored metadata, not generated tool lists or child prompt bodies.

### Skills

SDK children load their definition's skills plus any explicit `spawn` grants, deduplicated by name. Unknown skill names in definitions are ignored; this does not apply to `spawn` grants, which are validated. Bundled definitions declare no skills, and SDK children receive no ambient skills. Multiverse does not enforce skill commands in directly reopened child sessions.

Grants are sticky on the active parent branch: each `ChildInteraction` records the resolved names in `grantedSkills`, and `continue` restores them from that branch and can add more. If a restored name is no longer loaded in the parent, the child runs without it. The interaction records the name in `droppedSkills` instead of `grantedSkills`, so it appears in the expanded row, not in the model-facing result. Later continuations do not restore it even if it becomes available again, unless explicitly granted again.

## The `/multiverse` command

When Multiverse is enabled, `/multiverse` and its Pi Vim key event open the same Vim-navigable modal. Its tabs are **Switch Agents**, **Presets**, **Child Sessions**, and **Settings**, in that order. It always opens on **Switch Agents**.

The **Switch Agents** tab selects Default or Megamind and starts on the currently active persona. A successful selection is persisted in an `arsenal-parent-agent` entry, updates the displayed agent name, and applies the matching prompt/tool policy to the next turn. In a child session both choices are visibly disabled. The **Child Sessions** tab browses recorded child transcripts.

The **Presets** tab lists the built-in `[default]` first, then every configured preset, grouped with one preview row per available registered agent:

```
  [default]
    explorer: claude-sonnet-4-5 (anthropic) / requested reasoning: low
    fixer: inherits parent model (inherits parent provider) / requested reasoning: off

> [smart] (active)
    explorer: claude-sonnet-4-5 (anthropic) / requested reasoning: high
    fixer: inherits parent model (inherits parent provider) / requested reasoning: high
```

The effective selection is marked `(active)` and focused when the tab opens. A preset with parent fields adds one separately labeled line directly under its heading, before the agent rows:

```
> [smart] (active)
    Parent (on confirm, requested): model claude-opus-4-5 (anthropic) / reasoning high
    megamind: ...   <- only if a child agent named megamind exists
    fixer: claude-opus-4-5 (anthropic) / requested reasoning: high
```

Read the `Parent (on confirm, requested)` line as the model and reasoning that pressing `Enter` would request for the parent; it names only the fields the preset supplies (a missing provider or model ID shows the current parent value). It is a request, not a claim that the model exists or is authorized, and highlighting or scrolling past it changes nothing. The agent rows are children and keep their own labels, so a child named `megamind` is a separate row from the parent line. Children that inherit a field show the value they would get after the proposed parent switch rather than the old parent value; only without a parent action do they show the current parent's values.

Rows show the values after field inheritance; unresolved fields say `inherits parent …` rather than inventing a value. Only available registered agents appear — a preset naming a disabled or unregistered agent adds no row and no spawn target — and an empty roster shows `No available agents.` instead of fabricated entries. A configured preset literally named `default` stays selectable and is distinguished as `[default] (configured)` from the built-in `[default] (built-in)`.

Controls follow the rest of the modal: `Tab`/`Shift+Tab` cycle tabs, `j`/`k` (and page/first/last motions) move between presets, `Enter` activates the focused preset and closes the modal, `Esc` cancels and leaves the selection unchanged. When a preset's agent rows exceed the viewport, scrolling reaches every row. Preset switching is disabled in child sessions, where confirmation has no effect: the tab controls what the parent dispatches, not the current child's own model. Switching a preset changes no persona or agent availability, and changes the parent model or reasoning only through its `megamind` parent action, which runs on confirmation or once at fresh-session initialization.

If the requested parent model cannot be found in the model registry, the host refuses it, or authorization is missing, the user gets an error notification (`parent model … was not found` or `could not switch parent … missing authorization or refused`), and the picker closes with no partial change: the parent keeps its prior model and reasoning, reasoning is not applied, and the previously active lineup stays selected and no selection is recorded. (At fresh-session startup the failure is notified too, but the initial lineup is kept and recorded.) This failure handling applies only to the parent action; child runs keep the fallback described above.

The **Settings** tab shows Multiverse's effective on-disk state and config paths. It offers only the action that would change that state: **Enable** if disabled or **Disable** if enabled. With no trusted project override, that action writes the global `config.json`. A trusted project with no override also offers **Enable in this project** or **Disable in this project**, which writes the project `config.json`.

When a trusted project's config already sets `multiverse.enabled`, **Enable** or **Disable** writes to the project config instead. The separate **in this project** action is replaced by **Reset project override**, which removes only `multiverse.enabled` from the project file so the global setting or default takes effect after reload.

After a successful write, the modal shows `reload for changes to take effect` in the warning color until it closes. Disabling Multiverse does not deactivate it in the current session or reload Pi automatically. The command and key-event handler are activated only when Multiverse is enabled at `session_start`; if it starts disabled, use `/open-arsenal` to change its settings.

## Child Sessions

Lists this parent's children with resumable checkpoints reachable on the active parent branch, once each. Abandoned-branch and other-parent children are excluded. Newest checkpoint first; ties sort by child session id. Rows show last use (`[DD-MM-YYYY HH:MM:SS]`, always the local date and 24-hour time, dim), agent, session id, provider/model and thinking level (`—` when unknown). Missing or corrupt files are marked unavailable; opening them shows an error.

Spend-line legend: `↑` input, `↓` output, ` [ READ  WRITE hit%]` cache read/write tokens and latest reply's one-decimal hit rate (Nerd Font glyphs ` `, ` `, ` `), `$` total cost, then `percent/window` context usage at the last reply. Counts use `k`/`M`; zero segments may be omitted. Context uses one decimal (`71.2%/100k`); unknown usage is `?/window`, or `?` without a known window. Cost has three decimals. Segments are dim; raw context usage strictly above 70% is warning-colored, above 90% error-colored.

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

The tool row is live. Each task renders a header and activity line, with a skills line in between when applicable:

```
├─ fixer [1] · new · 12.4s · anthropic/claude-sonnet-4-5 (medium)
│  + skills · [example-skill]
│  22 tools · ↩ replied · 9.9%/500k
└─ explorer [2] · resume · —
   0 tools · ○ queued
 1 reply
```

The first line carries the subagent, its 1-based task number, whether it started a new child or resumed one, and elapsed time. Once resolved, the header also shows the model and thinking level as `· provider/id (level)`. The `+ skills · [...]` line lists only grants not already declared by the agent definition; the line is omitted if there are none. The activity line carries the observed tool-use count and current activity: `queued` (admitted but holding no concurrency slot, so no timer runs), `waiting` (started, no tool call yet), a running tool call with its name and a summarized input, or a terminal `↩ replied` / `✗ failed`. A finished tool call shows `✓` or `✗` from its own error flag. The row repaints on its own timer, so a child sitting inside one long shell command still shows motion.

After `replied` or `failed`, the activity line ends with `<percent>%/<window>` when context usage is known, with one decimal place for the percentage and a compact token count for the window. This is how much of the model’s context window the child’s current branch occupies, including earlier interactions on that branch when the child is continued. The segment is dim like the elapsed timer below 30%, warning-colored from 30% to below 70%, and error-colored from 70% onward. It is omitted while the task is queued, waiting, or running, and when usage is unknown.

Expanding a settled row shows, per task, the recorded activity trail, the task prompt, the child session ID, checkpoints, telemetry, any dropped skills, and the child's response or error. Envelope boundary markup is never shown.

This display is observed activity, not an account of record: it makes no completeness claim, tool outputs are never recorded, and the trail is capped. For what a child actually did, read its session file or the working tree.

All child-authored text reaching the renderer, including tool arguments the child chose, is stripped of ANSI and control characters and width-bounded before it is styled. This is the terminal-side counterpart of the envelope's boundary nonce.

### The run manifest

Every dispatched batch also appends exactly one `arsenal-spawn-manifest` custom entry to the parent session (none when the call is rejected before dispatch). Custom entries never enter model context, and no renderer is registered for this type, so it stays invisible in the transcript while remaining recoverable from the session JSONL by filtering custom entries of that type.

The manifest holds **references, not content**: batch outcome and counts, the input task list, and per task the child session ID, subagent, terminal status, checkpoints, error, and telemetry. It never copies a child's response body — that lives uncapped in the child's own session, reachable by the ID the manifest records. A task that failed before any child existed is still recorded, with its input and error.

Multiverse reports no account of which files a child changed. All bundled subagents have `bash`, so any tool-argument ledger would silently miss shell-mediated writes and its empty result would be unsound. To see what a child did, read the child's own session file (which records every tool call) or inspect the working tree with `git status` / `git diff`.

## V1 limitations

- No mid-interaction steer/status/cancel/revive.
- No tmux child attachment, live SDK stream viewing, or cross-process writer lease.
- No second `tool_call` guard: an enabled council may still connect even if its tools are inactive.
- No file-touch reporting at all: use the child's session file or the working tree.
- Parent crashes may leave an interaction without a reference; it is preserved but not imported.
- Child Sessions is a read-only snapshot; attaching to children and live refresh are not supported.

The approved Megamind content and builder live together in `src/extensions/multiverse/orchestrator/orchestrator-prompts/megamind.ts`. Megamind eligibility depends on enabled Multiverse and an available registered roster, not an introduction placeholder. Spawn execution reads the current model, thinking level, config, and active parent branch while reusing registry lookups.
