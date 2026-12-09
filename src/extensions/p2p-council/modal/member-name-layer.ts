import { CouncilValidation } from '../council-validation.util.ts';
import { TextFieldLayer, type TextFieldLayerOptions } from './text-field-layer.ts';

type MemberNameLayerOptions = Pick<TextFieldLayerOptions, 'theme' | 'tui' | 'vim' | 'heading' | 'onSubmit' | 'onAccepted'> & {
  defaultName: string;
};

/**
 * Collects the name for a join or create flow. The prefill is always the session's
 * default name, not a name previously assigned by a council. Collisions are handled
 * by the host after registration.
 */
export class MemberNameLayer extends TextFieldLayer {
  public constructor({ defaultName, ...options }: MemberNameLayerOptions) {
    super({
      ...options,
      initialText: defaultName,
      confirmLabel: 'Confirm',
      busyLabel: 'Connecting',
      busyMessage: 'Connecting...',
      validate: CouncilValidation.validateMemberName,
    });
  }
}
