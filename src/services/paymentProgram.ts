import { Buffer } from 'buffer';
import {
  Connection,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import { sha256 } from '@noble/hashes/sha2.js';
import type { PaymentIntent } from '../types/payment';

// Devnet deployment identity. The Android build rejects all other clusters.
import {
  PAYMENT_PROGRAM_ADDRESS,
  PAYMENT_RECEIPT_SIZE,
} from '../config/paymentProgram';
export { PAYMENT_RECEIPT_SIZE } from '../config/paymentProgram';
export const PAYMENT_PROGRAM_ID = new PublicKey(PAYMENT_PROGRAM_ADDRESS);
const discriminator = (name: string) =>
  // The React Native Buffer polyfill returns a plain Uint8Array from subarray.
  // Wrap after slicing so copy/equals are available outside Node as well.
  Buffer.from(sha256(Buffer.from(name)).subarray(0, 8));
const RECEIPT_DISCRIMINATOR = discriminator('account:PaymentReceipt');
export const PAY_SOL_DISCRIMINATOR = discriminator('global:pay_sol');
export const PAY_TOKEN_DISCRIMINATOR = discriminator('global:pay_token');

import { paymentReceiptAddress } from './programAddress';
export { paymentReceiptAddress } from './programAddress';

export async function requirePaymentProgram(rpc: Connection): Promise<void> {
  const account = await rpc.getAccountInfo(PAYMENT_PROGRAM_ID, 'confirmed');
  if (!account?.executable)
    throw new Error(
      'TapPay payment program is not deployed on the configured devnet RPC',
    );
}

export function programPaymentInstruction(
  payer: PublicKey,
  intent: PaymentIntent,
  amount: bigint,
  token?: { source: PublicKey; destination: PublicKey },
): TransactionInstruction {
  if (intent.programId && intent.programId !== PAYMENT_PROGRAM_ID.toBase58())
    throw new Error('Unsupported payment program');
  const data = Buffer.alloc(24);
  (token ? PAY_TOKEN_DISCRIMINATOR : PAY_SOL_DISCRIMINATOR).copy(data);
  data.writeBigUInt64LE(amount, 8);
  data.writeBigInt64LE(BigInt(Math.floor(intent.expiresAt / 1000)), 16);
  const keys = [
    { pubkey: payer, isSigner: true, isWritable: true },
    {
      pubkey: new PublicKey(intent.recipient),
      isSigner: false,
      isWritable: !token,
    },
    {
      pubkey: new PublicKey(intent.reference),
      isSigner: false,
      isWritable: false,
    },
    {
      pubkey: paymentReceiptAddress(payer, intent.reference),
      isSigner: false,
      isWritable: true,
    },
  ];
  if (token) {
    if (!intent.mint) throw new Error('Token mint is required');
    keys.push(
      {
        pubkey: new PublicKey(intent.mint),
        isSigner: false,
        isWritable: false,
      },
      { pubkey: token.source, isSigner: false, isWritable: true },
      { pubkey: token.destination, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      {
        pubkey: ASSOCIATED_TOKEN_PROGRAM_ID,
        isSigner: false,
        isWritable: false,
      },
    );
  }
  keys.push({
    pubkey: SystemProgram.programId,
    isSigner: false,
    isWritable: false,
  });
  if (
    keys.filter(key => key.pubkey.toBase58() === intent.reference).length !==
      1 ||
    new PublicKey(intent.reference).equals(PAYMENT_PROGRAM_ID)
  )
    throw new Error('Reference aliases a payment account');
  return new TransactionInstruction({
    programId: PAYMENT_PROGRAM_ID,
    keys,
    data,
  });
}

export interface ProgramReceipt {
  kind: number;
  payer: string;
  recipient: string;
  reference: string;
  mint: string | null;
  amount: bigint;
  expiresAt: number;
  paidAt: number;
  bump: number;
}
export function decodeProgramReceipt(data: Buffer): ProgramReceipt | null {
  if (
    data.length !== PAYMENT_RECEIPT_SIZE ||
    !Buffer.from(data.subarray(0, 8)).equals(RECEIPT_DISCRIMINATOR) ||
    data[8] !== 1 ||
    ![0, 1].includes(data[9])
  )
    return null;
  const key = (offset: number) =>
    new PublicKey(data.subarray(offset, offset + 32)).toBase58();
  const mint = key(106);
  if (data[9] === 0 && mint !== SystemProgram.programId.toBase58()) return null;
  return {
    kind: data[9],
    payer: key(10),
    recipient: key(42),
    reference: key(74),
    mint: data[9] === 0 ? null : mint,
    amount: data.readBigUInt64LE(138),
    expiresAt: Number(data.readBigInt64LE(146)) * 1000,
    paidAt: Number(data.readBigInt64LE(154)) * 1000,
    bump: data[162],
  };
}

export async function verifyProgramReceipt(
  rpc: Connection,
  payer: PublicKey,
  intent: PaymentIntent,
  ix: TransactionInstruction,
): Promise<ProgramReceipt | null> {
  if (
    !ix.programId.equals(PAYMENT_PROGRAM_ID) ||
    ix.data.length !== 24 ||
    !Buffer.from(ix.data.subarray(0, 8)).equals(
      intent.mint ? PAY_TOKEN_DISCRIMINATOR : PAY_SOL_DISCRIMINATOR,
    ) ||
    !ix.keys[0]?.pubkey.equals(payer) ||
    !ix.keys[0].isSigner ||
    ix.keys[1]?.pubkey.toBase58() !== intent.recipient ||
    ix.keys[2]?.pubkey.toBase58() !== intent.reference ||
    ix.keys[2].isSigner ||
    ix.keys[2].isWritable
  )
    return null;
  const address = paymentReceiptAddress(payer, intent.reference);
  if (!ix.keys[3]?.pubkey.equals(address)) return null;
  const account = await rpc.getAccountInfo(address, 'confirmed');
  if (!account?.owner.equals(PAYMENT_PROGRAM_ID) || account.executable)
    return null;
  const receipt = decodeProgramReceipt(account.data);
  const expectedBump = PublicKey.findProgramAddressSync(
    [
      Buffer.from('payment'),
      payer.toBuffer(),
      new PublicKey(intent.reference).toBuffer(),
    ],
    PAYMENT_PROGRAM_ID,
  )[1];
  if (
    !receipt ||
    receipt.bump !== expectedBump ||
    receipt.payer !== payer.toBase58() ||
    receipt.recipient !== intent.recipient ||
    receipt.reference !== intent.reference ||
    receipt.mint !== intent.mint ||
    receipt.amount <= 0n ||
    receipt.amount !== ix.data.readBigUInt64LE(8) ||
    receipt.expiresAt !== Number(ix.data.readBigInt64LE(16)) * 1000 ||
    receipt.expiresAt !== Math.floor(intent.expiresAt / 1000) * 1000 ||
    !Number.isSafeInteger(receipt.paidAt) ||
    receipt.paidAt >= receipt.expiresAt ||
    receipt.expiresAt - receipt.paidAt > 300000
  )
    return null;
  return receipt;
}
