import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'buffer';
import bs58 from 'bs58';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
  type Connection,
} from '@solana/web3.js';
import {
  programPaymentInstruction,
  PAYMENT_PROGRAM_ID,
  PAYMENT_RECEIPT_SIZE,
  paymentReceiptAddress,
  decodeProgramReceipt,
} from '../../src/services/paymentProgram';
import { verifyPayment } from '../../src/services/solanaTransactions';
import { encodePaymentRequest, decodePaymentRequest } from '../../src/utils/apdu';
import type { PaymentIntent } from '../../src/types/payment';
const payer = Keypair.generate().publicKey,
  recipient = Keypair.generate().publicKey,
  reference = Keypair.generate().publicKey;
const intent: PaymentIntent = {
  version: 1,
  programId: PAYMENT_PROGRAM_ID.toBase58(),
  cluster: 'devnet',
  recipient: recipient.toBase58(),
  reference: reference.toBase58(),
  mint: null,
  amount: '0.001',
  expiresAt: Math.floor(Date.now() / 1000) * 1000 + 120000,
};
function fixture() {
  const ix = programPaymentInstruction(payer, intent, 1_000_000n);
  const message = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
    instructions: [ix],
  }).compileToV0Message();
  const keys = message.getAccountKeys().staticAccountKeys;
  const index = (key: any) => keys.findIndex(k => k.equals(key));
  const transfer = SystemProgram.transfer({
    fromPubkey: payer,
    toPubkey: recipient,
    lamports: 1_000_000,
  });
  const meta: any = {
    err: null,
    fee: 5000,
    preBalances: keys.map(() => 0),
    postBalances: keys.map(() => 0),
    loadedAddresses: { writable: [], readonly: [] },
    innerInstructions: [
      {
        index: 0,
        instructions: [
          {
            programIdIndex: index(SystemProgram.programId),
            accounts: transfer.keys.map(key => index(key.pubkey)),
            data: bs58.encode(transfer.data),
          },
        ],
      },
    ],
  };
  meta.postBalances[index(recipient)] = 1_000_000;
  const data = Buffer.alloc(PAYMENT_RECEIPT_SIZE);
  Buffer.from(sha256(Buffer.from('account:PaymentReceipt'))).copy(
    data,
    0,
    0,
    8,
  );
  data[8] = 1;
  data[9] = 0;
  payer.toBuffer().copy(data, 10);
  recipient.toBuffer().copy(data, 42);
  reference.toBuffer().copy(data, 74);
  data[162] = PublicKey.findProgramAddressSync(
    [Buffer.from('payment'), payer.toBuffer(), reference.toBuffer()],
    PAYMENT_PROGRAM_ID,
  )[1];
  data.writeBigUInt64LE(1_000_000n, 138);
  data.writeBigInt64LE(BigInt(intent.expiresAt / 1000), 146);
  data.writeBigInt64LE(BigInt(intent.expiresAt / 1000 - 60), 154);
  const account = { data, owner: PAYMENT_PROGRAM_ID, executable: false };
  const rpc = {
    getAccountInfo: async () => account,
    getTransaction: async () => ({
      slot: 1,
      transaction: new VersionedTransaction(message),
      meta,
    }),
  } as unknown as Connection;
  return { ix, meta, data, account, rpc };
}
test('Anchor instruction, PDA and receipt layout bind payer, reference and exact atomic amount', async () => {
  const f = fixture();
  assert.equal(
    f.ix.keys[3].pubkey.toBase58(),
    paymentReceiptAddress(payer, intent.reference).toBase58(),
  );
  assert.equal(f.ix.data.length, 24);
  assert.equal(f.ix.data.readBigUInt64LE(8), 1_000_000n);
  assert.equal(decodeProgramReceipt(f.data)?.payer, payer.toBase58());
  assert.equal((await verifyPayment(f.rpc, 'sig', intent))?.amount, '0.001');
  assert.equal(
    (await verifyPayment(f.rpc, 'sig', { ...intent, amount: '' }))?.amount,
    '0.001',
  );
  assert.deepEqual(decodePaymentRequest(encodePaymentRequest(intent)), intent);
});
test('forged receipt ownership, discriminator, parties, mint, amount and expiry never prove settlement', async () => {
  for (const offset of [0, 8, 9, 10, 42, 74, 106, 138, 146, 162]) {
    const f = fixture();
    f.data[offset] ^= 255;
    assert.equal(
      await verifyPayment(f.rpc, 'sig', intent),
      null,
      `offset ${offset}`,
    );
  }
  const invalidTime = fixture();
  invalidTime.data.writeBigInt64LE(BigInt(intent.expiresAt / 1000 + 1), 154);
  assert.equal(await verifyPayment(invalidTime.rpc, 'sig', intent), null);
  const f = fixture();
  f.account.owner = SystemProgram.programId;
  assert.equal(await verifyPayment(f.rpc, 'sig', intent), null);
  assert.equal(decodeProgramReceipt(Buffer.alloc(10)), null);
});
test('receipt alone, wrong CPI group, failed execution or absent recipient credit cannot prove payment', async () => {
  let f = fixture();
  f.meta.innerInstructions = [];
  assert.equal(await verifyPayment(f.rpc, 'sig', intent), null);
  f = fixture();
  f.meta.innerInstructions[0].index = 1;
  assert.equal(await verifyPayment(f.rpc, 'sig', intent), null);
  f = fixture();
  f.meta.innerInstructions[0].instructions = [];
  assert.equal(await verifyPayment(f.rpc, 'sig', intent), null);
  f = fixture();
  f.meta.err = { InstructionError: [0, 'Custom'] };
  assert.equal(await verifyPayment(f.rpc, 'sig', intent), null);
  f = fixture();
  f.meta.postBalances.fill(0);
  assert.equal(await verifyPayment(f.rpc, 'sig', intent), null);
});
test('program-bound requests reject older direct transfers and unexpected program identities', async () => {
  const f = fixture();
  assert.equal(
    await verifyPayment(f.rpc, 'sig', {
      ...intent,
      programId: SystemProgram.programId.toBase58(),
    }),
    null,
  );
  const direct = SystemProgram.transfer({
    fromPubkey: payer,
    toPubkey: recipient,
    lamports: 1_000_000,
  });
  direct.keys.push({ pubkey: reference, isSigner: false, isWritable: false });
  const message = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: reference.toBase58(),
    instructions: [direct],
  }).compileToV0Message();
  const legacy = {
    getTransaction: async () => ({
      slot: 1,
      transaction: new VersionedTransaction(message),
      meta: f.meta,
    }),
  } as unknown as Connection;
  assert.equal(await verifyPayment(legacy, 'sig', intent), null);
  assert.equal(
    decodePaymentRequest(
      encodePaymentRequest(intent).replace(
        PAYMENT_PROGRAM_ID.toBase58(),
        SystemProgram.programId.toBase58(),
      ),
    ),
    null,
  );
  assert.throws(
    () =>
      programPaymentInstruction(
        payer,
        { ...intent, reference: payer.toBase58() },
        1n,
      ),
    /aliases/,
  );
});

