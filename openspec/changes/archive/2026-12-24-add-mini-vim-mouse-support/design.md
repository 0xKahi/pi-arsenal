# Design

## Context

See proposal.md for motivation. The facts that shape the approach:

- Pi calls `handleMouse` on the mounted root component with root-local cells. For `ask_user` that root is the wrapper object in `open-ask-form.ts`; for `/p2p-council` it is the `ModalDialog` itself. Neither implements `handleMouse`.
- When a handler returns `capture` or `focus`, Pi targets the component that returned it. Later drags and releases go to that component, even outside its bounds.
- Mini-vim controls expect control-local cells and their full rendered height. They handle press, drag, release and click, and ignore a drag that has no matching press.
- `ModalDialog` draws a frame, title, tab strip, notices and filter above the content. Their row count changes between renders.
- `EditorLayer` and `MemberRoleLayer` crop tall editors with `offset = max(0, cursorRow - room + 1)`, recomputed from scratch on each render.

## Goals / Non-Goals

**Goals:**
- Each level removes only the offset it added, using the geometry of the last render.
- One shared implementation of cropping and coordinate mapping for all three layers.

**Non-Goals:**
- A general hit-testing system for tabs, rows or buttons.
- Any change to `ModalTab`, `SectionedModal`, `SearchablePreview` or the dialog's filter input. None of them hosts a mini-vim control.

## Decisions

### 1. `ModalDialog` translates to content-local coordinates

Add an optional `handleMouse?(event)` to `ModalLayer`. `ModalDialog.render` records the content region: left offset, top row, width and visible row count, after any height clipping. `ModalDialog.handleMouse` sends events to the top layer only, with `x`, `y`, `width` and `height` made local to that region. `screenX` and `screenY` stay unchanged.

*Alternative:* pass raw coordinates through, as pi-qol does. Every layer would then need to know the frame, title and notice layout, which only the dialog has. The divergence is recorded in `UPSTREAM.md`.

### 2. Bounds apply to presses and clicks, not to drags and releases

The dialog and layers drop out-of-region events, except `drag` and `release`, which are always forwarded. This keeps captured drags working without tracking gesture state at each level. An unrelated drag is harmless because the control ignores it without its own press. For the same reason, a layer that replaces another mid-drag does not pick up the old gesture.

*Alternative:* track the pressed layer in the dialog. This adds state that has to be cleared on pop, tab switch and dispose, with little benefit while each layer has a single control.

### 3. Return control results unchanged

Layers, the dialog and the ask form wrapper return the control's result as is, and do not use pi-tui's `dispatchMouseEvent`. That helper would attach the inner control as Pi's capture target, so later events would skip the crop offset and busy checks. Returning the plain result makes the mounted root the target, which already routes keyboard input correctly.

### 4. A shared viewport helper in `src/libs/mini-vim.ts`

A small helper owns the crop offset and last-rendered geometry for one control. It has two jobs:

- **Crop:** given the control's rows and the available room, return the visible rows. It keeps the previous offset, moves it only as far as needed to show the caret row, and clamps it to the row count. If no caret is rendered, it keeps the clamped offset.
- **Map:** given a layer-local event and the control's top row, apply decision 2, then forward with `y - top + offset` and the control's full height.

Keeping the offset is required for correctness. With today's formula, clicking a high row in a cropped editor scrolls the view, so the second click of a double-click hits different text and a drag drifts away from the pointer.

`TextFieldLayer` uses the same mapping for its one-row input, with no crop. If the layer is too short to show the input, there is no hit region.

*Alternative:* put the helper in `src/libs/modal/`. That directory only imports Pi host packages so it can be copied between projects, and this helper exists for mini-vim controls.

### 5. Busy and closed layers return `undefined`

This matches how the layers already ignore keys, and leaves Pi's own text selection available.

### 6. The Esc hint depends on normal mode

Use `getMode() === 'normal' ? 'Back' : 'Normal'` in all three layers. Insert and normal mode hints stay as they are; visual, visual-line and replace become correct.

## Risks / Trade-offs

- [Dragging in a field no longer copies on release] → This is the library's default. Document it along with the `mouse: false` opt-out.
- [Geometry goes stale if content changes between render and event] → Always use the last rendered frame, which is what the user sees. Clear the region when nothing is rendered.
- [A future pi-qol sync overwrites the coordinate translation] → Record it in `UPSTREAM.md` and cover it in the dialog tests.
- [The new crop changes keyboard scrolling in tall editors] → The caret stays visible and the view moves less. Covered by tests and the spec.
- [Unit tests do not exercise Pi's real dispatch] → Finish with a manual fullscreen check of both layouts.
