import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Keypair,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
  type Connection,
} from '@solana/web3.js';
import {
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import {
  referenceInstruction,
  verifyPayment,
} from '../../src/services/solanaTransactions';
import type { PaymentIntent } from '../../src/types/payment';
const payer = Keypair.generate().publicKey,
  recipient = Keypair.generate().publicKey,
  ref = Keypair.generate().publicKey,
  mint = Keypair.generate().publicKey;
const intent: PaymentIntent = {
  version: 1,
  cluster: 'devnet',
  recipient: recipient.toBase58(),
  reference: ref.toBase58(),
  amount: '1',
  mint: null,
  expiresAt: Date.now() + 100000,
};
function fixture(ixs: any[], tokens = false) {
  const message = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
    instructions: ixs,
  }).compileToV0Message();
  const keys = message.getAccountKeys().staticAccountKeys;
  const index = keys.findIndex(k =>
    k.equals(
      tokens ? getAssociatedTokenAddressSync(mint, recipient) : recipient,
    ),
  );
  const pre = keys.map(() => 0),
    post = keys.map(() => 0);
  post[index] = 1000000000;
  const meta: any = {
    err: null,
    fee: 5000,
    preBalances: pre,
    postBalances: post,
    loadedAddresses: { writable: [], readonly: [] },
    preTokenBalances: [],
    postTokenBalances: tokens
      ? [
          {
            accountIndex: index,
            mint: mint.toBase58(),
            owner: recipient.toBase58(),
            uiTokenAmount: { amount: '1000000', decimals: 6 },
          },
        ]
      : [],
  };
  return {
    rpc: {
      getTransaction: async () => ({
        slot: 1,
        transaction: new VersionedTransaction(message),
        meta,
      }),
    } as unknown as Connection,
    meta,
  };
}
test('native settlement binds reference, exact amount, recipient and successful net credit', async () => {
  const ix = () =>
    referenceInstruction(
      SystemProgram.transfer({
        fromPubkey: payer,
        toPubkey: recipient,
        lamports: 1000000000,
      }),
      ref.toBase58(),
    );
  let f = fixture([ix()]);
  assert.equal(
    (await verifyPayment(f.rpc, 'sig', intent))?.sender,
    payer.toBase58(),
  );
  assert.equal(
    await verifyPayment(f.rpc, 'sig', {
      ...intent,
      reference: mint.toBase58(),
    }),
    null,
  );
  assert.equal(
    await verifyPayment(f.rpc, 'sig', { ...intent, amount: '2' }),
    null,
  );
  f.meta.err = { InstructionError: [0, 'Custom'] };
  assert.equal(await verifyPayment(f.rpc, 'sig', intent), null);
  f = fixture([ix()]);
  f.meta.postBalances.fill(0);
  assert.equal(await verifyPayment(f.rpc, 'sig', intent), null);
});
test('SPL settlement requires transferChecked into recipient ATA with mint, authority, decimals and net credit', async () => {
  const ix = referenceInstruction(
    createTransferCheckedInstruction(
      getAssociatedTokenAddressSync(mint, payer),
      mint,
      getAssociatedTokenAddressSync(mint, recipient),
      payer,
      1000000n,
      6,
    ),
    ref.toBase58(),
  );
  const f = fixture([ix], true),
    request = { ...intent, mint: mint.toBase58() };
  assert.equal(
    (await verifyPayment(f.rpc, 'sig', request))?.sender,
    payer.toBase58(),
  );
  f.meta.postTokenBalances[0].owner = payer.toBase58();
  assert.equal(await verifyPayment(f.rpc, 'sig', request), null);
});
test('memo or unrelated reference alone never proves payment', async () => {
  const f = fixture([
    SystemProgram.transfer({
      fromPubkey: payer,
      toPubkey: recipient,
      lamports: 1000000000,
    }),
  ]);
  assert.equal(await verifyPayment(f.rpc, 'sig', intent), null);
});

test('references cannot alias transfer accounts and become writable or signed', () => {
  assert.throws(
    () =>
      referenceInstruction(
        SystemProgram.transfer({
          fromPubkey: payer,
          toPubkey: recipient,
          lamports: 1,
        }),
        recipient.toBase58(),
      ),
    /distinct/,
  );
  assert.throws(
    () =>
      referenceInstruction(
        SystemProgram.transfer({
          fromPubkey: payer,
          toPubkey: recipient,
          lamports: 1,
        }),
        payer.toBase58(),
      ),
    /distinct/,
  );
});

test('open-amount receive verifies and records the actual credited SOL or SPL amount', async () => {
  const native = fixture([
    referenceInstruction(
      SystemProgram.transfer({
        fromPubkey: payer,
        toPubkey: recipient,
        lamports: 1000000000,
      }),
      ref.toBase58(),
    ),
  ]);
  assert.equal(
    (await verifyPayment(native.rpc, 'sig', { ...intent, amount: '' }))?.amount,
    '1',
  );
  native.meta.postBalances.fill(0);
  assert.equal(
    await verifyPayment(native.rpc, 'sig', { ...intent, amount: '' }),
    null,
  );
  const token = fixture(
    [
      referenceInstruction(
        createTransferCheckedInstruction(
          getAssociatedTokenAddressSync(mint, payer),
          mint,
          getAssociatedTokenAddressSync(mint, recipient),
          payer,
          1000000n,
          6,
        ),
        ref.toBase58(),
      ),
    ],
    true,
  );
  assert.equal(
    (
      await verifyPayment(token.rpc, 'sig', {
        ...intent,
        amount: '',
        mint: mint.toBase58(),
      })
    )?.amount,
    '1',
  );
  token.meta.postTokenBalances[0].uiTokenAmount.amount = '1';
  assert.equal(
    await verifyPayment(token.rpc, 'sig', {
      ...intent,
      amount: '',
      mint: mint.toBase58(),
    }),
    null,
  );
});
