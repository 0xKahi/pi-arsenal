import { z } from 'zod';

export const AskUserConfigSchema = z.object({
  enabled: z.boolean().default(false),
});

export type AskUserConfig = z.infer<typeof AskUserConfigSchema>;

export const AskUserConfigPartialSchema = z.object({
  enabled: z.boolean().optional(),
});

export type AskUserConfigPartial = z.infer<typeof AskUserConfigPartialSchema>;
