import type { AgentToolResult } from '@earendil-works/pi-agent-core';
import type { ThemeColor, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { type Component, Container, truncateToWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { Type } from 'typebox';
import { treeConnector, treeContinuation } from '../../../libs/tui-glyphs.ts';
import type { P2pCouncilConfig } from '../../../schemas/p2p-council.config.schema.ts';
import { FormatUtil, formatHarnessBadge } from '../format.util.ts';
import type { P2pRosterEntry } from '../p2p-council-state.ts';
import type { P2pHarness } from '../protocol.types.ts';
import { notConnectedResult, type P2pStateSource, renderVariantsHeader, resolveState, textResult, variantNames } from './tool-helpers.ts';

export const P2pLsToolName = 'p2p_ls';

export const p2pLsSchema = Type.Object({});

export interface P2pLsMember {
  name: string;
  isSelf: boolean;
  harness: P2pHarness;
  variant?: string;
  canKick: boolean;
  status?: string;
  role?: string;
  cwd?: string;
}

export type P2pLsDetails = {
  councilName: string;
  selfRole: string | null;
  allowedHarnesses: P2pHarness[];
  allowedPiVariants: string[];
  allowedClaudeVariants: string[];
  allowedGeminiVariants: string[];
  members: P2pLsMember[];
};

const DEFAULT_CONFIG: P2pCouncilConfig = { enabled: true, layout: 'inline', externalHarnesses: [], variants: { pi: {}, claude: {}, gemini: {} } };

type P2pLsTheme = {
  fg: (color: ThemeColor, text: string) => string;
  bold: (text: string) => string;
};

export function createP2pLsTool(
  source: P2pStateSource,
  getConfig: () => P2pCouncilConfig = () => DEFAULT_CONFIG,
): ToolDefinition<typeof p2pLsSchema, Record<string, unknown>> {
  return {
    name: P2pLsToolName,
    label: 'p2p ls',
    description: 'List connected council members, their roles and kick eligibility, and the allowed harnesses and variants.',
    promptSnippet: 'p2p_ls(): check council members, available variants, and can_kick permissions',
    promptGuidelines: [
      'Use p2p_ls() to inspect council members, their roles, statuses, allowed harnesses and variants, and `can_kick` permissions (lineage includes you).',
      'Call p2p_ls() before messaging, adding, or kicking council members when you need current names, variants, or `can_kick` eligibility.',
    ],
    parameters: p2pLsSchema,
    async execute(): Promise<AgentToolResult<Record<string, unknown>>> {
      const state = resolveState(source);
      if (!state?.isConnected()) return notConnectedResult();

      const config = getConfig();
      const allowClaude = config.externalHarnesses.includes('claude');
      const allowGemini = config.externalHarnesses.includes('gemini');
      const allowedHarnesses: P2pHarness[] = ['pi'];
      if (allowClaude) allowedHarnesses.push('claude');
      if (allowGemini) allowedHarnesses.push('gemini');
      const selfName = state.getSelfName();
      const members = state.getRoster().map(entry => toMember(entry, selfName));
      const details: P2pLsDetails = {
        councilName: state.getCouncilName() ?? '',
        selfRole: members.find(member => member.isSelf)?.role ?? null,
        allowedHarnesses,
        allowedPiVariants: variantNames(config.variants.pi),
        allowedClaudeVariants: allowClaude ? variantNames(config.variants.claude) : [],
        allowedGeminiVariants: allowGemini ? variantNames(config.variants.gemini) : [],
        members,
      };
      return textResult(formatOutput(details), details);
    },
    renderCall() {
      return new Container();
    },
    renderResult(result, { expanded }, theme) {
      const content = result.content[0];
      const output = content?.type === 'text' ? content.text : '';
      return new P2pLsResultComponent(theme, readDetails(result.details), output, expanded);
    },
  };
}

export class P2pLsResultComponent implements Component {
  public constructor(
    private readonly theme: P2pLsTheme,
    private readonly details: P2pLsDetails | undefined,
    private readonly output: string,
    private readonly expanded: boolean,
  ) {}

  public render(width: number): string[] {
    const safeWidth = Math.max(1, width);
    let header = this.theme.fg('toolTitle', this.theme.bold(P2pLsToolName));
    if (this.details) header += ` · ${this.theme.fg('text', this.details.councilName)}`;
    const lines = [truncateToWidth(header, safeWidth, '')];

    if (!this.details) {
      // A restored or failed call may not have current roster details; keep its result visible.
      lines.push(...this.renderOutput(safeWidth));
      return lines;
    }

    const { members, allowedHarnesses, allowedPiVariants, allowedClaudeVariants, allowedGeminiVariants } = this.details;
    lines.push(
      ...renderVariantsHeader(this.theme, safeWidth, {
        pi: allowedPiVariants,
        claude: allowedHarnesses.includes('claude') ? allowedClaudeVariants : undefined,
        gemini: allowedHarnesses.includes('gemini') ? allowedGeminiVariants : undefined,
      }),
    );

    members.forEach((member, index) => {
      const connector = treeConnector(index === members.length - 1);
      let line = `${this.theme.fg('dim', connector)}${this.theme.fg('text', member.name)} ${formatHarnessBadge(member.harness ?? 'pi')}`;
      if (member.isSelf) line += ` ${this.theme.fg('accent', '(you)')}`;
      line += ` · ${this.theme.fg('muted', member.variant ?? 'default')} · ${this.theme.fg('warning', member.status ?? 'unknown')}`;
      lines.push(truncateToWidth(line, safeWidth, ''));
    });

    if (this.expanded && this.output) {
      lines.push('', ...this.renderOutput(safeWidth, treeContinuation(true)));
    }
    return lines;
  }

  public invalidate(): void {}

  private renderOutput(width: number, indent = ''): string[] {
    const prefix = width > indent.length ? indent : '';
    return this.output
      .split('\n')
      .flatMap(line => wrapTextWithAnsi(line, width - prefix.length))
      .map(line => truncateToWidth(prefix + this.theme.fg('toolOutput', line), width, ''));
  }
}

function readDetails(details: Record<string, unknown> | undefined): P2pLsDetails | undefined {
  if (
    !details ||
    typeof details.councilName !== 'string' ||
    !Array.isArray(details.allowedHarnesses) ||
    !Array.isArray(details.allowedPiVariants) ||
    !Array.isArray(details.allowedClaudeVariants) ||
    (details.allowedGeminiVariants !== undefined && !Array.isArray(details.allowedGeminiVariants)) ||
    !Array.isArray(details.members)
  )
    return undefined;
  return { ...details, allowedGeminiVariants: details.allowedGeminiVariants ?? [] } as P2pLsDetails;
}

function toMember(entry: P2pRosterEntry, selfName: string): P2pLsMember {
  const { identity, status, isSelf } = entry;
  return {
    name: identity.name,
    isSelf,
    harness: identity.harness ?? 'pi',
    variant: identity.variant,
    canKick: Boolean(identity.lineage?.includes(selfName)),
    status: status ? FormatUtil.formatStatus(status) : undefined,
    role: identity.role,
    cwd: identity.cwd,
  };
}

function formatOutput(details: P2pLsDetails): string {
  const { councilName, selfRole, allowedHarnesses, allowedPiVariants, allowedClaudeVariants, allowedGeminiVariants, members } = details;
  const lines = [
    `Connected to council "${councilName}" (${members.length} agent${members.length === 1 ? '' : 's'}):`,
    `Your Role: ${selfRole ?? '(none)'}`,
    `Allowed Harnesses: ${allowedHarnesses.join(', ')}`,
    `allowed_pi_variants: ${allowedPiVariants.join(', ')}`,
  ];
  if (allowedHarnesses.includes('claude')) lines.push(`allowed_claude_variants: ${allowedClaudeVariants.join(', ')}`);
  if (allowedHarnesses.includes('gemini')) lines.push(`allowed_gemini_variants: ${allowedGeminiVariants.join(', ')}`);
  for (const member of members) {
    lines.push(`  • ${member.name}${member.isSelf ? ' (you)' : ''}`);
    if (member.role) lines.push(`    role: ${member.role}`);
    lines.push(
      `    harness: ${member.harness}`,
      `    variant: ${member.variant ?? 'default'}`,
      `    cwd: ${member.cwd ?? '(unknown)'}`,
      `    status: ${member.status ?? '(unknown)'}`,
      `    can_kick: ${member.canKick}`,
    );
  }
  return lines.join('\n');
}
