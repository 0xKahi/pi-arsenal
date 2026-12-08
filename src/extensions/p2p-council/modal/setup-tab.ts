import type { Theme } from '@earendil-works/pi-coding-agent';
import { BODY_INDENT, fitLine, type Hint, type ModalTab, type NavigationAction } from '../../../libs/modal/index.ts';
import type { P2pCouncilConfig } from '../../../schemas/p2p-council.config.schema.ts';
import { renderMenuTitle } from '../../arsenal/menu-style.ts';
import {
  type ClaudeDefaultModel,
  type GeminiDefaultModel,
  type PiDefaultModel,
  resolveClaudeDefaultModel,
  resolveGeminiDefaultModel,
  resolvePiDefaultModel,
} from '../harness-defaults.util.ts';
import { type DetectedMux, detectTerminalMux } from '../terminal-mux.ts';

export class SetupTab implements ModalTab {
  public readonly label = 'Setup';
  private readonly detectedMux: DetectedMux | undefined;
  private readonly defaults: { pi?: PiDefaultModel; claude?: ClaudeDefaultModel; gemini?: GeminiDefaultModel };

  public constructor(
    private readonly theme: Theme,
    private readonly options: {
      config: P2pCouncilConfig;
      detectedMux?: DetectedMux;
      cwd?: string;
      defaults?: { pi?: PiDefaultModel; claude?: ClaudeDefaultModel; gemini?: GeminiDefaultModel };
    },
  ) {
    this.detectedMux = 'detectedMux' in options ? options.detectedMux : detectTerminalMux();
    this.defaults = options.defaults ?? {
      pi: resolvePiDefaultModel({ cwd: options.cwd }),
      claude: resolveClaudeDefaultModel({ cwd: options.cwd }),
      gemini: resolveGeminiDefaultModel(),
    };
  }

  public render(width: number, height?: number): string[] {
    const { config } = this.options;
    const { detectedMux } = this;
    const { pi = {}, claude = {}, gemini = {} } = this.defaults;
    const piReasoning = pi.reasoning ? ` (reasoning: ${pi.reasoning})` : '';
    const piModel = pi.modelId ? `: ${pi.provider ? `${pi.provider}/` : ''}${pi.modelId}` : '';
    const theme = this.theme;
    const line = (text: string) => fitLine(`${BODY_INDENT}${text.replace(/[\r\n]+/g, ' ')}`, width);
    const title = (text: string) => renderMenuTitle(theme, text, width);
    const externalVariantLine = (name: string, { model, effort }: { model?: string; effort?: string }) =>
      line([name, ...(model ? [`model: ${model}`] : []), ...(effort ? [`effort: ${effort}`] : [])].join(' · '));
    const lines = [
      title('Agent-managed council setup'),
      line(
        detectedMux
          ? theme.fg('success', `p2p_council: enabled (${detectedMux.mux})`)
          : theme.fg('warning', 'p2p_council: disabled (requires tmux or rex terminal)'),
      ),
      line(`Allowed harnesses: ${['pi', ...config.externalHarnesses].join(', ')}`),
      '',
      title('Pi variants'),
      line(`default${piModel}${piReasoning}`),
      ...Object.entries(config.variants.pi).map(([name, { provider, modelId, reasoning }]) =>
        line(`${name}: ${provider}/${modelId}${reasoning === undefined ? '' : ` (reasoning: ${reasoning})`}`),
      ),
      '',
      title('Claude variants'),
      externalVariantLine('default', claude),
      ...Object.entries(config.variants.claude).map(([name, variant]) => externalVariantLine(name, variant)),
      '',
      title('Gemini variants'),
      externalVariantLine('default', gemini),
      ...Object.entries(config.variants.gemini).map(([name, variant]) => externalVariantLine(name, variant)),
    ];
    return height === undefined ? lines : lines.slice(0, Math.max(0, height));
  }

  public handleInput(_data: string): void {}

  public handleNavigation(_action: NavigationAction): void {}

  public hints(): Hint[] {
    return [];
  }
}