import { readFileSync } from 'node:fs';
test('client instruction encoding matches the generated Anchor IDL exactly', () => {
  const idl = JSON.parse(
    readFileSync('onchain/idl/tappay_payments.json', 'utf8'),
  );
  assert.equal(idl.address, PAYMENT_PROGRAM_ID.toBase58());
  const native = programPaymentInstruction(payer, intent, 1_000_000n);
  const token = programPaymentInstruction(
    payer,
    { ...intent, mint: Keypair.generate().publicKey.toBase58() },
    1_000_000n,
    {
      source: Keypair.generate().publicKey,
      destination: Keypair.generate().publicKey,
    },
  );
  for (const [name, ix] of [
    ['pay_sol', native],
    ['pay_token', token],
  ] as const) {
    const schema = idl.instructions.find((value: any) => value.name === name);
    assert.deepEqual([...ix.data.subarray(0, 8)], schema.discriminator);
    assert.equal(ix.keys.length, schema.accounts.length);
    schema.accounts.forEach((account: any, index: number) => {
      assert.equal(ix.keys[index].isSigner, !!account.signer);
      assert.equal(ix.keys[index].isWritable, !!account.writable);
    });
    assert.deepEqual(
      schema.args.map((value: any) => value.type),
      ['u64', 'i64'],
    );
  }
});
