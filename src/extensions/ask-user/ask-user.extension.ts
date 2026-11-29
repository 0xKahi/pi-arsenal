import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { ConfigLoader } from '../../config/config-loader';
import { PiToolManager } from '../../utils/pi-tool-manager.util';
import { createAskUserTool } from './ask-user.tool';
import { ASK_USER_TOOL_NAME } from './types';

export function registerAskUser(pi: ExtensionAPI, { config }: { config: Pick<ConfigLoader, 'getAskUser'> }): void {
  const isEnabled = () => config.getAskUser().enabled;

  // Register unconditionally so restored history can use the tool's renderers.
  pi.registerTool(createAskUserTool({ isEnabled }));

  pi.on('session_start', () => {
    if (isEnabled()) PiToolManager.addActive(pi, [ASK_USER_TOOL_NAME]);
    else PiToolManager.removeActive(pi, [ASK_USER_TOOL_NAME]);
  });
}
