import { createHash } from 'crypto';
import { ec as EC } from 'elliptic';
import { CardType, Transport } from '../../src';
import { getCardOneTimeKey, usesOneTimeKey } from '../../src/wallet/oneTimeKey';

const secp256k1 = new EC('secp256k1');
const seKey = secp256k1.keyFromPrivate('22'.repeat(32));
const SEPublicKey = seKey.getPublic(false, 'hex');
const cardOneTimeKey = secp256k1.keyFromPrivate('33'.repeat(32)).getPublic(false, 'hex');
const cardId = Buffer.from('CWP123456', 'ascii').toString('hex');

type Signed = { cardId: string; challenge: string; oneTimeKey: string };

const signOneTimeKey = (signed: Signed, key = seKey) => {
  const digest = createHash('sha256')
    .update(
      Buffer.concat([
        Buffer.from('CW-EPH-1', 'ascii'),
        Buffer.from(signed.cardId, 'hex'),
        Buffer.from(signed.challenge, 'hex'),
        Buffer.from(signed.oneTimeKey, 'hex'),
      ])
    )
    .digest();
  return key.sign(digest).toDER('hex');
};

const mockTransport = ({
  cardType = CardType.Pro,
  versionResponse = (350).toString(16).padStart(4, '0') + '9000',
  versionError,
  // Builds the 8058 response from the challenge the SDK sent.
  keyResponse = (challenge: string) =>
    '01' + cardOneTimeKey + signOneTimeKey({ cardId, challenge, oneTimeKey: cardOneTimeKey }) + '9000',
}: {
  cardType?: CardType;
  versionResponse?: string;
  versionError?: Error;
  keyResponse?: (challenge: string) => string;
} = {}) => {
  const challenges: string[] = [];
  const transport = {
    cardType,
    request: jest.fn(async (command: string, data: string) => {
      // command = pid(00) cmdLen(09) CLA INS P1 P2 ...
      switch (command.slice(6, 8).toUpperCase()) {
        case '52':
          if (versionError) throw versionError;
          return versionResponse;
        case 'CA':
          return cardId + '9000';
        case '58': {
          // Drop the 1-byte checksum.
          const challenge = data.slice(0, -2);
          challenges.push(challenge);
          return keyResponse(challenge);
        }
        default:
          return '9000';
      }
    }),
  } as unknown as Transport;
  return { transport, challenges };
};

const version = (v: number) => v.toString(16).padStart(4, '0') + '9000';

describe('usesOneTimeKey', () => {
  it.each([
    [350, true],
    [351, true],
    [349, false],
    [338, false],
  ])('Pro SE %p -> %p', async (seVersion, expected) => {
    const { transport } = mockTransport({ versionResponse: version(seVersion) });
    await expect(usesOneTimeKey(transport)).resolves.toBe(expected);
    expect(transport.seVersion).toBe(seVersion);
  });

  it.each([
    [102, false],
    [103, false],
    [104, true],
    [105, true],
  ])('reads Go SE %p as %p', async (seVersion, expected) => {
    const { transport } = mockTransport({ cardType: CardType.Go, versionResponse: version(seVersion) });
    await expect(usesOneTimeKey(transport)).resolves.toBe(expected);
    expect(transport.seVersion).toBe(seVersion);
  });

  it('is false on a card type without the exchange, without asking the card', async () => {
    const { transport } = mockTransport({ cardType: 'Other' as CardType });
    await expect(usesOneTimeKey(transport)).resolves.toBe(false);
    expect(transport.request).not.toHaveBeenCalled();
  });

  it('throws when the version query fails, instead of reading as an old card', async () => {
    const failed = mockTransport({ versionResponse: '6F00' });
    await expect(usesOneTimeKey(failed.transport)).rejects.toThrow();
    const broken = mockTransport({ versionError: new Error('disconnected') });
    await expect(usesOneTimeKey(broken.transport)).rejects.toThrow('disconnected');
  });
});

describe('usesOneTimeKey with a version the app has seen before', () => {
  it.each([
    [350, 349],
    [351, 349],
    [350, 338],
  ])('refuses a card seen at %p that now reports %p', async (known, reported) => {
    const { transport } = mockTransport({ versionResponse: version(reported) });
    transport.knownSEVersion = known;
    await expect(usesOneTimeKey(transport)).rejects.toThrow(`reports SE version ${reported}, lower than ${known}`);
  });

  it.each([
    [350, 350, true],
    [350, 351, true],
    [351, 350, true],
    [349, 349, false],
    [349, 338, false],
    [349, 350, true],
  ])('accepts a card seen at %p that reports %p', async (known, reported, expected) => {
    const { transport } = mockTransport({ versionResponse: version(reported) });
    transport.knownSEVersion = known;
    await expect(usesOneTimeKey(transport)).resolves.toBe(expected);
  });

  it('also refuses when the version comes from the cache', async () => {
    const { transport } = mockTransport();
    transport.knownSEVersion = 350;
    transport.seVersion = 349;
    await expect(usesOneTimeKey(transport, true)).rejects.toThrow('lower than 350');
    expect(transport.request).not.toHaveBeenCalled();
  });

  it.each([
    [104, 103],
    [105, 102],
  ])('refuses a Go card seen at %p that now reports %p', async (known, reported) => {
    const { transport } = mockTransport({ cardType: CardType.Go, versionResponse: version(reported) });
    transport.knownSEVersion = known;
    await expect(usesOneTimeKey(transport)).rejects.toThrow(`reports SE version ${reported}, lower than ${known}`);
  });

  it.each([
    [104, 104, true],
    [105, 104, true],
    [103, 103, false],
    [103, 104, true],
  ])('accepts a Go card seen at %p that reports %p', async (known, reported, expected) => {
    const { transport } = mockTransport({ cardType: CardType.Go, versionResponse: version(reported) });
    transport.knownSEVersion = known;
    await expect(usesOneTimeKey(transport)).resolves.toBe(expected);
  });
});

