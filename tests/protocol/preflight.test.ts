import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, SystemProgram, type Connection } from '@solana/web3.js';
import { compilePayment } from '../../src/services/solanaTransactions';
import { validateRouteInstructions } from '../../src/services/swapPayment';
const owner = Keypair.generate().publicKey,
  destination = Keypair.generate().publicKey;
const instructions = [
  SystemProgram.transfer({
    fromPubkey: owner,
    toPubkey: destination,
    lamports: 1,
  }),
];
function connection(error: unknown = null, fee: number | null = 5000) {
  return {
    getLatestBlockhash: async () => ({
      blockhash: Keypair.generate().publicKey.toBase58(),
      lastValidBlockHeight: 100,
    }),
    getFeeForMessage: async () => ({ value: fee }),
    simulateTransaction: async () => ({ value: { err: error } }),
  } as unknown as Connection;
}
test('preflight requires a fee estimate and successful simulation', async () => {
  const built = await compilePayment(connection(), owner, instructions);
  assert.equal(built.feeLamports, 5000n);
  assert.equal(built.lastValidBlockHeight, 100);
  await assert.rejects(
    () => compilePayment(connection('insufficient funds'), owner, instructions),
    /simulation failed/,
  );
  await assert.rejects(
    () => compilePayment(connection(null, null), owner, instructions),
    /estimate transaction fee/,
  );
});
test('swap validation rejects unrelated instructions, arbitrary swap programs and foreign signers', () => {
  const raw = {
    programId: SystemProgram.programId.toBase58(),
    accounts: [],
    data: '',
  };
  const route: any = {
    tipInstruction: raw,
    otherInstructions: [],
    setupInstructions: [],
    swapInstruction: raw,
    computeBudgetInstructions: [],
  };
  assert.throws(
    () => validateRouteInstructions(route, owner, destination, 1n),
    /Unexpected route/,
  );
  delete route.tipInstruction;
  assert.throws(
    () => validateRouteInstructions(route, owner, destination, 1n),
    /Invalid Jupiter/,
  );
  route.setupInstructions = [
    {
      ...raw,
      accounts: [
        { pubkey: destination.toBase58(), isSigner: true, isWritable: true },
      ],
    },
  ];
  assert.throws(
    () => validateRouteInstructions(route, owner, destination, 1n),
    /Unexpected route signer/,
  );
});
