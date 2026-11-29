import { describe, expect, it } from 'bun:test';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { ConfigLoader } from '../../../src/config/config-loader';
import { registerAskUser } from '../../../src/extensions/ask-user/ask-user.extension';
import type { createAskUserTool } from '../../../src/extensions/ask-user/ask-user.tool';
import { ASK_USER_TOOL_NAME } from '../../../src/extensions/ask-user/types';

function setup(config: Pick<ConfigLoader, 'getAskUser'> = new ConfigLoader()) {
  const tools: ReturnType<typeof createAskUserTool>[] = [];
  const sessionStartHandlers: (() => void)[] = [];
  let active = ['read'];
  const pi = {
    registerTool: (tool: (typeof tools)[number]) => {
      tools.push(tool);
      active.push(tool.name);
    },
    on: (event: string, handler: () => void) => {
      if (event === 'session_start') sessionStartHandlers.push(handler);
    },
    getActiveTools: () => active,
    setActiveTools: (tools: string[]) => {
      active = tools;
    },
  } as unknown as ExtensionAPI;

  registerAskUser(pi, { config });
  return {
    tools,
    getActiveTools: () => active,
    start: () => {
      for (const handler of sessionStartHandlers) handler();
    },
  };
}

describe('registerAskUser', () => {
  it('removes ask_user from the active tools by default', () => {
    const runtime = setup();
    runtime.start();
    expect(runtime.getActiveTools()).toEqual(['read']);
  });

  it('keeps ask_user active when enabled', () => {
    const runtime = setup({ getAskUser: () => ({ enabled: true }) });
    runtime.start();
    expect(runtime.getActiveTools()).toEqual(['read', ASK_USER_TOOL_NAME]);
  });

  it('reconciles active tools when config changes between sessions', () => {
    let enabled = false;
    const runtime = setup({ getAskUser: () => ({ enabled }) });
    runtime.start();
    expect(runtime.getActiveTools()).toEqual(['read']);

    enabled = true;
    runtime.start();
    expect(runtime.getActiveTools()).toEqual(['read', ASK_USER_TOOL_NAME]);

    enabled = false;
    runtime.start();
    expect(runtime.getActiveTools()).toEqual(['read']);
  });

  it('registers the tool and renderers before session start even when disabled', () => {
    const runtime = setup();
    expect(runtime.tools).toHaveLength(1);
    expect(runtime.tools[0]).toMatchObject({
      name: ASK_USER_TOOL_NAME,
      renderCall: expect.any(Function),
      renderResult: expect.any(Function),
    });
  });
});
