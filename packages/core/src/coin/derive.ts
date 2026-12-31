import { setting, apdu, crypto, wallet } from '../index';
import Transport from '../transport';
import { commands } from '../apdu/execute/command';
import { newAppOneTimeKey, usesOneTimeKey } from '../wallet/oneTimeKey';

const bip32 = require('bip32');

// Pro SE 350 and Go SE 104 and later encrypt account keys to the key sent with the last authorization, not to the
// pairing key. The matching private key is kept here for reads that do not authorize first.
const accountKeyDecryptionKeys = new WeakMap<Transport, string>();

/**
 * Authorize the account key read.
 * @returns the private key that decrypts the replies, or undefined when the card encrypts to the pairing key
 */
const authGetKey = async (transport: Transport, appId: string, appPrivateKey: string): Promise<string | undefined> => {
  // The version may come from the cache: this command sends no secret, and the card rejects the wrong form.
  if (!(await usesOneTimeKey(transport, true))) {
    accountKeyDecryptionKeys.delete(transport);
    const signature = await setting.auth.getCommandSignature(transport, appId, appPrivateKey, commands.AUTH_EXT_KEY);
    await wallet.secret.authGetExtendedKey(transport, signature);
    return undefined;
  }
  const oneTimeKey = newAppOneTimeKey();
  const signature = await setting.auth.getCommandSignature(
    transport,
    appId,
    appPrivateKey,
    commands.AUTH_EXT_KEY,
    oneTimeKey.publicKey
  );
  const authorized = await wallet.secret.authGetExtendedKey(transport, oneTimeKey.publicKey + signature);
  if (authorized) {
    accountKeyDecryptionKeys.set(transport, oneTimeKey.privateKey);
  } else {
    accountKeyDecryptionKeys.delete(transport);
  }
  return oneTimeKey.privateKey;
};

/**
 * Get extend public key of a specific bip44 account node
 */
export const getPublicKeyByPath = async (
  transport: Transport,
  appId: string,
  appPrivateKey: string,
  path: string,
  authFirst = true
): Promise<string> => {
  // Each read holds the key of its own authorization, so another call that authorizes on the same transport
  // while this one waits for the card cannot take it away. Without authFirst the card still encrypts to the
  // key of the last authorization.
  const oneTimePrivateKey = authFirst
    ? await authGetKey(transport, appId, appPrivateKey)
    : accountKeyDecryptionKeys.get(transport);
  const response = await wallet.secret.getAccountExtendedKey(transport, path);
  const decryptedData = crypto.encryption.ECIESDec(oneTimePrivateKey ?? appPrivateKey, response);
  if (!decryptedData) throw Error('Decryption Failed');
  return decryptedData;
};

/**
 * Derive an address's public key from a account node
 */
export const derivePubKey = (
  accountPublicKey: string,
  chainCode: string,
  changeIndex = 0,
  addressIndex = 0
): { publicKey: string; parentPublicKey: string; parentChainCode: string } => {
  const accountNode = bip32.fromPublicKey(Buffer.from(accountPublicKey, 'hex'), Buffer.from(chainCode, 'hex'));
  const changeNode = accountNode.derive(changeIndex);
  const addressNode = changeNode.derive(addressIndex);
  const publicKey = addressNode.publicKey.toString('hex');

  const parentPublicKey = changeNode.publicKey.toString('hex');
  const parentChainCode = changeNode.chainCode.toString('hex');

  return { publicKey, parentPublicKey, parentChainCode };
};
