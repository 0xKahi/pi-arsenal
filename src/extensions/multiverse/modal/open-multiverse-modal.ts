import type { ExtensionContext, Theme } from '@earendil-works/pi-coding-agent';
import type { ModalComponentFactory, ModalTab } from '../../../libs/modal';
import { ListTab, ModalDialog, presentModal, SectionedModal, VimNavigationScheme } from '../../../libs/modal';
import { ArsenalConfigStore } from '../../arsenal/config-store';
import { ARSENAL_FEATURES } from '../../arsenal/features';
import { FeatureSettingsView, type ReloadNotice } from '../../arsenal/settings/feature-settings-view';
import type { SessionRole } from '../agents/session-role-state.ts';
import type { PresetSelection } from '../agents/subagent-model-resolver.ts';
import type { ChildSessionSnapshot } from '../child-sessions/child-session-projection.ts';
import { PromptCache } from '../debug/prompt-cache.ts';
import { PARENT_AGENTS, type ParentAgent } from '../orchestrator/parent-agent.ts';
import { ChildSessionsTab } from './child-sessions-tab.ts';
import { type MultiverseAgentPresetTabState, PresetsTab } from './multiverse-agent-preset-tab.ts';
import { SystemPromptTab } from './system-prompt-tab.ts';

export type MultiverseModalResult =
  | { action: 'close' }
  | { action: 'select'; agent: ParentAgent }
  | { action: 'select-preset'; selection: PresetSelection };

export interface MultiverseModalState {
  activeAgent: ParentAgent;
  role: SessionRole;
  megamindAvailable: boolean;
  /** A loader defers snapshot reads until the Child sessions tab is first activated. */
  childSessions: ChildSessionSnapshot[] | (() => ChildSessionSnapshot[]);
  presets?: MultiverseAgentPresetTabState;
  debug?: {
    agents: string[];
    cache?: PromptCache;
    resolvePrompt: (agent: string) => Promise<string>;
  };
}

const [multiverseFeature] = ARSENAL_FEATURES;

export function buildMultiverseModalFactory(state: MultiverseModalState, store: ArsenalConfigStore): ModalComponentFactory<MultiverseModalResult> {
  return (tui, theme, keybindings, done, frame) => {
    const disabled = (agent: ParentAgent) => state.role.kind !== 'parent' || (agent === 'megamind' && !state.megamindAvailable);
    const switchTab = new ListTab<ParentAgent>(theme, {
      label: 'Switch Agents',
      items: PARENT_AGENTS,
      initialIndex: Math.max(0, PARENT_AGENTS.indexOf(state.activeAgent)),
      renderRow: (agent, selected) => renderAgentRow(agent, selected, state.activeAgent, disabled(agent), theme),
      onConfirm: agent => {
        if (!disabled(agent)) done({ action: 'select', agent });
      },
      hints: () => [['Enter', 'Switch']],
    });

    const childSessionsTab = new ChildSessionsTab(theme, state.childSessions, undefined, () => tui.requestRender());

    const tabs: ModalTab[] =
      state.presets === undefined
        ? [switchTab, childSessionsTab]
        : [
            switchTab,
            new PresetsTab(theme, state.presets, state.role.kind !== 'parent', selection => done({ action: 'select-preset', selection })),
            childSessionsTab,
          ];

    const notice: ReloadNotice = { changed: false };
    const settingsTab = new FeatureSettingsView(theme, {
      feature: multiverseFeature,
      store,
      notice,
      embedded: true,
      requestRender: () => tui.requestRender(),
    });
    tabs.push(settingsTab);

    const multiverseDialog = new ModalDialog<MultiverseModalResult>(tui, theme, keybindings, {
      tabs,
      bracketTabs: true,
      notices: () => (notice.changed ? ['reload for changes to take effect'] : []),
      noticePlacement: 'bottom',
      navigation: new VimNavigationScheme(),
      frame: 'none',
      height: state.presets === undefined ? 'auto' : 'fit',
      cancelValue: { action: 'close' },
      onComplete: done,
    });
    const debugDialog = new ModalDialog<MultiverseModalResult>(tui, theme, keybindings, {
      tabs: [
        new SystemPromptTab(theme, {
          agents: state.debug?.agents ?? [],
          cache: state.debug?.cache ?? new PromptCache(),
          resolvePrompt: state.debug?.resolvePrompt ?? (async () => ''),
          requestRender: () => tui.requestRender(),
        }),
      ],
      frame: 'none',
      bracketTabs: true,
      navigation: new VimNavigationScheme(),
      height: state.presets === undefined ? 'auto' : 'fit',
      cancelValue: { action: 'close' },
      onComplete: done,
    });
    return new SectionedModal(tui, theme, {
      frame: frame === 'bordered' ? 'bordered' : 'inline',
      sections: [
        { label: 'Multiverse', dialog: multiverseDialog },
        { label: 'Debug', dialog: debugDialog },
      ],
    });
  };
}

function renderAgentRow(agent: ParentAgent, selected: boolean, active: ParentAgent, disabled: boolean, theme: Theme): string {
  const prefix = selected ? theme.fg('accent', '> ') : '  ';
  const label = agent === 'default' ? 'Default' : 'Megamind';
  const styledLabel = disabled ? theme.fg('dim', label) : selected ? theme.fg('accent', label) : label;
  const activeMarker = agent === active ? theme.fg('success', ' (active)') : '';
  const disabledMarker = disabled ? theme.fg('dim', ' (disabled)') : '';
  return `${prefix}${styledLabel}${activeMarker}${disabledMarker}`;
}

export function openMultiverseModal(
  ctx: ExtensionContext,
  state: MultiverseModalState,
  { agentDir }: { agentDir?: string } = {},
): Promise<MultiverseModalResult> {
  return presentModal(ctx.ui, 'inline', buildMultiverseModalFactory(state, new ArsenalConfigStore(ctx, { agentDir })));
}
