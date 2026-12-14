# Proposal

## Why

Council's ASCII usage bar is harder to compare with Spawn, and text badges take space away from member names. Creating a temporary council requires inventing a name, while opening a known Arsenal feature requires moving the cursor first.

## What Changes

- Show Spawn's full context meter in Council with the existing cyan percentage and a compact layout on narrow terminals.
- Replace widget badges with lazily loaded Pi, Claude and Gemini icons on compatible terminals. Keep colored badges as a fallback.
- Display `[Councils] [Setup] [Settings]` and generate a six-digit lowercase hexadecimal council name when the user submits a blank name.
- Number Arsenal features 1–4 in `mdHeading`, independent of selection, and activate each with one key.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `p2p-council-status-widget`: Responsive context display, harness icons and fallback behavior.
- `p2p-council-command`: Bracketed tabs and optional council name during interactive creation.
- `open-arsenal`: Number styling and direct feature activation.

## Impact

Affects the Council widget and modal, shared context rendering, packaged PNG assets, the Arsenal feature list, tests and user docs. Spawn and child session output, Council tools, connection protocol, configuration and noninteractive validation remain unchanged. No runtime image converter is required.
