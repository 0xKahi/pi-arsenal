# Tasks

## 1. Configuration

- [x] 1.1 Extend the full and partial council float.layout schemas and published JSON schema with both presets. Verify schema tests accept both names, reject top-level snap presets and unknown modes and preserve defaults.
- [x] 1.2 Cover global selection, trusted overrides retaining nested float fields and ignored untrusted overrides in config-loader tests. Verify both presets resolve without explicit dimensions.
- [x] 1.3 Update README.md and docs/p2p-council.md with preset examples. Verify examples use councilLayout.layout set to float and councilLayout.float.layout set to the preset, not the modal layout field, and pass validation.

## 2. Rex placement

- [x] 2.1 Add snap placement to first-member targeting and calculate bounds from matching pane and grid measurements. Verify terminal-mux tests cover both numerical spec examples, invalid sizes and fallback margins.
- [x] 2.2 Resolve metrics through bounded Rex queries only for new snapped layers. Verify mocked CLI payloads preserve caller window, focus false, command, cwd and environment, use fallback bounds on lookup failure and propagate creation errors.
- [x] 2.3 Document 40% width, margins and fallback behavior in docs/p2p-council.md; check the examples against tested bounds.

## 3. Member lifecycle

- [x] 3.1 Verify both presets use the last live pane and below direction for splits and equalization. Add council state tests for custom float dimensions, equal heights after add, departure and failed spawn, and fresh placement after all panes close.
- [x] 3.2 Extend terminal-mux regression tests to verify both presets retain tmux's right-then-below behavior without Rex calls and existing centered float and default tests still pass.
- [x] 3.3 Update the council behavior guide to distinguish fixed horizontal stacking from centered float settings. Check the guide describes single-layer reuse, equal heights, focus preservation and tmux fallback.
