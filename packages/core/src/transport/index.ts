/// <reference types="web-bluetooth" />
import type { Device as RNBlePlxDevice } from 'react-native-ble-plx';
import PeripheralRequest from '../device/ble/PeripheralRequest';

type TransportDevice = BluetoothDevice | RNBlePlxDevice;

enum CardType {
  Pro = 'Pro',
  Go = 'Go',
}

interface Transport {
  cardType: CardType;
  // Cached by getSEVersion, so each APDU response can pick the error message table without querying the card again.
  seVersion?: number;
  // Optional, set by the app: the highest SE version it has seen on this card (keep it per card id, from
  // info.getSEVersion). The card reports its version unauthenticated, so someone on the link could report an
  // old one to make the SDK fall back to the flow of Pro SE 349 or Go SE 103 and earlier, which encrypts to the
  // card's long-term key. With this set, a card known to be at Pro SE 350 or Go SE 104 or later is refused when
  // it reports less.
  knownSEVersion?: number;
  requestAPDUV2?: (apdu: { command: string; data: string }, target: string) => Promise<any>;

  request(command: string, packets: string): Promise<string>;
}

interface BleTransportInitOptoins {
  enablePeripheralLogs?: boolean
}

/**
 * Transport is an abstract class.
 * All class that implement this abstract class will need to implements following methods:
 *
 * @example
 * // sendCommandToCard will be responsible for sending a byte array by commandCharacteristic.
 * abstract sendCommandToCard(command: number[]): Promise<void>;
 *
 * @example
 * // sendCommandToCard will be responsible for sending a byte array by dataCharacteristic.
 * abstract sendDataToCard(packets: number[]): Promise<void>;
 *
 * @example
 * // checkCardStatus will use statusCharacteristic to read value from card.
 * // But only take the first element of read value.
 * abstract checkCardStatus(): Promise<number>;
 *
 * @example
 * // readDataFromCard will use responseCharacteristic to read value from card.
 * readDataFromCard(): Promise<number[]>;
 */
abstract class BleTransport implements Transport {
  [key: string]: any;
  peripheral: PeripheralRequest;
  device: TransportDevice;
  cardType: CardType;

  constructor(device: TransportDevice, options?: BleTransportInitOptoins) {
    this.device = device;
    this.peripheral = new PeripheralRequest(this, options?.enablePeripheralLogs);
    this.cardType = CardType.Pro;
  }

  abstract sendCommandToCard(command: number[]): Promise<void>;

  abstract sendDataToCard(packets: number[]): Promise<void>;

  abstract checkCardStatus(): Promise<number>;

  abstract readDataFromCard(): Promise<number[]>;

  // eslint-disable-next-line @typescript-eslint/no-empty-function, @typescript-eslint/no-unused-vars
  async onBeforeRequest(command: string, packets: string): Promise<void> {}

  // eslint-disable-next-line @typescript-eslint/no-empty-function, @typescript-eslint/no-unused-vars
  async onAfterRequest(result: string): Promise<void> {}

  request = async (command: string, packets: string): Promise<string> => {
    await this.onBeforeRequest(command, packets);
    const result = await this.peripheral.sendAPDU(command, packets);
    await this.onAfterRequest(result);
    return result;
  };
}

interface BleManager {
  /**
   * Check whether browser support bluetooth.
   */
  isSupported(): Promise<boolean>;

  /**
   * Scan device in order to get the BluetoothDevice instance.
   */
  listen(callback?: (error?: any, device?: TransportDevice) => void): Promise<TransportDevice> | void;

  /**
   * Stop scanning BluetoothDevice.
   *
   * Optional, it is not required to every platform, ex. browser.
   */
  stopListen?(): void;

  /**
   * Connect to given TransportDevice and return the Transport.
   */
  connect(device: TransportDevice): Promise<Transport>;

  /**
   * Disconnect from Transport and TransportDevice.
   */
  disconnect(): Promise<void>;
}

export { BleManager, BleTransport, CardType };
export default Transport;
