import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, PublicKey } from '@solana/web3.js';
import {
  parseAtomic,
  formatAtomic,
  fiatToAtomic,
  estimateSwapInput,
} from '../../src/utils/amounts';
import { encodePaymentRequest, decodePaymentRequest } from '../../src/utils/apdu';
import { validateAddress } from '../../src/utils/validation';
import type { PaymentIntent } from '../../src/types/payment';
const intent: PaymentIntent = {
  version: 1,
  cluster: 'devnet',
  recipient: Keypair.generate().publicKey.toBase58(),
  reference: Keypair.generate().publicKey.toBase58(),
  amount: '0.000000001',
  mint: null,
  expiresAt: Math.floor(Date.now() / 1000) * 1000 + 120000,
};
test('canonical request round trip preserves base58 case and atomic precision', () => {
  const url = encodePaymentRequest(intent);
  assert.deepEqual(decodePaymentRequest(url), intent);
  assert.equal(parseAtomic(intent.amount, 9), 1n);
  assert.ok(validateAddress(intent.recipient));
  assert.ok(!validateAddress('0x' + '1'.repeat(40)));
});
test('request validation rejects duplicate fields, wrong cluster, expiry and untrusted token precision', () => {
  const url = encodePaymentRequest(intent);
  assert.equal(decodePaymentRequest(url + '&amount=5'), null);
  assert.equal(
    decodePaymentRequest(url.replace('cluster=devnet', 'cluster=mainnet-beta')),
    null,
  );
  assert.equal(decodePaymentRequest(url.replace(/exp=\d+/, 'exp=1')), null);
  assert.equal(decodePaymentRequest(url + '&unexpected=true'), null);
  assert.equal(
    decodePaymentRequest(
      url.replace('amount=0.000000001', 'amount=0.0000000001'),
    ),
    null,
  );
});
test('money never uses floating point and rounds merchant conversion upward', () => {
  assert.equal(parseAtomic('18446744073.709551615', 9), 18446744073709551615n);
  assert.throws(() => parseAtomic('18446744073.709551616', 9));
  for (const s of ['1e3', '-1', '1.0000001', 'NaN'])
    assert.throws(() => parseAtomic(s, 6));
  assert.equal(formatAtomic(123456789012345n, 6), '123456789.012345');
  assert.equal(fiatToAtomic('100', '83', 6), 1204820n);
});

import { GENESIS_HASHES, USDC_MINTS } from '../../src/config/solana';
test('cluster guards compare complete 32-byte genesis hashes, not truncated network identifiers', () => {
  for (const hash of Object.values(GENESIS_HASHES))
    assert.equal(new PublicKey(hash).toBytes().length, 32);
  assert.equal(
    GENESIS_HASHES.devnet,
    'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  );
  assert.equal(
    GENESIS_HASHES['mainnet-beta'],
    '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
  );
});

test('CoinGecko checkout estimate prices USDC at its market price and rounds input upward with slippage margin', () => {
  assert.equal(estimateSwapInput('1', '1', '2', 6), '0.502513');
  assert.equal(estimateSwapInput('1', '0.99', '2', 6), '0.497488');
  assert.throws(() => estimateSwapInput('1', '1', '0', 6));
  assert.throws(() => estimateSwapInput('0', '1', '2', 6));
});

test('open-amount requests preserve the original receiver flow without accepting malformed explicit amounts', () => {
  const open = { ...intent, amount: '' };
  const url = encodePaymentRequest(open);
  assert.equal(new URLSearchParams(url.split('?')[1]).has('amount'), false);
  assert.equal(decodePaymentRequest(url)?.amount, '');
  assert.equal(decodePaymentRequest(url + '&amount='), null);
  assert.equal(decodePaymentRequest(url + '&amount=0'), null);
});

test('checkout never mislabels an arbitrary mint as USDC', () => {
  const base = encodePaymentRequest({ ...intent, amount: '1' });
  assert.equal(
    decodePaymentRequest(
      base + '&spl-token=' + Keypair.generate().publicKey.toBase58(),
    ),
    null,
  );
  assert.equal(
    decodePaymentRequest(base + '&spl-token=' + USDC_MINTS.devnet)?.mint,
    USDC_MINTS.devnet,
  );
  assert.equal(
    decodePaymentRequest(
      base.replace('amount=1', 'amount=1.0000001') +
        '&spl-token=' +
        USDC_MINTS.devnet,
    ),
    null,
  );
});
