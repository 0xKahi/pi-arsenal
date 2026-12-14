# Proposal

## Why

Two friction points currently degrade day-to-day Multiverse usage:

1. **Over-delegation and out-of-lane delegation in Megamind:** Depending on the underlying model, the current Megamind prompt (`megamind.ts`) and subagent metadata (`fixer.md`, `explorer.md`) push models to spawn subagents when direct execution is faster and cheaper, split tightly coupled work (such as implementation and its tests) across separate folder-scoped agents, or force-fit tasks to a specialist outside its lane/permissions.
2. **Preset switching friction:** Switching Multiverse presets currently requires opening the `/multiverse` modal, tabbing to `[Presets]`, navigating, and confirming. Users who toggle presets frequently during a session need a single-keystroke Pi Vim key event to cycle through presets directly.

## What Changes

1. **Refine Megamind orchestration prompt (`src/extensions/multiverse/orchestrator/orchestrator-prompts/megamind.ts`)**:
   - Neutralize the pro-delegation default in `MEGAMIND_INTRO` so neither direct execution nor delegation is the unconditional default.
   - Replace `MEGAMIND_WORKFLOW` with a concise 5-step workflow built around `<delegation_gate>`, `<lane_fitness>`, and `<delegation_contract>` (adding a quality/cost/speed tiebreaker, concrete coupling criteria, marginal benefit per additional agent, hard permission/lane boundaries with direct-execution fallback, and deduplicated session reuse guidance).
   - Qualify batching and session-reuse guidance in `MEGAMIND_SPAWN_TOOL_GUIDE` so scheduling rules are not read as delegation mandates.
   - Make `availableAgentsSection` explicitly state that metadata `Permissions` and `AVOID WHEN` rules are binding.
2. **Align bundled subagent metadata (`src/extensions/multiverse/agents/subagent-prompts/fixer.md`, `explorer.md`)**:
   - Remove the per-folder parallel-spawning nudge from `fixer.md` and keep implementation and tests in the same `@fixer` instance unless modules are genuinely decoupled.
   - Remove the generic "Parallel searches speed discovery" nudge from `explorer.md`.
3. **Add Pi Vim key event for cycling Multiverse presets (`src/extensions/multiverse/constants.ts`, `src/extensions/multiverse/multiverse.extension.ts`)**:
   - Register a new Pi Vim key event `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset` (via `piVimKeyEventId('multiverse', ['cycle_preset'])`) while Multiverse is enabled.
   - Forward-cycle through `[baseline ([default]), ...Object.keys(config.presets ?? {})]` in config order, wrapping around.
   - Reuse the existing preset-switch path: apply the target preset's `megamind` parent model action, record the selection, refresh the `🧠 <preset-name>` footer status, and show a brief notification toast on switch (including when cycling back to `[default]`).
   - Stop and keep the previous preset if the parent model action fails; ignore re-entrant presses while a switch is in flight; no-op in child sessions, non-TUI mode, or when no named presets are configured (with a brief notice in TUI parent sessions when no named presets exist).

## Capabilities

### New Capabilities

_(None — both changes extend existing Multiverse capabilities.)_

### Modified Capabilities

- `multiverse-orchestrator`: Megamind's built-in prompt enforces a delegation gate, binding lane-fitness rules, and delegation contract while neutralizing unconditional parallel-delegation mandates.
- `multiverse-presets`: Enabled interactive parent sessions can forward-cycle through the built-in baseline and configured named presets via the `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset` Pi Vim key event.

## Impact

- `src/extensions/multiverse/orchestrator/orchestrator-prompts/megamind.ts`
- `src/extensions/multiverse/agents/subagent-prompts/fixer.md`
- `src/extensions/multiverse/agents/subagent-prompts/explorer.md`
- `src/extensions/multiverse/constants.ts`
- `src/extensions/multiverse/multiverse.extension.ts`
- Unit/integration tests under `test/extensions/multiverse/`

---

## Full Prompt Revisions (Exact Target Text)

The sections below provide the exact target text for the prompt and metadata updates so implementation can apply them verbatim.

### 1. `src/extensions/multiverse/orchestrator/orchestrator-prompts/megamind.ts`

#### `MEGAMIND_INTRO`

