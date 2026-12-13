import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { EXTENSION_ID, type SubExtentionIds } from '../constants';

const PROMPT_FOLDER = 'prompts';
const PACKAGE_NAME = '@0xkahi/pi-arsenal';

export type FileSearchResult = {
  exists: boolean;
  path: string;
};

type FindConfigInput = { type: 'global' } | { type: 'project'; cwd: string };
type FindArsenalConfigInput = { type: 'global'; path: string } | { type: 'project'; cwd: string; path: string };

export class PathUtil {
  private static packageRoot: string | undefined;

  static resolveWorkspacePath(targetPath: string): string {
    try {
      return realpathSync(targetPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return path.resolve(targetPath);
    }
  }

  static async resolveWorkspacePathAsync(targetPath: string): Promise<string> {
    try {
      return await realpath(targetPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return path.resolve(targetPath);
    }
  }

  static findFile(filePath: string): FileSearchResult {
    if (existsSync(filePath)) {
      return { exists: true, path: filePath };
    }
    return { exists: false, path: filePath };
  }

  static findExtensionConfig(input: FindConfigInput): FileSearchResult {
    return PathUtil.findFile(PathUtil.extensionConfigPath(input));
  }

  static extensionConfigPath(input: FindConfigInput, agentDir?: string): string {
    const base = input.type === 'global' ? (agentDir ?? getAgentDir()) : path.join(input.cwd, '.pi');
    return path.join(base, 'extensions', EXTENSION_ID, 'config.json');
  }

  static getAgentsDirectory(input: FindConfigInput): string {
    switch (input.type) {
      case 'global': {
        return PathUtil.getExtensionAgentsDir([getAgentDir()]);
      }
      case 'project': {
        return PathUtil.getExtensionAgentsDir([input.cwd, '.pi']);
      }
    }
  }

  static getSystemPromptsDirectory(input: FindConfigInput): string {
    return input.type === 'global'
      ? path.join(getAgentDir(), 'extensions', EXTENSION_ID, 'system-prompts')
      : path.join(input.cwd, '.pi', 'extensions', EXTENSION_ID, 'system-prompts');
  }

  static findArsenalConfig(input: FindArsenalConfigInput): FileSearchResult {
    switch (input.type) {
      case 'global': {
        return PathUtil.findFile(path.join(homedir(), '.arsenal', input.path));
      }
      case 'project': {
        return PathUtil.findFile(path.join(input.cwd, '.arsenal', input.path));
      }
    }
  }

  static findPromptFolder(extensionId: SubExtentionIds): FileSearchResult {
    return PathUtil.findFile(path.join(PathUtil.getPackageRoot(), PROMPT_FOLDER, extensionId));
  }

  private static getPackageRoot(): string {
    if (PathUtil.packageRoot !== undefined) return PathUtil.packageRoot;

    let currentPath = path.dirname(fileURLToPath(import.meta.url));

    while (true) {
      const packageJsonPath = PathUtil.findFile(path.join(currentPath, 'package.json'));

      if (packageJsonPath.exists) {
        const packageJson = JSON.parse(readFileSync(packageJsonPath.path, 'utf8')) as { name?: string };
        if (packageJson.name === PACKAGE_NAME) {
          PathUtil.packageRoot = currentPath;
          return currentPath;
        }
      }

      const parentPath = path.dirname(currentPath);
      if (parentPath === currentPath) break;
      currentPath = parentPath;
    }

    throw new Error(`Unable to locate ${PACKAGE_NAME} package root`);
  }

  private static getExtensionAgentsDir(paths: string[]): string {
    return path.join(...paths, 'extensions', EXTENSION_ID, 'agents');
  }
}
