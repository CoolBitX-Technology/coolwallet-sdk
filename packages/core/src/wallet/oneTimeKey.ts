import crypto from 'crypto';
import { ec as EC } from 'elliptic';
import { commands } from '../apdu/execute/command';
import { executeCommand } from '../apdu/execute/execute';
import { target } from '../config/param';
import { CODE } from '../config/status/code';
import { APDUError, SDKError } from '../error/errorHandle';
import { getCardId, PRO_ONE_TIME_KEY_SE_VERSION } from '../info';
import Transport, { CardType } from '../transport';

const secp256k1 = new EC('secp256k1');

const CHALLENGE_BYTES = 16;
const PUBLIC_KEY_HEX_LENGTH = 130;
// Identifies the signing key (KEY_SE_TRANS) and the signed content. The card has no other type today.
const KEY_TYPE = '01';
const SIGNATURE_DOMAIN = Buffer.from('CW-EPH-1', 'ascii');

// The version is not authenticated, so a card the app has seen at 350 or later must not be allowed back
// to the old flow just because it now reports less.
const selectFlow = (transport: Transport, version: number): boolean => {
  const known = transport.knownSEVersion;
  if (known !== undefined && known >= PRO_ONE_TIME_KEY_SE_VERSION && version < PRO_ONE_TIME_KEY_SE_VERSION) {
    throw new SDKError(
      'usesOneTimeKey',
      `The card reports SE version ${version}, lower than ${known} seen before. Refusing the old key exchange.`
    );
  }
  return version >= PRO_ONE_TIME_KEY_SE_VERSION;
};

/**
 * Whether the card takes pairing data and seeds encrypted to a one-time key (Pro SE 350 and later).
 * Throws when the app has set transport.knownSEVersion to 350 or later and the card reports less.
 * A failed version query throws instead of reading as an old card, so a transport error can never
 * move the caller to the old flow, which encrypts to the card's long-term key.
 * @param {Transport} transport
 * @param {boolean} allowCached use the version already read on this transport instead of asking the card again.
 * Only for commands that carry no secret to the card: a stale answer then fails the command but exposes nothing.
 * @returns {Promise<boolean>}
 */
export const usesOneTimeKey = async (transport: Transport, allowCached = false): Promise<boolean> => {
  if (transport.cardType !== CardType.Pro) return false;
  if (allowCached && transport.seVersion !== undefined) {
    return selectFlow(transport, transport.seVersion);
  }
  const { outputData, statusCode, msg } = await executeCommand(transport, commands.GET_SE_VERSION, target.SE);
  if (statusCode !== CODE._9000 || !outputData) {
    throw new APDUError(commands.GET_SE_VERSION, statusCode, msg);
  }
  const version = parseInt(outputData, 16);
  if (Number.isNaN(version)) {
    throw new SDKError(usesOneTimeKey.name, 'Invalid SE version');
  }
  transport.seVersion = version;
  return selectFlow(transport, version);
};

/**
 * Ask the card for a one-time public key (8058) and check that this card signed it for this request.
 * The key decrypts exactly one register or setSeed and is erased whether that command succeeds or
 * fails, so call this again before every attempt.
 * @param {Transport} transport
 * @param {string} SEPublicKey the card's KEY_SE_TRANS public key, from config.getSEPublicKey
 * @returns {Promise<string>} the one-time public key, 65 bytes uncompressed, in hex
 */
export const getCardOneTimeKey = async (transport: Transport, SEPublicKey: string): Promise<string> => {
  if (!SEPublicKey) {
    throw new SDKError(getCardOneTimeKey.name, 'SEPublicKey can not be undefined');
  }
  const cardId = await getCardId(transport);
  const challenge = crypto.randomBytes(CHALLENGE_BYTES);
  const { outputData, statusCode, msg } = await executeCommand(
    transport,
    commands.GET_EPHEMERAL_KEY,
    target.SE,
    challenge.toString('hex')
  );
  if (statusCode !== CODE._9000) {
    throw new APDUError(commands.GET_EPHEMERAL_KEY, statusCode, msg);
  }

  const response = (outputData ?? '').toLowerCase();
  const type = response.slice(0, 2);
  const oneTimeKey = response.slice(2, 2 + PUBLIC_KEY_HEX_LENGTH);
  const signature = response.slice(2 + PUBLIC_KEY_HEX_LENGTH);
  if (type !== KEY_TYPE) {
    throw new SDKError(getCardOneTimeKey.name, 'Unknown one-time key type');
  }
  if (oneTimeKey.length !== PUBLIC_KEY_HEX_LENGTH || !oneTimeKey.startsWith('04') || !signature) {
    throw new SDKError(getCardOneTimeKey.name, 'Invalid one-time key response');
  }

  // The challenge is part of the signed data, so a signature that verifies was made for this request.
  const digest = crypto
    .createHash('sha256')
    .update(Buffer.concat([SIGNATURE_DOMAIN, Buffer.from(cardId, 'hex'), challenge, Buffer.from(oneTimeKey, 'hex')]))
    .digest();
  let verified = false;
  try {
    // validate() is what rejects a point that is not on the curve.
    const onCurve = secp256k1.keyFromPublic(oneTimeKey, 'hex').validate().result;
    verified = onCurve && secp256k1.keyFromPublic(SEPublicKey, 'hex').verify(digest, signature);
  } catch (e) {
    verified = false;
  }
  if (!verified) {
    throw new SDKError(getCardOneTimeKey.name, 'The one-time key is not signed by this card');
  }
  return oneTimeKey;
};

/**
 * A new key pair for one request to the card. From Pro SE 350 the card encrypts its reply (pairing
 * password, account keys) to this public key instead of the app's pairing key. Use it for one
 * request and drop the private key afterwards.
 * @returns {{ publicKey: string, privateKey: string }} uncompressed public key and 32-byte private key, in hex
 */
export const newAppOneTimeKey = (): { publicKey: string; privateKey: string } => {
  // crypto.randomBytes, like the rest of core: elliptic's own generator needs getRandomValues, which is
  // not there in every React Native setup.
  let keyPair = secp256k1.keyFromPrivate(crypto.randomBytes(32));
  // 32 random bytes are outside the valid range about once in 2^128 tries.
  while (!keyPair.validate().result) {
    keyPair = secp256k1.keyFromPrivate(crypto.randomBytes(32));
  }
  return {
    publicKey: keyPair.getPublic(false, 'hex'),
    privateKey: keyPair.getPrivate('hex').padStart(64, '0'),
  };
};
