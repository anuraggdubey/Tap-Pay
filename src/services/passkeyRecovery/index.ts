import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../../config/supabase';
import { CLUSTER } from '../../config/solana';
import { PASSKEY_RP_ID } from '../../config/passkey';
import { readLocalWallet } from '../localWalletStore';
import {
  getWalletSession,
  openAdditionalLocalWallet,
  signMessage,
} from '../wallet';
import {
  encryptRecovery,
  decryptRecovery,
  blobDigest,
  type RecoveryBlob,
} from './crypto';
import { createRecoveryPasskey, getRecoveryPasskey } from './provider';
import { recoveryProofMessage, type RecoveryProof } from './proof';

export interface PasskeyStatus {
  linked: boolean;
  deviceBackup?: boolean;
  syncError?: string;
  credentialId?: string;
  updatedAt?: string;
}
const statusKey = (address: string) =>
  `@tappay_recovery_v2:${CLUSTER}:${address}`;
export async function getPasskeyStatus(
  address: string,
): Promise<PasskeyStatus> {
  const value = await AsyncStorage.getItem(statusKey(address));
  return value ? JSON.parse(value) : { linked: false };
}
async function api(
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.functions.invoke('passkey-recovery', {
    body,
  });
  if (error) {
    let message = 'Recovery service unavailable';
    try {
      message = (await error.context?.json())?.error || message;
    } catch {
      /* Generic error only. */
    }
    const failure = new Error(message) as Error & { status?: number };
    failure.status = error.context?.status;
    throw failure;
  }
  return data;
}
async function updateBackup(
  action: 'put' | 'delete',
  address: string,
  credentialId: string,
  blob?: RecoveryBlob,
): Promise<void> {
  if (
    getWalletSession()?.kind !== 'embedded' ||
    getWalletSession()?.address !== address
  )
    throw new Error('Unlock this TapPay wallet first');
  const response = await api({
    action: 'challenge',
    requestedAction: action,
    credentialId,
    walletAddress: address,
    cluster: CLUSTER,
    ...(blob ? { blob } : {}),
  });
  const proof = response.proof as RecoveryProof;
  if (
    !proof ||
    proof.action !== action ||
    proof.walletAddress !== address ||
    proof.credentialId !== credentialId ||
    proof.cluster !== CLUSTER ||
    proof.digest !== (blob ? blobDigest(blob) : 'delete') ||
    Date.parse(proof.expiresAt) <= Date.now() ||
    Date.parse(proof.expiresAt) > Date.now() + 310000 ||
    response.message !== recoveryProofMessage(proof)
  )
    throw new Error('Invalid recovery ownership challenge');
  const signature = await signMessage(response.message as string, address);
  if (getWalletSession()?.address !== address)
    throw new Error('Wallet changed during recovery setup');
  await api({ action: 'prove', nonce: proof.nonce, signature });
}
type StoredRecovery = {
  walletAddress: string;
  rpId: string;
  cluster: string;
  blob: RecoveryBlob;
};
const deviceBackupKey = (credentialId: string) =>
  `@tappay_passkey_blob_v2:${CLUSTER}:${credentialId}`;
