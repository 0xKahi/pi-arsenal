import { randomBytes } from 'node:crypto';
import type { Theme } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import type { ModalVim } from '../../../libs/mini-vim';
import type { ModalTabContext } from '../../../libs/modal';
import { CouncilValidation } from '../council-validation.util.ts';
import type { P2pCouncilState } from '../p2p-council-state';
import { runJoinOrCreateFlow } from './join-or-create-flow.ts';
import { TextFieldLayer } from './text-field-layer.ts';

const GENERATED_NAME_ATTEMPTS = 5;

interface CreateCouncilLayerOptions {
  theme: Theme;
  tui: TUI;
  vim: ModalVim;
  state: P2pCouncilState;
  context: ModalTabContext;
  defaultRole: () => string;
  onCreated: () => void;
}

/** Check the council name before asking who will host it; keep it mounted for Back. */
export class CreateCouncilLayer extends TextFieldLayer {
  public constructor({ theme, tui, vim, state, context, defaultRole, onCreated }: CreateCouncilLayerOptions) {
    super({
      theme,
      tui,
      vim,
      heading: 'Register Council Name',
      hint: 'Leave blank for an automatic name',
      confirmLabel: 'Next',
      busyLabel: 'Checking',
      busyMessage: 'Checking council name...',
      normalize: value => value.trim(),
      validate: name => (name ? CouncilValidation.validateCouncilName(name) : undefined),
      onSubmit: async name => {
        if (!name) {
          for (let attempt = 0; attempt < GENERATED_NAME_ATTEMPTS; attempt++) {
            const candidate = randomBytes(3).toString('hex');
            if (!(await state.findLiveCouncilConflict(candidate))) return { success: true, value: candidate };
          }
          return { success: false, error: 'Could not generate a free council name. Try again or enter one.' };
        }
        const conflict = await state.findLiveCouncilConflict(name);
        return conflict ? { success: false, error: conflict } : { success: true };
      },
      onAccepted: name => {
        runJoinOrCreateFlow({
          theme,
          tui,
          vim,
          context,
          heading: `Create "${name}" as`,
          defaultName: state.getDefaultName(),
          defaultRole,
          connect: identity => state.createCouncil(name, identity),
          onAccepted: () => {
            context.popLayer();
            onCreated();
          },
        });
      },
    });
  }
}
