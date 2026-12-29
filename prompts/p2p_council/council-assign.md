---
description: Assign your p2p council member roles
---

run the following in `codemode` to view all available council members:

```js
return await tools.p2p_council.ls({});
```

**NOTE:** Each member is an independent agent: they share no memory or conversation history — p2p_council only passes messages and prompts between them.
Anything a remote agent needs — file paths, task state, expected output, where to send its callback — must be in the message itself.

## Quick Tool Reference

| Tool | Use |
|------|-----|
| `tools.p2p_council.create({ memberName?, role? })` | Host a new council under a generated name, only when not already connected. |
| `tools.p2p_council.ls({})` | Find members' assigned names, harnesses, live status, working directories, and roles. |
| `tools.p2p_council.add({ members: [{ name, harness?, role?, cwd?, variant? }] })` | Add members when connected in rex or tmux. |
| `tools.p2p_council.kick({ members: [{ name }] })` | Kick members with `canKick: true` when connected in rex or tmux. |
| `p2p_chat({ requests: [{ to, message, wait }] })` | Message one or more members in a single call. Use each case-sensitive target name only once per batch. |

The `p2p_council` tools are called from `codemode` scripts; `api("p2p_council")` shows their signatures. `p2p_chat` is a direct tool, available only while connected. If there is no council connection, create one or ask the user to join with `/p2p-council`.

**Selection Guide:**
- Need answers back now? Use `wait: true` for idle Pi peers. Batch independent requests to run them concurrently.
- Need to delegate work or send a follow-up? Use `wait: false`. It starts a turn on a Pi recipient once idle or submits the message to a Claude, Gemini, or Codex pane. External panes only support `wait: false` from Pi, and there is no silent notification mode.

**Guardrails:**
- With `wait: false`, there is no automatic reply. Ask the recipient to report back if you need a result.
- After delegating with `wait: false`, end your turn if you have no independent work and rely on the recipient's callback; do not sleep or poll. Send a `wait: true` request to that peer only once it is idle again.
- Give each agent a specific task. When agents share a working directory, split work by file or responsibility to avoid duplicate work and conflicting edits.

## Defining Agent Identity 

each agent should have a unique identity and purpose, shown by `tools.p2p_council.ls`

- **name**: the unique identifier of the agent
- **cwd**: the current working directory of the agent. This marks the agent's domain and the files it can access.
Agents with the same cwd as you share the same domain and can execute tasks within that domain.
- **role**: this optional field in the `ls` result describes the agent's responsibilities.
Some agents might have the same role but different working directories.
This could mean that they are in different worktrees/workspaces


## Workflow 

### Assigning Roles

after running `tools.p2p_council.ls` list out all your available council members don't include yourself; always return as a numbered list
and ask the user to assign a role to each member

**Return Format:**
```
What roles would you like to assign to the following council members?
1. <agent_name>
2. <agent_name>
...
```

**note:** user does not have to assign every agent a role

the roles assigned to each agent along with their `cwd` and roster role should determine how you will use each agent 
for now and all future tasks until the user reassign their roles or the agent leaves the council.

**Example:**
- user assigns the role of "fixer: an agent to do quick fixes and code fixes" to 3 agents with the same cwd.
  this means you should use these 3 agents to do quick fixes and code fixes in that domain.
- user assigns the role of "explorer: an agent to explore and find new information" to 2 agents with the same cwd.
  this means you should use these 2 agents to explore and find new information in the current cwd.
- user assigns the role of "reference: agent has access to X use it to get information about Y" to an agent with a different cwd.
  this means you should get this agent to get information about Y from X in that domain.




