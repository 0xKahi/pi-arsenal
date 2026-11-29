/**
 * Shared data contracts for the `ask_user` tool.
 *
 * Pipeline: raw tool params --normalize--> NormalizedForm --(UI transitions)--> FormState
 *           --result--> AskUserDetails --format--> model-facing text.
 *
 * Everything here is terminal-free so state, serialization, and formatting are unit-testable.
 */

export const ASK_USER_TOOL_NAME = 'ask_user';

// === Normalized input ===

export type QuestionType = 'single' | 'multi' | 'preview' | 'text';

export interface NormalizedOption {
  value: string;
  label: string;
  description?: string;
  /** Inline preview text; required (non-blank) for `preview` questions. */
  preview?: string;
  /** Visibly marked, never preselected. */
  recommended: boolean;
}

export interface NormalizedQuestion {
  id: string;
  /** Model-supplied label, or `Q<n>` (1-based position) when omitted. */
  label: string;
  prompt: string;
  /** Defaults to `single`. */
  type: QuestionType;
  /** Empty for `text` questions. */
  options: NormalizedOption[];
}

export interface NormalizedForm {
  title?: string;
  questions: NormalizedQuestion[];
}

export interface ValidationIssue {
  /** Field path, e.g. `questions[1].options[0].value`. */
  path: string;
  message: string;
}

export type NormalizeResult = { ok: true; form: NormalizedForm } | { ok: false; issues: ValidationIssue[] };

// === Form state (immutable; transitions return new objects) ===

export interface CustomAnswer {
  /** Saved "Type your own" text; never empty (saving empty removes the custom answer). */
  text: string;
  selected: boolean;
}

export interface QuestionAnswerState {
  /** Selected supplied option values, kept in option order. */
  selected: string[];
  custom?: CustomAnswer;
  /** Answer for `text` questions; absent when empty. */
  text?: string;
  /** Question note (Shift+N); absent when empty. */
  note?: string;
  /** Option notes (`n`) keyed by option value, regardless of selection. */
  optionNotes: Record<string, string>;
  deferred: boolean;
}

export interface FormState {
  title?: string;
  questions: NormalizedQuestion[];
  /** Keyed by question id; every question has an entry. */
  answers: Record<string, QuestionAnswerState>;
  /** Dirty-cancel double press: true after the first Esc/Ctrl+C on a dirty form. */
  dismissArmed: boolean;
}

/** Result of a pure transition: the new state plus whether the UI should advance to the next tab. */
export interface TransitionResult {
  state: FormState;
  advance: boolean;
}

// === Result details (tool result `details`) ===

export type QuestionStatus = 'answered' | 'skipped' | 'deferred' | 'needs_clarification';

export type FormMode = 'submit' | 'elaborate';

/** Why a result is cancelled: user cancel, external abort, non-TUI fallback, or invalid input. */
export type CancelReason = 'user' | 'aborted' | 'non_interactive' | 'invalid_input';

export interface QuestionDetails {
  id: string;
  label: string;
  prompt: string;
  type: QuestionType;
  status: QuestionStatus;
}

export interface AnswerDetails {
  /** Selected supplied option values (option order). Custom text is NOT included here. */
  values: string[];
  /** Labels matching `values`. */
  labels: string[];
  /** Selected custom ("Type your own") text. */
  customText?: string;
  /** Text-question answer. */
  text?: string;
  note?: string;
  /** Submit: only notes on selected options. Elaborate: all option notes. Omitted when empty. */
  optionNotes?: Record<string, string>;
}

export interface AskUserDetails {
  cancelled: boolean;
  /** Present when `cancelled` is true. */
  cancelReason?: CancelReason;
  /** `submit` for submit, cancelled, fallback, and invalid results; `elaborate` only for Elaborate. */
  mode: FormMode;
  title?: string;
  /** Empty for invalid-input results. */
  questions: QuestionDetails[];
  /** Keyed by question id; only questions with an answer or a (kept) note have entries. Empty when cancelled. */
  answers: Record<string, AnswerDetails>;
  /** Present only for invalid-input results. */
  issues?: ValidationIssue[];
}
