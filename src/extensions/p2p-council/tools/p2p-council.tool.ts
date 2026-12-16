import type { ThemeColor, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { type Component, Container, truncateToWidth } from '@earendil-works/pi-tui';
import { Type } from 'typebox';
import { STATUS_SYMBOLS, treeConnector, treeContinuation } from '../../../libs/tui-glyphs.ts';
import type { P2pCouncilConfig } from '../../../schemas/p2p-council.config.schema.ts';
import { BATCH_MAX_ITEMS } from '../constants.ts';
import { HarnessCatalog } from '../harness-catalog.util.ts';
import type { ManageMembersRequest } from '../p2p-council-state.ts';
import type { ManageMemberResult } from '../protocol.types.ts';
import { type DetectedMux, detectTerminalMux } from '../terminal-mux.ts';
import {
  notConnectedResult,
  type P2pStateSource,
  renderVariantsHeader,
  resolveState,
  ToolFormatUtil,
  textResult,
  toolErrorResult,
  toolErrorSchema,
  toolHarnessSchema,
  variantNames,
} from './tool-helpers.ts';

export const P2pCouncilToolName = 'p2p_council';

const actionSchema = Type.Union([Type.Literal('add'), Type.Literal('kick')]);
const p2pCouncilSchema = Type.Object({
  action: actionSchema,
  members: Type.Array(
    Type.Object({
      name: Type.String(),
      harness: Type.Optional(toolHarnessSchema),
      role: Type.Optional(Type.String()),
      cwd: Type.Optional(Type.String()),
      variant: Type.Optional(Type.String()),
    }),
    { minItems: 1, maxItems: BATCH_MAX_ITEMS },
  ),
});

const p2pCouncilOutputSchema = Type.Union([
  Type.Object({
    ok: Type.Literal(true),
    action: actionSchema,
    results: Type.Array(
      Type.Object({
        name: Type.String(),
        ok: Type.Boolean(),
        harness: Type.Optional(toolHarnessSchema),
        variant: Type.Optional(Type.String()),
        role: Type.Optional(Type.String()),
        cwd: Type.Optional(Type.String()),
        paneId: Type.Optional(Type.String()),
        error: Type.Optional(Type.String()),
      }),
    ),
    allowedPiVariants: Type.Optional(Type.Array(Type.String())),
    allowedClaudeVariants: Type.Optional(Type.Array(Type.String())),
    allowedGeminiVariants: Type.Optional(Type.Array(Type.String())),
    allowedCodexVariants: Type.Optional(Type.Array(Type.String())),
  }),
  toolErrorSchema,
]);

type P2pCouncilDetails = {
  action: ManageMembersRequest['action'];
  results: ManageMemberResult[];
  allowedPiVariants?: string[];
  allowedClaudeVariants?: string[];
  allowedGeminiVariants?: string[];
  allowedCodexVariants?: string[];
};
type P2pCouncilTheme = { fg: (color: ThemeColor, text: string) => string; bold: (text: string) => string };

export function createP2pCouncilTool(
  source: P2pStateSource,
  { getConfig, detectMux = detectTerminalMux }: { getConfig?: () => P2pCouncilConfig; detectMux?: () => DetectedMux | undefined } = {},
): ToolDefinition<typeof p2pCouncilSchema, Record<string, unknown>> {
  return {
    name: P2pCouncilToolName,
    label: 'P2P Council',
    description: 'Add or kick council members in terminal panes. New members default to the caller\'s cwd, harness "pi", and variant "default".',
    promptSnippet: 'p2p_council({action, members[]}): add or kick council members',
    promptGuidelines: ['Use p2p_council to batch additions or removals in a single call. Only kick members with `can_kick: true` (see p2p_ls).'],
    parameters: p2pCouncilSchema,
    outputSchema: p2pCouncilOutputSchema,
    async execute(_toolCallId, { action, members }) {
      const state = resolveState(source);
      if (!state?.isConnected()) return notConnectedResult();

      const detectedMux = detectMux();
      if (!detectedMux) return toolErrorResult('Managing council members requires a tmux or rex terminal.', 'mux_required');

      const request: ManageMembersRequest = action === 'add' ? { action, members } : { action, members: members.map(({ name }) => ({ name })) };
      const config = getConfig?.();
      const { results } = await state.manageMembers(request, { config, detectedMux });
      const details: P2pCouncilDetails = { action, results };
      if (action === 'add') {
        const allowed = HarnessCatalog.allowedHarnesses(config);
        details.allowedPiVariants = variantNames(config?.variants.pi);
        if (allowed.includes('claude')) details.allowedClaudeVariants = variantNames(config?.variants.claude);
        if (allowed.includes('gemini')) details.allowedGeminiVariants = variantNames(config?.variants.gemini);
        if (allowed.includes('codex')) details.allowedCodexVariants = variantNames(config?.variants.codex);
      }
      return textResult([summarize(details), ...results.map(memberSummary)].join('\n'), details, { ...details, ok: true });
    },
    renderCall() {
      return new Container();
    },
    renderResult(result, { expanded }, theme, context) {
      const content = result.content[0];
      const component = context?.lastComponent instanceof P2pCouncilResultComponent ? context.lastComponent : new P2pCouncilResultComponent();
      component.update(theme, readDetails(result.details), content?.type === 'text' ? content.text : '', expanded);
      return component;
    },
  };
}

function summarize({ action, results }: P2pCouncilDetails): string {
  const succeeded = results.filter(result => result.ok).length;
  return `${action} · ${succeeded} succeeded / ${results.length - succeeded} failed`;
}

function memberLabel({ name, harness, variant }: ManageMemberResult): string {
  const metadata = [harness, variant].filter((value): value is string => Boolean(value)).map(ToolFormatUtil.singleLine);
  return ToolFormatUtil.singleLine(name) + (metadata.length ? ` (${metadata.join(', ')})` : '');
}

function memberSummary(member: ManageMemberResult): string {
  return member.ok
    ? `${STATUS_SYMBOLS.success} ${memberLabel(member)}`
    : `${STATUS_SYMBOLS.failure} ${ToolFormatUtil.singleLine(member.name)} — ${ToolFormatUtil.singleLine(member.error ?? 'Unknown error')}`;
}

function readDetails(details: Record<string, unknown> | undefined): P2pCouncilDetails | undefined {
  if (
    (details?.action !== 'add' && details?.action !== 'kick') ||
    ![details.allowedPiVariants, details.allowedClaudeVariants, details.allowedGeminiVariants, details.allowedCodexVariants].every(
      variants => variants === undefined || (Array.isArray(variants) && variants.every(variant => typeof variant === 'string')),
    ) ||
    !Array.isArray(details.results) ||
    !details.results.every(
      member =>
        member &&
        typeof member.name === 'string' &&
        typeof member.ok === 'boolean' &&
        [member.harness, member.variant, member.role, member.cwd, member.paneId, member.error].every(
          value => value === undefined || typeof value === 'string',
        ),
    )
  ) {
    return undefined;
  }
  return details as P2pCouncilDetails;
}

class P2pCouncilResultComponent implements Component {
  private theme!: P2pCouncilTheme;
  private details: P2pCouncilDetails | undefined;
  private output = '';
  private expanded = false;

  public update(theme: P2pCouncilTheme, details: P2pCouncilDetails | undefined, output: string, expanded: boolean): void {
    this.theme = theme;
    this.details = details;
    this.output = output;
    this.expanded = expanded;
  }

  public render(width: number): string[] {
    const safeWidth = Math.max(1, width);
    const title = this.theme.fg('toolTitle', this.theme.bold(P2pCouncilToolName));
    if (!this.details) return [truncateToWidth(title, safeWidth, ''), ...ToolFormatUtil.wrapToolDetail(this.output, '', safeWidth, this.theme)];

    const { action, results, allowedPiVariants = ['default'], allowedClaudeVariants, allowedGeminiVariants, allowedCodexVariants } = this.details;
    const header = title + this.theme.fg('muted', ' · ') + this.theme.fg('syntaxString', action);
    const lines = [truncateToWidth(header, safeWidth, '')];
    if (action === 'add') {
      lines.push(
        ...renderVariantsHeader(this.theme, safeWidth, {
          pi: allowedPiVariants,
          claude: allowedClaudeVariants,
          gemini: allowedGeminiVariants,
          codex: allowedCodexVariants,
        }),
      );
    }
    results.forEach((member, index) => {
      const isLast = index === results.length - 1;
      const icon = this.theme.fg(member.ok ? 'success' : 'error', member.ok ? STATUS_SYMBOLS.success : STATUS_SYMBOLS.failure);
      const name = this.theme.fg('text', ToolFormatUtil.singleLine(member.name));
      const badge = HarnessCatalog.badge(ToolFormatUtil.singleLine(HarnessCatalog.harnessOf(member)));
      const variant = action === 'add' ? ` ${this.theme.fg('muted', `(${ToolFormatUtil.singleLine(member.variant ?? 'default')})`)}` : '';
      lines.push(truncateToWidth(`${this.theme.fg('dim', treeConnector(isLast))}${icon} ${name} ${badge}${variant}`, safeWidth, ''));
      if (!this.expanded) return;

      const fields = member.ok
        ? [
            ['harness', member.harness],
            ['variant', member.variant],
            ['role', member.role],
            ['cwd', member.cwd],
            ['paneId', member.paneId],
          ]
        : [['error', member.error ?? 'Unknown error']];
      for (const [key, value] of fields) {
        if (value !== undefined) lines.push(...ToolFormatUtil.wrapToolDetail(`${key}: ${value}`, treeContinuation(isLast), safeWidth, this.theme));
      }
    });
    const succeeded = results.filter(result => result.ok).length;
    const footer = `${action === 'add' ? '' : ''} ${succeeded} successful · ${results.length - succeeded} failed`;
    lines.push(truncateToWidth(this.theme.fg('muted', footer), safeWidth, ''));
    return lines;
  }

  public invalidate(): void {}
}