async function rememberBackup(credentialId: string, stored: StoredRecovery) {
  // This is PRF-encrypted ciphertext, never a phrase or private key.
  await AsyncStorage.setItem(
    deviceBackupKey(credentialId),
    JSON.stringify(stored),
  );
}
function verifiedSecret(
  stored: StoredRecovery,
  credential: { credentialId: string; prf: Uint8Array },
) {
  if (
    !stored ||
    typeof stored.walletAddress !== 'string' ||
    stored.rpId !== PASSKEY_RP_ID ||
    (stored.cluster && stored.cluster !== CLUSTER)
  )
    throw new Error('Invalid recovery backup');
  return decryptRecovery(
    stored.blob,
    credential.prf,
    credential.credentialId,
    stored.walletAddress,
  );
}
export async function linkPasskeyBackup(): Promise<PasskeyStatus> {
  const owner = getWalletSession();
  if (owner?.kind !== 'embedded')
    throw new Error(
      'Passkey backup is available for wallets created or imported into TapPay',
    );
  const wallet = await readLocalWallet(
    'Authenticate to back up this wallet',
    owner.address,
  );
  const prior = await getPasskeyStatus(owner.address);
  const credential = prior.credentialId
    ? await getRecoveryPasskey(prior.credentialId)
    : await createRecoveryPasskey(owner.address);
  try {
    if (getWalletSession()?.address !== owner.address)
      throw new Error('Wallet changed');
    const blob = encryptRecovery(
      wallet.secret,
      credential.prf,
      credential.credentialId,
      owner.address,
    );
    const local: StoredRecovery = {
      walletAddress: owner.address,
      rpId: PASSKEY_RP_ID,
      cluster: CLUSTER,
      blob,
    };
    verifiedSecret(local, credential);
    await rememberBackup(credential.credentialId, local);
    const status: PasskeyStatus = {
      linked: false,
      deviceBackup: true,
      credentialId: credential.credentialId,
      updatedAt: new Date().toISOString(),
    };
    await AsyncStorage.setItem(
      statusKey(owner.address),
      JSON.stringify(status),
    );
    try {
      await updateBackup('put', owner.address, credential.credentialId, blob);
      const stored = (await api({
        action: 'get',
        credentialId: credential.credentialId,
      })) as unknown as StoredRecovery;
      if (stored.walletAddress !== owner.address)
        throw new Error('Backup verification failed');
      verifiedSecret(stored, credential);
      status.linked = true;
    } catch {
      status.syncError =
        'Saved on this phone only. Online recovery is not verified yet. Retry before reinstalling; keep your recovery phrase.';
    }
    await AsyncStorage.setItem(
      statusKey(owner.address),
      JSON.stringify(status),
    );
    return status;
  } finally {
    credential.prf.fill(0);
  }
}
export async function recoverWithPasskey(): Promise<void> {
  if (getWalletSession()) throw new Error('Log out before recovering a wallet');
  const credential = await getRecoveryPasskey();
  try {
    const cached = await AsyncStorage.getItem(
      deviceBackupKey(credential.credentialId),
    );
    let stored: StoredRecovery;
    let cloudVerified = false;
    if (cached) stored = JSON.parse(cached);
    else {
      try {
        stored = (await api({
          action: 'get',
          credentialId: credential.credentialId,
        })) as unknown as StoredRecovery;
        cloudVerified = true;
      } catch (error) {
        if (
          (error as Error & { status?: number }).status === 404 ||
          (error as Error).message === 'Recovery backup unavailable'
        ) {
          throw new Error(
            'This saved passkey has no encrypted wallet backup available. If you reinstalled TapPay, import this wallet’s recovery phrase or private key, then set up and verify its passkey backup again. No other wallet was opened or changed.',
          );
        }
        throw error;
      }
    }
    const secret = verifiedSecret(stored, credential);
    // The decrypted address is bound to the selected credential by AES-GCM AAD.
    // Other saved accounts keep their own protected entries and history.
    await openAdditionalLocalWallet(secret, stored.walletAddress);
    await rememberBackup(credential.credentialId, {
      ...stored,
      cluster: CLUSTER,
    });
    const prior = await getPasskeyStatus(stored.walletAddress);
    await AsyncStorage.setItem(
      statusKey(stored.walletAddress),
      JSON.stringify({
        linked: cloudVerified || prior.linked,
        deviceBackup: true,
        credentialId: credential.credentialId,
        updatedAt: new Date().toISOString(),
      }),
    );
  } finally {
    credential.prf.fill(0);
  }
}
export async function removePasskeyBackup(address: string): Promise<void> {
  const status = await getPasskeyStatus(address);
  if (!status.credentialId)
    throw new Error('No recovery credential is linked on this device');
  await updateBackup('delete', address, status.credentialId);
  await AsyncStorage.removeItem(deviceBackupKey(status.credentialId));
  await AsyncStorage.removeItem(statusKey(address));
}
