import type { Theme } from '@earendil-works/pi-coding-agent';
import { BODY_INDENT, fitLine, type Hint, type ModalTab, type NavigationAction } from '../../../libs/modal/index.ts';
import type { HarnessDefaultModel, P2pCouncilConfig } from '../../../schemas/p2p-council.config.schema.ts';
import { renderMenuTitle } from '../../arsenal/menu-style.ts';
import { HarnessCatalog } from '../harness-catalog.util.ts';
import {
  type PiDefaultModel,
  resolveClaudeDefaultModel,
  resolveCodexDefaultModel,
  resolveGeminiDefaultModel,
  resolvePiDefaultModel,
} from '../harness-defaults.util.ts';
import { type DetectedMux, detectTerminalMux } from '../terminal-mux.ts';

type SetupDefaults = { pi?: PiDefaultModel; claude?: HarnessDefaultModel; gemini?: HarnessDefaultModel; codex?: HarnessDefaultModel };

export class SetupTab implements ModalTab {
  public readonly label = 'Setup';
  private readonly detectedMux: DetectedMux | undefined;
  private defaults: SetupDefaults | undefined;

  public constructor(
    private readonly theme: Theme,
    private readonly options: {
      config: P2pCouncilConfig;
      detectedMux?: DetectedMux;
      cwd?: string;
      defaults?: SetupDefaults;
    },
  ) {
    this.detectedMux = 'detectedMux' in options ? options.detectedMux : detectTerminalMux();
  }

  public render(width: number, height?: number): string[] {
    const { config, cwd, defaults } = this.options;
    const { detectedMux } = this;
    this.defaults ??= defaults ?? {
      pi: resolvePiDefaultModel({ cwd }),
      claude: resolveClaudeDefaultModel({ cwd }),
      gemini: resolveGeminiDefaultModel(),
      codex: resolveCodexDefaultModel(),
    };
    const { pi = {}, claude = {}, gemini = {}, codex = {} } = this.defaults;
    const piReasoning = pi.reasoning ? ` (reasoning: ${pi.reasoning})` : '';
    const piModel = pi.modelId ? `: ${pi.provider ? `${pi.provider}/` : ''}${pi.modelId}` : '';
    const theme = this.theme;
    const line = (text: string) => fitLine(`${BODY_INDENT}${text.replace(/[\r\n]+/g, ' ')}`, width);
    const title = (text: string) => renderMenuTitle(theme, text, width);
    const externalVariantLine = (name: string, { model, effort }: HarnessDefaultModel) =>
      line([name, ...(model ? [`model: ${model}`] : []), ...(effort ? [`effort: ${effort}`] : [])].join(' · '));
    const lines = [
      title('Agent-managed council setup'),
      line(
        detectedMux
          ? theme.fg('success', `p2p_council: enabled (${detectedMux.mux})`)
          : theme.fg('warning', 'p2p_council: disabled (requires tmux or rex terminal)'),
      ),
      line(`Allowed harnesses: ${HarnessCatalog.allowedHarnesses(config).join(', ')}`),
      '',
      title(`${HarnessCatalog.label('pi')} variants`),
      line(`default${piModel}${piReasoning}`),
      ...Object.entries(config.variants.pi).map(([name, { provider, modelId, reasoning, multiversePreset }]) =>
        line(
          `${name}: ${provider}/${modelId}${reasoning === undefined ? '' : ` (reasoning: ${reasoning})`}${multiversePreset === undefined ? '' : ` · multiversePreset: ${multiversePreset}`}`,
        ),
      ),
      '',
      title(`${HarnessCatalog.label('claude')} variants`),
      externalVariantLine('default', claude),
      ...Object.entries(config.variants.claude).map(([name, variant]) => externalVariantLine(name, variant)),
      '',
      title(`${HarnessCatalog.label('gemini')} variants`),
      externalVariantLine('default', gemini),
      ...Object.entries(config.variants.gemini).map(([name, variant]) => externalVariantLine(name, variant)),
      '',
      title(`${HarnessCatalog.label('codex')} variants`),
      externalVariantLine('default', codex),
      ...Object.entries(config.variants.codex).map(([name, variant]) => externalVariantLine(name, variant)),
    ];
    return height === undefined ? lines : lines.slice(0, Math.max(0, height));
  }

  public handleInput(_data: string): void {}

  public handleNavigation(_action: NavigationAction): void {}

  public hints(): Hint[] {
    return [];
  }
}
