import type { ExtensionContext, Theme } from '@earendil-works/pi-coding-agent';
import { createModalVim } from '../../../libs/mini-vim';
import type { ModalComponentFactory, ModalLayout, ModalTab, ModalTabContext } from '../../../libs/modal';
import { BODY_INDENT, fitLine, ListTab, ModalDialog, presentModal, VimNavigationScheme } from '../../../libs/modal';
import { type P2pCouncilConfig, P2pCouncilConfigSchema } from '../../../schemas/p2p-council.config.schema.ts';
import { ArsenalConfigStore } from '../../arsenal/config-store';
import { ARSENAL_FEATURES } from '../../arsenal/features';
import { menuCursor } from '../../arsenal/menu-style';
import { FeatureSettingsView, type ReloadNotice } from '../../arsenal/settings/feature-settings-view';
import { resolveP2pIdentity } from '../identity.util.ts';
import type { P2pCouncilState, P2pRosterEntry } from '../p2p-council-state';
import { type CouncilRegistry, type CouncilRegistryEntry, listLiveCouncils } from '../registry.util';
import { CouncilDetailLayer } from './council-detail-layer';
import { CreateCouncilLayer } from './create-council-layer';
import { MemberDetailLayer } from './member-detail-layer.ts';
import { SetupTab } from './setup-tab.ts';

type CouncilListItem = { kind: 'council'; entry: CouncilRegistryEntry } | { kind: 'create' };

export type P2pCouncilModalResult = { action: 'close' };

