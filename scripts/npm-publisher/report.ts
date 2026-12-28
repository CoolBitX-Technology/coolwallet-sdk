import type { TrustStatus } from './npm';

const STATUS_LABELS: Record<TrustStatus['kind'], string> = {
  ok: 'OK',
  missing: 'MISSING',
  mismatch: 'MISMATCH',
  extra: 'EXTRA',
};

export function printTrustStatus(packageName: string, trustStatus: TrustStatus): void {
  printStatusLine(STATUS_LABELS[trustStatus.kind], packageName);
}

export function printNotOnRegistry(packageName: string): void {
  printStatusLine('SKIP', `${packageName} (not on the registry yet)`);
}

export function printSummary(createdFor: string[], unresolvedCount: number): void {
  console.log();
  if (createdFor.length > 0) {
    console.log('Created a trusted publisher for:');
    createdFor.forEach((packageName) => console.log(`  ${packageName}`));
    console.log('Each one expires unless a publish goes through it within 2 days.');
  }
  if (unresolvedCount > 0) {
    console.log(
      `${unresolvedCount} package(s) need fixing. Re-run with --apply <package...> shortly before releasing them.`
    );
  }
  console.log('OK means the settings match. npm does not report whether a trusted publisher has expired,');
  console.log('so check its status on npmjs.com before a release. Delete an expired one there, then use --apply.');
}

function printStatusLine(label: string, text: string): void {
  console.log(`${label.padEnd(9)} ${text}`);
}
