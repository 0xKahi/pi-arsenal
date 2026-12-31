# Proposal

## Why

Even a solo council takes three terminal lines, and routine activity requests redraws when membership has not changed. A one-line summary can keep membership visible without taking space from the conversation.

## What Changes

- Add a compact widget with the council name, local member name and counts by harness, including self. Wrap only when necessary.
- Toggle either way by clicking the sign and council name. Keep the selection across reconnects and reloads in the same Pi process.
- Default to the existing full roster unless `p2p_council.widget.default_view` selects compact.
- Suppress compact redraws for non-membership state updates while keeping the full view current on expansion.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `p2p-council-status-widget`: Define compact rendering, view selection, interaction and update behavior; scope detailed rows to full mode.
- `p2p-council-config`: Validate and resolve the initial widget view.

## Impact

Affects the council widget controller, harness graphics, extension lifecycle, config schemas and loader, tests and council guide. No protocol changes, new dependencies or preference files.
