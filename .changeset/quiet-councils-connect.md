---
"@0xkahi/pi-arsenal": minor
---

Pi agents can now create a council without opening the connection dialog. Migrate standalone `p2p_ls` and `p2p_council` calls to the `p2p_council` codemode namespace (`create`, `ls`, `add`, and `kick`). Once connected, agents can still call `p2p_chat` directly. External MCP clients are unchanged.
