import { coin as COIN } from '@coolwallet/core';
import * as xrpSign from './sign';
import * as txUtil from './utils/tracsactionUtil';
import * as types from './config/types';
import * as params from './config/params';

export { TOKENTYPE } from './config/tokenType';

export default class XRP extends COIN.ECDSACoin implements COIN.Coin {
  constructor() {
    super(params.COIN_TYPE);
  }

  /**
   * Get XRP address by index
   */
  async getAddress(
    transport: types.Transport,
    appPrivateKey: string,
    appId: string,
    addressIndex: number,
  ): Promise<string> {
    const publicKey = await this.getPublicKey(transport, appPrivateKey, appId, addressIndex);
    return txUtil.pubKeyToAddress(publicKey);
  }

  async getAddressByAccountKey(accPublicKey: string, accChainCode: string, addressIndex: number): Promise<string> {
    const publicKey = await this.getAddressPublicKey(accPublicKey, accChainCode, addressIndex);
    return txUtil.pubKeyToAddress(publicKey);
  }

  /**
   * Sign XRP Payment.
   * @description TransactionType must be 'Payment', Flags must be 2147483648;
   */
  async signTransaction(signTxData: types.SignTxType) {
    const payment = signTxData.payment;

    payment.TransactionType = 'Payment';
    if (!payment.SigningPubKey) {
      payment.SigningPubKey = await this.getPublicKey(
        signTxData.transport,
        signTxData.appPrivateKey,
        signTxData.appId,
        signTxData.addressIndex,
      );
      payment.SigningPubKey = payment.SigningPubKey.toUpperCase();
    }
    if (!payment.Account) {
      payment.Account = txUtil.pubKeyToAddress(payment.SigningPubKey);
    }

    return xrpSign.signPayment(signTxData, payment);
  }

  async signMessage(signMsgData: types.SignMsgType): Promise<string> {
    return xrpSign.signMessage(signMsgData);
  }

  async signTrustSet(signTxData: types.SignTrustSetType) {
    const payment = signTxData.tokenPayment;

    payment.TransactionType = 'TrustSet';
    if (!payment.SigningPubKey) {
      payment.SigningPubKey = await this.getPublicKey(
        signTxData.transport,
        signTxData.appPrivateKey,
        signTxData.appId,
        signTxData.addressIndex,
      );
      payment.SigningPubKey = payment.SigningPubKey.toUpperCase();
    }
    if (!payment.Account) {
      payment.Account = txUtil.pubKeyToAddress(payment.SigningPubKey);
    }

    return xrpSign.signTrustSet(signTxData, payment);
  }

  async signIouTransfer(signTxData: types.SignIouTransferType) {
    const payment = signTxData.iouPayment;

    payment.TransactionType = 'Payment';
    if (!payment.SigningPubKey) {
      payment.SigningPubKey = await this.getPublicKey(
        signTxData.transport,
        signTxData.appPrivateKey,
        signTxData.appId,
        signTxData.addressIndex,
      );
      payment.SigningPubKey = payment.SigningPubKey.toUpperCase();
    }
    if (!payment.Account) {
      payment.Account = txUtil.pubKeyToAddress(payment.SigningPubKey);
    }

    return xrpSign.signIouTransfer(signTxData);
  }

  /**
   * Sign XRP AccountSet.
   * @description Only supports a no-op AccountSet with an optional memo, used to prove account ownership.
   */
  async signAccountSet(signTxData: types.SignAccountSetType) {
    const payment = signTxData.accountSetPayment;

    payment.TransactionType = 'AccountSet';
    if (!payment.SigningPubKey) {
      payment.SigningPubKey = await this.getPublicKey(
        signTxData.transport,
        signTxData.appPrivateKey,
        signTxData.appId,
        signTxData.addressIndex,
      );
      payment.SigningPubKey = payment.SigningPubKey.toUpperCase();
    }
    if (!payment.Account) {
      payment.Account = txUtil.pubKeyToAddress(payment.SigningPubKey);
    }

    return xrpSign.signAccountSet(signTxData, payment);
  }
}
