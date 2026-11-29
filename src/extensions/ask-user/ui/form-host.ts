import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { FormState, NormalizedForm, TransitionResult } from '../types';

/** How the form completed from the user's side. `abort` (external signal) is handled inside open-ask-form only. */
export type FormOutcome = 'submit' | 'elaborate' | 'cancel';

/**
 * Services the form controller (open-ask-form.ts) gives to question/review tabs.
 * Tabs are thin views: they read `state`, compute transitions with `AskUserFormState` (state/form-state.ts),
 * and hand results back via `apply`. The controller owns the single source of truth.
 */
export interface AskFormHost {
  /** Current immutable form state. */
  readonly state: FormState;
  /**
   * Replace the form state. When given a TransitionResult with `advance: true`,
   * the controller moves to the next tab (wrapping onto Review) after storing the state.
   */
  apply(next: TransitionResult | FormState): void;
  /** Move the dialog's active tab by delta (wraps). */
  moveTab(delta: number): void;
  /** Complete the form; idempotent (first call wins). */
  finish(outcome: FormOutcome): void;
  requestRender(): void;
}

/** Final outcome of an opened form; `abort` means the tool call's AbortSignal fired. */
export interface AskFormResult {
  outcome: FormOutcome | 'abort';
  /** Form state at completion (answers are discarded by the tool for cancel/abort). */
  state: FormState;
}

/** Opens the blocking form in the editor slot and resolves once it completes. Implemented by ui/open-ask-form.ts. */
export type OpenAskForm = (ctx: ExtensionContext, form: NormalizedForm, signal: AbortSignal | undefined) => Promise<AskFormResult>;