describe('getCardOneTimeKey', () => {
  it('returns the key the card signed for this request', async () => {
    const { transport, challenges } = mockTransport();
    await expect(getCardOneTimeKey(transport, SEPublicKey)).resolves.toBe(cardOneTimeKey);
    expect(challenges).toHaveLength(1);
    expect(challenges[0]).toHaveLength(32);
  });

  it('sends a fresh challenge every time', async () => {
    const { transport, challenges } = mockTransport();
    await getCardOneTimeKey(transport, SEPublicKey);
    await getCardOneTimeKey(transport, SEPublicKey);
    expect(challenges[0]).not.toBe(challenges[1]);
  });

  it('rejects a signature made for another challenge', async () => {
    const { transport } = mockTransport({
      keyResponse: () =>
        '01' +
        cardOneTimeKey +
        signOneTimeKey({ cardId, challenge: '00'.repeat(16), oneTimeKey: cardOneTimeKey }) +
        '9000',
    });
    await expect(getCardOneTimeKey(transport, SEPublicKey)).rejects.toThrow('not signed by this card');
  });

  it('rejects a signature made for another card id', async () => {
    const otherCardId = Buffer.from('CWP654321', 'ascii').toString('hex');
    const { transport } = mockTransport({
      keyResponse: (challenge) =>
        '01' + cardOneTimeKey + signOneTimeKey({ cardId: otherCardId, challenge, oneTimeKey: cardOneTimeKey }) + '9000',
    });
    await expect(getCardOneTimeKey(transport, SEPublicKey)).rejects.toThrow('not signed by this card');
  });

  it('rejects a key that was swapped after signing', async () => {
    const swapped = secp256k1.keyFromPrivate('44'.repeat(32)).getPublic(false, 'hex');
    const { transport } = mockTransport({
      keyResponse: (challenge) =>
        '01' + swapped + signOneTimeKey({ cardId, challenge, oneTimeKey: cardOneTimeKey }) + '9000',
    });
    await expect(getCardOneTimeKey(transport, SEPublicKey)).rejects.toThrow('not signed by this card');
  });

  it('rejects a signature by another key', async () => {
    const attacker = secp256k1.keyFromPrivate('55'.repeat(32));
    const { transport } = mockTransport({
      keyResponse: (challenge) =>
        '01' + cardOneTimeKey + signOneTimeKey({ cardId, challenge, oneTimeKey: cardOneTimeKey }, attacker) + '9000',
    });
    await expect(getCardOneTimeKey(transport, SEPublicKey)).rejects.toThrow('not signed by this card');
  });

  it('rejects a key that is not on the curve even when the card key signed it', async () => {
    const offCurve = '04' + '11'.repeat(64);
    const { transport } = mockTransport({
      keyResponse: (challenge) =>
        '01' + offCurve + signOneTimeKey({ cardId, challenge, oneTimeKey: offCurve }) + '9000',
    });
    await expect(getCardOneTimeKey(transport, SEPublicKey)).rejects.toThrow('not signed by this card');
  });

  it('rejects an unknown key type', async () => {
    const { transport } = mockTransport({
      keyResponse: (challenge) =>
        '02' + cardOneTimeKey + signOneTimeKey({ cardId, challenge, oneTimeKey: cardOneTimeKey }) + '9000',
    });
    await expect(getCardOneTimeKey(transport, SEPublicKey)).rejects.toThrow('Unknown one-time key type');
  });

  it.each([
    ['a truncated response', '01' + cardOneTimeKey.slice(0, 100)],
    ['a response without a signature', '01' + cardOneTimeKey],
    ['a compressed key', '01' + '02' + cardOneTimeKey.slice(2)],
    ['a signature that is not DER', '01' + cardOneTimeKey + 'ff'.repeat(70)],
    ['a point that is not on the curve', '01' + '04' + '11'.repeat(64) + '30' + '00'.repeat(70)],
  ])('rejects %s', async (_name, body) => {
    const { transport } = mockTransport({ keyResponse: () => body + '9000' });
    await expect(getCardOneTimeKey(transport, SEPublicKey)).rejects.toThrow();
  });

  it('reports the card status when the command is not supported', async () => {
    const { transport } = mockTransport({ keyResponse: () => '6D00' });
    await expect(getCardOneTimeKey(transport, SEPublicKey)).rejects.toThrow('6D00');
  });

  it('needs the SE public key', async () => {
    const { transport } = mockTransport();
    await expect(getCardOneTimeKey(transport, '')).rejects.toThrow('SEPublicKey can not be undefined');
    expect(transport.request).not.toHaveBeenCalled();
  });
});
