import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { Atomic } from '../../utils/atomic.util.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function ensureClaudeWorkspaceTrusted(cwd: string, configPath = join(homedir(), '.claude.json')): void {
  let workspace: string;
  try {
    workspace = realpathSync(cwd);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    workspace = resolve(cwd);
  }

  let data: unknown = {};
  try {
    data = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) return;
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (!isRecord(data)) return;
  const projects = data.projects === undefined ? {} : data.projects;
  if (!isRecord(projects)) return;
  const project = projects[workspace] === undefined ? {} : projects[workspace];
  if (!isRecord(project) || project.hasTrustDialogAccepted === true) return;

  Atomic.writeSync({
    filePath: configPath,
    data: { ...data, projects: { ...projects, [workspace]: { ...project, hasTrustDialogAccepted: true } } },
  });
}
