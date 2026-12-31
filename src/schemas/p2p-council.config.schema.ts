import { z } from 'zod';
import { ReasoningLevelSchema } from './shared-config.schema.ts';

export const ExternalHarnessSchema = z.enum(['claude', 'gemini', 'codex']);
export type ExternalHarness = z.infer<typeof ExternalHarnessSchema>;

export const PiVariantSchema = z.object({
  provider: z.string().min(1),
  modelId: z.string().min(1),
  reasoning: ReasoningLevelSchema.exclude(['max']).optional(),
  multiversePreset: z.string().regex(/\S/, 'Must contain a non-whitespace character').optional(),
});

export type PiVariant = z.infer<typeof PiVariantSchema>;

export const ExternalVariantSchema = z.object({
  model: z.string().min(1).optional(),
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
});

export type ExternalVariant = z.infer<typeof ExternalVariantSchema>;

export const CodexVariantSchema = z.object({
  model: z.string().regex(/\S/, 'Must contain a non-whitespace character').optional(),
  effort: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']).optional(),
});

export type CodexVariant = z.infer<typeof CodexVariantSchema>;

// On-disk settings can name an effort outside the configured variant enum.
export type HarnessDefaultModel = Omit<ExternalVariant, 'effort'> & { effort?: string };

export const P2pCouncilVariantsSchema = z.object({
  pi: z.record(z.string(), PiVariantSchema).default({}),
  claude: z.record(z.string(), ExternalVariantSchema).default({}),
  gemini: z.record(z.string(), ExternalVariantSchema).default({}),
  codex: z.record(z.string(), CodexVariantSchema).default({}),
});

export const P2pCouncilVariantsPartialSchema = z.object({
  pi: z.record(z.string(), PiVariantSchema).optional(),
  claude: z.record(z.string(), ExternalVariantSchema).optional(),
  gemini: z.record(z.string(), ExternalVariantSchema).optional(),
  codex: z.record(z.string(), CodexVariantSchema).optional(),
});

const FloatLayoutModeSchema = z.enum(['vertical', 'horizontal', 'snap-left', 'snap-right']);

export const P2pCouncilFloatLayoutSchema = z.object({
  width: z.number().gt(0).lte(1).default(0.7),
  height: z.number().gt(0).lte(1).default(0.7),
  layout: FloatLayoutModeSchema.default('vertical'),
});

export type P2pCouncilFloatLayoutConfig = z.infer<typeof P2pCouncilFloatLayoutSchema>;

export const P2pCouncilFloatLayoutPartialSchema = z.object({
  width: z.number().gt(0).lte(1).optional(),
  height: z.number().gt(0).lte(1).optional(),
  layout: FloatLayoutModeSchema.optional(),
});

export const P2pCouncilLayoutSchema = z.object({
  layout: z.enum(['default', 'float']).default('default'),
  float: P2pCouncilFloatLayoutSchema.default({ width: 0.7, height: 0.7, layout: 'vertical' }),
});

export type P2pCouncilLayoutConfig = z.infer<typeof P2pCouncilLayoutSchema>;

export const P2pCouncilLayoutPartialSchema = z.object({
  layout: z.enum(['default', 'float']).optional(),
  float: P2pCouncilFloatLayoutPartialSchema.optional(),
});

export const P2pCouncilWidgetSchema = z.object({
  default_view: z.enum(['full', 'compact']).default('full'),
});

export const P2pCouncilWidgetPartialSchema = z.object({
  default_view: z.enum(['full', 'compact']).optional(),
});

export const P2pCouncilConfigSchema = z.object({
  enabled: z.boolean().default(false),
  layout: z.enum(['inline', 'overlay']).default('inline'),
  widget: P2pCouncilWidgetSchema.default({ default_view: 'full' }),
  councilLayout: P2pCouncilLayoutSchema.default({
    layout: 'default',
    float: { width: 0.7, height: 0.7, layout: 'vertical' },
  }),
  externalHarnesses: z.array(ExternalHarnessSchema).default([]),
  variants: P2pCouncilVariantsSchema.default({ pi: {}, claude: {}, gemini: {}, codex: {} }),
});

export type P2pCouncilConfig = z.infer<typeof P2pCouncilConfigSchema>;

/**
 * Partial schema used for validating global and trusted project overrides.
 * Defaults are omitted so missing fields do not clobber previously merged values.
 */
export const P2pCouncilConfigPartialSchema = z.object({
  enabled: z.boolean().optional(),
  layout: z.enum(['inline', 'overlay']).optional(),
  widget: P2pCouncilWidgetPartialSchema.optional(),
  councilLayout: P2pCouncilLayoutPartialSchema.optional(),
  externalHarnesses: z.array(ExternalHarnessSchema).optional(),
  variants: P2pCouncilVariantsPartialSchema.optional(),
});

export type P2pCouncilConfigPartial = z.infer<typeof P2pCouncilConfigPartialSchema>;
