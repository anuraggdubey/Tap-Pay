import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  transact,
  type Web3MobileWallet,
} from '@solana-mobile/mobile-wallet-adapter-protocol-web3js';
import {
  PublicKey,
  type VersionedTransaction,
  type Keypair,
} from '@solana/web3.js';
import * as Keychain from 'react-native-keychain';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { APP_IDENTITY, CLUSTER } from '../config/solana';
import { base64, fromBase64, utf8 } from '../utils/bytes';
import {
  localWalletInfo,
  readLocalWallet,
  saveLocalWallet,
} from './localWalletStore';
import { keypairFromSecret, type LocalWalletSecret } from './localWalletKeys';
import { readyConnection } from './connection';
const LOGGED_OUT = '@tappay_explicit_logout';
const SERVICE = `tappay.solana.authorization.${CLUSTER}`;
export interface WalletSession {
  kind?: 'embedded' | 'external';
  address: string;
  accountBase64: string;
  authToken: string;
  walletUri?: string;
}
let session: WalletSession | null = null;
let epoch = 0;
let associating = false;
const listeners = new Set<() => void>();
let storageWrites: Promise<unknown> = Promise.resolve();
function serializeStorage<T>(operation: () => Promise<T>): Promise<T> {
  const result = storageWrites.catch(() => {}).then(operation);
  storageWrites = result;
  return result;
}
export const subscribeWallet = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const getWalletSession = (): WalletSession | null => session;
const emit = () => listeners.forEach(listener => listener());
async function persist(
  value: WalletSession,
  generation = epoch,
): Promise<void> {
  return serializeStorage(async () => {
    if (generation !== epoch) throw new Error('Wallet connection changed');
    const saved = await Keychain.setGenericPassword(
      'authorization',
      JSON.stringify(value),
      {
        service: SERVICE,
        accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        storage: Keychain.STORAGE_TYPE.AES_GCM_NO_AUTH,
      },
    );
    if (!saved)
      throw new Error('Could not securely store wallet authorization');
    if (generation !== epoch) {
      await Keychain.resetGenericPassword({ service: SERVICE });
      throw new Error('Wallet connection changed');
    }
    session = value;
    emit();
  });
}
export async function restoreAuthorization(): Promise<void> {
  if (await localWalletInfo()) {
    if ((await AsyncStorage.getItem(LOGGED_OUT)) !== '1')
      await unlockLocalWallet();
    return;
  }
  const stored = await Keychain.getGenericPassword({ service: SERVICE });
  if (!stored) return;
  try {
    const value = JSON.parse(stored.password) as WalletSession;
    if (
      !value.authToken ||
      new PublicKey(fromBase64(value.accountBase64)).toBase58() !==
        value.address
    )
      throw new Error('Invalid authorization');
    session = value;
    emit();
  } catch {
    await Keychain.resetGenericPassword({ service: SERVICE });
  }
}
async function association<T>(
  operation: (wallet: Web3MobileWallet) => Promise<T>,
): Promise<T> {
  if (associating) throw new Error('A wallet request is already open');
  associating = true;
  try {
    return await transact(
      operation,
      session?.walletUri ? { baseUri: session.walletUri } : undefined,
    );
  } finally {
    associating = false;
  }
}
async function authorize(
  wallet: Web3MobileWallet,
  expected?: string,
): Promise<WalletSession> {
  const generation = epoch;
  let authorization;
  try {
    authorization = await wallet.authorize({
      chain: `solana:${CLUSTER === 'mainnet-beta' ? 'mainnet' : 'devnet'}`,
      identity: APP_IDENTITY,
      ...(session ? { auth_token: session.authToken } : {}),
    });
  } catch (error) {
    // Revoked sessions must be explicitly reconnected; never silently switch accounts during payment.
    throw new Error(
      `Wallet authorization failed. Reconnect your wallet. ${
        (error as Error).message
      }`,
    );
  }
  const accounts = authorization.accounts;
  const account = expected
    ? accounts.find(
        a => new PublicKey(fromBase64(a.address)).toBase58() === expected,
      )
    : accounts[0];
  if (!account || generation !== epoch)
    throw new Error(
      'Wallet account changed. Reconnect and review the payment again.',
    );
  const value: WalletSession = {
    address: new PublicKey(fromBase64(account.address)).toBase58(),
    accountBase64: account.address,
    authToken: authorization.auth_token,
    walletUri: authorization.wallet_uri_base,
  };
  return value;
}
export async function connectWallet(): Promise<WalletSession> {
  if (await localWalletInfo())
    throw new Error(
      'A TapPay wallet exists. Unlock it, or explicitly remove it before connecting another wallet.',
    );
  const generation = epoch;
  const value = await association(wallet => authorize(wallet));
  if (generation !== epoch) throw new Error('Wallet connection changed');
  // Close the wallet association before touching device storage or notifying UI.
  await persist(value, generation);
  return value;
}
export async function disconnectWallet(): Promise<void> {
  await AsyncStorage.setItem(LOGGED_OUT, '1');
  const old = session;
  epoch++;
  if (old?.kind === 'embedded') {
    session = null;
    emit();
    return; // Logout preserves the protected wallet and every account's history.
  }
  // Deauthorization can require wallet UI; local disconnect still succeeds if that wallet is gone.
  try {
    if (old)
      await association(wallet =>
        wallet.deauthorize({ auth_token: old.authToken }),
      );
  } finally {
    await serializeStorage(async () => {
      await Keychain.resetGenericPassword({ service: SERVICE });
      session = null;
      emit();
    });
  }
}

