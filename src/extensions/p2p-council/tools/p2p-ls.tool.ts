import type { AgentToolResult } from '@earendil-works/pi-agent-core';
import type { ThemeColor, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { type Component, Container, truncateToWidth } from '@earendil-works/pi-tui';
import { Type } from 'typebox';
import { treeConnector, treeContinuation } from '../../../libs/tui-glyphs.ts';
import type { P2pCouncilConfig } from '../../../schemas/p2p-council.config.schema.ts';
import { P2P_COUNCIL_LS_TOOL_NAME, P2P_COUNCIL_NAMESPACE, P2P_LS_TOOL_NAME } from '../constants.ts';
import { FormatUtil } from '../format.util.ts';
import { HarnessCatalog } from '../harness-catalog.util.ts';
import type { P2pRosterEntry } from '../p2p-council-state.ts';
import type { P2pHarness, P2pStatus } from '../protocol.types.ts';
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

const p2pLsSchema = Type.Object({});
const nullableString = Type.Union([Type.String(), Type.Null()]);
const p2pLsOutputSchema = Type.Union([
  Type.Object({
    ok: Type.Literal(true),
    councilName: Type.String(),
    selfRole: nullableString,
    allowedHarnesses: Type.Array(toolHarnessSchema),
    allowedPiVariants: Type.Array(Type.String()),
    allowedClaudeVariants: Type.Array(Type.String()),
    allowedGeminiVariants: Type.Array(Type.String()),
    allowedCodexVariants: Type.Array(Type.String()),
    members: Type.Array(
      Type.Object({
        name: Type.String(),
        isSelf: Type.Boolean(),
        harness: toolHarnessSchema,
        variant: Type.String(),
        canKick: Type.Boolean(),
        status: nullableString,
        statusKind: Type.Union([Type.Literal('idle'), Type.Literal('thinking'), Type.Literal('tool'), Type.Null()]),
        toolName: Type.Optional(Type.String()),
        since: Type.Union([Type.Number({ description: 'Epoch milliseconds' }), Type.Null()]),
        role: nullableString,
        cwd: nullableString,
      }),
    ),
  }),
  toolErrorSchema,
]);

interface P2pLsMember {
  name: string;
  isSelf: boolean;
  harness: P2pHarness;
  variant?: string;
  canKick: boolean;
  status?: string;
  statusKind?: P2pStatus['kind'];
  toolName?: string;
  since?: number;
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
  allowedCodexVariants: string[];
  members: P2pLsMember[];
};

type P2pLsTheme = {
  fg: (color: ThemeColor, text: string) => string;
  bold: (text: string) => string;
};

export function createP2pLsTool(
  source: P2pStateSource,
  getConfig: () => P2pCouncilConfig,
  exposure: 'hidden' | 'codemode' = 'hidden',
): ToolDefinition<typeof p2pLsSchema, Record<string, unknown>> {
  return {
    name: P2P_COUNCIL_LS_TOOL_NAME,
    namespace: P2P_COUNCIL_NAMESPACE,
    exposure,
    label: 'p2p council ls',
    description:
      'List connected council members, their roles and statuses, and the allowed harnesses and variants. You can kick members whose lineage includes you.',
    promptGuidelines: [
      'Call p2p_council__ls() before messaging, adding, or kicking council members when you need current names, variants, or `canKick` eligibility.',
    ],
    parameters: p2pLsSchema,
    outputSchema: p2pLsOutputSchema,
    async execute(): Promise<AgentToolResult<Record<string, unknown>>> {
      const state = resolveState(source);
      if (!state?.isConnected()) return notConnectedResult();

      const config = getConfig();
      const allowedHarnesses = HarnessCatalog.allowedHarnesses(config);
      const selfName = state.getSelfName();
      const members = state.getRoster().map(entry => toMember(entry, selfName));
      const details: P2pLsDetails = {
        councilName: state.getCouncilName() ?? '',
        selfRole: members.find(member => member.isSelf)?.role ?? null,
        allowedHarnesses,
        allowedPiVariants: variantNames(config.variants.pi),
        allowedClaudeVariants: allowedHarnesses.includes('claude') ? variantNames(config.variants.claude) : [],
        allowedGeminiVariants: allowedHarnesses.includes('gemini') ? variantNames(config.variants.gemini) : [],
        allowedCodexVariants: allowedHarnesses.includes('codex') ? variantNames(config.variants.codex) : [],
        members,
      };
      return textResult(formatOutput(details), details, {
        ...details,
        ok: true,
        members: members.map(member => ({
          ...member,
          variant: member.variant ?? 'default',
          status: member.status ?? null,
          statusKind: member.statusKind ?? null,
          since: member.since ?? null,
          role: member.role ?? null,
          cwd: member.cwd ?? null,
        })),
      });
    },
    renderCall,
    renderResult,
  };
}

/** Never exposed: exists so restored `p2p_ls` transcript entries keep their renderer. */
export function createLegacyP2pLsTool(source: P2pStateSource): ToolDefinition<typeof p2pLsSchema, Record<string, unknown>> {
  return {
    name: P2P_LS_TOOL_NAME,
    exposure: 'hidden',
    label: 'p2p ls',
    description: `Replaced by ${P2P_COUNCIL_LS_TOOL_NAME}.`,
    parameters: p2pLsSchema,
    async execute(): Promise<AgentToolResult<Record<string, unknown>>> {
      if (!resolveState(source)?.isConnected()) return notConnectedResult();
      return toolErrorResult(`${P2P_LS_TOOL_NAME} was replaced by ${P2P_COUNCIL_LS_TOOL_NAME}.`, 'tool_replaced');
    },
    renderCall,
    renderResult,
  };
}

function renderCall(): Component {
  return new Container();
}

const renderResult: NonNullable<ToolDefinition<typeof p2pLsSchema, Record<string, unknown>>['renderResult']> = (
  result,
  { expanded },
  theme,
  context,
) => {
  const content = result.content[0];
  const output = content?.type === 'text' ? content.text : '';
  const component =
    context?.lastComponent instanceof P2pLsResultComponent ? context.lastComponent : new P2pLsResultComponent(theme, undefined, '', false);
  component.update(theme, readDetails(result.details), output, expanded);
  return component;
};

export class P2pLsResultComponent implements Component {
  public constructor(
    private theme: P2pLsTheme,
    private details: P2pLsDetails | undefined,
    private output: string,
    private expanded: boolean,
  ) {}

  public update(theme: P2pLsTheme, details: P2pLsDetails | undefined, output: string, expanded: boolean): void {
    this.theme = theme;
    this.details = details;
    this.output = output;
    this.expanded = expanded;
  }

  public render(width: number): string[] {
    const safeWidth = Math.max(1, width);
    let header = this.theme.fg('toolTitle', this.theme.bold(P2P_LS_TOOL_NAME));
    if (this.details) header += ` · ${this.theme.fg('text', ToolFormatUtil.singleLine(this.details.councilName))}`;
    const lines = [truncateToWidth(header, safeWidth, '')];

    if (!this.details) {
      // A restored or failed call may not have current roster details; keep its result visible.
      lines.push(...this.renderOutput(safeWidth));
      return lines;
    }

    const { members, allowedHarnesses, allowedPiVariants, allowedClaudeVariants, allowedGeminiVariants, allowedCodexVariants } = this.details;
    lines.push(
      ...renderVariantsHeader(this.theme, safeWidth, {
        pi: allowedPiVariants,
        claude: allowedHarnesses.includes('claude') ? allowedClaudeVariants : undefined,
        gemini: allowedHarnesses.includes('gemini') ? allowedGeminiVariants : undefined,
        codex: allowedHarnesses.includes('codex') ? allowedCodexVariants : undefined,
      }),
    );

    members.forEach((member, index) => {
      const connector = treeConnector(index === members.length - 1);
      const name = ToolFormatUtil.singleLine(member.name);
      const variant = ToolFormatUtil.singleLine(member.variant ?? 'default');
      const status = ToolFormatUtil.singleLine(member.status ?? 'unknown');
      let line = `${this.theme.fg('dim', connector)}${this.theme.fg('text', name)} ${HarnessCatalog.badge(member.harness)}`;
      if (member.isSelf) line += ` ${this.theme.fg('accent', '(you)')}`;
      line += ` · ${this.theme.fg('muted', variant)} · ${this.theme.fg('warning', status)}`;
      lines.push(truncateToWidth(line, safeWidth, ''));
    });

    if (this.expanded && this.output) {
      lines.push('', ...this.renderOutput(safeWidth, treeContinuation(true)));
    }
    return lines;
  }

  public invalidate(): void {}

  private renderOutput(width: number, indent = ''): string[] {
    return ToolFormatUtil.wrapToolDetail(this.output, indent, width, this.theme);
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
    (details.allowedCodexVariants !== undefined && !Array.isArray(details.allowedCodexVariants)) ||
    !Array.isArray(details.members)
  )
    return undefined;
  return {
    ...details,
    allowedGeminiVariants: details.allowedGeminiVariants ?? [],
    allowedCodexVariants: details.allowedCodexVariants ?? [],
  } as P2pLsDetails;
}

function toMember(entry: P2pRosterEntry, selfName: string): P2pLsMember {
  const { identity, status, isSelf } = entry;
  return {
    name: identity.name,
    isSelf,
    harness: HarnessCatalog.harnessOf(identity),
    variant: identity.variant,
    canKick: Boolean(identity.lineage?.includes(selfName)),
    ...(status
      ? {
          status: FormatUtil.formatStatus(status),
          statusKind: status.kind,
          since: status.since,
          ...(status.kind === 'tool' ? { toolName: status.toolName } : {}),
        }
      : {}),
    role: identity.role,
    cwd: identity.cwd,
  };
}

function formatOutput(details: P2pLsDetails): string {
  const { councilName, selfRole, allowedHarnesses, allowedPiVariants, allowedClaudeVariants, allowedGeminiVariants, allowedCodexVariants, members } =
    details;
  const lines = [
    `Connected to council "${councilName}" (${members.length} agent${members.length === 1 ? '' : 's'}):`,
    `Your Role: ${selfRole ?? '(none)'}`,
    `Allowed Harnesses: ${allowedHarnesses.join(', ')}`,
    `allowed_pi_variants: ${allowedPiVariants.join(', ')}`,
  ];
  if (allowedHarnesses.includes('claude')) lines.push(`allowed_claude_variants: ${allowedClaudeVariants.join(', ')}`);
  if (allowedHarnesses.includes('gemini')) lines.push(`allowed_gemini_variants: ${allowedGeminiVariants.join(', ')}`);
  if (allowedHarnesses.includes('codex')) lines.push(`allowed_codex_variants: ${allowedCodexVariants.join(', ')}`);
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
