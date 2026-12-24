# Tasks

## 1. Shared mouse plumbing

- [x] 1.1 Add optional `handleMouse` to `ModalLayer` and implement content-region tracking and forwarding in `ModalDialog`. Verify with tests in `test/libs/modal/modal-dialog.test.ts` covering: inline, bordered and `none` frames; title, top notices and filter rows; clipped `fit` height; presses outside the content being dropped; drags and releases outside it being forwarded; results returned unchanged; and no layer open.
- [x] 1.2 Add the viewport helper to `src/libs/mini-vim.ts`. Verify with tests in `test/libs/mini-vim.test.ts` covering: the offset staying put when the caret is visible, minimal scrolling in both directions, clamping when text shrinks, a missing caret marker, and coordinate mapping with a cropped control.
- [x] 1.3 Record the `handleMouse` addition and its difference from pi-qol's raw-coordinate passthrough in `src/libs/modal/UPSTREAM.md`. Verify the entry names the tests to port.

## 2. ask_user editors

- [x] 2.1 Use the viewport helper in `EditorLayer`, forward mouse events, ignore them once closed, and fix the Esc hint. Verify in `test/extensions/ask-user/editor-layer.test.ts` with: click, drag, double-click then `c`, and triple-click; a wrapped heading; double-click in a cropped editor; a drag ending outside the editor; a press on the heading and hints; `mouse: false`; and the visual-mode hint and Esc.
- [x] 2.2 Forward `handleMouse` from the wrapper in `open-ask-form.ts`, ignoring events once finished. Verify in `test/extensions/ask-user/open-ask-form.test.ts` that a click at root coordinates places the caret, the result requests focus, and typing afterwards still reaches the editor.
- [x] 2.3 Add the mouse gestures, the copy-on-release change and the `mouse: false` opt-out to the `ask_user` section of `README.md`. Verify they match the spec.

## 3. p2p-council fields

- [x] 3.1 Forward mouse events in `TextFieldLayer`, ignore them while busy or disposed, and fix the Esc hint. Verify in `test/extensions/p2p-council/modal/member-name-layer.test.ts` with: click, triple-click then `c`, a press outside the input, a click while busy, a layer too short to show the input, and the visual-mode hint.
- [x] 3.2 Do the same in `MemberRoleLayer` using the viewport helper. Verify in `test/extensions/p2p-council/modal/member-role-layer.test.ts` with: click, drag, a click in a cropped editor, a click while connecting, and the visual-mode hint and Esc.
- [x] 3.3 Add tests to `test/extensions/p2p-council/modal/open-p2p-council-modal.test.ts` showing that a click at root coordinates lands on the intended character in both inline and overlay layouts.
- [x] 3.4 Document mouse editing and the opt-out in `docs/p2p-council.md`. Verify they match the spec.

## 4. Integration

- [x] 4.1 Add a patch changeset for `@0xkahi/pi-arsenal` describing mouse support and the drag behavior change. Verify with `bunx changeset status`.
- [x] 4.2 Run `bun run lint`, `bun run type-check` and `bun test`. Verify all pass.
- [x] 4.3 In a real Pi fullscreen session, check click, drag, double-click and triple-click in an `ask_user` note editor and in the council name and role fields, using both the inline and overlay council layouts. Verify each gesture acts on the text under the pointer and that typing works immediately afterwards.
