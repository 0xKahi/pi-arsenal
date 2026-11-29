import { type Static, Type } from 'typebox';

const optionSchema = Type.Object(
  {
    value: Type.String({ description: 'Stable key returned for this option; use a unique value within the question.' }),
    label: Type.String({ description: 'Short, user-facing label for this option.' }),
    description: Type.Optional(Type.String({ description: 'Optional explanation of this option or its trade-offs, shown next to the label.' })),
    preview: Type.Optional(Type.String({ description: 'Inline text shown in the preview pane. Required for each option on a preview question.' })),
    recommended: Type.Optional(
      Type.Boolean({ description: 'Visibly mark this option as recommended, without preselecting it. Prefer it if the user skips this question.' }),
    ),
  },
  { description: 'A choice presented to the user.' },
);

const questionSchema = Type.Object(
  {
    id: Type.String({ description: 'Stable, unique key used to identify this question in the returned answers.' }),
    prompt: Type.String({ description: 'The question to ask the user. Include the context needed to decide.' }),
    label: Type.Optional(Type.String({ description: 'Short label for the question tab. Defaults to Q<n> (1-based).' })),
    type: Type.Optional(
      Type.Union([Type.Literal('single'), Type.Literal('multi'), Type.Literal('preview'), Type.Literal('text')], {
        description:
          'single (default): pick one; multi: pick any; preview: pick one with a preview pane (each option needs preview text); text: free text only (no options).',
      }),
    ),
    options: Type.Optional(
      Type.Array(optionSchema, { description: 'Choices to present. Provide at least one for single, multi, and preview; omit for text.' }),
    ),
  },
  { description: 'A decision or free-text question for the user.' },
);

export const askUserSchema = Type.Object({
  title: Type.Optional(Type.String({ description: 'Optional short title shown above the questions.' })),
  questions: Type.Array(questionSchema, { minItems: 1, description: 'One or more questions to ask, in the order they should be shown.' }),
});

export type AskUserInput = Static<typeof askUserSchema>;
