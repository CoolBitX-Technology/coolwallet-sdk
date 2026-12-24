import { CardType, info, Transport } from '@coolwallet/core';
import { createTransport } from '@coolwallet/transport-jre-http';
import { initialize } from '@coolwallet/testing-library';
import XRP from '../src/index';

const codec = require('ripple-binary-codec');

type PromiseValue<T> = T extends Promise<infer V> ? V : never;
type Mandatory = PromiseValue<ReturnType<typeof initialize>>;

describe('Test XRP SDK', () => {
  let transport: Transport;
  let cardType: CardType;
  let props: Mandatory;
  const xrpSDK = new XRP();
  const mnemonic = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo abstract';

  beforeAll(async () => {
    if (process.env.CARD === 'go') {
      cardType = CardType.Go;
    } else {
      cardType = CardType.Pro;
    }
    if (cardType === CardType.Go) {
      transport = (await createTransport('http://localhost:9527', CardType.Go))!;
    } else {
      transport = (await createTransport())!;
    }
    props = await initialize(transport, mnemonic);
  });

  describe('Test Get Address', () => {
    it('index 0 address', async () => {
      const address = await xrpSDK.getAddress(transport, props.appPrivateKey, props.appId, 0);
      expect(address).toMatchInlineSnapshot(`"rUFN5unZ7WEA5KcC5v5JN24FJcNFaAL6Wz"`);
    });
  });

  describe('Test Transfer XRP', () => {
    it('transfer with address 0', async () => {
      const signData = {
        transport,
        appPrivateKey: props.appPrivateKey,
        appId: props.appId,
        addressIndex: 0,
        payment: {
          TransactionType: 'Payment',
          Flags: 2147483648,
          Sequence: 82710910,
          DestinationTag: 2121215551,
          LastLedgerSequence: 94113337,
          Amount: '100000',
          Fee: '10',
          Destination: 'rwjPKE7LqyYYcccwRoJLuGn7TA1Jyw5c6v',
        },
        confirmCB: () => {
          /* noop */
        },
        authorizedCB: () => {
          /* noop */
        },
      };

      expect(await xrpSDK.signTransaction(signData)).toMatchInlineSnapshot(
        `"12000022800000002404EE117E2E7E6F2E3F201B059C0E396140000000000186A068400000000000000A7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F1744730450221008B3D86039E2266E8850EFB069D8C2FA4DC847DFC918945F53233E3EA0D535924022005A92BE665F501DA3FE3BBE70A5696D142B7CF53ACA0AB05A64A2334E4105F308114819863812B0B9EA1F48EF5297D2F4EE1119BD87283146ABD3AD2BD443171175B7E7FD6C0BF547A6C5A78"`
      );
    });
  });

  describe('Test Transfer XRP with new script', () => {
    it('transfer without flags and destination tag', async () => {
      const signData = {
        transport,
        appPrivateKey: props.appPrivateKey,
        appId: props.appId,
        addressIndex: 0,
        payment: {
          TransactionType: 'Payment',
          Sequence: 82710910,
          LastLedgerSequence: 94113337,
          Amount: '100000',
          Fee: '10',
          Destination: 'rwjPKE7LqyYYcccwRoJLuGn7TA1Jyw5c6v',
        },
        confirmCB: () => {
          /* noop */
        },
        authorizedCB: () => {
          /* noop */
        },
      };

      expect(await xrpSDK.signTransaction(signData)).toMatchInlineSnapshot(
        `"1200002404EE117E201B059C0E396140000000000186A068400000000000000A7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F174473045022100F9D55E27D707C1E582F63AEE1D7FD1877C1BA65C1F9D3EA69A2BD7A73BCC3172022059AE14C16A94B32204B9B3B47225107BD3C7DBDD1AEC17306D1F48A8B696AD9F8114819863812B0B9EA1F48EF5297D2F4EE1119BD87283146ABD3AD2BD443171175B7E7FD6C0BF547A6C5A78"`
      );
    });

    it('transfer with memo', async () => {
      const signData = {
        transport,
        appPrivateKey: props.appPrivateKey,
        appId: props.appId,
        addressIndex: 0,
        payment: {
          TransactionType: 'Payment',
          Sequence: 82710910,
          LastLedgerSequence: 94113337,
          Amount: '100000',
          Fee: '10',
          Destination: 'rwjPKE7LqyYYcccwRoJLuGn7TA1Jyw5c6v',
          Memos: [
            {
              Memo: {
                MemoData: '31303030303030', // withdraw 金額(1000000)的 hex code
              },
            },
          ],
        },
        confirmCB: () => {
          /* noop */
        },
        authorizedCB: () => {
          /* noop */
        },
      };

      expect(await xrpSDK.signTransaction(signData)).toMatchInlineSnapshot(
        `"1200002404EE117E201B059C0E396140000000000186A068400000000000000A7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F17446304402206E2E146CEA0CC9EE86D914136F8C4C1854A0D11F5C7818ED1E612B77C0ED7EF002207EC0106D0A195E338656810D3AF1DDC0B966EFC26457EA0C8178601BD48B50948114819863812B0B9EA1F48EF5297D2F4EE1119BD87283146ABD3AD2BD443171175B7E7FD6C0BF547A6C5A78F9EA7D0731303030303030E1F1"`
      );
    });
  });

  describe('Test sign message', () => {
    it('sign Hello XRP', async () => {
      const message = 'Hello XRP';
      const signData = {
        transport,
        appPrivateKey: props.appPrivateKey,
        appId: props.appId,
        message,
        addressIndex: 0,
        confirmCB: () => {
          /* noop */
        },
        authorizedCB: () => {
          /* noop */
        },
      };

      expect(await xrpSDK.signMessage(signData)).toMatchInlineSnapshot(
        `"30450221008EBF9D0AA6A38160717CC7774CA9F64D6975C2B814CA1EF7C8A015ED6BA4488B022053231B762184A9534ADF43BF46100CC69CD1E7E4C4140DF11812CCA5BD0C4366"`
      );
    });
  });

  describe('Test Trust Set RLUSD', () => {
    it('trust set with RLUSD token', async () => {
      const signData = {
        transport,
        appPrivateKey: props.appPrivateKey,
        appId: props.appId,
        addressIndex: 0,
        tokenPayment: {
          TransactionType: 'TrustSet',
          Flags: 2147483648,
          Sequence: 82710910,
          LastLedgerSequence: 94113337,
          Fee: '10',
          Token: {
            name: 'RLUSD',
            code: '524C555344000000000000000000000000000000',
            issuer: 'rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De',
            value: '1000000000',
          },
        },
        confirmCB: () => {
          /* noop */
        },
        authorizedCB: () => {
          /* noop */
        },
      };

      expect(await xrpSDK.signTrustSet(signData)).toMatchInlineSnapshot(
        `"12001422800000002404EE117E201B059C0E3963D6C38D7EA4C68000524C555344000000000000000000000000000000E5E961C6A025C9404AA7B662DD1DF975BE75D13E68400000000000000A7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F17446304402201DE7855C2222B3C499889457917332AA6BA85AFDCC46FF4208789B4BA7ABDC0002207C24050D0BFF666830DE535EF0D54A13E0E065F25BC4D79BB43CCE65C5D326538114819863812B0B9EA1F48EF5297D2F4EE1119BD872"`
      );
    });
  });

  describe('Test IOU Transfer RLUSD', () => {
    it('iou transfer with RLUSD token', async () => {
      const signData = {
        transport,
        appPrivateKey: props.appPrivateKey,
        appId: props.appId,
        addressIndex: 0,
        iouPayment: {
          TransactionType: 'Payment',
          Flags: 2147483648,
          Sequence: 82710910,
          LastLedgerSequence: 94113337,
          Fee: '10',
          Destination: 'rwjPKE7LqyYYcccwRoJLuGn7TA1Jyw5c6v',
          Token: {
            name: 'RLUSD',
            code: '524C555344000000000000000000000000000000',
            issuer: 'rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De',
            value: '100',
          },
        },
        confirmCB: () => {
          /* noop */
        },
        authorizedCB: () => {
          /* noop */
        },
      };

      expect(await xrpSDK.signIouTransfer(signData)).toMatchInlineSnapshot(
        `"12000022800000002404EE117E201B059C0E3961D5038D7EA4C68000524C555344000000000000000000000000000000E5E961C6A025C9404AA7B662DD1DF975BE75D13E68400000000000000A7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F174473045022100EFA90B162D936A2E6145F39AF28F8ADFACEB95FCE4D72F9760C56B0DFC6EFA5B0220393D506879C5D7398B0F19FDB6A44676700E00B68ACF8CBCB33DE1462F6A27668114819863812B0B9EA1F48EF5297D2F4EE1119BD87283146ABD3AD2BD443171175B7E7FD6C0BF547A6C5A78"`
      );
    });

    it('iou transfer with RLUSD token and amount 0', async () => {
      const signData = {
        transport,
        appPrivateKey: props.appPrivateKey,
        appId: props.appId,
        addressIndex: 0,
        iouPayment: {
          TransactionType: 'Payment',
          Sequence: 93998821,
          LastLedgerSequence: 104796596,
          Fee: '12',
          Destination: 'rwjPKE7LqyYYcccwRoJLuGn7TA1Jyw5c6v',
          Token: {
            name: 'RLUSD',
            code: '524C555344000000000000000000000000000000',
            issuer: 'rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De',
            value: '0',
          },
        },
        confirmCB: () => {
          /* noop */
        },
        authorizedCB: () => {
          /* noop */
        },
      };

      expect(await xrpSDK.signIouTransfer(signData)).toMatchInlineSnapshot(
        `"12000024059A4EE5201B063F11B4618000000000000000524C555344000000000000000000000000000000E5E961C6A025C9404AA7B662DD1DF975BE75D13E68400000000000000C7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F174463044022056467E0C5AE1F3C3F4E1CE6896861935463A65980CD37815B7C861048B8B71F60220603A5183F35D9816AA01CA7B923E46E0BBD7FD9AB28B03336C9A3D5849BC0E238114819863812B0B9EA1F48EF5297D2F4EE1119BD87283146ABD3AD2BD443171175B7E7FD6C0BF547A6C5A78"`
      );
    });
  });

  describe('Test Account Set', () => {
    const createAccountSetSignData = (accountSetPayment: any) => ({
      transport,
      appPrivateKey: props.appPrivateKey,
      appId: props.appId,
      addressIndex: 0,
      accountSetPayment,
      confirmCB: () => {
        /* noop */
      },
      authorizedCB: () => {
        /* noop */
      },
    });

    it('account set with memo', async () => {
      const signData = createAccountSetSignData({
        TransactionType: 'AccountSet',
        Sequence: 1,
        LastLedgerSequence: 1,
        Fee: '12',
        Memos: [
          {
            Memo: {
              MemoData: '6163636F756E74206F776E6572736869702070726F6F66', // "account ownership proof"
            },
          },
        ],
      });

      expect(await xrpSDK.signAccountSet(signData)).toMatchInlineSnapshot(
        `"1200032400000001201B0000000168400000000000000C7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F17446304402205B7206583F93CA1B15D37FBB3A4348C6B7958D91CED6AB3C4F47A09BA9DDE5BB022025586C3264C9125C11C897C97D8D7FFE73E71E9D62261DAB6789AB9B848196358114819863812B0B9EA1F48EF5297D2F4EE1119BD872F9EA7D176163636F756E74206F776E6572736869702070726F6F66E1F1"`
      );
    });

    it('account set with memo data of 127 bytes', async () => {
      const signData = createAccountSetSignData({
        TransactionType: 'AccountSet',
        Sequence: 1,
        LastLedgerSequence: 1,
        Fee: '12',
        Memos: [
          {
            Memo: {
              MemoData: '61'.repeat(127),
            },
          },
        ],
      });

      expect(await xrpSDK.signAccountSet(signData)).toMatchInlineSnapshot(
        `"1200032400000001201B0000000168400000000000000C7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F1744630440220141D536B45287E48D661671549E5CE52934E920EE618050E5CF79D931332EAC302201A1A016EBD57777891B3F4D50DA5B459D1B83A4B63D2FAADB13614E6A3E2F7118114819863812B0B9EA1F48EF5297D2F4EE1119BD872F9EA7D7F61616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161616161E1F1"`
      );
    });

    // Every byte differs from its neighbours, and 251 is prime so the pattern never lines up with
    // the 193/256-byte parts: a misplaced part always changes the output.
    const memoDataOfLength = (length: number) =>
      Array.from({ length }, (_, i) => (i % 251).toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();

    const signAccountSetWithMemoDataOfLength = (length: number) =>
      xrpSDK.signAccountSet(
        createAccountSetSignData({
          TransactionType: 'AccountSet',
          Sequence: 1,
          LastLedgerSequence: 1,
          Fee: '12',
          Memos: [{ Memo: { MemoData: memoDataOfLength(length) } }],
        })
      );

    // The first length a 1-byte signed value cannot hold.
    it('account set with memo data of 128 bytes', async () => {
      expect(await signAccountSetWithMemoDataOfLength(128)).toMatchInlineSnapshot(
        `"1200032400000001201B0000000168400000000000000C7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F174463044022012C831AB3F455DC1AA9A461B7A8DD1BBF48F260724669CA15635B0FF7F04134802205756AA9B9CE0DFC174D2A51D4930CF985D5208B2B32E58CB5984A76EE22C50108114819863812B0B9EA1F48EF5297D2F4EE1119BD872F9EA7D80000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F202122232425262728292A2B2C2D2E2F303132333435363738393A3B3C3D3E3F404142434445464748494A4B4C4D4E4F505152535455565758595A5B5C5D5E5F606162636465666768696A6B6C6D6E6F707172737475767778797A7B7C7D7E7FE1F1"`
      );
    });

    // 192/193 and 448/449 are where the XRPL length prefix changes.
    it('account set with memo data of 192 bytes', async () => {
      expect(await signAccountSetWithMemoDataOfLength(192)).toMatchInlineSnapshot(
        `"1200032400000001201B0000000168400000000000000C7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F174473045022100EDE72E59412A69CF8A7E127704A7FDE6E9EFCFD8CD2EAAE6731ACD347E738D050220602D4049B4B9CA7962D881F2C547BA1290BD1C97E25EBC9C806A352F4AF513C98114819863812B0B9EA1F48EF5297D2F4EE1119BD872F9EA7DC0000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F202122232425262728292A2B2C2D2E2F303132333435363738393A3B3C3D3E3F404142434445464748494A4B4C4D4E4F505152535455565758595A5B5C5D5E5F606162636465666768696A6B6C6D6E6F707172737475767778797A7B7C7D7E7F808182838485868788898A8B8C8D8E8F909192939495969798999A9B9C9D9E9FA0A1A2A3A4A5A6A7A8A9AAABACADAEAFB0B1B2B3B4B5B6B7B8B9BABBBCBDBEBFE1F1"`
      );
    });

    it('account set with memo data of 193 bytes', async () => {
      expect(await signAccountSetWithMemoDataOfLength(193)).toMatchInlineSnapshot(
        `"1200032400000001201B0000000168400000000000000C7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F174463044022002E56AA65F304DA328354690E9EDE3E38530E6A5AFBA591BAC897BF8A6B4ECA302203635450F33944DB54F064C91A361E551CD18F1AE887227E2E8C2FA0E0338DF5C8114819863812B0B9EA1F48EF5297D2F4EE1119BD872F9EA7DC100000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F202122232425262728292A2B2C2D2E2F303132333435363738393A3B3C3D3E3F404142434445464748494A4B4C4D4E4F505152535455565758595A5B5C5D5E5F606162636465666768696A6B6C6D6E6F707172737475767778797A7B7C7D7E7F808182838485868788898A8B8C8D8E8F909192939495969798999A9B9C9D9E9FA0A1A2A3A4A5A6A7A8A9AAABACADAEAFB0B1B2B3B4B5B6B7B8B9BABBBCBDBEBFC0E1F1"`
      );
    });

    it('account set with memo data of 448 bytes', async () => {
      expect(await signAccountSetWithMemoDataOfLength(448)).toMatchInlineSnapshot(
        `"1200032400000001201B0000000168400000000000000C7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F174473045022100F16B34AE128C3AE2EB8630E347F01191C90E1288D60C773F1680CFA11021DD7202202C370FB552B4D4718550A197FB5B36BB0EFC4049DED8F2FB9D47B3EC5A519F4A8114819863812B0B9EA1F48EF5297D2F4EE1119BD872F9EA7DC1FF000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F202122232425262728292A2B2C2D2E2F303132333435363738393A3B3C3D3E3F404142434445464748494A4B4C4D4E4F505152535455565758595A5B5C5D5E5F606162636465666768696A6B6C6D6E6F707172737475767778797A7B7C7D7E7F808182838485868788898A8B8C8D8E8F909192939495969798999A9B9C9D9E9FA0A1A2A3A4A5A6A7A8A9AAABACADAEAFB0B1B2B3B4B5B6B7B8B9BABBBCBDBEBFC0C1C2C3C4C5C6C7C8C9CACBCCCDCECFD0D1D2D3D4D5D6D7D8D9DADBDCDDDEDFE0E1E2E3E4E5E6E7E8E9EAEBECEDEEEFF0F1F2F3F4F5F6F7F8F9FA000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F202122232425262728292A2B2C2D2E2F303132333435363738393A3B3C3D3E3F404142434445464748494A4B4C4D4E4F505152535455565758595A5B5C5D5E5F606162636465666768696A6B6C6D6E6F707172737475767778797A7B7C7D7E7F808182838485868788898A8B8C8D8E8F909192939495969798999A9B9C9D9E9FA0A1A2A3A4A5A6A7A8A9AAABACADAEAFB0B1B2B3B4B5B6B7B8B9BABBBCBDBEBFC0C1C2C3C4E1F1"`
      );
    });

    it('account set with memo data of 449 bytes', async () => {
      expect(await signAccountSetWithMemoDataOfLength(449)).toMatchInlineSnapshot(
        `"1200032400000001201B0000000168400000000000000C7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F174473045022100BB512ABDC84DC7A2D0BA258705DBA5C48E9C9F2A74CA9DB39E4FB6E7A4EB35C8022047802FFC8576B41814A2FCC0956A6263CA61A61F217C0A6974F8972B17B6E7C08114819863812B0B9EA1F48EF5297D2F4EE1119BD872F9EA7DC200000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F202122232425262728292A2B2C2D2E2F303132333435363738393A3B3C3D3E3F404142434445464748494A4B4C4D4E4F505152535455565758595A5B5C5D5E5F606162636465666768696A6B6C6D6E6F707172737475767778797A7B7C7D7E7F808182838485868788898A8B8C8D8E8F909192939495969798999A9B9C9D9E9FA0A1A2A3A4A5A6A7A8A9AAABACADAEAFB0B1B2B3B4B5B6B7B8B9BABBBCBDBEBFC0C1C2C3C4C5C6C7C8C9CACBCCCDCECFD0D1D2D3D4D5D6D7D8D9DADBDCDDDEDFE0E1E2E3E4E5E6E7E8E9EAEBECEDEEEFF0F1F2F3F4F5F6F7F8F9FA000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F202122232425262728292A2B2C2D2E2F303132333435363738393A3B3C3D3E3F404142434445464748494A4B4C4D4E4F505152535455565758595A5B5C5D5E5F606162636465666768696A6B6C6D6E6F707172737475767778797A7B7C7D7E7F808182838485868788898A8B8C8D8E8F909192939495969798999A9B9C9D9E9FA0A1A2A3A4A5A6A7A8A9AAABACADAEAFB0B1B2B3B4B5B6B7B8B9BABBBCBDBEBFC0C1C2C3C4C5E1F1"`
      );
    });

    // The longest MemoData the script accepts.
    it('account set with memo data of 704 bytes', async () => {
      expect(await signAccountSetWithMemoDataOfLength(704)).toMatchInlineSnapshot(
        `"1200032400000001201B0000000168400000000000000C7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F17447304502210088A94314762F0BA123060FA58634B2ADE47BF40840853A13CB4573E04E935238022003ABD0B8BB7B16CF7E14113377565C2EA525899548B83D09894FB85E31F722358114819863812B0B9EA1F48EF5297D2F4EE1119BD872F9EA7DC2FF000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F202122232425262728292A2B2C2D2E2F303132333435363738393A3B3C3D3E3F404142434445464748494A4B4C4D4E4F505152535455565758595A5B5C5D5E5F606162636465666768696A6B6C6D6E6F707172737475767778797A7B7C7D7E7F808182838485868788898A8B8C8D8E8F909192939495969798999A9B9C9D9E9FA0A1A2A3A4A5A6A7A8A9AAABACADAEAFB0B1B2B3B4B5B6B7B8B9BABBBCBDBEBFC0C1C2C3C4C5C6C7C8C9CACBCCCDCECFD0D1D2D3D4D5D6D7D8D9DADBDCDDDEDFE0E1E2E3E4E5E6E7E8E9EAEBECEDEEEFF0F1F2F3F4F5F6F7F8F9FA000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F202122232425262728292A2B2C2D2E2F303132333435363738393A3B3C3D3E3F404142434445464748494A4B4C4D4E4F505152535455565758595A5B5C5D5E5F606162636465666768696A6B6C6D6E6F707172737475767778797A7B7C7D7E7F808182838485868788898A8B8C8D8E8F909192939495969798999A9B9C9D9E9FA0A1A2A3A4A5A6A7A8A9AAABACADAEAFB0B1B2B3B4B5B6B7B8B9BABBBCBDBEBFC0C1C2C3C4C5C6C7C8C9CACBCCCDCECFD0D1D2D3D4D5D6D7D8D9DADBDCDDDEDFE0E1E2E3E4E5E6E7E8E9EAEBECEDEEEFF0F1F2F3F4F5F6F7F8F9FA000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F202122232425262728292A2B2C2D2E2F303132333435363738393A3B3C3D3E3F404142434445464748494A4B4C4D4E4F505152535455565758595A5B5C5D5E5F606162636465666768696A6B6C6D6E6F707172737475767778797A7B7C7D7E7F808182838485868788898A8B8C8D8E8F909192939495969798999A9B9C9D9E9FA0A1A2A3A4A5A6A7A8A9AAABACADAEAFB0B1B2B3B4B5B6B7B8B9BABBBCBDBEBFC0C1C2C3C4C5C6C7C8C9E1F1"`
      );
    });

    it('account set with memo type, memo data and memo format', async () => {
      const signData = createAccountSetSignData({
        TransactionType: 'AccountSet',
        Sequence: 1,
        LastLedgerSequence: 1,
        Fee: '12',
        Memos: [
          {
            Memo: {
              MemoType: '70726F6F66', // "proof"
              MemoData: '6163636F756E74206F776E6572736869702070726F6F66', // "account ownership proof"
              MemoFormat: '746578742F706C61696E', // "text/plain"
            },
          },
        ],
      });

      expect(await xrpSDK.signAccountSet(signData)).toMatchInlineSnapshot(
        `"1200032400000001201B0000000168400000000000000C7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F174473045022100956061A68CDDB392C86CEC7E7C6F4325A359C58E6621DE50BFB20496DF269A780220151ECF1BC82F7BCF35A2F440786B45DE623F36C4A02973BDA473914AF2724D878114819863812B0B9EA1F48EF5297D2F4EE1119BD872F9EA7C0570726F6F667D176163636F756E74206F776E6572736869702070726F6F667E0A746578742F706C61696EE1F1"`
      );
    });

    it('account set with every memo field at its longest', async () => {
      const signData = createAccountSetSignData({
        TransactionType: 'AccountSet',
        Sequence: 1,
        LastLedgerSequence: 1,
        Fee: '12',
        Memos: [
          { Memo: { MemoType: '74'.repeat(127), MemoData: memoDataOfLength(704), MemoFormat: '66'.repeat(127) } },
        ],
      });

      expect(await xrpSDK.signAccountSet(signData)).toMatchInlineSnapshot(
        `"1200032400000001201B0000000168400000000000000C7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F174473045022100FC81D4C79380DF9CF0A0E894854893AA1BC610B914386F39B9AB8AD933523ED5022056A7029244280C2B3FB7A165BCFE224FC3A3D48E667F924D743E39C16E85B6068114819863812B0B9EA1F48EF5297D2F4EE1119BD872F9EA7C7F747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747474747DC2FF000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F202122232425262728292A2B2C2D2E2F303132333435363738393A3B3C3D3E3F404142434445464748494A4B4C4D4E4F505152535455565758595A5B5C5D5E5F606162636465666768696A6B6C6D6E6F707172737475767778797A7B7C7D7E7F808182838485868788898A8B8C8D8E8F909192939495969798999A9B9C9D9E9FA0A1A2A3A4A5A6A7A8A9AAABACADAEAFB0B1B2B3B4B5B6B7B8B9BABBBCBDBEBFC0C1C2C3C4C5C6C7C8C9CACBCCCDCECFD0D1D2D3D4D5D6D7D8D9DADBDCDDDEDFE0E1E2E3E4E5E6E7E8E9EAEBECEDEEEFF0F1F2F3F4F5F6F7F8F9FA000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F202122232425262728292A2B2C2D2E2F303132333435363738393A3B3C3D3E3F404142434445464748494A4B4C4D4E4F505152535455565758595A5B5C5D5E5F606162636465666768696A6B6C6D6E6F707172737475767778797A7B7C7D7E7F808182838485868788898A8B8C8D8E8F909192939495969798999A9B9C9D9E9FA0A1A2A3A4A5A6A7A8A9AAABACADAEAFB0B1B2B3B4B5B6B7B8B9BABBBCBDBEBFC0C1C2C3C4C5C6C7C8C9CACBCCCDCECFD0D1D2D3D4D5D6D7D8D9DADBDCDDDEDFE0E1E2E3E4E5E6E7E8E9EAEBECEDEEEFF0F1F2F3F4F5F6F7F8F9FA000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F202122232425262728292A2B2C2D2E2F303132333435363738393A3B3C3D3E3F404142434445464748494A4B4C4D4E4F505152535455565758595A5B5C5D5E5F606162636465666768696A6B6C6D6E6F707172737475767778797A7B7C7D7E7F808182838485868788898A8B8C8D8E8F909192939495969798999A9B9C9D9E9FA0A1A2A3A4A5A6A7A8A9AAABACADAEAFB0B1B2B3B4B5B6B7B8B9BABBBCBDBEBFC0C1C2C3C4C5C6C7C8C97E7F66666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666E1F1"`
      );
    });

    it.each`
      title                                  | seVersion | error
      ${'Pro SE older than 336'}             | ${335}    | ${'AccountSet requires Pro SE version 336 or above.'}
      ${'a failed SE version query'}         | ${0}      | ${'Failed to read the SE version.'}
      ${'a non-numeric SE version response'} | ${NaN}    | ${'Failed to read the SE version.'}
    `('rejects account set on $title', async ({ seVersion, error }) => {
      if (cardType !== CardType.Pro) return;
      const getSEVersion = jest.spyOn(info, 'getSEVersion').mockResolvedValueOnce(seVersion);
      const signData = createAccountSetSignData({
        TransactionType: 'AccountSet',
        Sequence: 1,
        LastLedgerSequence: 1,
        Fee: '12',
      });

      await expect(xrpSDK.signAccountSet(signData)).rejects.toThrow(error);
      getSEVersion.mockRestore();
    });

    it('account set without memo', async () => {
      const signData = createAccountSetSignData({
        TransactionType: 'AccountSet',
        Sequence: 93998821,
        LastLedgerSequence: 104796596,
        Fee: '12',
      });

      expect(await xrpSDK.signAccountSet(signData)).toMatchInlineSnapshot(
        `"12000324059A4EE5201B063F11B468400000000000000C7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F1744630440220207B6E8FE202E65526334F72931D2A4A31EB381A4A09B8A0459C1BF1A8A579F302206D8062E024FD2B0A52BEF7A16ED346E19D062B059E75E4369E8A42E7588073EF8114819863812B0B9EA1F48EF5297D2F4EE1119BD872"`
      );
    });

    // Each fee has a byte >= 0x80, which the firmware's signed byte comparison used to misjudge.
    it.each(['128', '255', '32768', '65535'])('card signs account set with fee %s drops', async (fee) => {
      const signData = createAccountSetSignData({
        TransactionType: 'AccountSet',
        Sequence: 93998821,
        LastLedgerSequence: 104796596,
        Fee: fee,
      });

      const signedTx = await xrpSDK.signAccountSet(signData);
      expect(codec.decode(signedTx).Fee).toBe(fee);
    });

    it('account set with Flags and DestinationTag set to undefined', async () => {
      const signData = createAccountSetSignData({
        TransactionType: 'AccountSet',
        Sequence: 93998821,
        LastLedgerSequence: 104796596,
        Fee: '12',
        Flags: undefined,
        DestinationTag: undefined,
      });

      // Same as "account set without memo": Flags and DestinationTag set to undefined are not encoded.
      expect(await xrpSDK.signAccountSet(signData)).toMatchInlineSnapshot(
        `"12000324059A4EE5201B063F11B468400000000000000C7321035659B8E4B0D46DC5B22F62EF6211206C2F9AA4C28689217BE99FDD5C706516F1744630440220207B6E8FE202E65526334F72931D2A4A31EB381A4A09B8A0459C1BF1A8A579F302206D8062E024FD2B0A52BEF7A16ED346E19D062B059E75E4369E8A42E7588073EF8114819863812B0B9EA1F48EF5297D2F4EE1119BD872"`
      );
    });

    it('card rejects account set with fee above the 65,535 drops cap', async () => {
      const signData = createAccountSetSignData({
        TransactionType: 'AccountSet',
        Sequence: 93998821,
        LastLedgerSequence: 104796596,
        Fee: '65536',
      });

      // SE firmware versions return different status words for a script abort (e.g. 6A07, 6A11, 6A05),
      // so only check that the card rejects it while executing the script (INS A2).
      await expect(xrpSDK.signAccountSet(signData)).rejects.toThrow('"INS":"A2"');
    });

    it.each`
      scenario                           | extraFields                                                                | error
      ${'Flags'}                         | ${{ Flags: 65536 }}                                                        | ${'Flags and DestinationTag are not supported in AccountSet.'}
      ${'DestinationTag'}                | ${{ DestinationTag: 1 }}                                                   | ${'Flags and DestinationTag are not supported in AccountSet.'}
      ${'missing Sequence'}              | ${{ Sequence: undefined }}                                                 | ${'Sequence, LastLedgerSequence and Fee are required in AccountSet.'}
      ${'missing LastLedgerSequence'}    | ${{ LastLedgerSequence: undefined }}                                       | ${'Sequence, LastLedgerSequence and Fee are required in AccountSet.'}
      ${'missing Fee'}                   | ${{ Fee: undefined }}                                                      | ${'Sequence, LastLedgerSequence and Fee are required in AccountSet.'}
      ${'empty memos'}                   | ${{ Memos: [] }}                                                           | ${'Memos must not be empty.'}
      ${'two memos'}                     | ${{ Memos: [{ Memo: { MemoData: '01' } }, { Memo: { MemoData: '02' } }] }} | ${'Only one memo is supported at this time.'}
      ${'empty memo data'}               | ${{ Memos: [{ Memo: { MemoData: '' } }] }}                                 | ${'MemoData must be 1 to 704 bytes of hex in AccountSet.'}
      ${'odd-length memo data'}          | ${{ Memos: [{ Memo: { MemoData: 'abc' } }] }}                              | ${'MemoData must be 1 to 704 bytes of hex in AccountSet.'}
      ${'memo data over 704 bytes'}      | ${{ Memos: [{ Memo: { MemoData: '61'.repeat(705) } }] }}                   | ${'MemoData must be 1 to 704 bytes of hex in AccountSet.'}
      ${'memo type without memo data'}   | ${{ Memos: [{ Memo: { MemoType: '70726F6F66' } }] }}                       | ${'MemoData is required in a memo of AccountSet.'}
      ${'memo format without memo data'} | ${{ Memos: [{ Memo: { MemoFormat: '746578742F706C61696E' } }] }}           | ${'MemoData is required in a memo of AccountSet.'}
      ${'empty memo type'}               | ${{ Memos: [{ Memo: { MemoType: '', MemoData: '02' } }] }}                 | ${'MemoType must be 1 to 127 bytes of hex in AccountSet.'}
      ${'odd-length memo type'}          | ${{ Memos: [{ Memo: { MemoType: 'abc', MemoData: '02' } }] }}              | ${'MemoType must be 1 to 127 bytes of hex in AccountSet.'}
      ${'memo type over 127 bytes'}      | ${{ Memos: [{ Memo: { MemoType: '74'.repeat(128), MemoData: '02' } }] }}   | ${'MemoType must be 1 to 127 bytes of hex in AccountSet.'}
      ${'empty memo format'}             | ${{ Memos: [{ Memo: { MemoFormat: '', MemoData: '02' } }] }}               | ${'MemoFormat must be 1 to 127 bytes of hex in AccountSet.'}
      ${'memo format over 127 bytes'}    | ${{ Memos: [{ Memo: { MemoFormat: '66'.repeat(128), MemoData: '02' } }] }} | ${'MemoFormat must be 1 to 127 bytes of hex in AccountSet.'}
    `('rejects account set with $scenario', async ({ extraFields, error }) => {
      const signData = createAccountSetSignData({
        TransactionType: 'AccountSet',
        Sequence: 93998821,
        LastLedgerSequence: 104796596,
        Fee: '12',
        ...extraFields,
      });

      await expect(xrpSDK.signAccountSet(signData)).rejects.toThrow(error);
    });
  });
});
