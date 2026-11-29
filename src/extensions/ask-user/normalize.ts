import type { AskUserInput } from './schema';
import type { NormalizedOption, NormalizedQuestion, NormalizeResult, QuestionType, ValidationIssue } from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isQuestionType(value: unknown): value is QuestionType {
  return value === 'single' || value === 'multi' || value === 'preview' || value === 'text';
}

export function normalizeAskUserInput(input: unknown | AskUserInput): NormalizeResult {
  const issues: ValidationIssue[] = [];
  const report = (path: string, message: string) => issues.push({ path, message });

  function requiredString(value: unknown, path: string): string {
    if (typeof value === 'string' && value.trim()) return value;
    report(path, 'Expected a non-blank string.');
    return '';
  }

  function optionalString(value: unknown, path: string): string | undefined {
    if (value === undefined || typeof value === 'string') return value;
    report(path, 'Expected a string.');
  }

  function checkUnique(value: string, seen: Set<string>, path: string, name: string): void {
    if (!value) return;
    if (seen.has(value)) report(path, `Duplicate ${name} ${JSON.stringify(value)}.`);
    seen.add(value);
  }

  const { title: rawTitle, questions: rawQuestions } = isRecord(input) ? input : {};
  const title = optionalString(rawTitle, 'title');
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    report('questions', 'Expected a non-empty array of questions.');
    return { ok: false, issues };
  }

  const questions: NormalizedQuestion[] = [];
  const ids = new Set<string>();
  for (const [index, question] of rawQuestions.entries()) {
    const path = `questions[${index}]`;
    if (!isRecord(question)) {
      report(path, 'Expected a question object.');
      continue;
    }

    const id = requiredString(question.id, `${path}.id`).trim();
    checkUnique(id, ids, `${path}.id`, 'question id');
    const prompt = requiredString(question.prompt, `${path}.prompt`);
    const label = optionalString(question.label, `${path}.label`)?.trim() || `Q${index + 1}`;
    const type = question.type === undefined ? 'single' : question.type;
    if (!isQuestionType(type)) report(`${path}.type`, 'Expected single, multi, preview, or text.');

    const options: NormalizedOption[] = [];
    const optionsPath = `${path}.options`;
    const rawOptions = question.options;
    if (rawOptions !== undefined && !Array.isArray(rawOptions)) {
      report(optionsPath, 'Expected an array of options.');
    } else if (!rawOptions?.length) {
      if (isQuestionType(type) && type !== 'text') report(optionsPath, 'Provide at least one option for a choice question.');
    } else {
      if (type === 'text') report(optionsPath, 'Text questions must not have options.');
      const values = new Set<string>();
      for (const [optionIndex, option] of rawOptions.entries()) {
        const optionPath = `${optionsPath}[${optionIndex}]`;
        if (!isRecord(option)) {
          report(optionPath, 'Expected an option object.');
          continue;
        }

        const value = requiredString(option.value, `${optionPath}.value`).trim();
        checkUnique(value, values, `${optionPath}.value`, 'option value');
        const optionLabel = requiredString(option.label, `${optionPath}.label`);
        const description = optionalString(option.description, `${optionPath}.description`);
        const preview =
          type === 'preview' ? requiredString(option.preview, `${optionPath}.preview`) : optionalString(option.preview, `${optionPath}.preview`);
        if (option.recommended !== undefined && typeof option.recommended !== 'boolean') {
          report(`${optionPath}.recommended`, 'Expected a boolean.');
        }
        options.push({
          value,
          label: optionLabel,
          ...(description !== undefined && { description }),
          ...(preview !== undefined && { preview }),
          recommended: option.recommended === true,
        });
      }
    }
    if (isQuestionType(type)) questions.push({ id, label, prompt, type, options });
  }

  if (issues.length) return { ok: false, issues };
  return { ok: true, form: { ...(title?.trim() && { title }), questions } };
}
