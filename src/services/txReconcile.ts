import {getTransactionHistory, initHistory} from './history';
import {recoverProgramHistory} from './onchainHistory';
import {reconcileRecord} from './tapPayment';
import {syncWalletActivity} from './walletActivity';
import {enrichHistoryNames} from './historyNames';
const runs = new Map<string, Promise<void>>();
export function reconcilePendingTransactions(
  owner: string,
  force = false
): Promise<void> {
  const current = runs.get(owner);
  if (current) return current;
  const run = (async () => {
    await initHistory(owner);
    let pendingError: unknown;
    for (const row of getTransactionHistory(owner).filter(
      r =>
        r.status === 'pending' ||
        (r.direction === 'received' &&
          r.status === 'expired' &&
          Date.now() - Date.parse(r.timestamp) < 86400000)
    ))
      try {
        await reconcileRecord(row);
      } catch (error) {
        pendingError = error;
      }
    const results = await Promise.allSettled([
      recoverProgramHistory(owner, force),
      syncWalletActivity(owner, force),
    ]);
    const failure = results.find(result => result.status === 'rejected');
    await enrichHistoryNames(owner);
    if (failure?.status === 'rejected') throw failure.reason;
    if (pendingError) throw pendingError;
  })().finally(() => runs.delete(owner));
  runs.set(owner, run);
  return run;
}
