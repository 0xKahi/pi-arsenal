import { dye } from '@0xkahi/cli-dye';
import type { ExternalHarness, P2pCouncilConfig } from '../../schemas/p2p-council.config.schema.ts';
import { COUNCIL_MCP_SERVER_NAME, P2P_CHAT_TOOL_NAME, type P2P_LS_TOOL_NAME } from './constants.ts';
import type { P2pHarness } from './protocol.types.ts';

const GEMINI_BADGE_COLORS = ['#67B9F4', '#67B9F4', '#6DC694', '#9EC345', '#DBB131', '#F2922E', '#F0583B', '#8373B0'].map(color => dye.hex(color));

export class HarnessCatalog {
  private static readonly labels: Record<P2pHarness, string> = { pi: 'Pi', claude: 'Claude', gemini: 'Gemini', codex: 'Codex' };
  private static readonly ansiBadges = new Map<P2pHarness, string>();

  static label(harness: P2pHarness): string {
    return HarnessCatalog.labels[harness];
  }

  static harnessOf(member: { harness?: P2pHarness } | undefined): P2pHarness {
    return member?.harness ?? 'pi';
  }

  static allowedHarnesses(config?: Pick<P2pCouncilConfig, 'externalHarnesses'>): P2pHarness[] {
    return ['pi', ...new Set(config?.externalHarnesses)];
  }

  static mcpToolName(harness: ExternalHarness, tool: typeof P2P_CHAT_TOOL_NAME | typeof P2P_LS_TOOL_NAME): string {
    return harness === 'claude' ? `mcp__${COUNCIL_MCP_SERVER_NAME}__${tool}` : tool;
  }

  static replyToolName(harness: P2pHarness): string {
    if (harness === 'pi') return P2P_CHAT_TOOL_NAME;
    const tool = HarnessCatalog.mcpToolName(harness, P2P_CHAT_TOOL_NAME);
    return harness !== 'claude' ? `${COUNCIL_MCP_SERVER_NAME} MCP ${tool}` : tool;
  }

  static badge(harness = 'pi'): string {
    const plain = `[${harness}]`;
    // Color can be disabled after a badge was cached. Don't cache arbitrary history values.
    if (!dye.enabled || (harness !== 'pi' && harness !== 'claude' && harness !== 'gemini' && harness !== 'codex')) return plain;
    const cached = HarnessCatalog.ansiBadges.get(harness);
    if (cached !== undefined) return cached;
    const badge = HarnessCatalog.buildAnsiBadge(harness, plain);
    HarnessCatalog.ansiBadges.set(harness, badge);
    return badge;
  }

  private static buildAnsiBadge(harness: P2pHarness, plain: string): string {
    switch (harness) {
      case 'pi': {
        const bracket = dye.hex('#4D9ABF');
        return (
          dye.colorize('[', { fg: bracket }) +
          dye.colorize('p', { fg: dye.hex('#F09082') }) +
          dye.colorize('i', { fg: dye.hex('#F1BE58') }) +
          dye.colorize(']', { fg: bracket })
        );
      }
      case 'claude':
        return dye.colorize(plain, { fg: dye.hex('#D97757') });
      case 'codex':
        return dye.colorize(plain, { fg: dye.hex('#10B981') });
      case 'gemini':
        return [...plain].map((char, i) => dye.colorize(char, { fg: GEMINI_BADGE_COLORS[i] })).join('');
    }
  }
}
