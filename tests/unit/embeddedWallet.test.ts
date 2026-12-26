import {
  listLocalWallets,
  localWalletInfo,
} from '../../src/services/localWalletStore';
jest.mock('rpc-websockets', () => ({
  CommonClient: class {},
  WebSocket: class {},
}));
jest.mock('@solana-mobile/mobile-wallet-adapter-protocol-web3js', () => ({
  transact: jest.fn(),
}));
jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  NativeModules: {
    DeviceAuth: { isDeviceSecure: jest.fn().mockResolvedValue(true) },
  },
}));
jest.mock('../../src/services/connection', () => ({
  readyConnection: jest.fn(),
}));
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import {
  Keypair,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
  SystemProgram,
} from '@solana/web3.js';
import nacl from 'tweetnacl';
import {
  importWalletSecret,
  addressOfLocalSecret,
} from '../../src/services/localWalletKeys';
import {
  installLocalWallet,
  unlockLocalWallet,
  openAdditionalLocalWallet,
  restoreAuthorization,
  restoreLocalWalletFromBackup,
  disconnectWallet,
  getWalletSession,
  signMessage,
  signAndSend,
} from '../../src/services/wallet';
import { readyConnection } from '../../src/services/connection';
import {
  recordTransaction,
  getTransactionHistory,
} from '../../src/services/history';
import type { PaymentRecord } from '../../src/types/payment';
const phrase =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const secret = importWalletSecret(phrase),
  owner = addressOfLocalSecret(secret);
const keychain = new Map<string, { username: string; password: string }>();
beforeEach(async () => {
  await disconnectWallet();
  await AsyncStorage.clear();
  keychain.clear();
  jest.clearAllMocks();
  (Keychain.hasGenericPassword as jest.Mock).mockImplementation(async options =>
    keychain.has(options.service),
  );
  (Keychain.setGenericPassword as jest.Mock).mockImplementation(
    async (username, password, options) => {
      keychain.set(options.service, { username, password });
      return true;
    },
  );
  (Keychain.getGenericPassword as jest.Mock).mockImplementation(
    async options => keychain.get(options.service) || false,
  );
  (Keychain.resetGenericPassword as jest.Mock).mockImplementation(
    async options => {
      keychain.delete(options.service);
      return true;
    },
  );
});
it('stores wallet secrets only in authenticated Keychain and keeps keys and history across logout/login', async () => {
  await installLocalWallet(secret);
  expect(getWalletSession()?.address).toBe(owner);
  expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
    'solana-wallet',
    expect.any(String),
    expect.objectContaining({
      storage: Keychain.STORAGE_TYPE.AES_GCM,
      accessControl:
        Keychain.ACCESS_CONTROL.BIOMETRY_CURRENT_SET_OR_DEVICE_PASSCODE,
    }),
  );
  const publicMetadata = await AsyncStorage.getItem('@tappay_local_wallet_v1');
  expect(publicMetadata).not.toContain('abandon');
  await recordTransaction({
    id: 'kept',
    walletAddress: owner,
    cluster: 'devnet',
    status: 'confirmed',
    direction: 'received',
    counterparty: Keypair.generate().publicKey.toBase58(),
    amount: '1',
    mint: null,
    tokenSymbol: 'SOL',
    signature: 'chain-signature',
    reference: '',
    origin: 'chain',
    timestamp: new Date().toISOString(),
  } as PaymentRecord);
  await disconnectWallet();
  expect(getWalletSession()).toBeNull();
  expect(keychain.has('tappay.solana.local-wallet.v1')).toBe(true);
  await unlockLocalWallet();
  expect(getWalletSession()?.address).toBe(owner);
  expect(getTransactionHistory(owner).some(row => row.id === 'kept')).toBe(
    true,
  );
  expect(Keychain.getGenericPassword).toHaveBeenCalledWith(
    expect.objectContaining({
      authenticationPrompt: expect.objectContaining({
        title: expect.stringContaining('Unlock TapPay'),
      }),
    }),
  );
});
it('signs real Ed25519 messages after authentication and fails closed on cancelled authentication', async () => {
  await installLocalWallet(secret);
  const signed = await signMessage('ownership proof');
  expect(
    nacl.sign.detached.verify(
      new TextEncoder().encode('ownership proof'),
      Buffer.from(signed, 'base64'),
      new PublicKey(owner).toBytes(),
    ),
  ).toBe(true);
  (Keychain.getGenericPassword as jest.Mock).mockRejectedValueOnce(
    new Error('Authentication cancelled'),
  );
  await expect(signMessage('not signed')).rejects.toThrow('cancelled');
});
it('submits a locally signed transaction only after the review deadline callback still passes', async () => {
  await installLocalWallet(secret);
  const payer = new PublicKey(owner);
  const transaction = new VersionedTransaction(
    new TransactionMessage({
      payerKey: payer,
      recentBlockhash: Keypair.generate().publicKey.toBase58(),
      instructions: [
        SystemProgram.transfer({
          fromPubkey: payer,
          toPubkey: Keypair.generate().publicKey,
          lamports: 1,
        }),
      ],
    }).compileToV0Message(),
  );
  const sendRawTransaction = jest.fn().mockResolvedValue('submitted');
  (readyConnection as jest.Mock).mockResolvedValue({ sendRawTransaction });
  await expect(
    signAndSend(transaction, owner, async () => {
      throw new Error('Review expired');
    }),
  ).rejects.toThrow('Review expired');
  expect(sendRawTransaction).not.toHaveBeenCalled();
  expect(await signAndSend(transaction, owner, async () => {})).toBe(
    'submitted',
  );
  expect(transaction.signatures[0].some(byte => byte !== 0)).toBe(true);
  expect(sendRawTransaction).toHaveBeenCalledWith(
    expect.any(Uint8Array),
    expect.objectContaining({ skipPreflight: false, maxRetries: 0 }),
  );
});

