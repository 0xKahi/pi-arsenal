import { dye } from '@0xkahi/cli-dye';
import type { ThemeColor, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { type Component, Container, truncateToWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { Type } from 'typebox';
import { STATUS_SYMBOLS, treeConnector, treeContinuation } from '../../../libs/tui-glyphs.ts';
import type { P2pCouncilConfig } from '../../../schemas/p2p-council.config.schema.ts';
import { formatHarnessBadge } from '../format.util.ts';
import type { ManageMembersRequest } from '../p2p-council-state.ts';
import type { ManageMemberResult } from '../protocol.types.ts';
import { type DetectedMux, detectTerminalMux } from '../terminal-mux.ts';
import { notConnectedResult, type P2pStateSource, renderVariantsHeader, resolveState, textResult, variantNames } from './tool-helpers.ts';

export const P2pCouncilToolName = 'p2p_council';

export const p2pCouncilSchema = Type.Object({
  action: Type.Union([Type.Literal('add'), Type.Literal('kick')]),
  members: Type.Array(
    Type.Object({
      name: Type.String(),
      harness: Type.Optional(Type.Union([Type.Literal('pi'), Type.Literal('claude'), Type.Literal('gemini')])),
      role: Type.Optional(Type.String()),
      cwd: Type.Optional(Type.String()),
      variant: Type.Optional(Type.String()),
    }),
    { minItems: 1, maxItems: 20 },
  ),
});

type P2pCouncilDetails = {
  action: ManageMembersRequest['action'];
  results: ManageMemberResult[];
  allowedPiVariants?: string[];
  allowedClaudeVariants?: string[];
  allowedGeminiVariants?: string[];
};
type P2pCouncilTheme = { fg: (color: ThemeColor, text: string) => string; bold: (text: string) => string };

export function createP2pCouncilTool(
  source: P2pStateSource,
  { getConfig, detectMux = detectTerminalMux }: { getConfig?: () => P2pCouncilConfig; detectMux?: () => DetectedMux | undefined } = {},
): ToolDefinition<typeof p2pCouncilSchema, Record<string, unknown>> {
  return {
    name: P2pCouncilToolName,
    label: 'P2P Council',
    description: 'Add or kick council members in terminal panes.',
    promptSnippet: 'p2p_council({action, members[]}): add or kick council members in a batch',
    promptGuidelines: [
      'Use p2p_council(action: "add", members: [...]) to add council members with optional role, cwd, harness, and variant; batch multiple members in one call.',
      'Use p2p_council(action: "kick", members: [...]) to remove members where `can_kick` is true (see p2p_ls); batch multiple members in one call.',
      'Added members default to caller cwd, harness "pi", and variant "default" unless specified.',
    ],
    parameters: p2pCouncilSchema,
    async execute(_toolCallId, { action, members }) {
      const state = resolveState(source);
      if (!state?.isConnected()) return notConnectedResult();

      const detectedMux = detectMux();
      if (!detectedMux) return textResult('Managing council members requires a tmux or rex terminal.', { error: 'mux_required' });

      const request: ManageMembersRequest = action === 'add' ? { action, members } : { action, members: members.map(({ name }) => ({ name })) };
      const config = getConfig?.();
      const { results } = await state.manageMembers(request, { config, detectedMux });
      const details: P2pCouncilDetails = { action, results };
      if (action === 'add') {
        details.allowedPiVariants = variantNames(config?.variants.pi);
        if (config?.externalHarnesses.includes('claude')) details.allowedClaudeVariants = variantNames(config.variants.claude);
        if (config?.externalHarnesses.includes('gemini')) details.allowedGeminiVariants = variantNames(config.variants.gemini);
      }
      return textResult([summarize(details), ...results.map(memberSummary)].join('\n'), details);
    },
    renderCall() {
      return new Container();
    },
    renderResult(result, { expanded }, theme) {
      const content = result.content[0];
      return new P2pCouncilResultComponent(theme, readDetails(result.details), content?.type === 'text' ? content.text : '', expanded);
    },
  };
}

function summarize({ action, results }: P2pCouncilDetails): string {
  const succeeded = results.filter(result => result.ok).length;
  return `${action} · ${succeeded} succeeded / ${results.length - succeeded} failed`;
}

function singleLine(value: string): string {
  return dye.strip(value).replace(/[\r\n\t]/g, ' ');
}

function memberLabel({ name, harness, variant }: ManageMemberResult): string {
  const metadata = [harness, variant].filter((value): value is string => Boolean(value)).map(singleLine);
  return singleLine(name) + (metadata.length ? ` (${metadata.join(', ')})` : '');
}

function memberSummary(member: ManageMemberResult): string {
  return member.ok
    ? `${STATUS_SYMBOLS.success} ${memberLabel(member)}`
    : `${STATUS_SYMBOLS.failure} ${singleLine(member.name)} — ${singleLine(member.error ?? 'Unknown error')}`;
}

function readDetails(details: Record<string, unknown> | undefined): P2pCouncilDetails | undefined {
  if (
    (details?.action !== 'add' && details?.action !== 'kick') ||
    ![details.allowedPiVariants, details.allowedClaudeVariants, details.allowedGeminiVariants].every(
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

export class P2pCouncilResultComponent implements Component {
  public constructor(
    private readonly theme: P2pCouncilTheme,
    private readonly details: P2pCouncilDetails | undefined,
    private readonly output: string,
    private readonly expanded: boolean,
  ) {}

  public render(width: number): string[] {
    const safeWidth = Math.max(1, width);
    const title = this.theme.fg('toolTitle', this.theme.bold(P2pCouncilToolName));
    if (!this.details) return [truncateToWidth(title, safeWidth, ''), ...this.wrapDetail(this.output, '', safeWidth)];

    const { action, results, allowedPiVariants = ['default'], allowedClaudeVariants, allowedGeminiVariants } = this.details;
    const header = title + this.theme.fg('muted', ' · ') + this.theme.fg('syntaxString', action);
    const lines = [truncateToWidth(header, safeWidth, '')];
    if (action === 'add') {
      lines.push(
        ...renderVariantsHeader(this.theme, safeWidth, {
          pi: allowedPiVariants,
          claude: allowedClaudeVariants,
          gemini: allowedGeminiVariants,
        }),
      );
    }
    results.forEach((member, index) => {
      const isLast = index === results.length - 1;
      const icon = this.theme.fg(member.ok ? 'success' : 'error', member.ok ? STATUS_SYMBOLS.success : STATUS_SYMBOLS.failure);
      const name = this.theme.fg('text', singleLine(member.name));
      const badge = formatHarnessBadge(singleLine(member.harness ?? 'pi'));
      const variant = action === 'add' ? ` ${this.theme.fg('muted', `(${singleLine(member.variant ?? 'default')})`)}` : '';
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
        if (value !== undefined) lines.push(...this.wrapDetail(`${key}: ${value}`, treeContinuation(isLast), safeWidth));
      }
    });
    const succeeded = results.filter(result => result.ok).length;
    const footer = `${action === 'add' ? '' : ''} ${succeeded} successful · ${results.length - succeeded} failed`;
    lines.push(truncateToWidth(this.theme.fg('muted', footer), safeWidth, ''));
    return lines;
  }

  public invalidate(): void {}

  private wrapDetail(value: string, indent: string, width: number): string[] {
    if (!value) return [];
    const prefix = width > indent.length ? indent : '';
    return dye
      .strip(value)
      .replace(/\t/g, ' ')
      .split(/\r\n?|\n/)
      .flatMap(line => wrapTextWithAnsi(line, width - prefix.length))
      .map(line => truncateToWidth(this.theme.fg('dim', prefix) + this.theme.fg('toolOutput', line), width, ''));
  }
}
