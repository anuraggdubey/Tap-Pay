import {
  PublicKey,
  SystemProgram,
  type ParsedTransactionWithMeta,
  type ParsedInstruction,
} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID} from '@solana/spl-token';
import {CLUSTER} from '../config/solana';
import {getTokenByMint} from '../config/tokens';
import {formatAtomic, parseAtomic} from '../utils/amounts';
import type {PaymentRecord} from '../types/payment';

const TOKENS = new Set([
  TOKEN_PROGRAM_ID.toBase58(),
  TOKEN_2022_PROGRAM_ID.toBase58(),
]);
const address = (value: unknown): value is string => {
  try {
    return (
      typeof value === 'string' && new PublicKey(value).toBase58() === value
    );
  } catch {
    return false;
  }
};
const atomic = (value: unknown): bigint | null => {
  if (typeof value === 'number')
    return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  return typeof value === 'string' && /^\d{1,30}$/.test(value)
    ? BigInt(value)
    : null;
};

/** Successful chain activity is separate from fulfillment of a TapPay invoice. */
export function activityFromTransaction(
  owner: string,
  signature: string,
  tx: ParsedTransactionWithMeta,
  knownAccounts: Record<string, string> = {}
): PaymentRecord[] {
  if (!tx.meta || tx.meta.err || !tx.blockTime) return [];
  const keys = tx.transaction.message.accountKeys.map(key =>
    key.pubkey.toBase58()
  );
  const instructions = [
    ...tx.transaction.message.instructions,
    ...(tx.meta.innerInstructions || []).flatMap(group => group.instructions),
  ].filter((ix): ix is ParsedInstruction => 'parsed' in ix);
  const accountOwners = new Map(Object.entries(knownAccounts));
  for (const balance of [
    ...(tx.meta.preTokenBalances || []),
    ...(tx.meta.postTokenBalances || []),
  ])
    if (balance.owner)
      accountOwners.set(keys[balance.accountIndex], balance.owner);
  const rows: PaymentRecord[] = [];
  const timestamp = new Date(tx.blockTime * 1000).toISOString();
  const make = (
    direction: 'sent' | 'received',
    counterparty: string,
    mint: string | null,
    amount: bigint,
    decimals: number,
    kind: PaymentRecord['counterpartyKind'] = 'wallet'
  ): PaymentRecord => ({
    id: `${CLUSTER}:${owner}:${signature}:${
      mint || 'SOL'
    }:${direction}:${counterparty}`,
    origin: 'chain',
    paymentMethod: 'wallet-transfer',
    walletAddress: owner,
    cluster: CLUSTER,
    direction,
    counterparty,
    counterpartyKind: kind,
    amount: formatAtomic(amount, decimals),
    mint,
    tokenSymbol: getTokenByMint(mint)?.symbol || (mint ? 'SPL' : 'SOL'),
    signature,
    reference: '',
    status: 'confirmed',
    timestamp,
    confirmedAt: timestamp,
    ...(tx.transaction.message.accountKeys[0]?.pubkey.toBase58() === owner
      ? {feeLamports: String(tx.meta!.fee)}
      : {}),
  });
  for (const ix of instructions) {
    if (ix.programId.toBase58() !== SystemProgram.programId.toBase58())
      continue;
    const parsed = ix.parsed as {type?: string; info?: Record<string, unknown>};
    if (!['transfer', 'transferWithSeed'].includes(parsed.type || '')) continue;
    const info = parsed.info;
    if (!info || !address(info.source) || !address(info.destination)) continue;
    const amount = atomic(info.lamports);
    if (amount === null || amount === 0n) continue;
    // Funding one's own wrapped-SOL/token account is not an external payment.
    const sourceOwner = accountOwners.get(info.source) || info.source,
      destinationOwner =
        accountOwners.get(info.destination) || info.destination;
    if (info.source === owner && destinationOwner !== owner)
      rows.push(
        make(
          'sent',
          info.destination,
          null,
          amount,
          9,
          accountOwners.has(info.destination) ? 'token-account' : 'wallet'
        )
      );
    if (info.destination === owner && sourceOwner !== owner)
      rows.push(make('received', info.source, null, amount, 9));
  }
  // Token deltas capture actual credited amounts (including Token-2022 transfer
  // fees), mint/airdrop issuance and inner CPI transfers without guessing symbols.
  const deltas = new Map<
    string,
    {pre: bigint; post: bigint; decimals: number}
  >();
  for (const [side, balances] of [
    ['pre', tx.meta.preTokenBalances],
    ['post', tx.meta.postTokenBalances],
  ] as const) {
    for (const balance of balances || []) {
      if (
        (balance.owner || accountOwners.get(keys[balance.accountIndex])) !==
        owner
      )
        continue;
      if (!address(balance.mint)) continue;
      const amount = atomic(balance.uiTokenAmount.amount),
        decimals = balance.uiTokenAmount.decimals;
      if (
        amount === null ||
        !Number.isInteger(decimals) ||
        decimals < 0 ||
        decimals > 255
      )
        continue;
      const row = deltas.get(balance.mint) || {pre: 0n, post: 0n, decimals};
      row[side] += amount;
      deltas.set(balance.mint, row);
    }
  }
  for (const [mint, delta] of deltas) {
    const change = delta.post - delta.pre;
    if (!change) continue;
    const direction = change > 0n ? 'received' : 'sent';
    const parties = new Map<
      string,
      NonNullable<PaymentRecord['counterpartyKind']>
    >();
    for (const ix of instructions) {
      if (!TOKENS.has(ix.programId.toBase58())) continue;
      const parsed = ix.parsed as {
          type?: string;
          info?: Record<string, unknown>;
        },
        info = parsed.info;
      if (!info) continue;
      const source = address(info.source) ? info.source : undefined;
      const destination = address(info.destination)
        ? info.destination
        : address(info.account)
        ? info.account
        : undefined;
      const accountMint = (key: string | undefined) =>
        [
          ...(tx.meta!.postTokenBalances || []),
          ...(tx.meta!.preTokenBalances || []),
        ].find(b => keys[b.accountIndex] === key)?.mint;
      if (
        info.mint !== mint &&
        accountMint(source) !== mint &&
        accountMint(destination) !== mint
      )
        continue;
      if (
        direction === 'received' &&
        destination &&
        accountOwners.get(destination) === owner
      ) {
        if (source) {
          const party = accountOwners.get(source) || source;
          if (party !== owner)
            parties.set(
              party,
              accountOwners.has(source) ? 'wallet' : 'token-account'
            );
        } else if (
          parsed.type?.startsWith('mintTo') &&
          address(info.mintAuthority)
        )
          parties.set(info.mintAuthority, 'mint-authority');
      }
      if (
        direction === 'sent' &&
        source &&
        accountOwners.get(source) === owner &&
        destination
      ) {
        const party = accountOwners.get(destination) || destination;
        if (party !== owner)
          parties.set(
            party,
            accountOwners.has(destination) ? 'wallet' : 'token-account'
          );
      }
    }
    const [party, kind] =
      parties.size === 1
        ? [...parties.entries()][0]
        : [
            parties.size
              ? 'Multiple counterparties'
              : 'On-chain token activity',
            'multiple' as const,
          ];
    const row = make(
      direction,
      party,
      mint,
      change > 0n ? change : -change,
      delta.decimals,
      kind
    );
    if (parties.size > 1) row.relatedAddresses = [...parties.keys()];
    rows.push(row);
  }
  // Multiple transfers to the same party in one transaction are one activity row.
  return rows.reduce<PaymentRecord[]>((all, row) => {
    const previous = all.find(item => item.id === row.id);
    if (previous && row.mint === null) {
      previous.amount = formatAtomic(
        parseAtomic(previous.amount, 9) + parseAtomic(row.amount, 9),
        9
      );
    } else all.push(row);
    return all;
  }, []);
}
