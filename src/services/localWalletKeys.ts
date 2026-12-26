import {Keypair} from '@solana/web3.js';
import {
  generateMnemonic,
  mnemonicToSeedSync,
  validateMnemonic,
} from '@scure/bip39';
import {wordlist} from '@scure/bip39/wordlists/english.js';
import {hmac} from '@noble/hashes/hmac.js';
import {sha512} from '@noble/hashes/sha2.js';
import bs58 from 'bs58';
import {Buffer} from 'buffer';

export const DEFAULT_DERIVATION_PATH = "m/44'/501'/0'/0'";
export type LocalWalletSecret =
  | {
      version: 1;
      kind: 'mnemonic';
      value: string;
      path: string;
      passphrase?: string;
    }
  | {version: 1; kind: 'secretKey'; value: string};

export function newWalletSecret(): LocalWalletSecret {
  return {
    version: 1,
    kind: 'mnemonic',
    value: generateMnemonic(wordlist, 256),
    path: DEFAULT_DERIVATION_PATH,
  };
}

/** BIP39 plus hardened SLIP-0010 Ed25519, compatible with Solana wallet paths. */
export function keypairFromSecret(secret: LocalWalletSecret): Keypair {
  if (secret.version !== 1) throw new Error('Unsupported wallet backup');
  if (secret.kind === 'secretKey') {
    const bytes = bs58.decode(secret.value);
    try {
      if (bytes.length !== 64)
        throw new Error('Use a 64-byte Solana secret key');
      // web3.js retains the supplied buffer; wipe only our decoding buffer.
      return Keypair.fromSecretKey(new Uint8Array(bytes));
    } finally {
      bytes.fill(0);
    }
  }
  if (secret.kind !== 'mnemonic' || !validateMnemonic(secret.value, wordlist))
    throw new Error('Recovery phrase has an invalid word or checksum');
  if (
    !/^m(?:\/\d{1,10}'){2,8}$/.test(secret.path) ||
    !secret.path.startsWith("m/44'/501'")
  )
    throw new Error(
      "Use a hardened Solana derivation path beginning m/44'/501'"
    );
  const seed = mnemonicToSeedSync(secret.value, secret.passphrase || '');
  let material = hmac(sha512, Buffer.from('ed25519 seed'), seed);
  seed.fill(0);
  try {
    for (const part of secret.path.split('/').slice(1)) {
      const index = Number(part.slice(0, -1));
      if (!Number.isSafeInteger(index) || index < 0 || index >= 0x80000000)
        throw new Error('Account index is out of range');
      const data = Buffer.alloc(37);
      data.set(material.subarray(0, 32), 1);
      data.writeUInt32BE(index + 0x80000000, 33);
      const next = hmac(sha512, material.subarray(32), data);
      material.fill(0);
      data.fill(0);
      material = next;
    }
    return Keypair.fromSeed(material.subarray(0, 32));
  } finally {
    material.fill(0);
  }
}

export function importWalletSecret(
  input: string,
  path = DEFAULT_DERIVATION_PATH,
  passphrase = ''
): LocalWalletSecret {
  const text = input.normalize('NFKD').trim();
  let secret: LocalWalletSecret;
  if (text.startsWith('[')) {
    const values: unknown = JSON.parse(text);
    if (
      !Array.isArray(values) ||
      values.length !== 64 ||
      !values.every(n => Number.isInteger(n) && n >= 0 && n <= 255)
    )
      throw new Error('Use a Solana JSON keypair containing 64 bytes');
    const bytes = Uint8Array.from(values);
    try {
      secret = {version: 1, kind: 'secretKey', value: bs58.encode(bytes)};
    } finally {
      bytes.fill(0);
      values.fill(0);
    }
  } else if (/\s/.test(text)) {
    secret = {
      version: 1,
      kind: 'mnemonic',
      value: text.toLowerCase().split(/\s+/).join(' '),
      path,
      ...(passphrase ? {passphrase} : {}),
    };
  } else {
    if (/^(0x)?[a-fA-F0-9]{64}$/.test(text))
      throw new Error(
        'An Ethereum private key cannot restore a Solana account. Import the recovery phrase or export the Solana secret key.'
      );
    secret = {version: 1, kind: 'secretKey', value: text};
  }
  const pair = keypairFromSecret(secret);
  pair.secretKey.fill(0);
  return secret;
}

export function addressOfLocalSecret(secret: LocalWalletSecret): string {
  const pair = keypairFromSecret(secret);
  try {
    return pair.publicKey.toBase58();
  } finally {
    pair.secretKey.fill(0);
  }
}

/** Export the current Solana account as an importable base58 64-byte key. */
export function exportLocalSecretKey(secret: LocalWalletSecret): string {
  const pair = keypairFromSecret(secret);
  const bytes = pair.secretKey;
  try {
    return bs58.encode(bytes);
  } finally {
    bytes.fill(0);
  }
}
