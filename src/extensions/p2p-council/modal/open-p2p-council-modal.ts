import type { ExtensionContext, Theme } from '@earendil-works/pi-coding-agent';
import { ConfigLoader } from '../../../config/config-loader.ts';
import { createModalVim } from '../../../libs/mini-vim';
import type { ModalComponentFactory, ModalLayout, ModalTab, ModalTabContext } from '../../../libs/modal';
import { ListTab, ModalDialog, presentModal, VimNavigationScheme } from '../../../libs/modal';
import { type P2pCouncilConfig, P2pCouncilConfigSchema } from '../../../schemas/p2p-council.config.schema.ts';
import { ArsenalConfigStore } from '../../arsenal/config-store';
import { ARSENAL_FEATURES } from '../../arsenal/features';
import { FeatureSettingsView, type ReloadNotice } from '../../arsenal/settings/feature-settings-view';
import { resolveP2pIdentity } from '../identity.util.ts';
import type { P2pCouncilState } from '../p2p-council-state';
import { type CouncilRegistry, type CouncilRegistryEntry, listLiveCouncils } from '../registry.util';
import { CouncilDetailLayer } from './council-detail-layer';
import { CreateCouncilLayer } from './create-council-layer';
import { MemberRoleLayer } from './member-role-layer.ts';
import { SetupTab } from './setup-tab.ts';

export type CouncilListItem = { kind: 'council'; entry: CouncilRegistryEntry } | { kind: 'create' };

export type P2pCouncilModalResult = { action: 'close' };

const [, councilFeature] = ARSENAL_FEATURES;

/**
 * Build the dialog factory for the council list, setup, and settings.
 * Council details and council creation are pushed layers, so the configured modal
 * presentation remains mounted for the full interaction.
 */
export function buildCouncilModalFactory(
  state: P2pCouncilState,
  liveCouncils: readonly CouncilRegistryEntry[],
  {
    cwd,
    store,
    onConfigError,
    p2pCouncilConfig = P2pCouncilConfigSchema.parse({}),
  }: { cwd: string; store: ArsenalConfigStore; onConfigError?: (message: string) => void; p2pCouncilConfig?: P2pCouncilConfig },
  onConnectionChange?: (connected: boolean) => void,
): ModalComponentFactory<P2pCouncilModalResult> {
  return (tui, theme, keybindings, done, frame) => {
    const vim = createModalVim({ tui, theme, cwd, onConfigError });
    const notice: ReloadNotice = { changed: false };
    const settingsTab = new FeatureSettingsView(theme, {
      feature: councilFeature,
      store,
      notice,
      embedded: true,
      requestRender: () => tui.requestRender(),
    });
    let tabContext: ModalTabContext | undefined;
    const closeModal = () => done({ action: 'close' });
    const defaultRole = () => resolveP2pIdentity(cwd).role ?? '';
    const items: CouncilListItem[] = [...liveCouncils.map(entry => ({ kind: 'council' as const, entry })), { kind: 'create' as const }];

    const listTab = new ListTab<CouncilListItem>(theme, {
      label: 'Councils',
      items,
      renderRow: (item, selected) => renderRow(item, selected, state, theme),
      emptyMessage: 'No councils registered yet - select "create new"',
      onConfirm: item => {
        if (item.kind === 'create') {
          const context = tabContext;
          if (!context) return;
          // CreateCouncilLayer delegates the name submission to its state. Stage the
          // role here without modifying the real state or completing the name layer.
          const stageRole: P2pCouncilState['createCouncil'] = async (councilName, name) => {
            const memberName = typeof name === 'string' ? name : name?.memberName;
            context.pushLayer(
              new MemberRoleLayer({
                theme,
                tui,
                vim,
                defaultRole: defaultRole(),
                onSubmit: memberRole => state.createCouncil(councilName, { memberName, memberRole }),
                onCancel: context.popLayer,
                onAccepted: () => {
                  context.popLayer();
                  context.popLayer();
                  onConnectionChange?.(true);
                  closeModal();
                },
              }),
            );
            // Release MemberNameLayer's busy state but leave it mounted for Back.
            return { success: false, error: '' };
          };
          const createState = new Proxy(state, {
            get(target, key) {
              if (key === 'createCouncil') return stageRole;
              const value = Reflect.get(target, key);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
          context.pushLayer(new CreateCouncilLayer(theme, tui, vim, createState, closeModal, undefined, context));
          return;
        }
        tabContext?.pushLayer(
          new CouncilDetailLayer(
            theme,
            tui,
            vim,
            item.entry,
            state,
            () => tui.requestRender(),
            connected => {
              onConnectionChange?.(connected);
              closeModal();
            },
            tabContext,
            defaultRole,
          ),
        );
      },
      hints: () => [['Enter', 'Open']],
    });

    const tab: ModalTab = {
      get label() {
        return listTab.label;
      },
      render: (width, height) => listTab.render(width, height),
      handleInput: data => listTab.handleInput(data),
      handleNavigation: action => listTab.handleNavigation(action),
      hints: () => listTab.hints(),
      attach: context => {
        tabContext = context;
      },
    };

    const dialog = new ModalDialog<P2pCouncilModalResult>(tui, theme, keybindings, {
      tabs: [tab, new SetupTab(theme, { config: p2pCouncilConfig, cwd }), settingsTab],
      notices: () => (notice.changed ? ['reload for changes to take effect'] : []),
      noticePlacement: 'bottom',
      navigation: new VimNavigationScheme(),
      frame,
      height: 'auto',
      title: () => {
        const councilName = state.getCouncilName();
        return councilName ? `Current Council: ${councilName} (connected)` : 'Current Council: (none)';
      },
      cancelValue: { action: 'close' },
      onComplete: done,
    });
    return Object.assign(dialog, {
      dispose() {
        settingsTab.dispose();
        vim.disposeAll();
        // A pending submit can still change the layer stack after the host closes the dialog.
        dialog.focused = false;
      },
    });
  };
}

function renderRow(item: CouncilListItem, selected: boolean, state: P2pCouncilState, theme: Theme): string {
  const prefix = selected ? theme.fg('accent', '> ') : '  ';
  const label = item.kind === 'create' ? 'create new' : item.entry.name;
  const styledLabel = selected ? theme.fg('accent', label) : label;
  if (item.kind === 'create') return `${prefix}${styledLabel}`;
  const isCurrent = state.getCouncilName() === item.entry.name && state.isConnected();
  const marker = isCurrent ? theme.fg('success', ' (connected)') : '';
  return `${prefix}${styledLabel}${marker}`;
}

/** Host-facing entry point: lists live councils, then presents the modal. */
export async function openP2pCouncilModal(
  ctx: ExtensionContext,
  state: P2pCouncilState,
  registry: CouncilRegistry,
  layout: ModalLayout,
  onConnectionChange?: (connected: boolean) => void,
  p2pCouncilConfig?: P2pCouncilConfig,
): Promise<P2pCouncilModalResult> {
  const liveCouncils = await listLiveCouncils(registry);
  if (p2pCouncilConfig === undefined) {
    const loaded = ConfigLoader.load(ctx);
    if (loaded.success) p2pCouncilConfig = loaded.config.p2p_council;
  }
  return presentModal(
    ctx.ui,
    layout,
    buildCouncilModalFactory(
      state,
      liveCouncils,
      { cwd: ctx.cwd, store: new ArsenalConfigStore(ctx), onConfigError: message => ctx.ui.notify(message, 'warning'), p2pCouncilConfig },
      onConnectionChange,
    ),
  );
}
