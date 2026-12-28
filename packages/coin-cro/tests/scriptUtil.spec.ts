import { CHAIN_ID } from '../src/config/types';
import { getCroDelgtOrUnDelArgement, getCroSendArgement, getCroWithdrawArgement } from '../src/utils/scriptUtil';
import { encodeVarint } from './signDoc';

const PUBLIC_KEY = '02'.padEnd(66, 'a');
const ADDRESS = 'cro1ya3pu9ky4cl2ap27cyqxxyp978vp9mxvay2zwg';
const VALIDATOR = 'crocncl1m4zry9a6kw8t3jw9ax489pu6cxpx09l9x0xkng';
const SEQUENCE_HEX = '0000000000000008';
const MEMO_HEX = Buffer.from('memo', 'ascii').toString('hex');

const commonFields = { chainId: CHAIN_ID.CRO, feeAmount: 39700, gas: 151355, sequence: '8', memo: 'memo' };
const stakingFields = { ...commonFields, delegatorAddress: ADDRESS, validatorAddress: VALIDATOR };

const buildArguments: [string, (accountNumber: string) => string][] = [
  [
    'getCroSendArgement',
    (accountNumber) =>
      getCroSendArgement(
        PUBLIC_KEY,
        { ...commonFields, fromAddress: ADDRESS, toAddress: ADDRESS, amount: 1000000, accountNumber },
        0
      ),
  ],
  [
    'getCroDelgtOrUnDelArgement',
    (accountNumber) => getCroDelgtOrUnDelArgement(PUBLIC_KEY, { ...stakingFields, amount: 1000000, accountNumber }, 0),
  ],
  [
    'getCroWithdrawArgement',
    (accountNumber) => getCroWithdrawArgement(PUBLIC_KEY, { ...stakingFields, accountNumber }, 0),
  ],
];

describe.each(buildArguments)('%s', (_name, buildArgument) => {
  it.each([
    ['667974', '00000000000a3146'],
    ['9007199254740993', '0020000000000001'], // 2^53 + 1
    ['9223372036854788153', '8000000000003039'], // 2^63 + 12345
    ['14541275249009342428', 'c9ccfccbc661b7dc'],
    ['18446744073709551615', 'ffffffffffffffff'], // 2^64 - 1
  ])('encodes account number %s as uint64 %s', (accountNumber, expectedHex) => {
    // The argument ends with accountNumber(8 bytes) + sequence(8 bytes) + memo.
    const tail = expectedHex + SEQUENCE_HEX + MEMO_HEX;
    expect(buildArgument(accountNumber).slice(-tail.length)).toEqual(tail);
  });
});

describe('encodeVarint test helper', () => {
  it('encodes 2^63 + 12345 like protobuf', () => {
    expect(encodeVarint(BigInt('9223372036854788153')).toString('hex')).toEqual('b9e08080808080808001');
  });
});
