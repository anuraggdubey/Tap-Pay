import {PublicKey} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID} from '@solana/spl-token';
import {CLUSTER} from '../config/solana';
import {readyConnection} from './connection';
import {recordTransaction} from './history';
import {loadHistoryJson, saveHistoryJson} from './secureHistoryStore';
import {activityFromTransaction} from './walletActivityParser';
export {activityFromTransaction} from './walletActivityParser';

interface Cursor {
  newest?: string;
  before?: string;
  complete?: boolean;
  head?: {until: string; newest: string; before: string};
}
interface IndexState {
  version: 1;
  accounts: Record<string, string>;
  cursors: Record<string, Cursor>;
  next: number;
}
const running = new Map<string, Promise<number>>(),
  last = new Map<string, number>();
const PAGE = 25;
export function syncWalletActivity(
  owner: string,
  force = false
): Promise<number> {
  const scope = `${CLUSTER}:${owner}:wallet-activity-index`;
  const active = running.get(scope);
  if (active) return active;
  if (!force && Date.now() - (last.get(scope) || 0) < 60000)
    return Promise.resolve(0);
  const operation = (async () => {
    const rpc = await readyConnection();
    const raw = await loadHistoryJson(scope);
    const state: IndexState = raw
      ? JSON.parse(raw)
      : {version: 1, accounts: {}, cursors: {}, next: 0};
    if (state.version !== 1)
      throw new Error('Unsupported wallet activity index');
    const publicOwner = new PublicKey(owner);
    // Query both token programs. Closed accounts already discovered remain indexed.
    const discovered = await Promise.all(
      [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].map(programId =>
        rpc.getParsedTokenAccountsByOwner(publicOwner, {programId}, 'confirmed')
      )
    );
    for (const result of discovered)
      for (const account of result.value) {
        const data = account.account.data;
        if ('parsed' in data && data.parsed?.info?.owner === owner)
          state.accounts[account.pubkey.toBase58()] = owner;
      }
    const tokenAccounts = Object.keys(state.accounts).sort();
    const selected = [owner];
    for (let i = 0; i < Math.min(4, tokenAccounts.length); i++)
      selected.push(tokenAccounts[(state.next + i) % tokenAccounts.length]);
    state.next = tokenAccounts.length
      ? (state.next + 4) % tokenAccounts.length
      : 0;
    let count = 0;
    const parsedSignatures = new Set<string>();
    const ingest = async (
      entries: Awaited<ReturnType<typeof rpc.getSignaturesForAddress>>
    ) => {
      for (const entry of entries) {
        if (entry.err) continue;
        if (parsedSignatures.has(entry.signature)) continue;
        const tx = await rpc.getParsedTransaction(entry.signature, {
          commitment: 'confirmed',
          maxSupportedTransactionVersion: 0,
        });
        if (!tx)
          throw new Error(
            'A transaction is temporarily unavailable; history will retry without skipping it.'
          );
        for (const row of activityFromTransaction(
          owner,
          entry.signature,
          tx,
          state.accounts
        )) {
          await recordTransaction(row);
          count++;
        }
        parsedSignatures.add(entry.signature);
      }
    };
    let failure: unknown;
    for (const key of selected) {
      const cursor = state.cursors[key] || {};
      try {
        const head = await rpc.getSignaturesForAddress(
          new PublicKey(key),
          {
            limit: PAGE,
            ...(cursor.head
              ? {before: cursor.head.before, until: cursor.head.until}
              : cursor.newest
              ? {until: cursor.newest}
              : {}),
          },
          'confirmed'
        );
        await ingest(head);
        const next: Cursor = {...cursor};
        if (!cursor.newest) {
          next.newest = head[0]?.signature;
          next.before = head.at(-1)?.signature;
          next.complete = head.length < PAGE;
        } else if (head.length === PAGE) {
          next.head = {
            until: cursor.head?.until || cursor.newest,
            newest: cursor.head?.newest || head[0].signature,
            before: head[head.length - 1].signature,
          };
        } else {
          next.newest =
            cursor.head?.newest || head[0]?.signature || cursor.newest;
          delete next.head;
        }
        if (cursor.before && !cursor.complete) {
          const older = await rpc.getSignaturesForAddress(
            new PublicKey(key),
            {limit: PAGE, before: cursor.before},
            'confirmed'
          );
          await ingest(older);
          next.before = older.at(-1)?.signature || cursor.before;
          next.complete = older.length < PAGE;
        }
        state.cursors[key] = next;
      } catch (error) {
        failure = error;
      }
    }
    await saveHistoryJson(scope, JSON.stringify(state));
    if (failure) throw failure;
    last.set(scope, Date.now());
    return count;
  })().finally(() => running.delete(scope));
  running.set(scope, operation);
  return operation;
}
