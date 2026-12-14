# Design

## Context

Council caches rendered lines by width and state version. Its layout measures text badges and assumes an ASCII bar. Multiverse owns the themed meter used by Spawn and Child Sessions. Council name validation currently rejects blanks before conflict checking. Arsenal routes confirmation through a ListTab and shares menu styling with settings.

## Goals / Non-Goals

**Goals:** Keep one meter implementation, render without blocking or leaving stale graphics, and reuse existing confirmation and validation behavior.

**Non-Goals:** No animation, new settings, changes to tool badges, global modal restyling, noninteractive naming changes or session ID changes.

## Decisions

### Share the context meter, not feature modules

Extract context-only logic, constants and required formatters into src/libs, retaining Multiverse exports and defaults. Avoid importing Multiverse runtime from Council or duplicating pressure thresholds. Accept an optional percentage formatter for styling the already formatted value; Council uses COMMON_COLORS.shinyCyan instead of dim. Keep thinking meters separate.

Measure the widest rendered field per roster using terminal widths. Choose one tier for the entire roster. Reduce gaps, drop window, drop label, then show percentage only. Use `ctx ?` while the label fits and `?` thereafter. Truncate then omit model, remove inset, truncate names to one cell, then hide context if still necessary. Distinguish missing snapshots from unknown token counts. Never derive narrow percentages with Council's old integer rounding.

### Keep images local to the widget

Pre-render transparent PNGs from the supplied files under /Users/kahi/Pictures/logos/pixel-icons/logos/ (Pi: pi-logo.svg, Claude: claude-code.svg, Gemini: agy.svg). Fit without cropping, padding the non-square Gemini art. Package separate lazy assets under the published source tree so neither local paths nor a converter are needed at runtime.

Adapt pi-qol's static KittyImageSlot in src/libs/terminal-image; keep the loader and per-harness base64 PNG modules under src/extensions/p2p-council/widget. Only issue literal dynamic imports for visible slots when Pi reports Kitty graphics. Share loaded and in-flight maps by harness, clear pending entries on settlement and remember failures per widget to prevent render-driven retries. Check registration, generation and current roster before invalidating the width cache and requesting redraw.

Allocate a stable image ID per visible slot with allocateImageId(), including distinct IDs for repeated harnesses. Memoize encodeKitty(base64, { columns: 2, rows: 1, imageId, moveCursor: false }) per slot and asset. Unlike renderImage's maximum dimensions, this fixes the cell count. Append `\x1b[2C` rather than writing spaces over image cells. Reserve two columns explicitly because visibleWidth ignores cursor motion. Size mixed rows to the widest badge or slot. Fit text before insertion; never pass image rows through the final renderLines truncation.

Let Pi diff unchanged rows. Accept full transmit-and-display (a=T) on changed rows rather than tracking terminal uploads across full resets. Revisit only if large live rosters show measurable redraw lag. Reconcile slots even on linesByWidth cache hits; cache layout or repeatable content, never one-shot deletion sequences. Emit clearInline() once on removal, reassignment or fallback via a surviving frame line. On teardown dispose remaining slots through the optional terminal writer outside render.

Test centered overlays on short terminals before adding any fallback. A shared row can lose overlay text even if the icon is horizontally outside the overlay. Avoid unconditional badge swaps and column jumps. Only if reproduced, implement a local overlay fallback, invalidating cached layout on transitions and checking the first cleanup frame too: deletion escapes themselves can mark a line as graphical.

### Resolve names before advancing

Enable `bracketTabs: true` on the Council dialog like Multiverse, retaining shared spacing, tab identities and settings titles. Add an optional muted hint to TextFieldLayer for creation only. At interactive create submission trim input and branch before required-name validation. For blank input use three random bytes encoded as hex, matching Spawn's boundary format without depending on its envelope helper. Check up to five candidates against live conflicts; propagate other errors immediately. Preserve existing manual validation and duplicate errors. Allow create-only blank validation to reach onSubmit. Return an optional resolved name on success; sync input.setValue before onAccepted and forward that same value to the member and role flow. Do not reserve a name or bypass the final create-time conflict check.

### Route digits through normal confirmation

Derive prefixes and shortcuts from ARSENAL_FEATURES order. Render the prefix separately from selected label styling, accounting for its display width. Before Vim navigation, match a single plain mapped digit only at list depth, reset pending Vim navigation, then drive ListTab through first, step-forward as needed and confirm. This preserves selection after settings closes. Do not add shortcuts to shared lists or settings. Use session activity rather than displayed config to choose modal versus settings.

## Risks / Trade-offs

- Graphics support differs across hosts → use colored badges without Kitty support; smoke-test Rex and tmux, including resize, overlays and disconnect.
- Late loads and cached output can resurrect icons → guard disposal and exercise stale completions and repeated harnesses with simulated capabilities.
- Names can be taken during role editing → retain the final conflict error rather than silently changing a name already shown.
- Shared formatting can regress Spawn → compare existing Spawn and Child Sessions render tests with unchanged defaults.

## Migration Plan

Ship bundled icons with the UI changes. No persisted data changes; revert the UI and shared renderer together to roll back.
