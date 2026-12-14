# Tasks

## 1. Shared context display

- [x] 1.1 Extract the context meter and formatting dependencies into src/libs with optional percentage styling. Run Multiverse meter, Spawn and Child Sessions tests to confirm unchanged defaults.
- [x] 1.2 Adapt Council row measurement and rendering; remove unused FormatUtil context helpers and replace their tests with tier and model truncation coverage. Test pressure thresholds, decimal precision, cyan at every width, unknown vs missing usage, mixed rows and no overflow across narrow widths.
- [x] 1.3 Update docs/p2p-council.md with full and compact examples and compare with rendered test output.

## 2. Widget harness icons

- [x] 2.1 Rasterize the three supplied SVGs into separate dynamically imported TypeScript modules containing transparent base64 PNGs. Verify aspect ratios, harness mapping and inclusion in the published package without local source paths.
- [x] 2.2 Gate loading on Kitty capability and visible slots. Pin test capabilities with setCapabilities and restore via resetCapabilitiesCache. Test absent support, deduplicated loads, failed-load suppression, badge colors and guarded cache invalidation.
- [x] 2.3 Adapt pi-qol static slots. Verify distinct stable IDs, memoized encodeKitty output, explicit 2×1 geometry, cursor-forward two without spaces and text fitting before image insertion.
- [x] 2.4 Integrate one-shot inline cleanup outside linesByWidth and teardown disposal outside render. Verify deletion is neither skipped nor replayed on cache hits. Test mixed badges/icons, repeated harnesses, resize, reorder, disconnect, replacement and stale completions without residual graphics or width drift.
- [x] 2.5 Document icon support and fallback in docs/p2p-council.md. Check that widget examples distinguish unchanged text-only tool badges.

## 3. Council modal

- [x] 3.1 Enable bracketTabs on the Council dialog; verify active styling, Tab and Shift+Tab in inline and overlay tests without affecting text focus or other modals.
- [x] 3.2 Add the optional hint and resolved-value submission contract to TextFieldLayer for interactive creation. Test blank and whitespace input in both Vim modes, six lowercase hex characters, five-attempt conflict handling, manual validation and unchanged member-name requirements.
- [x] 3.3 Preserve generated names on back-navigation. Test editing, cancellation, final conflicts and creation only after role submission. Update docs/p2p-council.md to match the verified flow.

## 4. Arsenal shortcuts

- [x] 4.1 Render numbered prefixes separately from selection. Test order, mdHeading on both states and aligned status columns.
- [x] 4.2 Reset pending Vim chords before selecting and confirming root digits. Test a pending g followed by a shortcut. Test all four keys, active vs configured state, ignored digits, settings isolation, return selection and existing Vim navigation.
- [x] 4.3 Document shortcuts in README.md under Manage features in the TUI and verify mappings against the feature list.

## 5. Integration

- [x] 5.1 Run bun run type-check and bun test; resolve regressions across shared UI consumers.
- [x] 5.2 Smoke-test opening Council with 2, creating with blank input and inspecting the live roster in Rex and tmux. Check Rex cursor alignment, changed-row and full redraws, resizing and deletion on disconnect; confirm tmux text fallback without graphics.
- [x] 5.3 Test centered overlays on short terminals with icons beside and underneath the overlay, plus a non-overlapping control. Only if rows drop, add a local fallback and regression test. Verify the first cleanup frame, stable subsequent frames and restored icons on close.
