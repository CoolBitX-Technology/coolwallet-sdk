import { createHash } from 'crypto';
import { ec as EC } from 'elliptic';
import { CardType, Transport } from '../../src';
import { getPublicKeyByPath } from '../../src/coin/derive';
import { ECIESDec, ECIESenc } from '../../src/crypto/encryptions';
import { changePairingPassword, getPairingPassword, register } from '../../src/wallet/client';
import { setSeed } from '../../src/wallet/secret';

const secp256k1 = new EC('secp256k1');
const hex = (key: EC.KeyPair) => ({
  publicKey: key.getPublic(false, 'hex'),
  privateKey: key.getPrivate('hex').padStart(64, '0'),
});
// KEY_SE_TRANS, the app's pairing key, and the key the card makes for one 8058.
const se = hex(secp256k1.keyFromPrivate('22'.repeat(32)));
const app = hex(secp256k1.keyFromPrivate('11'.repeat(32)));
const cardOneTime = hex(secp256k1.keyFromPrivate('33'.repeat(32)));

const appId = 'ab'.repeat(20);
const cardId = Buffer.from('CWP123456', 'ascii').toString('hex');
const nonce = '0102030405060708';
const pairingPassword = 'ff123456';
const accountKey = '02' + '5a'.repeat(32) + '6b'.repeat(32);
const seedHex = 'c0'.repeat(64);
const path = '328000002C8000003C80000000';

const PUBLIC_KEY_HEX = 130;
// appId (20 bytes) and the command signature padded to 72 bytes
const SIGNED_TAIL_HEX = 40 + 144;

type Sent = { ins: string; p1: string; data: string };

const mockCard = ({
  cardType = CardType.Pro,
  seVersion = cardType === CardType.Go ? 104 : 350,
  versionResponse,
  signer = se.privateKey,
  powerLosses = 0,
}: {
  cardType?: CardType;
  seVersion?: number;
  versionResponse?: string;
  signer?: string;
  // How many times the card loses its one-time key (as on a power loss) before the command that needs it.
  powerLosses?: number;
} = {}) => {
  const sent: Sent[] = [];
  const oneTime = seVersion >= (cardType === CardType.Go ? 104 : 350);
  // The key from the last 802C, which 8098 encrypts to.
  let accountKeyRecipient = app.publicKey;
  let lossesLeft = powerLosses;
  const keyLost = () => {
    if (!oneTime || lossesLeft === 0) return false;
    lossesLeft -= 1;
    return true;
  };
  const transport = {
    cardType,
    request: jest.fn(async (command: string, packets: string) => {
      // command = pid(00) cmdLen(09) CLA INS P1 P2 ...; packets end with a 1-byte checksum
      const ins = command.slice(6, 8).toUpperCase();
      const data = packets.slice(0, -2);
      sent.push({ ins, p1: command.slice(8, 10), data });
      switch (ins) {
        case '52':
          return versionResponse ?? seVersion.toString(16).padStart(4, '0') + '9000';
        case 'CA':
          return cardId + '9000';
        case '54':
          return nonce + '9000';
        case '58': {
          if (!oneTime) return '6D00';
          const digest = createHash('sha256')
            .update(Buffer.from(Buffer.from('CW-EPH-1').toString('hex') + cardId + data + cardOneTime.publicKey, 'hex'))
            .digest();
          return '01' + cardOneTime.publicKey + secp256k1.keyFromPrivate(signer).sign(digest).toDER('hex') + '9000';
        }
        case '10':
          return keyLost() ? '6950' : appId + '9000';
        case '12':
        case '2A':
          if (!signedByApp(ins, data)) return '6904';
          return keyLost() ? '6950' : '9000';
        case '1A': {
          const recipient = oneTime ? data.slice(0, PUBLIC_KEY_HEX) : app.publicKey;
          if (!signedByApp('1A', data)) return '6904';
          return ECIESenc(recipient, pairingPassword) + '9000';
        }
        case '2C':
          if (!signedByApp('2C', data)) return '6904';
          accountKeyRecipient = oneTime ? data.slice(0, PUBLIC_KEY_HEX) : app.publicKey;
          return '9000';
        case '98':
          return ECIESenc(accountKeyRecipient, accountKey) + '9000';
        default:
          return '9000';
      }
    }),
  } as unknown as Transport;
  const of = (ins: string) => sent.filter((apdu) => apdu.ins === ins);
  const order = () => sent.map((apdu) => apdu.ins);
  return { transport, of, order };
};

