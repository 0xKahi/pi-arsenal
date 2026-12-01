import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { ConfigProvider } from '../../config/config-loader';
import { piVimKeyEventId } from '../../constants';
import { ArsenalConfigStore } from './config-store';
import type { ArsenalFeatureId } from './features';
import { openArsenalModal } from './modal/open-arsenal-modal';

const COMMAND_NAME = 'open-arsenal';
const PI_VIM_KEY_EVENT_ID = piVimKeyEventId('open_arsenal');

export function registerArsenal(pi: ExtensionAPI, { config }: { config: Pick<ConfigProvider, 'getMultiverse' | 'getP2pCouncil'> }): void {
  let latestCtx: ExtensionContext | undefined;

  const isActive = (id: ArsenalFeatureId): boolean => {
    switch (id) {
      case 'multiverse':
        return config.getMultiverse().enabled;
      case 'p2p_council':
        return config.getP2pCouncil().enabled;
      default:
        return false;
    }
  };

  const openArsenal = async (ctx: ExtensionContext): Promise<void> => {
    if (ctx.mode !== 'tui') {
      ctx.ui.notify(`/${COMMAND_NAME} requires the TUI.`, 'warning');
      return;
    }
    try {
      const result = await openArsenalModal(ctx, { store: new ArsenalConfigStore(ctx), isActive });
      if (result.action === 'open-feature') pi.events.emit(piVimKeyEventId(result.id), undefined);
    } catch (error) {
      ctx.ui.notify(`pi-arsenal: failed to open Arsenal: ${error instanceof Error ? error.message : String(error)}`, 'error');
    }
  };

  pi.on('session_start', (_event, ctx) => {
    latestCtx = ctx;
  });
  pi.registerCommand(COMMAND_NAME, {
    description: 'Browse pi-arsenal features and change their settings',
    handler: async (_args, ctx) => {
      latestCtx = ctx;
      await openArsenal(ctx);
    },
  });
  pi.events.on(PI_VIM_KEY_EVENT_ID, () => {
    if (latestCtx !== undefined) void openArsenal(latestCtx);
  });
}
