import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { Atomic } from '../../utils/atomic.util.ts';
import { PathUtil } from '../../utils/path.util.ts';
import { RawDataParser } from '../../utils/raw-data-parser.util.ts';

export async function ensureClaudeWorkspaceTrusted(cwd: string, configPath = join(homedir(), '.claude.json')): Promise<void> {
  const workspace = await PathUtil.resolveWorkspacePathAsync(cwd);
  await Atomic.serialize(resolve(configPath), async () => {
    let malformed = false;
    const data =
      (await RawDataParser.readJsonObjectAsync(configPath, {
        onMalformed: () => {
          malformed = true;
        },
      })) ?? {};
    if (malformed) return;

    const projects = data.projects === undefined ? {} : data.projects;
    if (!RawDataParser.isRecord(projects)) return;
    const project = projects[workspace] === undefined ? {} : projects[workspace];
    if (!RawDataParser.isRecord(project) || project.hasTrustDialogAccepted === true) return;

    await Atomic.write({
      filePath: configPath,
      data: { ...data, projects: { ...projects, [workspace]: { ...project, hasTrustDialogAccepted: true } } },
      mode: 0o600,
    });
  });
}
