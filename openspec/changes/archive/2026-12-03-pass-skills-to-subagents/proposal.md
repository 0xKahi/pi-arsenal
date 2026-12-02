# Proposal

## Why

A subagent can only use the skills its definition declares, so when a task needs a skill the agent lacks, Megamind is told to paste the skill's path into the task prompt and ask the child to read it. That is unreliable and invisible to the user. The orchestrator already knows its own skills by name; it should be able to grant them to the children it spawns, and the user should see which model and which granted skills each child is running with.

## What Changes

- Each spawn task (`create` and `continue`) accepts an optional `skills: string[]` of skill names drawn from the parent's currently loaded skills. Unknown names reject the whole call before dispatch, like an unknown agent.
- Granted skills are loaded into the child's runtime in addition to the skills its definition declares.
- Grants are sticky: they are recorded on the parent-branch-scoped interaction record, restored on every later `continue` from that branch, and may be extended by a later `continue`. A previously granted skill that no longer resolves is dropped for that interaction instead of failing the task.
- The spawn row now shows the child's resolved model and thinking level in its header, and a `+ skills · [...]` line listing only orchestrator-granted skills (skills the definition already declares are not repeated).
- The Multiverse modal's Child Sessions list shows each child's additive granted skills on a `+ skills · [...]` line under its session id.
- The Megamind prompt and spawn tool guidance stop telling the orchestrator to paste skill paths into prompts and instead describe the `skills` field.

## Capabilities

### New Capabilities

_None._

### Modified Capabilities

- `multiverse-tools`: the batch tool accepts per-task `skills`, validated before dispatch; batch presentation shows the child's model, thinking level, and granted skills.
- `multiverse-runtime`: children load granted skills alongside definition skills, and grants persist across continuations through the active parent branch.
- `multiverse-orchestrator`: the Megamind prompt describes granting skills through the batch tool.
- `multiverse-child-session-view` (new requirement): child list rows show the child's additive granted skills beneath the session id.
- `multiverse-agents`: the V1 skill scope stops forbidding all non-definition skills in SDK children, allowing orchestrator-granted skills.

## Impact

- Code: `src/extensions/multiverse/tools/spawn/` (schema, tool, progress, result component, manifest), `orchestrator/spawn-orchestrator.ts`, `runtime/child-runtime.ts`, `results/child-interaction.ts`, `multiverse.extension.ts` (capturing the parent skill pool), `orchestrator/orchestrator-prompts/megamind.ts`, `child-sessions/child-session-projection.ts`, `modal/child-sessions-tab.ts`.
- Persisted data: `ChildInteraction` gains `grantedSkills`, and `ChildTelemetry` gains `thinkingLevel`; both are optional so older tool-result details and manifests still load.
- Docs: `docs/multiverse.md` skill notes.
- Tests under `test/extensions/multiverse/`.
- No new dependencies. Not breaking: `skills` is optional.
