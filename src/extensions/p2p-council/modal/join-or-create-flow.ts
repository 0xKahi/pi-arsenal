import type { Theme } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import type { ModalVim } from '../../../libs/mini-vim';
import type { ModalTabContext } from '../../../libs/modal';
import { MemberNameLayer } from './member-name-layer.ts';
import { MemberRoleLayer } from './member-role-layer.ts';
import type { SubmitResult } from './text-field-layer.ts';

interface JoinOrCreateFlowOptions {
  theme: Theme;
  tui: TUI;
  vim: ModalVim;
  context: ModalTabContext;
  heading: string;
  defaultName: string;
  defaultRole: () => string;
  connect: (identity: { memberName: string; memberRole: string }) => Promise<SubmitResult>;
  onAccepted: () => void;
}

/** Keep the name step mounted so backing out of the role step preserves the entered name. */
export function runJoinOrCreateFlow({
  theme,
  tui,
  vim,
  context,
  heading,
  defaultName,
  defaultRole,
  connect,
  onAccepted,
}: JoinOrCreateFlowOptions): void {
  context.pushLayer(
    new MemberNameLayer({
      theme,
      tui,
      vim,
      heading,
      defaultName,
      onAccepted: memberName => {
        context.pushLayer(
          new MemberRoleLayer({
            theme,
            tui,
            vim,
            defaultRole: defaultRole(),
            onSubmit: memberRole => connect({ memberName, memberRole }),
            onCancel: () => context.popLayer(),
            onAccepted: () => {
              context.popLayer();
              context.popLayer();
              onAccepted();
            },
          }),
        );
      },
    }),
  );
}
