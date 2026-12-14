import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { ListTab, type ModalComponentFactory, presentModal, VimNavigationScheme } from '../../../libs/modal';
import type { ArsenalConfigStore } from '../config-store';
import { ARSENAL_FEATURES, type ArsenalFeature, type ArsenalFeatureId } from '../features';
import { renderMenuErrors, renderMenuHint, renderMenuRow, renderMenuTitle } from '../menu-style';
import { FeatureSettingsView, type ReloadNotice, renderReloadFooter } from '../settings/feature-settings-view';

export type ArsenalModalResult = { action: 'close' } | { action: 'open-feature'; id: Extract<ArsenalFeature, { hasOwnModal: true }>['id'] };

export interface ArsenalModalOptions {
  store: ArsenalConfigStore;
  isActive: (id: ArsenalFeatureId) => boolean;
}

const NAME_WIDTH = Math.max(...ARSENAL_FEATURES.map(({ label }) => label.length)) + 2;

export function buildArsenalModalFactory({ store, isActive }: ArsenalModalOptions): ModalComponentFactory<ArsenalModalResult> {
  // The shared ModalDialog always renders a tab strip and its own footer. Arsenal
  // has one list and one optional settings layer, so only its chrome is custom.
  return (tui, theme, _keybindings, done) => {
    let snapshot = store.read();
    const notice: ReloadNotice = { changed: false };
    const navigation = new VimNavigationScheme();
    let settings: FeatureSettingsView | undefined;
    const list = new ListTab<ArsenalFeature>(theme, {
      label: 'Features',
      items: ARSENAL_FEATURES,
      renderRow: (feature, selected) => {
        const prefix = `${ARSENAL_FEATURES.indexOf(feature) + 1}.`;
        const { enabled, global, project } = snapshot.features[feature.id];
        const scope = `${global === undefined ? 'default' : 'global'}${project === undefined ? '' : ', project override'}`;
        const status = `${enabled ? 'enabled' : 'disabled'} · ${scope}`;
        return renderMenuRow(theme, feature.label, status, selected, NAME_WIDTH, prefix);
      },
      onConfirm: feature => {
        if (feature.hasOwnModal && isActive(feature.id)) {
          done({ action: 'open-feature', id: feature.id });
          return;
        }
        navigation.reset();
        settings = new FeatureSettingsView(theme, {
          feature,
          store,
          notice,
          requestRender: () => tui.requestRender(),
          onDispose: () => {
            snapshot = store.read();
          },
        });
      },
      footer: ({ width }) => ['', ...renderReloadFooter(theme, notice, width), renderMenuHint(theme, 'manage', 'close', width)],
    });

    return {
      render(width) {
        const rule = theme.fg('accent', '─'.repeat(width));
        const body = settings?.render(width, undefined) ?? [
          renderMenuTitle(theme, 'Arsenal', width),
          ...renderMenuErrors(theme, snapshot.errors, width),
          '',
          ...list.render(width, undefined),
        ];
        return [rule, ...body, rule];
      },
      handleInput(data) {
        const shortcut = settings === undefined ? /^[1-9]$/.test(data) && ARSENAL_FEATURES[Number(data) - 1] : undefined;
        if (shortcut) {
          navigation.reset();
          list.handleNavigation('first');
          for (let i = 1; i < Number(data); i++) list.handleNavigation('step-forward');
          list.handleNavigation('confirm');
          tui.requestRender();
          return;
        }
        const { action } = navigation.consume(data);
        if (action === 'dismiss') {
          if (!settings) {
            done({ action: 'close' });
            return;
          }
          settings.dispose();
          settings = undefined;
          navigation.reset();
        } else if (action !== undefined) {
          (settings ?? list).handleNavigation(action);
        }
        tui.requestRender();
      },
      invalidate() {},
    };
  };
}

export function openArsenalModal(ctx: Pick<ExtensionContext, 'ui'>, options: ArsenalModalOptions): Promise<ArsenalModalResult> {
  return presentModal(ctx.ui, 'inline', buildArsenalModalFactory(options));
}
