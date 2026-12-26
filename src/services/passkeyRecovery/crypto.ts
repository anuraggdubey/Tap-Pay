import {gcm} from '@noble/ciphers/aes.js';
import {hkdf} from '@noble/hashes/hkdf.js';
import {sha256} from '@noble/hashes/sha2.js';
import {Buffer} from 'buffer';
import {randomBytes, utf8} from '../../utils/bytes';
import {PASSKEY_RP_ID} from '../../config/passkey';
import {CLUSTER} from '../../config/solana';
import {addressOfLocalSecret, type LocalWalletSecret} from '../localWalletKeys';

export interface RecoveryBlob {
  version: 2;
  nonce: string;
  ciphertext: string;
}
export const toBase64Url = (bytes: Uint8Array): string =>
  Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
export function fromBase64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(value))
    throw new Error('Invalid credential data');
  return new Uint8Array(
    Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
  );
}
export const prfSalt = (): Uint8Array =>
  sha256(utf8('tappay/solana/recovery/v2/prf'));
const key = (prf: Uint8Array, credential: string) => {
  if (prf.length !== 32)
    throw new Error('This passkey does not support secure recovery');
  return hkdf(
    sha256,
    prf,
    utf8(credential),
    utf8('tappay/solana/recovery/v2/aes-gcm'),
    32
  );
};
const aad = (credential: string, address: string) =>
  utf8(
    `tappay-recovery|v2|${PASSKEY_RP_ID}|${CLUSTER}|${credential}|${address}`
  );
export function encryptRecovery(
  secret: LocalWalletSecret,
  prf: Uint8Array,
  credential: string,
  address: string
): RecoveryBlob {
  if (addressOfLocalSecret(secret) !== address)
    throw new Error('Backup does not match this wallet');
  const plaintext = utf8(JSON.stringify(secret));
  const derived = key(prf, credential);
  const nonce = randomBytes(12);
  try {
    return {
      version: 2,
      nonce: toBase64Url(nonce),
      ciphertext: toBase64Url(
        gcm(derived, nonce, aad(credential, address)).encrypt(plaintext)
      ),
    };
  } finally {
    derived.fill(0);
    plaintext.fill(0);
  }
}
export function decryptRecovery(
  blob: RecoveryBlob,
  prf: Uint8Array,
  credential: string,
  address: string
): LocalWalletSecret {
  let derived: Uint8Array | undefined, plaintext: Uint8Array | undefined;
  try {
    if (blob.version !== 2 || blob.ciphertext.length > 8192) throw new Error();
    const nonce = fromBase64Url(blob.nonce);
    if (nonce.length !== 12) throw new Error();
    derived = key(prf, credential);
    plaintext = gcm(derived, nonce, aad(credential, address)).decrypt(
      fromBase64Url(blob.ciphertext)
    );
    const secret = JSON.parse(
      Buffer.from(plaintext).toString('utf8')
    ) as LocalWalletSecret;
    if (addressOfLocalSecret(secret) !== address) throw new Error();
    return secret;
  } catch {
    throw new Error('Could not unlock this wallet backup with that passkey');
  } finally {
    derived?.fill(0);
    plaintext?.fill(0);
  }
}
export const blobDigest = (blob: RecoveryBlob): string =>
  Buffer.from(
    sha256(utf8(`${blob.version}.${blob.nonce}.${blob.ciphertext}`))
  ).toString('hex');