async function activateLocal(
  address: string,
  generation: number,
): Promise<WalletSession> {
  return serializeStorage(async () => {
    if (generation !== epoch) throw new Error('Wallet operation cancelled');
    await Keychain.resetGenericPassword({ service: SERVICE });
    if (generation !== epoch) throw new Error('Wallet operation cancelled');
    await AsyncStorage.removeItem(LOGGED_OUT);
    session = {
      kind: 'embedded',
      address,
      accountBase64: base64(new PublicKey(address).toBytes()),
      authToken: '',
    };
    emit();
    return session;
  });
}

export async function installLocalWallet(
  secret: LocalWalletSecret,
  expectedAddress?: string,
): Promise<WalletSession> {
  if (session) throw new Error('Log out before importing another wallet');
  const generation = ++epoch;
  const info = await saveLocalWallet(secret, expectedAddress);
  return activateLocal(info.address, generation);
}

export async function unlockLocalWallet(
  address?: string,
): Promise<WalletSession> {
  const generation = ++epoch;
  const wallet = await readLocalWallet(
    'Unlock TapPay with fingerprint, face or screen lock',
    address,
  );
  return activateLocal(wallet.address, generation);
}

/** Add an explicitly imported or passkey-decrypted account without deleting others. */
export async function openAdditionalLocalWallet(
  secret: LocalWalletSecret,
  expectedAddress: string,
): Promise<WalletSession> {
  if (session) throw new Error('Log out before opening another wallet');
  const generation = ++epoch;
  const info = await saveLocalWallet(secret, expectedAddress, true, true);
  return activateLocal(info.address, generation);
}

export async function restoreLocalWalletFromBackup(
  secret: LocalWalletSecret,
  expectedAddress: string,
): Promise<WalletSession> {
  if (session) throw new Error('Log out before restoring a wallet');
  const generation = ++epoch;
  const info = await saveLocalWallet(secret, expectedAddress, true);
  return activateLocal(info.address, generation);
}

async function withLocalSigner<T>(
  owner: string,
  action: (pair: Keypair) => Promise<T>,
): Promise<T> {
  const generation = epoch;
  if (session?.kind !== 'embedded' || session.address !== owner)
    throw new Error('Wallet changed');
  const wallet = await readLocalWallet(
    'Approve this TapPay wallet operation',
    owner,
  );
  const pair = keypairFromSecret(wallet.secret);
  try {
    if (generation !== epoch || session?.address !== owner)
      throw new Error('Wallet changed during authentication');
    return await action(pair);
  } finally {
    pair.secretKey.fill(0);
  }
}
export async function withAuthorizedWallet<T>(
  expected: string,
  action: (wallet: Web3MobileWallet) => Promise<T>,
): Promise<T> {
  if (session?.address !== expected)
    throw new Error('Wallet changed. Review the payment again.');
  const generation = epoch;
  let authorization: WalletSession | undefined;
  try {
    return await association(async wallet => {
      authorization = await authorize(wallet, expected);
      return action(wallet);
    });
  } finally {
    if (authorization && generation === epoch && session?.address === expected)
      await persist(authorization, generation);
  }
}
export async function signMessage(
  message: string,
  expected = session?.address,
): Promise<string> {
  if (!expected) throw new Error('Connect a wallet first');
  if (session?.kind === 'embedded')
    return withLocalSigner(expected, async pair =>
      base64(nacl.sign.detached(utf8(message), pair.secretKey)),
    );
  return withAuthorizedWallet(expected, async wallet => {
    const payload = utf8(message);
    const [signed] = await wallet.signMessages({
      addresses: [base64(new PublicKey(expected).toBytes())],
      payloads: [payload],
    });
    // MWA sign_messages returns the original payload followed by one signature per address.
    const signature = signed?.slice(payload.length);
    if (
      !signature ||
      signature.length !== 64 ||
      !signed
        .slice(0, payload.length)
        .every((value, index) => value === payload[index]) ||
      !nacl.sign.detached.verify(
        payload,
        signature,
        new PublicKey(expected).toBytes(),
      )
    )
      throw new Error('Wallet returned an invalid message signature');
    return base64(signature);
  });
}
export async function signAndSend(
  transaction: VersionedTransaction,
  owner: string,
  beforeSigning?: () => Promise<void>,
): Promise<string> {
  if (session?.kind === 'embedded') {
    const generation = epoch;
    return withLocalSigner(owner, async pair => {
      const rpc = await readyConnection();
      await beforeSigning?.();
      if (
        generation !== epoch ||
        session?.address !== owner ||
        transaction.message.staticAccountKeys[0].toBase58() !== owner
      )
        throw new Error('Wallet changed. Review this payment again.');
      transaction.sign([pair]);
      return rpc.sendRawTransaction(transaction.serialize(), {
        skipPreflight: false,
        preflightCommitment: 'confirmed',
        maxRetries: 0,
      });
    });
  }
  return withAuthorizedWallet(owner, async wallet => {
    await beforeSigning?.();
    const [signature] = await wallet.signAndSendTransactions({
      transactions: [transaction],
      skipPreflight: false,
      commitment: 'confirmed',
    });
    if (!signature || bs58.decode(signature).length !== 64)
      throw new Error('Wallet returned an invalid transaction signature');
    return signature;
  });
}