it('restores the same account atomically even if the previous protected entry became inaccessible', async () => {
  await installLocalWallet(secret);
  await disconnectWallet();
  (Keychain.getGenericPassword as jest.Mock).mockRejectedValueOnce(
    new Error('old biometric key invalidated'),
  );
  await expect(unlockLocalWallet()).rejects.toThrow('invalidated');
  await restoreLocalWalletFromBackup(secret, owner);
  expect(getWalletSession()?.address).toBe(owner);
  expect(keychain.has('tappay.solana.local-wallet.v1.stage1')).toBe(true);
  expect(keychain.has('tappay.solana.local-wallet.v1')).toBe(false);
  await disconnectWallet();
  const other = importWalletSecret(
    require('bs58').default.encode(Keypair.generate().secretKey),
  );
  await expect(
    restoreLocalWalletFromBackup(other, addressOfLocalSecret(other)),
  ).rejects.toThrow('Another wallet');
  await unlockLocalWallet();
  expect(getWalletSession()?.address).toBe(owner);
});

it('does not sign after logout while an authentication prompt is open', async () => {
  await installLocalWallet(secret);
  let release!: (value: unknown) => void;
  (Keychain.getGenericPassword as jest.Mock).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = resolve;
      }),
  );
  const pending = signMessage('must not sign');
  await Promise.resolve();
  await Promise.resolve();
  await disconnectWallet();
  release(keychain.get('tappay.solana.local-wallet.v1'));
  await expect(pending).rejects.toThrow('changed during authentication');
  expect(getWalletSession()).toBeNull();
});

it('offers biometric startup only for returning wallets and respects explicit logout', async () => {
  await installLocalWallet(secret);
  await disconnectWallet();
  jest.clearAllMocks();
  await restoreAuthorization();
  expect(getWalletSession()).toBeNull();
  expect(Keychain.getGenericPassword).not.toHaveBeenCalled();
  // A process restart without explicit logout has no session and no logout marker.
  await AsyncStorage.removeItem('@tappay_explicit_logout');
  await restoreAuthorization();
  expect(getWalletSession()?.address).toBe(owner);
  expect(Keychain.getGenericPassword).toHaveBeenCalledWith(
    expect.objectContaining({
      authenticationPrompt: expect.objectContaining({
        title: expect.stringContaining('Unlock TapPay'),
      }),
    }),
  );
});
it('does not open a session when automatic device authentication is cancelled', async () => {
  await installLocalWallet(secret);
  await disconnectWallet();
  await AsyncStorage.removeItem('@tappay_explicit_logout');
  (Keychain.getGenericPassword as jest.Mock).mockRejectedValueOnce(
    new Error('Authentication cancelled'),
  );
  await expect(restoreAuthorization()).rejects.toThrow(
    'Authentication cancelled',
  );
  expect(getWalletSession()).toBeNull();
});

it('preserves both protected wallets and unlocks exactly the selected account', async () => {
  await installLocalWallet(secret);
  await disconnectWallet();
  const other = importWalletSecret(
      require('bs58').default.encode(Keypair.generate().secretKey),
    ),
    otherAddress = addressOfLocalSecret(other);
  await openAdditionalLocalWallet(other, otherAddress);
  await disconnectWallet();
  expect((await listLocalWallets()).map(info => info.address).sort()).toEqual(
    [owner, otherAddress].sort(),
  );
  expect(keychain.has('tappay.solana.local-wallet.v1')).toBe(true);
  await unlockLocalWallet(owner);
  expect(getWalletSession()?.address).toBe(owner);
  await disconnectWallet();
  await unlockLocalWallet(otherAddress);
  expect(getWalletSession()?.address).toBe(otherAddress);
  await disconnectWallet();
  (Keychain.getGenericPassword as jest.Mock).mockRejectedValueOnce(
    new Error('Authentication cancelled'),
  );
  await expect(unlockLocalWallet(owner)).rejects.toThrow('cancelled');
  expect(getWalletSession()).toBeNull();
  expect((await localWalletInfo())?.address).toBe(otherAddress);
});
