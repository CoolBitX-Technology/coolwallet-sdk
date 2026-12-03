import { CardType } from '../../transport';

const SE_UPDATE_VER_PRO = 349;
const SE_UPDATE_VER_GO = 103;

const CHALLENGE_URL_V2 = 'https://vas.wallet.cbx.io/ota/api/challenge';
const CRYPTOGRAM_URL_V2 = 'https://vas.wallet.cbx.io/ota/api/cryptogram';
const KEY_ROTATION_URL = 'https://vas.wallet.cbx.io/ota/api/key-rotation';
const MAIN_AID_PRO = '436f6f6c57616c6c657450524f'; // CoolWalletPRO
const MAIN_AID_GO = '436f6f6c57616c6c65744c495445'; // CoolWalletLITE
const BACKUP_AID = '4261636b75704170706c6574';
const CARDMANAGER_AID = 'A000000151000000';
const SSD_AID = 'A000000151535041';

// Key version numbers of the keys a card is issued with; a domain still using them needs key rotation.
// Used by getKeyInfo only, which is not usable through the MCU for now.
const SSD_UNROTATED_KVN = 0x0a;
const ISD_UNROTATED_KVN = 0x01;

interface OtaConfig {
  getNewSeVersion: () => number;
  getMainAppletAid: () => string;
  getChallengeUrl: () => string;
  getCryptogramUrl: () => string;
}

class ProOtaConfig implements OtaConfig {
  getNewSeVersion = () => SE_UPDATE_VER_PRO;
  getMainAppletAid = () => MAIN_AID_PRO;
  getChallengeUrl = () => CHALLENGE_URL_V2;
  getCryptogramUrl = () => CRYPTOGRAM_URL_V2;
}

class GoOtaConfig implements OtaConfig {
  getNewSeVersion = () => SE_UPDATE_VER_GO;
  getMainAppletAid = () => MAIN_AID_GO;
  getChallengeUrl = () => CHALLENGE_URL_V2;
  getCryptogramUrl = () => CRYPTOGRAM_URL_V2;
}

const getOtaConfig = (cardType: CardType): OtaConfig => {
  switch (cardType) {
    case CardType.Go:
      return new GoOtaConfig();
    case CardType.Pro:
      return new ProOtaConfig();
    default:
      throw new Error(`getOtaConfig unknown cardType: ${cardType}`);
  }
};

const getNewSeVersion = (cardType: CardType) => {
  return getOtaConfig(cardType).getNewSeVersion();
};

const getMainAppletAid = (cardType: CardType) => {
  return getOtaConfig(cardType).getMainAppletAid();
};

const getChallengeUrl = (cardType: CardType) => {
  return getOtaConfig(cardType).getChallengeUrl();
};

const getCryptogramUrl = (cardType: CardType) => {
  return getOtaConfig(cardType).getCryptogramUrl();
};

export {
  SE_UPDATE_VER_PRO,
  SE_UPDATE_VER_GO,
  MAIN_AID_PRO,
  MAIN_AID_GO,
  BACKUP_AID,
  CARDMANAGER_AID,
  SSD_AID,
  SSD_UNROTATED_KVN,
  ISD_UNROTATED_KVN,
  KEY_ROTATION_URL,
  getNewSeVersion,
  getMainAppletAid,
  getChallengeUrl,
  getCryptogramUrl,
};
