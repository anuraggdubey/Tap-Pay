// Node's built-in Buffer preserves Buffer methods on subarray; the APK's npm
// polyfill does not. Exercise the same implementation Metro resolves on Android.
jest.mock('buffer', () => {
  const polyfill = jest.requireActual('buffer/');
  // Hermes does not preserve the augmented Buffer prototype through the
  // inherited typed-array subarray method. Reproduce that runtime behavior.
  polyfill.Buffer.prototype.subarray = function (start: number, end?: number) {
    const view = Uint8Array.prototype.subarray.call(this, start, end);
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  };
  return polyfill;
});
// These offline encoding checks never open an RPC websocket.
jest.mock('rpc-websockets', () => ({ CommonClient: class {}, WebSocket: class {} }));

import { Buffer } from 'buffer';
import { Keypair, PublicKey, type Connection } from '@solana/web3.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  PAYMENT_PROGRAM_ID,
  PAYMENT_RECEIPT_SIZE,
  PAY_SOL_DISCRIMINATOR,
  PAY_TOKEN_DISCRIMINATOR,
  programPaymentInstruction,
  decodeProgramReceipt,
  verifyProgramReceipt,
  paymentReceiptAddress,
} from '../../src/services/paymentProgram';
import type { PaymentIntent } from '../../src/types/payment';

const payer = Keypair.generate().publicKey;
const intent: PaymentIntent = {
  version: 1,
  cluster: 'devnet',
  programId: PAYMENT_PROGRAM_ID.toBase58(),
  recipient: Keypair.generate().publicKey.toBase58(),
  reference: Keypair.generate().publicKey.toBase58(),
  mint: null,
  amount: '0.001',
  expiresAt: 1_800_000_120_000,
};

it('encodes both Anchor instructions with the Android Buffer implementation', () => {
  expect(typeof Buffer.alloc(8).subarray(0, 4).copy).toBe('undefined');
  const sol = programPaymentInstruction(payer, intent, 1_000_000n);
  expect(Array.from(sol.data.subarray(0, 8))).toEqual(
    Array.from(PAY_SOL_DISCRIMINATOR),
  );
  expect(sol.data.readBigUInt64LE(8)).toBe(1_000_000n);
  const token = programPaymentInstruction(
    payer,
    { ...intent, mint: Keypair.generate().publicKey.toBase58() },
    (1n << 64n) - 1n,
    {
      source: Keypair.generate().publicKey,
      destination: Keypair.generate().publicKey,
    },
  );
  expect(Array.from(token.data.subarray(0, 8))).toEqual(
    Array.from(PAY_TOKEN_DISCRIMINATOR),
  );
  expect(token.data.readBigUInt64LE(8)).toBe((1n << 64n) - 1n);
});

it('decodes and verifies receipts with Android Buffer slices and rejects forged discriminators', async () => {
  const ix = programPaymentInstruction(payer, intent, 1_000_000n);
  const data = Buffer.alloc(PAYMENT_RECEIPT_SIZE);
  data.set(sha256(Buffer.from('account:PaymentReceipt')).subarray(0, 8));
  data[8] = 1;
  data.set(payer.toBytes(), 10);
  data.set(ix.keys[1].pubkey.toBytes(), 42);
  data.set(ix.keys[2].pubkey.toBytes(), 74);
  data.writeBigUInt64LE(1_000_000n, 138);
  data.writeBigInt64LE(BigInt(intent.expiresAt / 1000), 146);
  data.writeBigInt64LE(BigInt(intent.expiresAt / 1000 - 60), 154);
  data[162] = PublicKey.findProgramAddressSync(
    [Buffer.from('payment'), payer.toBuffer(), ix.keys[2].pubkey.toBuffer()],
    PAYMENT_PROGRAM_ID,
  )[1];
  expect(
    ix.keys[3].pubkey.equals(paymentReceiptAddress(payer, intent.reference)),
  ).toBe(true);
  const rpc = {
    getAccountInfo: async () => ({
      owner: PAYMENT_PROGRAM_ID,
      executable: false,
      data,
    }),
  } as unknown as Connection;
  expect(decodeProgramReceipt(data)?.amount).toBe(1_000_000n);
  expect((await verifyProgramReceipt(rpc, payer, intent, ix))?.payer).toBe(
    payer.toBase58(),
  );
  data[0] ^= 255;
  expect(decodeProgramReceipt(data)).toBeNull();
  expect(await verifyProgramReceipt(rpc, payer, intent, ix)).toBeNull();
  ix.data[0] ^= 255;
  expect(await verifyProgramReceipt(rpc, payer, intent, ix)).toBeNull();
});
