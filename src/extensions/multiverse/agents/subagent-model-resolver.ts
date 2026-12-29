import type { MultiverseConfig } from '../../../schemas/multiverse.config.schema.ts';
import type { ModelConfig } from '../../../schemas/shared-config.schema.ts';

/** The built-in baseline is distinct from a configured preset named "default". */
export type PresetSelection = { kind: 'baseline' } | { kind: 'named'; name: string };

const baseline = (): PresetSelection => ({ kind: 'baseline' });

export function buildPresetSelections(config: MultiverseConfig): PresetSelection[] {
  return [baseline(), ...Object.keys(config.presets ?? {}).map((name): PresetSelection => ({ kind: 'named', name }))];
}

export function nextPresetSelection(selections: readonly PresetSelection[], current: PresetSelection): PresetSelection {
  const index = selections.findIndex(
    selection => selection.kind === current.kind && (selection.kind === 'baseline' || (current.kind === 'named' && selection.name === current.name)),
  );
  return selections[(index + 1) % selections.length] ?? baseline();
}

/** Owns the session-local preset choice and pure field-level model composition. */
export class SubAgentModelResolver {
  private config: MultiverseConfig;
  private selection: PresetSelection;

  constructor(config: MultiverseConfig) {
    this.config = config;
    this.selection = this.initialSelection(config);
  }

  /** Refresh configuration while retaining the user's explicit selection when possible. */
  updateConfig(config: MultiverseConfig): void {
    this.config = config;
  }

  /** Reinitialize the session-local choice: a restored selection wins, else the configured default. */
  reset(config: MultiverseConfig, restored?: PresetSelection): void {
    this.config = config;
    this.selection = restored ?? this.initialSelection(config);
  }

  select(selection: PresetSelection): void {
    this.selection = selection;
  }

  currentSelection(): PresetSelection {
    return this.normalize(this.selection);
  }

  resolveModel(agent: string, selection: PresetSelection = this.currentSelection()): Partial<ModelConfig> {
    const subagent = Object.hasOwn(this.config.subagents, agent) ? this.config.subagents[agent]?.model : undefined;
    const override = this.presetOverride(agent, selection);
    // Both spreads create a fresh object and never mutate loaded configuration.
    return { ...subagent, ...override };
  }

  /**
   * The named preset's sparse entry for `agent`, or undefined when there is none or it is empty.
   * Pure and shared by child resolution and the parent (`megamind`) preview and confirmation.
   */
  presetOverride(agent: string, selection: PresetSelection = this.currentSelection()): Partial<ModelConfig> | undefined {
    const override = this.presetEntry(agent, selection);
    if (!override) return undefined;
    const fields: Partial<ModelConfig> = {};
    if (override.provider !== undefined) fields.provider = override.provider;
    if (override.modelId !== undefined) fields.modelId = override.modelId;
    if (override.reasoning !== undefined) fields.reasoning = override.reasoning;
    return Object.keys(fields).length > 0 ? fields : undefined;
  }

  isDisabledByPreset(agent: string, selection: PresetSelection = this.currentSelection()): boolean {
    return agent !== 'megamind' && this.presetEntry(agent, selection)?.enabled === false;
  }

  private presetEntry(agent: string, selection: PresetSelection) {
    const effective = this.normalize(selection);
    const preset = effective.kind === 'named' ? this.config.presets?.[effective.name] : undefined;
    return preset && Object.hasOwn(preset, agent) ? preset[agent] : undefined;
  }

  private initialSelection(config: MultiverseConfig): PresetSelection {
    const name = config.defaultPreset;
    if (name !== undefined && Object.hasOwn(config.presets ?? {}, name)) return { kind: 'named', name };
    return baseline();
  }

  private normalize(selection: PresetSelection): PresetSelection {
    if (selection.kind === 'named' && Object.hasOwn(this.config.presets ?? {}, selection.name)) {
      return { kind: 'named', name: selection.name };
    }
    return baseline();
  }
}
