jest.mock('@solana-mobile/mobile-wallet-adapter-protocol-web3js', () => ({
  transact: jest.fn(),
}));
jest.mock('../../src/services/localWalletStore', () => ({
  localWalletInfo: jest.fn().mockResolvedValue(null),
}));
jest.mock('../../src/services/connection', () => ({readyConnection: jest.fn()}));
jest.mock('@solana/web3.js', () => ({
  PublicKey: class {
    bytes: Uint8Array;
    constructor(value: string | Uint8Array) {
      this.bytes =
        typeof value === 'string'
          ? require('bs58').default.decode(value)
          : value;
    }
    toBase58() {
      return require('bs58').default.encode(this.bytes);
    }
    toBytes() {
      return this.bytes;
    }
  },
}));
jest.mock('../../src/config/solana', () => ({
  CLUSTER: 'devnet',
  APP_IDENTITY: {name: 'TapPay'},
}));
jest.mock('react-native-keychain', () => ({
  setGenericPassword: jest.fn(),
  getGenericPassword: jest.fn(),
  resetGenericPassword: jest.fn(),
  ACCESSIBLE: {WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device'},
  STORAGE_TYPE: {AES_GCM_NO_AUTH: 'aes'},
}));
import {transact} from '@solana-mobile/mobile-wallet-adapter-protocol-web3js';
import * as Keychain from 'react-native-keychain';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import {Buffer} from 'buffer';
import {
  connectWallet,
  disconnectWallet,
  getWalletSession,
  signMessage,
  withAuthorizedWallet,
} from '../../src/services/wallet';

const pair = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(7));
const owner = bs58.encode(pair.publicKey);
let open = false;
const wallet = {
  authorize: jest.fn(),
  deauthorize: jest.fn(),
  signMessages: jest.fn(),
};
beforeEach(async () => {
  (transact as jest.Mock).mockImplementation(async callback => {
    open = true;
    try {
      return await callback(wallet);
    } finally {
      open = false;
    }
  });
  (Keychain.setGenericPassword as jest.Mock).mockImplementation(async () => {
    expect(open).toBe(false);
    return true;
  });
  await disconnectWallet();
  jest.clearAllMocks();
  wallet.authorize.mockResolvedValue({
    auth_token: 'test-authorization',
    accounts: [{address: Buffer.from(pair.publicKey).toString('base64')}],
  });
});
it('closes the native wallet association before storing authorization and notifying UI', async () => {
  expect((await connectWallet()).address).toBe(owner);
  expect(Keychain.setGenericPassword).toHaveBeenCalledTimes(1);
  expect(getWalletSession()?.address).toBe(owner);
});
it('refuses a different wallet account before any payment action', async () => {
  await connectWallet();
  wallet.authorize.mockResolvedValue({
    auth_token: 'other',
    accounts: [{address: Buffer.alloc(32, 3).toString('base64')}],
  });
  const action = jest.fn();
  await expect(withAuthorizedWallet(owner, action)).rejects.toThrow(
    'Wallet account changed'
  );
  expect(action).not.toHaveBeenCalled();
  expect(getWalletSession()?.address).toBe(owner);
});
it('verifies the actual Ed25519 message proof and rejects a tampered wallet response', async () => {
  await connectWallet();
  wallet.signMessages.mockImplementation(async ({payloads}) => [
    Buffer.concat([
      payloads[0],
      nacl.sign.detached(payloads[0], pair.secretKey),
    ]),
  ]);
  const signature = await signMessage('TapPay test challenge');
  expect(
    nacl.sign.detached.verify(
      Buffer.from('TapPay test challenge'),
      Buffer.from(signature, 'base64'),
      pair.publicKey
    )
  ).toBe(true);
  wallet.signMessages.mockImplementation(async ({payloads}) => [
    Buffer.concat([
      Buffer.alloc(payloads[0].length),
      nacl.sign.detached(payloads[0], pair.secretKey),
    ]),
  ]);
  await expect(signMessage('TapPay test challenge')).rejects.toThrow(
    'invalid message signature'
  );
  wallet.signMessages.mockResolvedValue([new Uint8Array(64)]);
  await expect(signMessage('TapPay test challenge')).rejects.toThrow(
    'invalid message signature'
  );
});

it('does not resurrect authorization if disconnected during a slow secure-storage write', async () => {
  let finish: (() => void) | undefined;
  (Keychain.setGenericPassword as jest.Mock).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = () => resolve(true);
      })
  );
  const connection = connectWallet();
  const rejected = expect(connection).rejects.toThrow(
    'Wallet connection changed'
  );
  while (!finish) await Promise.resolve();
  const disconnected = disconnectWallet();
  finish();
  await rejected;
  await disconnected;
  expect(getWalletSession()).toBe(null);
});