const councilFeature = (() => {
  const feature = ARSENAL_FEATURES.find(candidate => candidate.id === 'p2p_council');
  if (!feature) throw new Error('Missing p2p_council arsenal feature');
  return feature;
})();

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
    loadLiveCouncils,
  }: {
    cwd: string;
    store: ArsenalConfigStore;
    onConfigError?: (message: string) => void;
    p2pCouncilConfig?: P2pCouncilConfig;
    loadLiveCouncils?: (options?: { onLiveEntries?: (entries: CouncilRegistryEntry[]) => void }) => Promise<readonly CouncilRegistryEntry[]>;
  },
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
    let closed = false;
    const closeModal = () => {
      if (closed) return;
      closed = true;
      done({ action: 'close' });
    };
    const defaultRole = () => resolveP2pIdentity(cwd).role ?? '';
    const toCouncilItem = (entry: CouncilRegistryEntry): CouncilListItem => ({ kind: 'council', entry });
    let connected = state.isConnected();
    let councils = liveCouncils;
    const orderedItems = () => {
      const rows = councils.map(toCouncilItem);
      if (connected) rows.push({ kind: 'create' });
      else rows.unshift({ kind: 'create' });
      return rows;
    };
    const items = orderedItems();
    let listNotice = loadLiveCouncils ? 'Checking for live councils...' : undefined;
    let filterQuery = '';
    let userNavigated = false;
    const itemKey = (item: CouncilListItem) => (item.kind === 'create' ? 'create' : `council:${item.entry.name}`);
    /** Swap in discovered councils, keeping the filter query and the user's selection. */
    const replaceCouncils = (entries: readonly CouncilRegistryEntry[]) => {
      const preserve = userNavigated;
      councils = entries;
      connected = state.isConnected();
      items.splice(0, items.length, ...orderedItems());
      listTab.applyFilter(filterQuery, preserve ? itemKey : undefined);
    };

    const listTab = new ListTab<CouncilListItem>(theme, {
      label: 'Councils',
      items,
      renderRow: (item, selected) => renderRow(item, selected, state, theme),
      filterText: item => (item.kind === 'create' ? 'create new' : item.entry.name),
      footer: ({ width }) => (listNotice ? [fitLine(theme.fg('muted', `${BODY_INDENT}${listNotice}`), width)] : []),
      onConfirm: item => {
        if (item.kind === 'create') {
          const context = tabContext;
          if (!context) return;
          context.pushLayer(
            new CreateCouncilLayer({
              theme,
              tui,
              vim,
              state,
              context,
              defaultRole,
              onCreated: () => {
                onConnectionChange?.(true);
                closeModal();
              },
            }),
          );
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
      applyFilter: query => {
        filterQuery = query;
        listTab.applyFilter(query);
      },
      handleNavigation: action => {
        if (action !== 'confirm') userNavigated = true;
        listTab.handleNavigation(action);
      },
      hints: () => listTab.hints(),
      attach: context => {
        tabContext = context;
      },
    };

    const dialog = new ModalDialog<P2pCouncilModalResult>(tui, theme, keybindings, {
      tabs: [tab, new SetupTab(theme, { config: p2pCouncilConfig, cwd }), settingsTab],
      notices: () => (notice.changed ? ['reload for changes to take effect'] : []),
      noticePlacement: 'bottom',
      bracketTabs: true,
      navigation: new VimNavigationScheme(),
      frame,
      height: 'auto',
      title: () => {
        const councilName = state.getCouncilName();
        return councilName ? `Current Council: ${councilName} (connected)` : 'Current Council: (none)';
      },
      cancelValue: { action: 'close' },
      onComplete: closeModal,
    });

    let listTimer: ReturnType<typeof setTimeout> | undefined;
    if (loadLiveCouncils) {
      // Let the dialog paint before discovery starts its synchronous registry scan.
      listTimer = setTimeout(async () => {
        if (closed) return;
        try {
          const entries = await loadLiveCouncils({
            onLiveEntries: live => {
              if (closed) return;
              replaceCouncils(live);
              tui.requestRender();
            },
          });
          if (closed) return;
          replaceCouncils(entries);
          listNotice = undefined;
        } catch {
          if (closed) return;
          listNotice = 'Could not list live councils.';
        }
        tui.requestRender();
      }, 0);
      listTimer.unref?.();
    }

    const unsubscribe = state.subscribe(() => {
      if (closed || connected === state.isConnected()) return;
      replaceCouncils(councils);
      tui.requestRender();
    });
    const disposeDialog = dialog.dispose.bind(dialog);
    return Object.assign(dialog, {
      dispose() {
        closed = true;
        clearTimeout(listTimer);
        unsubscribe();
        settingsTab.dispose();
        vim.disposeAll();
        // Disposes every retained layer (e.g. CouncilDetailLayer subscriptions) and
        // stops a pending submit from changing the layer stack after the host closes the dialog.
        disposeDialog();
      },
    });
  };
}

function renderRow(item: CouncilListItem, selected: boolean, state: P2pCouncilState, theme: Theme): string {
  const prefix = menuCursor(theme, selected);
  const label = item.kind === 'create' ? 'create new' : item.entry.name;
  const styledLabel = selected ? theme.fg('accent', label) : label;
  if (item.kind === 'create') return `${prefix}${styledLabel}`;
  const isCurrent = state.getCouncilName() === item.entry.name && state.isConnected();
  const marker = isCurrent ? theme.fg('success', ' (connected)') : '';
  return `${prefix}${styledLabel}${marker}`;
}

/** Widget confirmation has no underlying council list: dismissal returns to the editor. */
export function openWidgetConfirmation(ctx: ExtensionContext, state: P2pCouncilState, member: P2pRosterEntry): Promise<void> {
  return presentModal<void>(ctx.ui, 'inline', (tui, theme, keybindings, done, frame) => {
    const close = () => done(undefined);
    const layer = new MemberDetailLayer(theme, tui, member, { state, success: close, cancel: close });
    const dialog = new ModalDialog<void>(tui, theme, keybindings, {
      tabs: [Object.assign(layer, { label: 'Kick member' })],
      frame,
      navigation: new VimNavigationScheme(),
      cancelValue: undefined,
      onDismissRequest: () => !layer.handleEscape(),
      onComplete: close,
    });
    const dispose = dialog.dispose.bind(dialog);
    return Object.assign(dialog, {
      dispose() {
        layer.dispose();
        dispose();
      },
    });
  });
}

/** Present the modal immediately while live councils are being discovered. */
export function openP2pCouncilModal(
  ctx: ExtensionContext,
  state: P2pCouncilState,
  registry: CouncilRegistry,
  layout: ModalLayout,
  p2pCouncilConfig: P2pCouncilConfig,
  onConnectionChange?: (connected: boolean) => void,
): Promise<P2pCouncilModalResult> {
  return presentModal(
    ctx.ui,
    layout,
    buildCouncilModalFactory(
      state,
      [],
      {
        cwd: ctx.cwd,
        store: new ArsenalConfigStore(ctx),
        onConfigError: message => ctx.ui.notify(message, 'warning'),
        p2pCouncilConfig,
        loadLiveCouncils: options => listLiveCouncils(registry, options),
      },
      onConnectionChange,
    ),
  );
}
