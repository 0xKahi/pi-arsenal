import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { ConfigSchema } from '../../schemas/config.schema';
import { Atomic } from '../../utils/atomic.util';
import { PathUtil } from '../../utils/path.util';
import { RawDataParser } from '../../utils/raw-data-parser.util';
import { ARSENAL_FEATURES, type ArsenalFeatureId } from './features';

export type ConfigLayer = 'global' | 'project';
export type FeatureConfigSource = ConfigLayer | 'default';
export type ArsenalConfigContext = Pick<ExtensionContext, 'cwd' | 'isProjectTrusted'>;

export interface FeatureConfigState {
  global: boolean | undefined;
  project: boolean | undefined;
  enabled: boolean;
  source: FeatureConfigSource;
}

export interface ArsenalConfigSnapshot {
  features: Record<ArsenalFeatureId, FeatureConfigState>;
  errors: string[];
}

const defaults = ConfigSchema.parse({});

export class ArsenalConfigStore {
  private readonly globalPath: string;
  private readonly projectPath: string;

  public constructor(
    private readonly ctx: ArsenalConfigContext,
    { agentDir }: { agentDir?: string } = {},
  ) {
    this.globalPath = PathUtil.extensionConfigPath({ type: 'global' }, agentDir);
    this.projectPath = PathUtil.extensionConfigPath({ type: 'project', cwd: ctx.cwd });
  }

  public getConfigPath(layer: ConfigLayer): string {
    return layer === 'global' ? this.globalPath : this.projectPath;
  }

  public isProjectTrusted(): boolean {
    return this.ctx.isProjectTrusted();
  }

  public read(): ArsenalConfigSnapshot {
    const errors: string[] = [];
    const readLayer = (path: string) => {
      try {
        return readConfigFile(path);
      } catch (error) {
        errors.push(errorMessage(error));
        return {};
      }
    };
    const global = readLayer(this.globalPath);
    const project = this.isProjectTrusted() ? readLayer(this.projectPath) : {};

    const features = Object.fromEntries(
      ARSENAL_FEATURES.map(({ id }) => {
        const globalValue = readEnabled(global[id]);
        const projectValue = readEnabled(project[id]);
        const state: FeatureConfigState = {
          global: globalValue,
          project: projectValue,
          enabled: projectValue ?? globalValue ?? defaults[id].enabled,
          source: projectValue !== undefined ? 'project' : globalValue !== undefined ? 'global' : 'default',
        };
        return [id, state];
      }),
    ) as ArsenalConfigSnapshot['features'];
    return { features, errors };
  }

  public setEnabled(id: ArsenalFeatureId, layer: ConfigLayer, enabled: boolean): Promise<void> {
    return this.writeEnabled(id, layer, enabled);
  }

  public resetProjectOverride(id: ArsenalFeatureId): Promise<void> {
    return this.writeEnabled(id, 'project', undefined);
  }

  private async writeEnabled(id: ArsenalFeatureId, layer: ConfigLayer, enabled: boolean | undefined): Promise<void> {
    const filePath = this.getConfigPath(layer);
    if (layer === 'project' && !this.isProjectTrusted()) {
      throw new Error(`Cannot write ${filePath}: project is not trusted.`);
    }
    const config = readConfigFile(filePath);
    const section = RawDataParser.asRecord(config[id]);
    if (enabled === undefined) {
      if (!section || !Object.hasOwn(section, 'enabled')) return;
      delete section.enabled;
    } else {
      config[id] = Object.assign(section ?? {}, { enabled });
    }

    try {
      await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
      await Atomic.write({ filePath, data: config, trailingNewline: true });
    } catch (error) {
      throw new Error(`Failed to write ${filePath}: ${errorMessage(error)}`, { cause: error });
    }
  }
}

function readConfigFile(filePath: string): Record<string, unknown> {
  let contents: string;
  try {
    contents = readFileSync(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(`Failed to read ${filePath}: ${errorMessage(error)}`, { cause: error });
  }

  try {
    const raw: unknown = JSON.parse(contents);
    const config = RawDataParser.asRecord(raw);
    if (!config) throw new Error('Expected a JSON object.');
    return config;
  } catch (error) {
    throw new Error(`Invalid configuration in ${filePath}: ${errorMessage(error)}`, { cause: error });
  }
}

function readEnabled(section: unknown): boolean | undefined {
  const enabled = RawDataParser.asRecord(section)?.enabled;
  return typeof enabled === 'boolean' ? enabled : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
