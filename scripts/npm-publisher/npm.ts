import { spawnSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

export type TrustConfig = {
  id: string;
  type: string;
  file?: string;
  repository?: string;
  environment?: string;
  permissions?: string[];
};

export type ExpectedPublisher = {
  repository: string;
  workflowFile: string;
  environment: string;
};

/**
 * How a package's trusted publisher configurations on npm compare to the expected one.
 * `staleIds` are the configurations to revoke.
 *
 * `mismatch` and `extra` are kept apart because a newly created configuration has to be
 * validated by a publish within 2 days, so the expected one is never recreated if it exists.
 */
export type TrustStatus =
  // The only configuration is the expected one.
  | { kind: 'ok' }
  // There is no configuration, so one has to be created.
  | { kind: 'missing' }
  // None of the configurations is the expected one: revoke them all, then create it.
  | { kind: 'mismatch'; staleIds: string[] }
  // The expected configuration exists next to others: revoke the others, create nothing.
  | { kind: 'extra'; staleIds: string[] };

const REGISTRY = 'https://registry.npmjs.org/';

// Older versions leave permissions out of `npm trust list` and have no --allow-publish, so a
// correct publisher would look stale, get revoked, and could not be created again.
const MINIMUM_NPM_VERSION = { major: 11, minor: 15 };

// npm's suggested pause between trust calls, to stay under its rate limit.
const CALL_INTERVAL_MS = 2000;
const LOGOUT_ATTEMPTS = 3;
const LOGOUT_RETRY_INTERVAL_MS = 1000;
const NOT_FOUND_ERROR_CODE = 'E404';
// Closing the terminal tab sends SIGHUP, which would otherwise end the script without logging out.
const SIGNAL_EXIT_CODES: Record<string, number> = { SIGHUP: 129, SIGINT: 130, SIGQUIT: 131, SIGTERM: 143 };
const PUBLISH_PERMISSION = 'createPackage';
const SKIP_2FA_CHECKBOX = '"Do not challenge npm publish, npm trust operations ... for the next 5 minutes"';

export function assertNpmVersionIsSupported(): void {
  const npmVersion = captureNpm(['--version']).stdout.trim();
  if (isNpmVersionSupported(npmVersion)) return;

  const minimumVersion = `${MINIMUM_NPM_VERSION.major}.${MINIMUM_NPM_VERSION.minor}.0`;
  throw new Error(`npm >= ${minimumVersion} is required, found ${npmVersion || 'none'}`);
}

export function isNpmVersionSupported(npmVersion: string): boolean {
  const [major, minor] = npmVersion.split('.').map(Number);
  if (major !== MINIMUM_NPM_VERSION.major) return major > MINIMUM_NPM_VERSION.major;
  return minor >= MINIMUM_NPM_VERSION.minor;
}

/**
 * Logs in through a throwaway npmrc so the session never touches the developer's own login,
 * and is logged out however the script ends.
 */
export function logInWithThrowawaySession(): void {
  const sessionDirectory = mkdtempSync(join(tmpdir(), 'npm-trust-'));
  const sessionNpmrc = join(sessionDirectory, 'npmrc');
  process.env.NPM_CONFIG_USERCONFIG = sessionNpmrc;
  process.env.NPM_CONFIG_REGISTRY = REGISTRY;

  process.on('exit', () => {
    const hasLoggedOut = logOut(sessionNpmrc);
    if (hasLoggedOut) rmSync(sessionDirectory, { recursive: true, force: true });
  });
  Object.entries(SIGNAL_EXIT_CODES).forEach(([signal, exitCode]) => process.on(signal, () => process.exit(exitCode)));

  runNpm(['login']);
  console.log(`Logged in as ${captureNpm(['whoami']).stdout.trim()}\n`);
}

export function isOnRegistry(packageName: string): boolean {
  const viewResult = captureNpm(['view', packageName, 'name', '--json']);
  if (viewResult.succeeded) return true;

  // Only a 404 means the package does not exist. A network failure must not look like one.
  const errorCode = readNpmErrorCode(viewResult.stdout);
  if (errorCode === NOT_FOUND_ERROR_CODE) return false;
  throw new Error(`Cannot tell whether ${packageName} is on the registry (${errorCode ?? 'unknown error'})`);
}

export function printTrustConfigs(packageName: string): void {
  runNpm(['trust', 'list', packageName]);
}

export async function readTrustConfigs(packageName: string): Promise<TrustConfig[]> {
  const listArgs = ['trust', 'list', packageName, '--json'];

  let listResult = captureNpm(listArgs);
  if (!listResult.succeeded) {
    authorizeTrustCalls(packageName);
    listResult = captureNpm(listArgs);
  }
  await pauseBetweenCalls();

  // With --json npm prints the error as JSON on stdout, so the exit code is the only way to
  // tell a failed call from a list of configurations.
  if (!listResult.succeeded) {
    const errorCode = readNpmErrorCode(listResult.stdout) ?? 'unknown error';
    throw new Error(
      `npm trust list ${packageName} failed (${errorCode}). If npm still asks for 2FA, run again and tick ${SKIP_2FA_CHECKBOX} on the second authentication page.`
    );
  }
  return parseTrustListOutput(listResult.stdout);
}

/** Parses the stdout of `npm trust list --json`. */
export function parseTrustListOutput(output: string): TrustConfig[] {
  const trimmedOutput = output.trim();
  if (!trimmedOutput) return [];
  // npm prints one pretty-printed object per configuration rather than an array.
  const jsonArray = `[${trimmedOutput.replace(/^}\s*^{/gm, '},{')}]`;
  return JSON.parse(jsonArray);
}

export function classifyTrustConfigs(configs: TrustConfig[], expected: ExpectedPublisher): TrustStatus {
  if (configs.length === 0) return { kind: 'missing' };

  const staleIds = configs.filter((config) => !isExpectedConfig(config, expected)).map((config) => config.id);
  if (staleIds.length === 0) return { kind: 'ok' };

  const hasExpectedConfig = staleIds.length < configs.length;
  return { kind: hasExpectedConfig ? 'extra' : 'mismatch', staleIds };
}

/** Returns whether a trusted publisher was created, which starts npm's 2-day validation window. */
export async function fixTrustedPublisher(
  packageName: string,
  trustStatus: Exclude<TrustStatus, { kind: 'ok' }>,
  expected: ExpectedPublisher
): Promise<boolean> {
  const staleIds = trustStatus.kind === 'missing' ? [] : trustStatus.staleIds;
  for (const staleId of staleIds) {
    runNpm(['trust', 'revoke', packageName, '--id', staleId]);
    await pauseBetweenCalls();
  }

  // The expected configuration is already there, and recreating it would restart the 2-day window.
  if (trustStatus.kind === 'extra') return false;

  createTrustedPublisher(packageName, expected);
  await pauseBetweenCalls();
  return true;
}

function createTrustedPublisher(packageName: string, expected: ExpectedPublisher): void {
  try {
    runNpm([
      'trust',
      'github',
      packageName,
      '--file',
      expected.workflowFile,
      '--repository',
      expected.repository,
      '--environment',
      expected.environment,
      '--allow-publish',
      '--allow-stage-publish',
      '--yes',
    ]);
  } catch {
    // Any stale configuration is already revoked by now, so CI cannot publish this package.
    throw new Error(
      `Could not create the trusted publisher of ${packageName}, which has none now. Re-run with --apply ${packageName}.`
    );
  }
}

/**
 * Keeps the npmrc if every attempt fails, because its token is then the only way left to log
 * the session out.
 */
function logOut(sessionNpmrc: string): boolean {
  for (let attempt = 1; attempt <= LOGOUT_ATTEMPTS; attempt += 1) {
    // A second Ctrl+C in the terminal kills this call along with the script, hence the attempts.
    spawnSync('npm', ['logout'], { stdio: 'ignore' });
    // npm removes the token from the npmrc only once the registry has revoked it.
    if (!hasSessionToken(sessionNpmrc)) return true;
    if (attempt < LOGOUT_ATTEMPTS) pauseSync(LOGOUT_RETRY_INTERVAL_MS);
  }

  console.error(`Could not log out of npm, so the session is still valid. Log it out with:`);
  console.error(`  NPM_CONFIG_USERCONFIG='${sessionNpmrc}' npm logout`);
  process.exitCode = 1;
  return false;
}

function hasSessionToken(sessionNpmrc: string): boolean {
  return existsSync(sessionNpmrc) && readFileSync(sessionNpmrc, 'utf8').includes('_authToken');
}

/** Reads the error code out of what npm prints on stdout when a `--json` call fails. */
function readNpmErrorCode(output: string): string | undefined {
  try {
    return JSON.parse(output).error?.code;
  } catch {
    return undefined;
  }
}

/**
 * npm only runs its browser 2FA flow when stdout is a terminal, so a captured call fails with
 * EOTP. This uncaptured call lets the developer pass 2FA; ticking the checkbox on that page is
 * what lets the captured calls that follow go through. The login page has no such checkbox,
 * so logging in does not cover it.
 */
function authorizeTrustCalls(packageName: string): void {
  console.log(`2FA needed. On the page that opens, tick ${SKIP_2FA_CHECKBOX} before using the security key.`);
  runNpm(['trust', 'list', packageName]);
}

function isExpectedConfig(config: TrustConfig, expected: ExpectedPublisher): boolean {
  return (
    config.type === 'github' &&
    config.repository === expected.repository &&
    config.file === expected.workflowFile &&
    config.environment === expected.environment &&
    (config.permissions ?? []).includes(PUBLISH_PERMISSION)
  );
}

/** Runs npm attached to the terminal, so it can prompt for 2FA. */
function runNpm(args: string[]): void {
  const { status } = spawnSync('npm', args, { stdio: 'inherit' });
  if (status !== 0) throw new Error(`npm ${args.join(' ')} failed`);
}

function captureNpm(args: string[]): { succeeded: boolean; stdout: string } {
  const { status, stdout } = spawnSync('npm', args, { stdio: ['inherit', 'pipe', 'ignore'], encoding: 'utf8' });
  return { succeeded: status === 0, stdout: stdout ?? '' };
}

/** The exit handler cannot await, so the pause between logout attempts has to block. */
function pauseSync(milliseconds: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function pauseBetweenCalls(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, CALL_INTERVAL_MS));
}
