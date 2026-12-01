import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { ConfigLoader } from './src/config/config-loader.ts';
import { registerArsenal } from './src/extensions/arsenal/arsenal.extension.ts';
import { registerAskUser } from './src/extensions/ask-user/ask-user.extension.ts';
import { registerMultiverse } from './src/extensions/multiverse/multiverse.extension.ts';
import { registerP2pCouncil } from './src/extensions/p2p-council/p2p-council.extension.ts';
import { registerTmuxPopup } from './src/extensions/tmux-popup/tmux-popup.extension.ts';

export default function piArsenalExtension(pi: ExtensionAPI): void {
  const config = new ConfigLoader();

  // Pi invokes session_start handlers in registration order. Initialize config before the
  // feature handlers below so their activation checks read the current session's settings.
  pi.on('session_start', (_event, ctx) => {
    const result = config.initializeConfig(ctx);
    if (!result.success) {
      ctx.ui.notify(`pi-arsenal: ${result.error}`, 'error');
      return;
    }
    for (const warning of result.warnings) ctx.ui.notify(`pi-arsenal: ${warning}`, 'warning');
  });

  registerArsenal(pi, { config });
  registerTmuxPopup(pi, { config });
  registerP2pCouncil(pi, { config });
  registerAskUser(pi, { config });
  // Multiverse applies its child-session tool allowlist after feature activation.
  registerMultiverse(pi, { config });
}
