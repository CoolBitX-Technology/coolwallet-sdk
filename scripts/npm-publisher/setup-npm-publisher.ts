/**
 * Audits (and with --apply, fixes) the npm trusted publisher of each package that
 * .github/workflows/beta-publish.yml publishes.
 *
 *   npx ts-node scripts/npm-publisher/setup-npm-publisher.ts                          # audit every published package
 *   npx ts-node scripts/npm-publisher/setup-npm-publisher.ts @coolwallet/cro          # audit the named packages
 *   npx ts-node scripts/npm-publisher/setup-npm-publisher.ts --apply @coolwallet/cro  # fix the named packages
 *
 * Requires npm >= 11.15.0 and an npm account with 2FA and write access to the packages.
 */
import { parseArguments } from './argument';
import {
  assertNpmVersionIsSupported,
  classifyTrustConfigs,
  fixTrustedPublisher,
  isOnRegistry,
  logInWithThrowawaySession,
  printTrustConfigs,
  readTrustConfigs,
} from './npm';
import type { ExpectedPublisher } from './npm';
import { listPublishedPackages } from './packages';
import { printNotOnRegistry, printSummary, printTrustStatus } from './report';

const EXPECTED_PUBLISHER: ExpectedPublisher = {
  repository: 'CoolBitX-Technology/coolwallet-sdk',
  workflowFile: 'beta-publish.yml',
  environment: 'npm-publish',
};

async function main(): Promise<void> {
  const { apply, packageNames } = parseArguments(process.argv.slice(2), listPublishedPackages());

  assertNpmVersionIsSupported();
  logInWithThrowawaySession();

  const createdFor: string[] = [];
  let unresolvedCount = 0;

  try {
    for (const packageName of packageNames) {
      if (!isOnRegistry(packageName)) {
        // npm can only attach a trusted publisher to a package that already exists.
        printNotOnRegistry(packageName);
        continue;
      }

      const trustConfigs = await readTrustConfigs(packageName);
      const trustStatus = classifyTrustConfigs(trustConfigs, EXPECTED_PUBLISHER);
      printTrustStatus(packageName, trustStatus);
      if (trustStatus.kind === 'ok') continue;

      if (trustStatus.kind !== 'missing') printTrustConfigs(packageName);

      if (!apply) {
        unresolvedCount += 1;
        continue;
      }

      const hasCreated = await fixTrustedPublisher(packageName, trustStatus, EXPECTED_PUBLISHER);
      if (hasCreated) createdFor.push(packageName);
    }
  } finally {
    // A failure part-way must still show which packages now have the 2-day deadline.
    printSummary(createdFor, unresolvedCount);
  }

  if (unresolvedCount > 0) process.exitCode = 1;
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
