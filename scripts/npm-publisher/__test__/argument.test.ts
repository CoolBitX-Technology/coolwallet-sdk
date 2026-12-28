import { parseArguments } from '../argument';

const publishedPackages = ['@coolwallet/core', '@coolwallet/cro', '@coolwallet/xrp'];

describe('parseArguments', () => {
  describe('no package is named', () => {
    it('audits every published package', () => {
      expect(parseArguments([], publishedPackages)).toEqual({ apply: false, packageNames: publishedPackages });
    });

    it('throws if --apply is given, because a new trusted publisher expires without a publish', () => {
      expect(() => parseArguments(['--apply'], publishedPackages)).toThrow('--apply needs the package names');
    });
  });

  describe('packages are named', () => {
    it.each`
      args                                                 | apply    | packageNames
      ${['@coolwallet/cro']}                               | ${false} | ${['@coolwallet/cro']}
      ${['@coolwallet/cro', '@coolwallet/xrp']}            | ${false} | ${['@coolwallet/cro', '@coolwallet/xrp']}
      ${['--apply', '@coolwallet/cro']}                    | ${true}  | ${['@coolwallet/cro']}
      ${['@coolwallet/cro', '--apply', '@coolwallet/xrp']} | ${true}  | ${['@coolwallet/cro', '@coolwallet/xrp']}
    `('returns apply=$apply and packageNames=$packageNames if args=$args', ({ args, apply, packageNames }) => {
      expect(parseArguments(args, publishedPackages)).toEqual({ apply, packageNames });
    });
  });

  describe('the arguments are not usable', () => {
    it.each`
      args                                         | message
      ${['--dry-run']}                             | ${'Unknown option: --dry-run'}
      ${['@coolwallet/cor']}                       | ${'Not published by beta-publish.yml: @coolwallet/cor'}
      ${['--apply', 'left-pad']}                   | ${'Not published by beta-publish.yml: left-pad'}
      ${['@coolwallet/cro', 'left-pad', 'lodash']} | ${'Not published by beta-publish.yml: left-pad, lodash'}
    `('throws "$message" if args=$args', ({ args, message }) => {
      expect(() => parseArguments(args, publishedPackages)).toThrow(message);
    });
  });
});
