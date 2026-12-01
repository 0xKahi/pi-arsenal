export const ARSENAL_FEATURES = [
  { id: 'multiverse', label: 'Multiverse', hasOwnModal: true },
  { id: 'p2p_council', label: 'P2P Council', hasOwnModal: true },
  { id: 'ask_user', label: 'Ask User', hasOwnModal: false },
  { id: 'tmux_popup', label: 'Tmux Popup', hasOwnModal: false },
] as const;

export type ArsenalFeature = (typeof ARSENAL_FEATURES)[number];
export type ArsenalFeatureId = ArsenalFeature['id'];
