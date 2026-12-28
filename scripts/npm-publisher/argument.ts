export type Arguments = { apply: boolean; packageNames: string[] };

/** `publishedPackages` are the packages the script may touch, and the default when none is named. */
export function parseArguments(args: string[], publishedPackages: string[]): Arguments {
  const unknownOption = args.find((arg) => arg.startsWith('-') && arg !== '--apply');
  if (unknownOption) throw new Error(`Unknown option: ${unknownOption}`);

  const apply = args.includes('--apply');
  const requestedPackages = args.filter((arg) => !arg.startsWith('-'));

  const unpublishedPackages = requestedPackages.filter((packageName) => !publishedPackages.includes(packageName));
  if (unpublishedPackages.length > 0) {
    throw new Error(`Not published by beta-publish.yml: ${unpublishedPackages.join(', ')}`);
  }
  if (apply && requestedPackages.length === 0) {
    // A new trusted publisher expires unless a publish goes through it within 2 days,
    // so only packages that are about to be released should be fixed.
    throw new Error('--apply needs the package names to fix, e.g. --apply @coolwallet/cro');
  }
  return { apply, packageNames: requestedPackages.length > 0 ? requestedPackages : publishedPackages };
}
