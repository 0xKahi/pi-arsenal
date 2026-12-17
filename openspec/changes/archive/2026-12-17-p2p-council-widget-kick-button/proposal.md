# Proposal

## Why

Users can see council members in Pi but must ask an agent to remove one. A confirmed action in the roster and member view makes removal accessible without changing who can close a member's pane.

## What Changes

- Add an underlined warning-colored `kick` to other members' widget rows, with accent hover where supported. Show unavailable actions dimmed and inert; omit self.
- Offer the same action in connected member details. Both paths show the target's details and require explicit confirmation. Keep peek views read-only.
- Fit short member views to content, retaining scrolling for long roles.
- Use `→` in Councils and put `create new` first when disconnected, preserving connected order.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `p2p-council-status-widget`: Responsive, permission-aware kick controls and pointer behavior.
- `p2p-council-command`: List selection and ordering, member sizing, keyboard action and shared confirmation.

## Impact

Changes the council widget, modal layers, UI wiring, tests and user documentation. Reuses existing member management and host authorization; no new agent permissions, protocol, dependencies or settings.
