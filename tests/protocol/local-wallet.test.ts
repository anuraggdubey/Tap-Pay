import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Keypair} from '@solana/web3.js';
import bs58 from 'bs58';
import {webcrypto} from 'node:crypto';
import {
  addressOfLocalSecret,
  importWalletSecret,
  newWalletSecret,
  exportLocalSecretKey,
} from '../../src/services/localWalletKeys';
import {
  encryptRecovery,
  decryptRecovery,
} from '../../src/services/passkeyRecovery/crypto';
const phrase =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

test('exported private keys restore the same account for phrases, custom paths, passphrases and key imports', () => {
  const pair = Keypair.fromSeed(new Uint8Array(32).fill(9));
  for (const secret of [
    importWalletSecret(phrase),
    importWalletSecret(phrase, "m/44'/501'/2'/0'", 'backup-passphrase'),
    importWalletSecret(bs58.encode(pair.secretKey)),
    importWalletSecret(JSON.stringify(Array.from(pair.secretKey))),
  ]) {
    const exported = exportLocalSecretKey(secret);
    assert.equal(bs58.decode(exported).length, 64);
    assert.equal(addressOfLocalSecret(importWalletSecret(exported)), addressOfLocalSecret(secret));
  }
});
test('BIP39 import reproduces the first Phantom-compatible Solana address and supports account paths', () => {
  const secret = importWalletSecret(phrase);
  assert.equal(
    addressOfLocalSecret(secret),
    'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk'
  );
  assert.notEqual(
    addressOfLocalSecret(importWalletSecret(phrase, "m/44'/501'/1'/0'")),
    addressOfLocalSecret(secret)
  );
  assert.notEqual(
    addressOfLocalSecret(
      importWalletSecret(phrase, undefined, 'separate passphrase')
    ),
    addressOfLocalSecret(secret)
  );
  assert.throws(
    () => importWalletSecret(phrase.replace('about', 'abandon')),
    /checksum/
  );
  assert.throws(
    () => importWalletSecret(phrase, "m/44'/60'/0'/0'"),
    /Solana derivation/
  );
});
test('base58 and JSON imports preserve the exact Solana keypair and reject EVM or mismatched keys', () => {
  const pair = Keypair.fromSeed(new Uint8Array(32).fill(7));
  assert.equal(
    addressOfLocalSecret(importWalletSecret(bs58.encode(pair.secretKey))),
    pair.publicKey.toBase58()
  );
  assert.equal(
    addressOfLocalSecret(
      importWalletSecret(JSON.stringify(Array.from(pair.secretKey)))
    ),
    pair.publicKey.toBase58()
  );
  assert.equal(
    addressOfLocalSecret(
      importWalletSecret(JSON.stringify(Array.from(pair.secretKey), null, 2))
    ),
    pair.publicKey.toBase58()
  );
  assert.throws(() => importWalletSecret('0x' + '12'.repeat(32)), /Ethereum/);
  const corrupt = new Uint8Array(pair.secretKey);
  corrupt[63] ^= 1;
  assert.throws(() => importWalletSecret(bs58.encode(corrupt)));
});
test('new wallets are distinct valid 24-word wallets', () => {
  const first = newWalletSecret(),
    second = newWalletSecret();
  assert.equal(first.value.split(' ').length, 24);
  assert.notEqual(addressOfLocalSecret(first), addressOfLocalSecret(second));
});
test('passkey backup round-trips only with exact PRF, credential, account and authenticated ciphertext', () => {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true,
  });
  const secret = importWalletSecret(phrase),
    address = addressOfLocalSecret(secret),
    prf = new Uint8Array(32).fill(3),
    credential = 'test_credential_123456789';
  const blob = encryptRecovery(secret, prf, credential, address);
  assert.deepEqual(decryptRecovery(blob, prf, credential, address), secret);
  assert.ok(!JSON.stringify(blob).includes('abandon'));
  assert.throws(() =>
    decryptRecovery(blob, new Uint8Array(32).fill(4), credential, address)
  );
  assert.throws(() =>
    decryptRecovery(blob, prf, credential + 'other', address)
  );
  assert.throws(() =>
    decryptRecovery(blob, prf, credential, address.toLowerCase())
  );
  assert.throws(() =>
    decryptRecovery(
      {
        ...blob,
        ciphertext:
          (blob.ciphertext[0] === 'A' ? 'B' : 'A') + blob.ciphertext.slice(1),
      },
      prf,
      credential,
      address
    )
  );
  assert.throws(() =>
    decryptRecovery({...blob, nonce: 'bad'}, prf, credential, address)
  );
});