// What the card checks: the app signs header || data || nonce, and the data includes the app's one-time key.
const signedByApp = (ins: string, data: string): boolean => {
  const signedData = data.slice(0, -SIGNED_TAIL_HEX);
  const der = data.slice(-144).replace(/^(00)+/, '');
  const digest = createHash('sha256')
    .update(Buffer.from('80' + ins + '0000' + signedData + nonce, 'hex'))
    .digest();
  try {
    return secp256k1.keyFromPublic(app.publicKey, 'hex').verify(digest, der);
  } catch (e) {
    return false;
  }
};

const decrypts = (privateKey: string, payload: string) => {
  try {
    return ECIESDec(privateKey, payload);
  } catch (e) {
    return undefined;
  }
};

beforeAll(() => {
  jest.spyOn(console, 'debug').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('register', () => {
  it('encrypts to a one-time key on Pro SE 350', async () => {
    const { transport, of, order } = mockCard();
    await expect(register(transport, app.publicKey, '123456', 'test', se.publicKey)).resolves.toBe(appId);
    expect(order().indexOf('58')).toBeLessThan(order().indexOf('10'));
    const [apdu] = of('10');
    expect(apdu.p1).toBe('01');
    expect(decrypts(cardOneTime.privateKey, apdu.data)?.slice(0, 8).toUpperCase()).toBe('FF123456');
    expect(decrypts(se.privateKey, apdu.data)).toBeUndefined();
  });

  it('gets a new one-time key for every attempt', async () => {
    const { transport, of } = mockCard();
    await register(transport, app.publicKey, '123456', 'test', se.publicKey);
    await register(transport, app.publicKey, '123456', 'test', se.publicKey);
    expect(of('58')).toHaveLength(2);
    expect(of('58')[0].data).not.toBe(of('58')[1].data);
  });

  it('keeps the old flow on Pro SE 349', async () => {
    const { transport, of } = mockCard({ seVersion: 349 });
    await register(transport, app.publicKey, '123456', 'test', se.publicKey);
    expect(of('58')).toHaveLength(0);
    const [apdu] = of('10');
    expect(apdu.p1).toBe('01');
    expect(decrypts(se.privateKey, apdu.data)?.slice(0, 8).toUpperCase()).toBe('FF123456');
  });

  it('sends nothing when the one-time key is not signed by the card', async () => {
    const { transport, of } = mockCard({ signer: '55'.repeat(32) });
    await expect(register(transport, app.publicKey, '123456', 'test', se.publicKey)).rejects.toThrow(
      'not signed by this card'
    );
    expect(of('10')).toHaveLength(0);
  });

  it('sends nothing when the version cannot be read', async () => {
    const { transport, of } = mockCard({ versionResponse: '6F00' });
    await expect(register(transport, app.publicKey, '123456', 'test', se.publicKey)).rejects.toThrow();
    expect(of('10')).toHaveLength(0);
  });
});

describe('a card seen at 350 that reports 349', () => {
  const downgraded = () => {
    const card = mockCard({ seVersion: 349 });
    card.transport.knownSEVersion = 350;
    return card;
  };

  it('is refused by register before the pairing data is sent', async () => {
    const { transport, of } = downgraded();
    await expect(register(transport, app.publicKey, '123456', 'test', se.publicKey)).rejects.toThrow('lower than 350');
    expect(of('10')).toHaveLength(0);
  });

  it('is refused by setSeed before the seed is sent', async () => {
    const { transport, of } = downgraded();
    await expect(setSeed(transport, appId, app.privateKey, seedHex, se.publicKey)).rejects.toThrow('lower than 350');
    expect(of('2A')).toHaveLength(0);
  });

  it('is refused by getPairingPassword and the account key read', async () => {
    const { transport, of } = downgraded();
    await expect(getPairingPassword(transport, appId, app.privateKey)).rejects.toThrow('lower than 350');
    await expect(getPublicKeyByPath(transport, appId, app.privateKey, path)).rejects.toThrow('lower than 350');
    expect(of('1A')).toHaveLength(0);
    expect(of('2C')).toHaveLength(0);
  });
});

describe('setSeed', () => {
  it('encrypts the seed to a one-time key on Pro SE 350', async () => {
    const { transport, of, order } = mockCard();
    await setSeed(transport, appId, app.privateKey, seedHex, se.publicKey);
    expect(order().indexOf('58')).toBeLessThan(order().indexOf('2A'));
    expect(order().indexOf('54')).toBeLessThan(order().indexOf('2A'));
    const payload = of('2A')[0].data.slice(0, -SIGNED_TAIL_HEX);
    expect(decrypts(cardOneTime.privateKey, payload)).toBe(seedHex);
    expect(decrypts(se.privateKey, payload)).toBeUndefined();
  });

  it('keeps the old flow on Pro SE 349', async () => {
    const { transport, of } = mockCard({ seVersion: 349 });
    await setSeed(transport, appId, app.privateKey, seedHex, se.publicKey);
    expect(of('58')).toHaveLength(0);
    expect(decrypts(se.privateKey, of('2A')[0].data.slice(0, -SIGNED_TAIL_HEX))).toBe(seedHex);
  });

  it('does not send the seed when the one-time key is not signed by the card', async () => {
    const { transport, of } = mockCard({ signer: '55'.repeat(32) });
    await expect(setSeed(transport, appId, app.privateKey, seedHex, se.publicKey)).rejects.toThrow(
      'not signed by this card'
    );
    expect(of('2A')).toHaveLength(0);
  });

  it('does not send the seed when the version cannot be read', async () => {
    const { transport, of } = mockCard({ versionResponse: '6F00' });
    await expect(setSeed(transport, appId, app.privateKey, seedHex, se.publicKey)).rejects.toThrow();
    expect(of('2A')).toHaveLength(0);
  });
});

describe('getPairingPassword', () => {
  it('sends a new app key with every request on Pro SE 350', async () => {
    const { transport, of } = mockCard();
    await expect(getPairingPassword(transport, appId, app.privateKey)).resolves.toBe('123456');
    await expect(getPairingPassword(transport, appId, app.privateKey)).resolves.toBe('123456');
    const [first, second] = of('1A').map((apdu) => apdu.data);
    expect(first).toHaveLength(PUBLIC_KEY_HEX + SIGNED_TAIL_HEX);
    expect(first.slice(0, 2)).toBe('04');
    expect(first.slice(0, PUBLIC_KEY_HEX)).not.toBe(app.publicKey);
    expect(first.slice(0, PUBLIC_KEY_HEX)).not.toBe(second.slice(0, PUBLIC_KEY_HEX));
  });

  it('keeps the old flow on Pro SE 349', async () => {
    const { transport, of } = mockCard({ seVersion: 349 });
    await expect(getPairingPassword(transport, appId, app.privateKey)).resolves.toBe('123456');
    expect(of('1A')[0].data).toHaveLength(SIGNED_TAIL_HEX);
  });
});

describe('getPublicKeyByPath', () => {
  it('sends a new app key with every authorization on Pro SE 350', async () => {
    const { transport, of } = mockCard();
    await expect(getPublicKeyByPath(transport, appId, app.privateKey, path)).resolves.toBe(accountKey);
    await expect(getPublicKeyByPath(transport, appId, app.privateKey, path)).resolves.toBe(accountKey);
    const [first, second] = of('2C').map((apdu) => apdu.data);
    expect(first).toHaveLength(PUBLIC_KEY_HEX + SIGNED_TAIL_HEX);
    expect(first.slice(0, PUBLIC_KEY_HEX)).not.toBe(second.slice(0, PUBLIC_KEY_HEX));
  });

  it('reads several keys after one authorization', async () => {
    const { transport, of } = mockCard();
    await getPublicKeyByPath(transport, appId, app.privateKey, path);
    // the card keeps encrypting to the key of that authorization
    await expect(getPublicKeyByPath(transport, appId, app.privateKey, path, false)).resolves.toBe(accountKey);
    await expect(getPublicKeyByPath(transport, appId, app.privateKey, path, false)).resolves.toBe(accountKey);
    expect(of('2C')).toHaveLength(1);
    expect(of('98')).toHaveLength(3);
  });

  it('lets a read finish when another call authorizes while it waits for the card', async () => {
    const { transport } = mockCard();
    const request = transport.request;
    let second: Promise<string> | undefined;
    transport.request = jest.fn(async (command: string, packets: string) => {
      const reply = await request(command, packets);
      // The first 8098 has been answered; start a second call before the first one gets the reply.
      if (command.slice(6, 8) === '98' && !second) {
        second = getPublicKeyByPath(transport, appId, app.privateKey, path);
        // Its result is checked below; this only keeps a failure from surfacing as an unhandled rejection.
        second.catch(() => undefined);
      }
      return reply;
    });
    await expect(getPublicKeyByPath(transport, appId, app.privateKey, path)).resolves.toBe(accountKey);
    await expect(second).resolves.toBe(accountKey);
  });

  it('keeps the old flow on Pro SE 349', async () => {
    const { transport, of } = mockCard({ seVersion: 349 });
    await expect(getPublicKeyByPath(transport, appId, app.privateKey, path)).resolves.toBe(accountKey);
    expect(of('2C')[0].data).toHaveLength(SIGNED_TAIL_HEX);
  });
});

describe('CoolWallet Go', () => {
  const go = (options: Parameters<typeof mockCard>[0] = {}) => mockCard({ cardType: CardType.Go, ...options });
  const newPassword = '87654321';

  it('registers with a one-time key on SE 104', async () => {
    const { transport, of, order } = go();
    await expect(register(transport, app.publicKey, '12345678', 'test', se.publicKey)).resolves.toBe(appId);
    expect(order().indexOf('58')).toBeLessThan(order().indexOf('10'));
    expect(decrypts(cardOneTime.privateKey, of('10')[0].data)?.slice(0, 8)).toBe('12345678');
    expect(decrypts(se.privateKey, of('10')[0].data)).toBeUndefined();
  });

  it('sets the seed with a one-time key on SE 104', async () => {
    const { transport, of } = go();
    await setSeed(transport, appId, app.privateKey, seedHex, se.publicKey);
    const payload = of('2A')[0].data.slice(0, -SIGNED_TAIL_HEX);
    expect(decrypts(cardOneTime.privateKey, payload)).toBe(seedHex);
    expect(decrypts(se.privateKey, payload)).toBeUndefined();
  });

  it('changes the pairing password with a one-time key on SE 104', async () => {
    const { transport, of, order } = go();
    await changePairingPassword(transport, appId, app.privateKey, newPassword, se.publicKey);
    expect(order().indexOf('58')).toBeLessThan(order().indexOf('12'));
    expect(order().indexOf('54')).toBeLessThan(order().indexOf('12'));
    const payload = of('12')[0].data.slice(0, -SIGNED_TAIL_HEX);
    // 65-byte sender key, 20-byte MAC and one AES block: the only length the card accepts
    expect(payload).toHaveLength(101 * 2);
    expect(decrypts(cardOneTime.privateKey, payload)).toBe(newPassword);
    expect(decrypts(se.privateKey, payload)).toBeUndefined();
  });

  it('reads account keys with a new app key per authorization on SE 104', async () => {
    const { transport, of } = go();
    await expect(getPublicKeyByPath(transport, appId, app.privateKey, path)).resolves.toBe(accountKey);
    expect(of('2C')[0].data).toHaveLength(PUBLIC_KEY_HEX + SIGNED_TAIL_HEX);
    expect(of('2C')[0].data.slice(0, PUBLIC_KEY_HEX)).not.toBe(app.publicKey);
  });

  it('keeps the old flow on SE 103', async () => {
    const { transport, of } = go({ seVersion: 103 });
    await register(transport, app.publicKey, '12345678', 'test', se.publicKey);
    await setSeed(transport, appId, app.privateKey, seedHex, se.publicKey);
    await changePairingPassword(transport, appId, app.privateKey, newPassword, se.publicKey);
    await expect(getPublicKeyByPath(transport, appId, app.privateKey, path)).resolves.toBe(accountKey);
    expect(of('58')).toHaveLength(0);
    expect(decrypts(se.privateKey, of('10')[0].data)?.slice(0, 8)).toBe('12345678');
    expect(decrypts(se.privateKey, of('2A')[0].data.slice(0, -SIGNED_TAIL_HEX))).toBe(seedHex);
    expect(decrypts(se.privateKey, of('12')[0].data.slice(0, -SIGNED_TAIL_HEX))).toBe(newPassword);
    expect(of('2C')[0].data).toHaveLength(SIGNED_TAIL_HEX);
  });

  it('sends no password when the one-time key is not signed by the card', async () => {
    const { transport, of } = go({ signer: '55'.repeat(32) });
    await expect(changePairingPassword(transport, appId, app.privateKey, newPassword, se.publicKey)).rejects.toThrow(
      'not signed by this card'
    );
    expect(of('12')).toHaveLength(0);
  });

  it('refuses a card seen at 104 that reports 103 before anything is sent', async () => {
    const { transport, of } = go({ seVersion: 103 });
    transport.knownSEVersion = 104;
    await expect(register(transport, app.publicKey, '12345678', 'test', se.publicKey)).rejects.toThrow(
      'lower than 104'
    );
    await expect(setSeed(transport, appId, app.privateKey, seedHex, se.publicKey)).rejects.toThrow('lower than 104');
    await expect(changePairingPassword(transport, appId, app.privateKey, newPassword, se.publicKey)).rejects.toThrow(
      'lower than 104'
    );
    await expect(getPublicKeyByPath(transport, appId, app.privateKey, path)).rejects.toThrow('lower than 104');
    ['10', '2A', '12', '2C'].forEach((ins) => expect(of(ins)).toHaveLength(0));
  });
});

describe('a card that lost its one-time key (6950)', () => {
  it('gets a new key and sends register once more', async () => {
    const { transport, of } = mockCard({ cardType: CardType.Go, powerLosses: 1 });
    await expect(register(transport, app.publicKey, '12345678', 'test', se.publicKey)).resolves.toBe(appId);
    expect(of('58')).toHaveLength(2);
    expect(of('10')).toHaveLength(2);
    expect(of('58')[0].data).not.toBe(of('58')[1].data);
  });

  it('signs the second setSeed and changePairPwd again, with a new nonce request', async () => {
    const seed = mockCard({ cardType: CardType.Go, powerLosses: 1 });
    await setSeed(seed.transport, appId, app.privateKey, seedHex, se.publicKey);
    expect(seed.of('58')).toHaveLength(2);
    expect(seed.of('54')).toHaveLength(2);
    expect(seed.of('2A')).toHaveLength(2);
    expect(seed.of('2A')[0].data).not.toBe(seed.of('2A')[1].data);

    const change = mockCard({ cardType: CardType.Go, powerLosses: 1 });
    await changePairingPassword(change.transport, appId, app.privateKey, '87654321', se.publicKey);
    expect(change.of('58')).toHaveLength(2);
    expect(change.of('54')).toHaveLength(2);
    expect(change.of('12')).toHaveLength(2);
  });

  it('gives up after one more attempt', async () => {
    const { transport, of } = mockCard({ powerLosses: 2 });
    await expect(register(transport, app.publicKey, '123456', 'test', se.publicKey)).rejects.toThrow('6950');
    expect(of('10')).toHaveLength(2);
  });
});

describe('logging', () => {
  it.each([350, 349])('logs no command data, nonce or signature on Pro SE %p', async (seVersion) => {
    const debug = console.debug as jest.Mock;
    debug.mockClear();
    const { transport, of } = mockCard({ seVersion });
    await register(transport, app.publicKey, '123456', 'test', se.publicKey);
    await setSeed(transport, appId, app.privateKey, seedHex, se.publicKey);
    await getPairingPassword(transport, appId, app.privateKey);
    await getPublicKeyByPath(transport, appId, app.privateKey, path);

    const logged = debug.mock.calls
      .flat()
      .map((entry) => String(entry))
      .join('\n')
      .toLowerCase();
    const sent = ['58', '10', '2A', '1A', '2C', '98'].flatMap((ins) => of(ins)).filter((apdu) => apdu.data);
    expect(sent.length).toBeGreaterThanOrEqual(5);
    sent.forEach((apdu) => {
      expect(logged).not.toContain(apdu.data.toLowerCase());
      // the signature at the end of the command, which the signing helper used to log on its own
      expect(logged).not.toContain(apdu.data.slice(-64).toLowerCase());
    });
    expect(logged).not.toContain(nonce);
  });
});
