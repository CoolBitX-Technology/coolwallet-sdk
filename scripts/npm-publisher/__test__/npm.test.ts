import { classifyTrustConfigs, isNpmVersionSupported, parseTrustListOutput } from '../npm';
import type { ExpectedPublisher, TrustConfig } from '../npm';

const expected: ExpectedPublisher = {
  repository: 'CoolBitX-Technology/coolwallet-sdk',
  workflowFile: 'beta-publish.yml',
  environment: 'npm-publish',
};

const expectedConfig: TrustConfig = {
  id: 'expected-id',
  type: 'github',
  file: 'beta-publish.yml',
  repository: 'CoolBitX-Technology/coolwallet-sdk',
  environment: 'npm-publish',
  permissions: ['createPackage', 'createStagedPackage'],
};

const configWithoutEnvironment: TrustConfig = { ...expectedConfig, id: 'no-environment-id', environment: undefined };

describe('parseTrustListOutput', () => {
  it('returns no configurations if npm prints nothing', () => {
    expect(parseTrustListOutput('\n')).toEqual([]);
  });

  it('returns the configuration if npm prints one object', () => {
    const output = JSON.stringify(expectedConfig, null, 2);

    expect(parseTrustListOutput(output)).toEqual([expectedConfig]);
  });

  it('returns every configuration if npm prints several objects back to back', () => {
    const output = [expectedConfig, configWithoutEnvironment]
      .map((config) => JSON.stringify(config, null, 2))
      .join('\n');

    expect(parseTrustListOutput(output)).toEqual([expectedConfig, configWithoutEnvironment]);
  });
});

describe('classifyTrustConfigs', () => {
  describe('the expected configuration is the only one', () => {
    it('returns ok', () => {
      expect(classifyTrustConfigs([expectedConfig], expected)).toEqual({ kind: 'ok' });
    });

    it('returns ok if stage publish is not allowed', () => {
      const publishOnlyConfig = { ...expectedConfig, permissions: ['createPackage'] };

      expect(classifyTrustConfigs([publishOnlyConfig], expected)).toEqual({ kind: 'ok' });
    });
  });

  describe('there is no configuration', () => {
    it('returns missing', () => {
      expect(classifyTrustConfigs([], expected)).toEqual({ kind: 'missing' });
    });
  });

  describe('no configuration is the expected one', () => {
    it.each`
      difference                 | config
      ${'no environment'}        | ${configWithoutEnvironment}
      ${'another environment'}   | ${{ ...expectedConfig, environment: 'staging' }}
      ${'another workflow file'} | ${{ ...expectedConfig, file: 'publish.yml' }}
      ${'another repository'}    | ${{ ...expectedConfig, repository: 'CoolBitX-Technology/coolwallet3-sdk' }}
      ${'another provider'}      | ${{ ...expectedConfig, type: 'gitlab' }}
      ${'stage publish only'}    | ${{ ...expectedConfig, permissions: ['createStagedPackage'] }}
      ${'no permissions'}        | ${{ ...expectedConfig, permissions: undefined }}
    `('returns mismatch with the id to revoke if the configuration has $difference', ({ config }) => {
      expect(classifyTrustConfigs([config], expected)).toEqual({ kind: 'mismatch', staleIds: [config.id] });
    });
  });

  describe('the expected configuration exists next to others', () => {
    it('returns extra with only the ids of the others', () => {
      const configs = [expectedConfig, configWithoutEnvironment];

      expect(classifyTrustConfigs(configs, expected)).toEqual({ kind: 'extra', staleIds: ['no-environment-id'] });
    });
  });
});

describe('isNpmVersionSupported', () => {
  describe('npm reports the permissions of a trusted publisher', () => {
    it.each`
      npmVersion
      ${'11.15.0'}
      ${'11.21.3'}
      ${'12.0.0'}
    `('returns true if npmVersion=$npmVersion', ({ npmVersion }) => {
      expect(isNpmVersionSupported(npmVersion)).toBe(true);
    });
  });

  describe('npm is too old, or its version cannot be read', () => {
    it.each`
      npmVersion
      ${'11.14.1'}
      ${'11.10.0'}
      ${'10.9.2'}
      ${'8.11.0'}
      ${''}
    `('returns false if npmVersion=$npmVersion', ({ npmVersion }) => {
      expect(isNpmVersionSupported(npmVersion)).toBe(false);
    });
  });
});
