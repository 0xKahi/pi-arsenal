import type { Component, Focusable } from '@earendil-works/pi-tui';
import { createModalVim } from '../../../libs/mini-vim';
import { ModalDialog, presentModal } from '../../../libs/modal';
import { AskUserFormState } from '../state/form-state';
import { ASK_USER_TOOL_NAME } from '../types';
import { AskNavigationScheme } from './ask-navigation';
import type { AskFormHost, AskFormResult, OpenAskForm } from './form-host';
import { QuestionTab } from './question-tab';
import { ReviewTab } from './review-tab';

export const openAskForm: OpenAskForm = async (ctx, form, signal) => {
  let state = AskUserFormState.create(form);
  if (signal?.aborted) return { outcome: 'abort', state };

  let onAbort: (() => void) | undefined;
  const removeAbortListener = () => {
    if (!onAbort) return;
    signal?.removeEventListener('abort', onAbort);
    onAbort = undefined;
  };

  ctx.ui.setWorkingVisible(false);
  try {
    return await presentModal<AskFormResult>(
      ctx.ui,
      'inline',
      (tui, theme, keybindings, done, frame) => {
        const vim = createModalVim({ tui, theme, cwd: ctx.cwd, onConfigError: msg => ctx.ui.notify(msg, 'warning') });
        let finished = false;
        let dismissRequested = false;
        const finish = (outcome: AskFormResult['outcome']) => {
          if (finished) return;
          finished = true;
          removeAbortListener();
          vim.disposeAll();
          done({ outcome, state });
        };

        const host: AskFormHost = {
          get state() {
            return state;
          },
          apply(next) {
            state = 'state' in next ? next.state : next;
            if ('advance' in next && next.advance) dialog.moveTab(1);
            tui.requestRender();
          },
          moveTab: delta => dialog.moveTab(delta),
          requestRender: () => tui.requestRender(),
          finish,
        };

        const tabs = form.questions.map((_, index) => new QuestionTab(host, index, { tui, theme, vim }));
        const dialog = new ModalDialog<'cancel'>(tui, theme, keybindings, {
          tabs: [...tabs, new ReviewTab(host, { theme })],
          navigation: new AskNavigationScheme(),
          frame,
          height: 'fit',
          title: [theme.fg('toolTitle', ASK_USER_TOOL_NAME), form.title].filter(Boolean).join(' '),
          notices: () => (state.dismissArmed ? ['Form has answers — press Esc again to cancel'] : []),
          onDismissRequest: () => {
            dismissRequested = true;
            if (state.dismissArmed || !AskUserFormState.isDirty(state)) return true;
            state = AskUserFormState.setDismissArmed(state, true);
            return false;
          },
          cancelValue: 'cancel',
          onComplete: finish,
        });

        const component: Component & Focusable & { dispose(): void } = {
          render: width => dialog.render(width),
          invalidate: () => dialog.invalidate(),
          dispose: () => vim.disposeAll(),
          get focused() {
            return dialog.focused;
          },
          set focused(value) {
            dialog.focused = value;
          },
          handleMouse: event => (finished ? undefined : dialog.handleMouse(event)),
          handleInput(data) {
            if (finished) return;
            const wasArmed = state.dismissArmed;
            dismissRequested = false;
            dialog.handleInput(data);
            // Use the shell's routing decision so remapped cancel keys and editor Escape work correctly.
            if (wasArmed && !dismissRequested && !finished) {
              state = AskUserFormState.setDismissArmed(state, false);
              tui.requestRender();
            }
          },
        };

        if (signal) {
          onAbort = () => finish('abort');
          signal.addEventListener('abort', onAbort, { once: true });
          // A host may call the factory after the initial abort check.
          if (signal.aborted) finish('abort');
        }
        return component;
      },
      { blocked: { kind: 'question', message: form.title ?? ASK_USER_TOOL_NAME } },
    );
  } finally {
    removeAbortListener();
    ctx.ui.setWorkingVisible(true);
  }
};
