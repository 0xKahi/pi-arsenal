import { dye } from '@0xkahi/cli-dye';
import type { Theme } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import { normalizeTerminalRows, PreviewLayer, wrapDescriptionLines } from '../../../libs/modal/index.ts';
import { HarnessCatalog } from '../harness-catalog.util.ts';
import type { P2pRosterEntry } from '../p2p-council-state.ts';

export class MemberDetailLayer extends PreviewLayer {
  public constructor(
    theme: Theme,
    private readonly tui: TUI,
    { identity, connectionType }: Pick<P2pRosterEntry, 'identity' | 'connectionType'>,
  ) {
    super(theme, {
      title: theme.fg('mdHeading', dye.strip(identity.name).replace(/\s+/g, ' ')),
      body: width => {
        const role = dye.strip(identity.role ?? '').trim();
        const lineage = identity.lineage?.length ? identity.lineage.join(' → ') : 'manual';
        return [
          ...wrapDescriptionLines(theme, 'Role:', 'muted', width),
          ...(role
            ? role.split(/\r\n?|\n/).flatMap(line => wrapDescriptionLines(theme, line.replaceAll('\t', ' '), 'text', width))
            : wrapDescriptionLines(theme, 'no role defined', 'dim', width)),
          '',
          ...wrapDescriptionLines(theme, `Added by: ${detailText(lineage)}`, 'text', width),
          ...wrapDescriptionLines(theme, `Harness: ${HarnessCatalog.harnessOf(identity)}`, 'syntaxKeyword', width),
          ...wrapDescriptionLines(theme, `Variant: ${detailText(identity.variant ?? 'default')}`, 'text', width),
          ...wrapDescriptionLines(theme, `Model: ${detailText(identity.model ?? '—')}`, 'syntaxString', width),
          ...wrapDescriptionLines(theme, `Type: ${connectionType}`, connectionType === 'host' ? 'warning' : 'muted', width),
          ...wrapDescriptionLines(theme, `Cwd: ${detailText(identity.cwd ?? '—')}`, 'mdLinkUrl', width),
        ];
      },
    });
  }

  public override render(width: number, height: number | undefined): string[] {
    // The council dialog uses auto height; reserve room for its frame, tabs, title and footer.
    const available = height ?? Math.max(1, normalizeTerminalRows(this.tui.terminal.rows) - 8);
    if (available <= 0) return [];
    // In very tight viewports, prioritize the scrolling body over the title and separator.
    return available < 3 ? super.render(width, available + 2).slice(2) : super.render(width, available);
  }
}

function detailText(text: string): string {
  return dye.strip(text).replace(/\s+/g, ' ');
}
