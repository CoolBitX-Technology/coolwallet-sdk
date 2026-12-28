import { createPublicKey, verify } from 'crypto';
import { CHAIN_ID } from '../src/config/types';

const messages = require('../src/config/messages');

// DER SubjectPublicKeyInfo header of a compressed secp256k1 public key.
const SPKI_PREFIX = '3036301006072a8648ce3d020106052b8104000a032200';

// protocol-buffers-encodings handles uint64 as a JS number and loses precision above 2^53,
// so the SignDoc is encoded here with BigInt instead.
export function encodeVarint(value: bigint): Buffer {
  const bytes: number[] = [];
  let rest = value;
  while (rest >= BigInt(128)) {
    bytes.push(Number(rest % BigInt(128)) + 128);
    rest /= BigInt(128);
  }
  bytes.push(Number(rest));
  return Buffer.from(bytes);
}

function encodeBytesField(tag: number, value: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), encodeVarint(BigInt(value.length)), value]);
}

/**
 * Verify a signed tx against the SignDoc the chain rebuilds from it. The account number is only in the
 * SignDoc, not in the broadcast TxRaw, so comparing signed txs alone cannot show that it was signed correctly.
 */
export function verifySignedTx(signedTxBase64: string, publicKey: string, accountNumber: string): boolean {
  const { body_bytes, auth_info_bytes, signatures } = messages.TxRaw.decode(Buffer.from(signedTxBase64, 'base64'));
  const signDoc = Buffer.concat([
    encodeBytesField(0x0a, body_bytes),
    encodeBytesField(0x12, auth_info_bytes),
    encodeBytesField(0x1a, Buffer.from(CHAIN_ID.CRO, 'ascii')),
    Buffer.from([0x20]),
    encodeVarint(BigInt(accountNumber)),
  ]);
  const key = createPublicKey({ key: Buffer.from(SPKI_PREFIX + publicKey, 'hex'), format: 'der', type: 'spki' });
  return verify('sha256', signDoc, { key, dsaEncoding: 'ieee-p1363' }, signatures[0]);
}
