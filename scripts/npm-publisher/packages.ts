import { readFileSync } from 'fs';
import { join } from 'path';

const REPO_ROOT = join(__dirname, '../..');
const PUBLISH_ACTION_ENTRY = join(REPO_ROOT, '.github/publish-action/index.ts');

/** Lists the names of the packages that .github/workflows/beta-publish.yml publishes. */
export function listPublishedPackages(): string[] {
  const publishActionSource = readFileSync(PUBLISH_ACTION_ENTRY, 'utf8');
  const publishCalls = publishActionSource.matchAll(/checkAndPublish\(context, '(packages\/[^']+)'\)/g);
  const packagePaths = Array.from(publishCalls, (match) => match[1]);
  if (packagePaths.length === 0) throw new Error(`No published package found in ${PUBLISH_ACTION_ENTRY}`);
  return packagePaths.map((packagePath) => {
    const packageJson = JSON.parse(readFileSync(join(REPO_ROOT, packagePath, 'package.json'), 'utf8'));
    return packageJson.name;
  });
}
