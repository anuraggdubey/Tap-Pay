import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Connection, Keypair } from '@solana/web3.js';
import {
  buildDirectPayment,
  verifyPayment,
} from '../src/services/solanaTransactions';
import {
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  getMint,
} from '@solana/spl-token';
import { PAYMENT_PROGRAM_ADDRESS } from '../src/config/paymentProgram';
import { USDC_MINT } from '../src/config/solana';
import type { PaymentIntent } from '../src/types/payment';
async function main() {
  if (process.env.SOLANA_CLUSTER && process.env.SOLANA_CLUSTER !== 'devnet')
    throw new Error('Smoke test refuses non-devnet');
  const rpc = new Connection(
    process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com',
    'confirmed',
  );
  assert.equal(
    await rpc.getGenesisHash(),
    'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  );
  const usdc = await getMint(rpc, USDC_MINT);
  assert.equal(usdc.decimals, 6);
  assert.ok(usdc.isInitialized);
  console.log('PASS live devnet genesis and Circle USDC mint (6 decimals)');
  mkdirSync('.secrets', { recursive: true });
  const path = '.secrets/devnet-payer.json';
  if (!existsSync(path)) {
    const key = Keypair.generate();
    writeFileSync(path, JSON.stringify(Array.from(key.secretKey)));
  }
  const payer = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(readFileSync(path, 'utf8'))),
  );
  const balance = await rpc.getBalance(payer.publicKey);
  if (balance < 3000000)
    throw new Error(
      `Devnet test account ${payer.publicKey.toBase58()} needs at least 0.003 SOL. Fund only this devnet address with the official faucet.`,
    );
  const receiverPath = '.secrets/devnet-receiver.json';
  if (!existsSync(receiverPath)) {
    writeFileSync(
      receiverPath,
      JSON.stringify(Array.from(Keypair.generate().secretKey)),
    );
  }
  const receiver = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(readFileSync(receiverPath, 'utf8'))),
  );
  let mint: string | null = null;
  if (process.argv.includes('--spl')) {
    // Isolated test token, never represented as Circle USDC or a mainnet asset.
    const fixture = Keypair.generate();
    writeFileSync(
      '.secrets/devnet-fixture-mint.json',
      JSON.stringify(Array.from(fixture.secretKey)),
    );
    const token = await createMint(
      rpc,
      payer,
      payer.publicKey,
      null,
      6,
      fixture,
    );
    const source = await getOrCreateAssociatedTokenAccount(
      rpc,
      payer,
      token,
      payer.publicKey,
    );
    await mintTo(rpc, payer, token, source.address, payer, 2_000_000n);
    mint = token.toBase58();
    console.log('Created isolated devnet fixture mint:', mint, '(not USDC)');
  }
  const intent: PaymentIntent = {
    version: 1,
    cluster: 'devnet',
    programId: PAYMENT_PROGRAM_ADDRESS,
    recipient: receiver.publicKey.toBase58(),
    reference: Keypair.generate().publicKey.toBase58(),
    amount: mint ? '1.25' : '0.001',
    mint,
    expiresAt: Date.now() + 120000,
  };
  const built = await buildDirectPayment(
    rpc,
    payer.publicKey.toBase58(),
    intent,
  );
  built.transaction.sign([payer]);
  const signature = await rpc.sendRawTransaction(built.transaction.serialize());
  await rpc.confirmTransaction({ ...built, signature }, 'confirmed');
  assert.ok(await verifyPayment(rpc, signature, intent));
  console.log(
    JSON.stringify({
      cluster: 'devnet',
      signature,
      recipient: intent.recipient,
      amount: intent.amount,
      mint,
      feeLamports: built.feeLamports.toString(),
      accountRentLamports: built.rentLamports.toString(),
      explorer: `https://explorer.solana.com/tx/${signature}?cluster=devnet`,
    }),
  );
}
main().catch(e => {
  console.error(e.message);
  process.exitCode = 1;
});
