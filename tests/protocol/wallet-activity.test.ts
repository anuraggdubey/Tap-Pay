import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  Keypair,
  PublicKey,
  SystemProgram,
  type ParsedInstruction,
  type ParsedTransactionWithMeta,
} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID} from '@solana/spl-token';
import {activityFromTransaction} from '../../src/services/walletActivityParser';
const pub = (n: number) =>
  Keypair.fromSeed(new Uint8Array(32).fill(n)).publicKey;
const owner = pub(1).toBase58(),
  other = pub(2).toBase58(),
  mint = pub(3).toBase58(),
  source = pub(4).toBase58(),
  dest = pub(5).toBase58();
const keys = [owner, other, source, dest];
const ix = (
  programId = SystemProgram.programId,
  type = 'transfer',
  info: Record<string, unknown> = {
    source: other,
    destination: owner,
    lamports: 30000000,
  }
): ParsedInstruction => ({
  programId,
  program: programId.equals(SystemProgram.programId) ? 'system' : 'spl-token',
  parsed: {type, info},
});
const tx = (instructions: ParsedInstruction[]) =>
  ({
    blockTime: 1796989000,
    meta: {
      err: null,
      fee: 5000,
      preBalances: [0, 0, 0, 0],
      postBalances: [0, 0, 0, 0],
      preTokenBalances: [],
      postTokenBalances: [],
      innerInstructions: [],
    },
    transaction: {
      message: {
        accountKeys: keys.map(key => ({
          pubkey: new PublicKey(key),
          signer: false,
          writable: true,
        })),
        instructions,
      },
    },
  } as unknown as ParsedTransactionWithMeta);
test('regular SOL deposits and sends use the connected wallet perspective and ignore self transfers', () => {
  const received = activityFromTransaction(owner, 'deposit', tx([ix()]));
  assert.equal(received[0].direction, 'received');
  assert.equal(received[0].counterparty, other);
  assert.equal(received[0].amount, '0.03');
  assert.equal(received[0].origin, 'chain');
  assert.equal(received[0].intent, undefined);
  assert.equal(
    activityFromTransaction(
      owner,
      'sent',
      tx([
        ix(undefined, 'transfer', {
          source: owner,
          destination: other,
          lamports: 1000000,
        }),
      ])
    )[0].direction,
    'sent'
  );
  assert.deepEqual(
    activityFromTransaction(
      owner,
      'self',
      tx([
        ix(undefined, 'transfer', {
          source: owner,
          destination: owner,
          lamports: 1000000,
        }),
      ])
    ),
    []
  );
});
test('failed execution, unsafe numeric amounts and account-rent instructions are not deposits', () => {
  const failed = tx([ix()]);
  failed.meta!.err = {InstructionError: [0, 'InvalidArgument']};
  assert.deepEqual(activityFromTransaction(owner, 'failed', failed), []);
  assert.deepEqual(
    activityFromTransaction(
      owner,
      'unsafe',
      tx([
        ix(undefined, 'transfer', {
          source: other,
          destination: owner,
          lamports: Number.MAX_SAFE_INTEGER + 1,
        }),
      ])
    ),
    []
  );
  assert.deepEqual(
    activityFromTransaction(
      owner,
      'rent',
      tx([
        ix(undefined, 'createAccount', {
          source: other,
          newAccount: owner,
          lamports: 123,
        }),
      ])
    ),
    []
  );
});
test('multiple SOL transfers in one transaction aggregate exact amounts for each direction and party', () => {
  const rows = activityFromTransaction(
    owner,
    'multiple',
    tx([
      ix(undefined, 'transfer', {
        source: other,
        destination: owner,
        lamports: 1000000,
      }),
      ix(undefined, 'transfer', {
        source: other,
        destination: owner,
        lamports: 2000000,
      }),
    ])
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount, '0.003');
});
test('classic SPL and Token-2022 deposits use actual net token credit and exact source owner', () => {
  for (const program of [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) {
    const data = tx([
      ix(program, 'transferChecked', {
        source,
        destination: dest,
        mint,
        tokenAmount: {amount: '220', decimals: 6},
      }),
    ]);
    data.meta!.preTokenBalances = [
      {
        accountIndex: 2,
        mint,
        owner: other,
        uiTokenAmount: {amount: '1000', decimals: 6, uiAmount: null},
      },
      {
        accountIndex: 3,
        mint,
        owner,
        uiTokenAmount: {amount: '100', decimals: 6, uiAmount: null},
      },
    ];
    data.meta!.postTokenBalances = [
      {
        accountIndex: 2,
        mint,
        owner: other,
        uiTokenAmount: {amount: '780', decimals: 6, uiAmount: null},
      },
      {
        accountIndex: 3,
        mint,
        owner,
        uiTokenAmount: {amount: '310', decimals: 6, uiAmount: null},
      },
    ];
    const row = activityFromTransaction(owner, 'token', data)[0];
    assert.equal(row.direction, 'received');
    assert.equal(row.counterparty, other);
    assert.equal(row.counterpartyKind, 'wallet');
    assert.equal(row.amount, '0.00021');
    assert.equal(row.mint, mint);
    assert.equal(row.tokenSymbol, 'SPL');
    assert.equal(
      activityFromTransaction(other, 'token', data)[0].direction,
      'sent'
    );
  }
});
test('token mint issuance appears as received activity without inventing a sender wallet', () => {
  const data = tx([
    ix(TOKEN_PROGRAM_ID, 'mintTo', {
      account: dest,
      mint,
      mintAuthority: other,
      amount: '5000000',
    }),
  ]);
  data.meta!.postTokenBalances = [
    {
      accountIndex: 3,
      mint,
      owner,
      uiTokenAmount: {amount: '5000000', decimals: 6, uiAmount: null},
    },
  ];
  const row = activityFromTransaction(owner, 'mint', data)[0];
  assert.equal(row.direction, 'received');
  assert.equal(row.amount, '5');
  assert.equal(row.counterpartyKind, 'mint-authority');
});
