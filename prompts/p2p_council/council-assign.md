---
description: Assign your p2p council member roles
---

run `p2p_ls` to view all available council members.  

**NOTE:** Each member is an independent agent: they share no memory or conversation history — p2p_council only passes messages and prompts between them.
Anything a remote agent needs — file paths, task state, expected output, where to send its callback — must be in the message itself.

## Quick Tool Reference

| Tool | Use |
|------|-----|
| `p2p_ls` | Find members' assigned names, harnesses, live status, working directories, and roles. |
| `p2p_chat({ requests: [{ to, message, wait }] })` | Message one or more members in a single call. Use each case-sensitive target name only once per batch. |
| `p2p_council` | Add or kick members when connected in rex or tmux. |

**Selection Guide:**
- Need answers back now? Use `wait: true` for idle Pi peers. Batch independent requests to run them concurrently.
- Need to delegate work or send a follow-up? Use `wait: false`. It starts a turn on a Pi recipient once idle or submits the message to a Claude, Gemini, or Codex pane. External panes only support `wait: false` from Pi, and there is no silent notification mode.

**Guardrails:**
- With `wait: false`, there is no automatic reply. Ask the recipient to report back if you need a result.
- After delegating with `wait: false`, wait for the recipient's callback or for `p2p_ls` to show the Pi peer idle again before sending a `wait: true` request to that peer.
- Give each agent a specific task. When agents share a working directory, split work by file or responsibility to avoid duplicate work and conflicting edits.

## Defining Agent Identity 

each agent should have a unique identity and purpose, shown by the `p2p_ls` tool

- **name**: the unique identifier of the agent
- **cwd**: the current working directory of the agent. This marks the agent's domain and the files it can access.
Agents with the same cwd as you share the same domain and can execute tasks within that domain.
- **role**: this optional field in `p2p_ls` describes the agent's responsibilities.
Some agents might have the same role but different working directories.
This could mean that they are in different worktrees/workspaces


## Workflow 

### Assigning Roles

after running the `p2p_ls` tool list out all your available council members don't include yourself; always return as a numbered list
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




