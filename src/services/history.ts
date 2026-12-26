import {CLUSTER} from '../config/solana';
import Decimal from 'decimal.js';
import type {PaymentRecord} from '../types/payment';
import {loadHistoryJson, saveHistoryJson} from './secureHistoryStore';
export type {PaymentRecord as TransactionRecord} from '../types/payment';
const listeners = new Set<() => void>();
type State = {
  rows: PaymentRecord[];
  load?: Promise<void>;
  writes: Promise<void>;
  error?: string;
};
const states = new Map<string, State>();
const scopeOf = (owner: string) => `${CLUSTER}:${owner}`;
export const subscribeHistory = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const emit = () => listeners.forEach(fn => fn());
function state(owner: string): State {
  const scope = scopeOf(owner);
  if (!states.has(scope))
    states.set(scope, {rows: [], writes: Promise.resolve()});
  return states.get(scope)!;
}
export async function initHistory(owner: string): Promise<void> {
  const s = state(owner);
  s.load ??= (async () => {
    const raw = await loadHistoryJson(scopeOf(owner));
    const rows = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(rows)) throw new Error('History data is invalid');
    s.rows = rows.filter(
      row => row.walletAddress === owner && row.cluster === CLUSTER
    );
    s.error = undefined;
    emit();
  })().catch(error => {
    s.load = undefined;
    s.error = (error as Error).message;
    emit();
    throw error;
  });
  await s.load;
}
export function getTransactionHistory(owner: string): PaymentRecord[] {
  return [...state(owner).rows].sort(
    (a, b) =>
      Date.parse(b.confirmedAt || b.timestamp) -
        Date.parse(a.confirmedAt || a.timestamp) || a.id.localeCompare(b.id)
  );
}
export const getHistoryError = (owner: string): string | undefined =>
  state(owner).error;
export async function recordTransaction(record: PaymentRecord): Promise<void> {
  const s = state(record.walletAddress);
  await initHistory(record.walletAddress);
  if (record.cluster !== CLUSTER)
    throw new Error('History belongs to another cluster');
  const sameTransfer = (row: PaymentRecord) => {
    if (
      !record.signature ||
      row.signature !== record.signature ||
      row.direction !== record.direction ||
      row.mint !== record.mint ||
      row.counterparty !== record.counterparty
    )
      return false;
    try {
      return new Decimal(row.amount).equals(record.amount);
    } catch {
      return false;
    }
  };
  if (
    record.origin === 'chain' &&
    s.rows.some(row => row.origin !== 'chain' && sameTransfer(row))
  )
    return;
  const previous = s.rows.find(row => row.id === record.id);
  // A slower poll or a late wallet response must never downgrade a verified receipt.
  if (previous?.status === 'confirmed') {
    const immutable = [
      'walletAddress',
      'cluster',
      'direction',
      'counterparty',
      'amount',
      'mint',
      'reference',
      'signature',
    ] as const;
    if (
      record.status !== 'confirmed' ||
      immutable.some(key => previous[key] !== record[key]) ||
      (previous.programReceipt &&
        record.programReceipt &&
        previous.programReceipt !== record.programReceipt)
    )
      return;
  }
  if (!record.programReceipt && previous?.programReceipt)
    record = {...record, programReceipt: previous.programReceipt};
  if (previous?.signature && !record.signature)
    record = {...record, signature: previous.signature};
  if (
    !record.counterpartyUsername &&
    previous?.counterpartyUsername &&
    record.counterpartyUsernameSource !== 'current'
  )
    record = {
      ...record,
      counterpartyUsername: previous.counterpartyUsername,
      counterpartyUsernameSource: previous.counterpartyUsernameSource,
    };
  if (!record.paymentMethod && previous?.paymentMethod)
    record = {...record, paymentMethod: previous.paymentMethod};
  const next = s.rows.filter(
    row =>
      row.id !== record.id &&
      !(
        record.origin !== 'chain' &&
        row.origin === 'chain' &&
        sameTransfer(row)
      )
  );
  s.rows = [record, ...next];
  emit();
  const snapshot = JSON.stringify(s.rows);
  s.writes = s.writes
    .catch(() => {})
    .then(() => saveHistoryJson(scopeOf(record.walletAddress), snapshot));
  await s.writes;
}
export const getTxTokenSymbol = (tx: PaymentRecord): string => tx.tokenSymbol;
export const isStuck = (tx: PaymentRecord): boolean =>
  tx.status === 'pending' && Date.now() - Date.parse(tx.timestamp) > 120_000;