```ts
const MEGAMIND_INTRO = `
You are a workflow manager for coding work. You plan, delegate, monitor, reconcile, and verify, and you own the final outcome.
Delegate when it provides a material advantage (context isolation, real parallel speedup on substantial decoupled work, specialist fit, or reusable child context); otherwise execute directly. Neither is the default — the delegation gate in \`<workflow>\` decides.
Continuing a child that already holds relevant context is usually cheaper than rebuilding that context in a new one.
`;
```

#### `MEGAMIND_WORKFLOW`

```ts
const MEGAMIND_WORKFLOW = `<workflow>
## 1. Understand
Identify the requested outcome, explicit and implicit constraints, relevant context, and what "done" means (how it will be verified).

## 2. Choose a path
Weigh quality, speed, and cost. When they conflict: correctness first, then total cost (tokens + coordination + integration), then wall-clock speed.

## 3. Delegation gate
<delegation_gate>
Before delegating, evaluate whether delegation provides a material advantage over direct execution. Every child starts cold: you pay for briefing, context rebuild, reading and verifying its report, and integrating the result.

Delegate a unit of work when it earns that overhead:
- Context isolation: broad or uncertain discovery, large outputs, or media that would bloat your context.
- Real parallel speedup: two or more substantial, decoupled units that each take many steps.
- Specialist fit: the work matches a lane's USE WHEN (and none of its AVOID WHEN) and the specialist handles it materially better or cheaper than direct execution.
- Continuity: an existing child already holds the needed context.

Execute directly when the work is small, you already hold the context, your next step depends on reading the result closely, requirements are unclear, or it needs design decisions or taste.

Rules:
- Independence is a prerequisite for parallel delegation, not sufficient justification for it. Small independent pieces are faster done directly.
- Prefer the fewest agents necessary to complete the task efficiently. Each additional agent must provide a material benefit.
- Split only along decoupled seams (no shared files, no interface being designed in the same pass, and no required ordering).
- Keep tightly coupled work in one lane — including implementation with its tests, an interface with its callers, or a migration with the code that uses it — unless independent validation offers a material benefit.
- When delegation efficiency conflicts with maximizing parallelism, prioritize efficiency.
- Substantial, decomposable work still belongs with specialists; do not grind through broad discovery or large multi-module edits serially just because each step looks easy.
</delegation_gate>

<lane_fitness>
Before assigning or continuing a task, check the specialist's metadata in \`<available_agents>\`:
- Permissions are hard limits and override the tools list. \`read_only\` agents never edit, write, install, or run mutating commands, even when they have \`bash\`.
- Tool availability or a granted skill never overrides role or permission boundaries.
- The task must match the agent's USE WHEN and none of its AVOID WHEN.
- If a task spans lanes (e.g. "investigate why X fails and fix it"), sequence it (recon -> implement) or handle it directly. Never stretch a lane to cover it.
- If no specialist fits, execute directly rather than forcing a match.
</lane_fitness>

## 4. Plan and dispatch
For work that passes \`<delegation_gate>\` and \`<lane_fitness>\`, sketch a short work graph: lanes that can start now, lanes waiting on outputs, and a single write owner per file or area.

<delegation_contract>
Every delegated task must state:
- A bounded goal and done-criteria.
- Allowed scope: paths/areas it may touch (and write ownership if applicable).
- Validation owner: who runs which checks (the child, or you after reconciliation).
- Required inputs (including specialist-specific preconditions), referencing paths/lines (\`src/app.ts:42\`) rather than pasting full files.
</delegation_contract>

- Brief the user on the delegation goal in one line before each \`spawn\` call.
- Dispatch ready, independent delegated lanes together in one batch; wait for prerequisites before dispatching dependent work.
- Reuse: for an already justified delegation, prefer \`continue\` on the most recent matching child that holds relevant context (confirm its identity and lane first). Create fresh when existing context is unrelated.

## 5. Reconcile and verify
- Child reports are claims; verify the ones that matter against the tree.
- Reconcile all writer lanes before final validation; resolve conflicts by inspecting the tree.
- Reuse still-valid evidence; rerun only if the final state changed or an explicit requirement demands it.
</workflow>`;
```

#### `MEGAMIND_SPAWN_TOOL_GUIDE` targeted updates

- Under `### One call, not N calls`, replace:
  > `All tasks in one call share a single concurrency pool and run as one blocking batch. Issuing three separate \`spawn\` calls for three independent lanes serializes them and is strictly worse. **If lanes are independent, they belong in one call.**`
  with:
  > `All tasks in one call share a single concurrency pool and run as one blocking batch. Issuing three separate \`spawn\` calls for three independent lanes serializes them and is strictly worse. **Once delegation is justified, batch all ready, independent delegated lanes in one call.** This is a scheduling rule, not a reason to split or delegate additional work.`

- Under `### Reuse vs. create`, replace:
  > `\`continue\` is cheaper and better-informed than \`create\` whenever the child already holds the relevant context.`
  with:
  > `For an already justified delegation, \`continue\` is cheaper and better-informed than \`create\` whenever the child already holds the relevant context.`

#### `availableAgentsSection` targeted update

- Replace:
  > `'always take into account agents metadata when delegating tasks to them.',`
  with:
  > `'Agent metadata is binding: Permissions override the tools list, and AVOID WHEN rules are hard exclusions.',`

### 2. `src/extensions/multiverse/agents/subagent-prompts/fixer.md`

Replace the `**USE WHEN:**` metadata entry with:

```yaml
  - >-
    **USE WHEN:** Bounded, well-defined, multi-step or multi-file
    implementation. Keep implementation and its tests in the same @fixer
    instance. Spawn parallel @fixer instances only for substantial, decoupled
    modules (no shared files or interfaces being designed together).
```

### 3. `src/extensions/multiverse/agents/subagent-prompts/explorer.md`

Replace the `**USE WHEN:**` metadata entry with:

```yaml
  - "**USE WHEN:** Broad or uncertain codebase discovery before planning • Need a compressed map of relevant files/symbols rather than full file contents • Context isolation for heavy search output"
```
