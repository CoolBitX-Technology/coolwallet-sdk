import { CardType, info, Transport, tx } from '@coolwallet/core';
import * as scriptUtil from './utils/scriptUtil';
import * as txUtil from './utils/tracsactionUtil';
import * as types from './config/types';
import * as params from './config/params';
import { SignatureType } from '@coolwallet/core/lib/transaction/type';
import { TOKENTYPE } from './config/tokenType';
import { parseIouToken } from './utils/stringUtil';

export const signPayment = async (signTxData: types.SignTxType, payment: types.Payment): Promise<string> => {
  const { transport, addressIndex, appId, appPrivateKey, confirmCB, authorizedCB } = signTxData;
  // Use the new script when memo exists, or flags/destination tag is missing.
  const useNewScript = Boolean(payment.Memos) || payment.Flags === undefined || payment.DestinationTag === undefined;
  const script = params.getScript(useNewScript);
  const argument = await scriptUtil.getPaymentArgument(addressIndex, payment, useNewScript);

  const preActions = [];
  const sendScript = async () => {
    await tx.command.sendScript(transport, script);
  };
  preActions.push(sendScript);

  const sendArgument = async () => {
    return tx.command.executeScript(transport, appId, appPrivateKey, argument);
  };

  const signature = await tx.flow.getSingleSignatureFromCoolWalletV2(
    transport,
    preActions,
    sendArgument,
    SignatureType.DER,
    confirmCB,
    authorizedCB
  );
  return txUtil.generateRawTx(signature.toString('hex'), payment);
};

export const signMessage = async (signMsgData: types.SignMsgType): Promise<string> => {
  const { transport, appPrivateKey, appId, addressIndex, message, confirmCB, authorizedCB } = signMsgData;
  // Use the new script when memo exists, or flags/destination tag is missing.

  const script = params.MESSAGE.script + params.MESSAGE.signature;
  const argument = await scriptUtil.getMessageArgument(addressIndex, message);

  const preActions = [];
  const sendScript = async () => {
    await tx.command.sendScript(transport, script);
  };
  preActions.push(sendScript);

  const sendArgument = async () => {
    return tx.command.executeScript(transport, appId, appPrivateKey, argument);
  };

  const signature = await tx.flow.getSingleSignatureFromCoolWalletV2(
    transport,
    preActions,
    sendArgument,
    SignatureType.DER,
    confirmCB,
    authorizedCB
  );

  return signature.toString('hex').toUpperCase();
};

export const signTrustSet = async (
  signTxData: types.SignTrustSetType,
  tokenPayment: types.TokenPayment
): Promise<string> => {
  const { transport, appPrivateKey, appId, addressIndex, confirmCB, authorizedCB } = signTxData;
  const { Token: token } = tokenPayment;
  let isRLUSD = false;
  for (const tokenInfo of TOKENTYPE) {
    const { code, issuer } = parseIouToken(tokenInfo.contractAddress);
    if (code.toLowerCase() === token.code.toLowerCase() && tokenInfo.symbol === token.name && issuer === token.issuer) {
      isRLUSD = true;
      break;
    }
  }
  let script: string;
  if (isRLUSD) {
    script = params.TRUST_SET_RLUSD.script + params.TRUST_SET_RLUSD.signature;
  } else {
    script = params.TRUST_SET.script + params.TRUST_SET.signature;
  }

  const argument = await scriptUtil.getTrustSetArgument(addressIndex, tokenPayment, isRLUSD);
  const preActions = [];
  const sendScript = async () => {
    await tx.command.sendScript(transport, script);
  };
  preActions.push(sendScript);

  const sendArgument = async () => {
    return tx.command.executeScript(transport, appId, appPrivateKey, argument);
  };

  const signature = await tx.flow.getSingleSignatureFromCoolWalletV2(
    transport,
    preActions,
    sendArgument,
    SignatureType.DER,
    confirmCB,
    authorizedCB
  );

  return txUtil.generateTrustSetRawTx(signature.toString('hex'), tokenPayment);
};

export const signIouTransfer = async (signTxData: types.SignIouTransferType): Promise<string> => {
  const { transport, appPrivateKey, appId, iouPayment, addressIndex, confirmCB, authorizedCB } = signTxData;
  const { Token: token } = iouPayment;
  let isRLUSD = false;
  for (const tokenInfo of TOKENTYPE) {
    const { code, issuer } = parseIouToken(tokenInfo.contractAddress);
    if (code.toLowerCase() === token.code.toLowerCase() && tokenInfo.symbol === token.name && issuer === token.issuer) {
      isRLUSD = true;
      break;
    }
  }
  const script = params.getIouTransferScript(isRLUSD);
  const argument = await scriptUtil.getIouTransferArgument(addressIndex, iouPayment, isRLUSD);

  const preActions = [];
  const sendScript = async () => {
    await tx.command.sendScript(transport, script);
  };
  preActions.push(sendScript);

  const sendArgument = async () => {
    return tx.command.executeScript(transport, appId, appPrivateKey, argument);
  };

  const signature = await tx.flow.getSingleSignatureFromCoolWalletV2(
    transport,
    preActions,
    sendArgument,
    SignatureType.DER,
    confirmCB,
    authorizedCB
  );

  return txUtil.generateIouTransferRawTx(signature.toString('hex'), iouPayment);
};

const assertAccountSetSupported = async (transport: Transport): Promise<void> => {
  // Go is not checked: its script firmware was forked from Pro SE 337, so every version reads a 2-byte length.
  if (transport.cardType === CardType.Pro) {
    const seVersion = await info.getSEVersion(transport);
    if (!(seVersion > 0)) {
      // getSEVersion returns 0 when the query fails and NaN when the response is not a number.
      // Neither is a real version, so it must not be reported as old firmware.
      throw new Error('Failed to read the SE version.');
    }
    if (seVersion < params.ACCOUNT_SET_MIN_PRO_SE_VERSION) {
      throw new Error(`AccountSet requires Pro SE version ${params.ACCOUNT_SET_MIN_PRO_SE_VERSION} or above.`);
    }
  }
};

export const signAccountSet = async (
  signTxData: types.SignAccountSetType,
  accountSetPayment: types.AccountSetPayment
): Promise<string> => {
  const { transport, appPrivateKey, appId, addressIndex, confirmCB, authorizedCB } = signTxData;

  await assertAccountSetSupported(transport);

  const script = params.ACCOUNT_SET.script + params.ACCOUNT_SET.signature;
  const argument = await scriptUtil.getAccountSetArgument(addressIndex, accountSetPayment);

  const preActions = [];
  const sendScript = async () => {
    await tx.command.sendScript(transport, script);
  };
  preActions.push(sendScript);

  const sendArgument = async () => {
    return tx.command.executeScript(transport, appId, appPrivateKey, argument);
  };

  const signature = await tx.flow.getSingleSignatureFromCoolWalletV2(
    transport,
    preActions,
    sendArgument,
    SignatureType.DER,
    confirmCB,
    authorizedCB
  );

  return txUtil.generateRawTx(signature.toString('hex'), accountSetPayment);
};
