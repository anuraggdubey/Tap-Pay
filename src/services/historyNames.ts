import {getTransactionHistory, recordTransaction} from './history';
import {reverseResolveAddress} from './registry';
import {validateAddress} from '../utils/validation';
const names = new Map<string, {at: number; value: string | null}>();
export async function enrichHistoryNames(owner: string): Promise<void> {
  const rows = getTransactionHistory(owner)
    .filter(
      row =>
        row.counterpartyUsernameSource === 'current' ||
        !row.counterpartyUsername
    )
    .slice(0, 30);
  for (const row of rows) {
    if (
      !validateAddress(row.counterparty) ||
      (row.counterpartyKind && row.counterpartyKind !== 'wallet')
    )
      continue;
    try {
      let hit = names.get(row.counterparty);
      if (!hit || Date.now() - hit.at > 300000) {
        hit = {
          at: Date.now(),
          value: await reverseResolveAddress(row.counterparty),
        };
        names.set(row.counterparty, hit);
      }
      if (row.counterpartyUsername !== (hit.value || undefined))
        await recordTransaction({
          ...row,
          counterpartyUsername: hit.value || undefined,
          counterpartyUsernameSource: 'current',
        });
    } catch {
      /* Naming failure must never erase or prevent verified history. */
    }
  }
}
