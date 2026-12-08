import { z } from 'zod';
import { ReasoningLevelSchema } from './shared-config.schema.ts';

export const ExternalHarnessSchema = z.enum(['claude', 'gemini']);
export type ExternalHarness = z.infer<typeof ExternalHarnessSchema>;

export const PiVariantSchema = z.object({
  provider: z.string().min(1),
  modelId: z.string().min(1),
  reasoning: ReasoningLevelSchema.exclude(['max']).optional(),
});

export type PiVariant = z.infer<typeof PiVariantSchema>;

export const ClaudeVariantSchema = z.object({
  model: z.string().min(1).optional(),
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
});

export type ClaudeVariant = z.infer<typeof ClaudeVariantSchema>;

export const GeminiVariantSchema = z.object({
  model: z.string().min(1).optional(),
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
});

export type GeminiVariant = z.infer<typeof GeminiVariantSchema>;

export const P2pCouncilVariantsSchema = z.object({
  pi: z.record(z.string(), PiVariantSchema).default({}),
  claude: z.record(z.string(), ClaudeVariantSchema).default({}),
  gemini: z.record(z.string(), GeminiVariantSchema).default({}),
});

export const P2pCouncilVariantsPartialSchema = z.object({
  pi: z.record(z.string(), PiVariantSchema).optional(),
  claude: z.record(z.string(), ClaudeVariantSchema).optional(),
  gemini: z.record(z.string(), GeminiVariantSchema).optional(),
});

export const P2pCouncilConfigSchema = z.object({
  enabled: z.boolean().default(false),
  layout: z.enum(['inline', 'overlay']).default('inline'),
  externalHarnesses: z.array(ExternalHarnessSchema).default([]),
  variants: P2pCouncilVariantsSchema.default({ pi: {}, claude: {}, gemini: {} }),
});

export type P2pCouncilConfig = z.infer<typeof P2pCouncilConfigSchema>;

/**
 * Partial schema used for validating global and trusted project overrides.
 * Defaults are omitted so missing fields do not clobber previously merged values.
 */
export const P2pCouncilConfigPartialSchema = z.object({
  enabled: z.boolean().optional(),
  layout: z.enum(['inline', 'overlay']).optional(),
  externalHarnesses: z.array(ExternalHarnessSchema).optional(),
  variants: P2pCouncilVariantsPartialSchema.optional(),
});

export type P2pCouncilConfigPartial = z.infer<typeof P2pCouncilConfigPartialSchema>;
