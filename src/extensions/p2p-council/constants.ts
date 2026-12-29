import { piVimKeyEventId } from '../../constants';

export const COMMAND_NAME = 'p2p-council';
export const COUNCIL_MCP_SERVER_NAME = 'p2p-council';
export const P2P_CHAT_TOOL_NAME = 'p2p_chat';
export const P2P_LS_TOOL_NAME = 'p2p_ls';
export const P2P_COUNCIL_NAMESPACE = {
  name: 'p2p_council',
  description: 'Create a council, list peers, and manage members in rex or tmux.',
  instructions: 'Create only when disconnected. List peers before adding or kicking members; check allowed variants and canKick.',
};
export const P2P_COUNCIL_CREATE_TOOL_NAME = 'p2p_council__create';
export const P2P_COUNCIL_LS_TOOL_NAME = 'p2p_council__ls';
export const P2P_COUNCIL_ADD_TOOL_NAME = 'p2p_council__add';
export const P2P_COUNCIL_KICK_TOOL_NAME = 'p2p_council__kick';
export const AGY_SETTINGS_SUFFIX = '.agy-settings';
export const PI_VIM_KEY_EVENT_ID = piVimKeyEventId('p2p_council');

export const STATUS_WIDGET_KEY = 'p2p-council-status';
export const MEMBER_NAME_MAX_LENGTH = 64;
// A host-assigned dedupe suffix can extend a name beyond the local input limit.
export const WIRE_MEMBER_NAME_MAX_LENGTH = 128;
export const COUNCIL_NAME_MAX_LENGTH = 256;

/** No agent activity from a remote prompt target within this window → p2p_chat times out. */
export const PROMPT_INACTIVITY_MS = 90_000;
/** Absolute ceiling regardless of activity, backstop against a stuck keepalive contract. */
export const PROMPT_HARD_CEILING_MS = 1_800_000;
export const KEEPALIVE_INTERVAL_MS = 30_000;
/** Idle-gated inbox flush delay after a chat message arrives. */
export const FLUSH_DELAY_MS = 200;
/** Fallback check for queued messages when the runtime has not emitted an idle wake. */
export const IDLE_RETRY_MS = 2_000;
export const BATCH_MAX_ITEMS = 20;
export const BATCH_MAX_CHARS = 16_000;
export const COLLAPSED_PREVIEW_LINES = 5;
/** Jitter window before a client attempts promotion after host death. */
export const PROMOTION_BASE_DELAY_MS = 500;
export const PROMOTION_JITTER_MS = 1500;
export const REGISTRY_PROMOTION_GRACE_MS = PROMOTION_BASE_DELAY_MS + PROMOTION_JITTER_MS + 250;
export const PROBE_TIMEOUT_MS = 1500;
export const RECONNECT_RETRY_MS = 2000;
export const PEEK_TIMEOUT_MS = 3000;
/** Maximum time an open client transport may wait for an authoritative welcome. */
export const WELCOME_TIMEOUT_MS = 3000;
/** Maximum time a process-scoped connection may remain without a runtime binding. */
export const RUNTIME_HANDOFF_TIMEOUT_MS = 5000;
export const DEFAULT_PI_JOIN_TIMEOUT_MS = 15_000;
export const MANAGE_RPC_BASE_TIMEOUT_MS = 30_000;
export const DEFAULT_EXTERNAL_READY_TIMEOUT_MS = 15_000;
export const EXTERNAL_LIVENESS_INTERVAL_MS = 30_000;

export const MUX_COMMAND_TIMEOUT_MS = 15_000;
export const MUX_INLINE_MAX_CHARS = 1500;
export const MCP_MAX_BODY_BYTES = 1024 * 1024;
export const WEBSOCKET_MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;
export const KICKED_CLOSE_CODE = 4000;
