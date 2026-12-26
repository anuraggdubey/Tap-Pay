import {PublicKey} from '@solana/web3.js';
import {getMint, TOKEN_PROGRAM_ID} from '@solana/spl-token';
import {CLUSTER, USDC_MINT} from '../config/solana';
import {formatAtomic} from '../utils/amounts';
import {getTokenByMint} from '../config/tokens';
import {readyConnection} from './connection';
import {
  PAYMENT_PROGRAM_ID,
  PAYMENT_RECEIPT_SIZE,
  decodeProgramReceipt,
  paymentReceiptAddress,
} from './paymentProgram';
import {getTransactionHistory, recordTransaction} from './history';
import {verifyPayment} from './solanaTransactions';
import type {PaymentIntent, PaymentRecord} from '../types/payment';

const lastSync = new Map<string, number>();
const running = new Map<string, Promise<number>>();
/** Recover this program's verified payments, including on a fresh installation. */
export function recoverProgramHistory(
  owner: string,
  force = false
): Promise<number> {
  const scope = `${CLUSTER}:${owner}`;
  const active = running.get(scope);
  if (active) return active;
  if (!force && Date.now() - (lastSync.get(scope) || 0) < 60000)
    return Promise.resolve(0);
  const run = (async () => {
    const rpc = await readyConnection();
    const query = (offset: number) =>
      rpc.getProgramAccounts(PAYMENT_PROGRAM_ID, {
        commitment: 'confirmed',
        filters: [
          {dataSize: PAYMENT_RECEIPT_SIZE},
          {memcmp: {offset, bytes: owner}},
        ],
      });
    const groups = await Promise.all([query(10), query(42)]);
    const unique = new Map(
      groups.flat().map(row => [row.pubkey.toBase58(), row])
    );
    let count = 0;
    const decimalsCache = new Map<string, number>([[USDC_MINT.toBase58(), 6]]);
    const known = getTransactionHistory(owner);
    const candidates = [...unique.values()]
      .map(row => ({
        row,
        receipt: row.account.owner.equals(PAYMENT_PROGRAM_ID)
          ? decodeProgramReceipt(row.account.data)
          : null,
      }))
      .filter(
        item =>
          item.receipt &&
          (item.receipt.payer === owner || item.receipt.recipient === owner) &&
          !known.some(
            record =>
              record.programReceipt === item.row.pubkey.toBase58() &&
              record.status === 'confirmed'
          )
      )
      .sort((a, b) => b.receipt!.paidAt - a.receipt!.paidAt)
      .slice(0, 100);
    for (const {row, receipt} of candidates) {
      if (
        !receipt ||
        !paymentReceiptAddress(
          new PublicKey(receipt.payer),
          receipt.reference
        ).equals(row.pubkey)
      )
        continue;
      const rows = getTransactionHistory(owner);
      if (
        rows.some(
          item =>
            item.programReceipt === row.pubkey.toBase58() &&
            item.status === 'confirmed'
        )
      )
        continue;
      const direction = receipt.payer === owner ? 'sent' : 'received';
      const counterparty =
        direction === 'sent' ? receipt.recipient : receipt.payer;
      const previous = rows.find(
        item =>
          item.reference === receipt.reference &&
          item.direction === direction &&
          (direction === 'sent' ||
            item.counterparty === counterparty ||
            (item.status === 'pending' &&
              item.counterparty === 'Awaiting payer'))
      );
      if (previous?.status === 'confirmed') continue;
      let decimals = 9;
      if (receipt.mint) {
        let cached = decimalsCache.get(receipt.mint);
        if (cached === undefined) {
          cached = (
            await getMint(
              rpc,
              new PublicKey(receipt.mint),
              'confirmed',
              TOKEN_PROGRAM_ID
            )
          ).decimals;
          decimalsCache.set(receipt.mint, cached);
        }
        decimals = cached;
      }
      const amount = formatAtomic(receipt.amount, decimals);
      const intent: PaymentIntent = {
        version: 1,
        programId: PAYMENT_PROGRAM_ID.toBase58(),
        cluster: CLUSTER,
        recipient: receipt.recipient,
        reference: receipt.reference,
        mint: receipt.mint,
        amount,
        expiresAt: receipt.expiresAt,
      };
      // Receipt state alone is insufficient: recover the successful transaction
      // and verify its exact CPI transfer and actual recipient credit as well.
      let before: string | undefined;
      let verifiedSignature = '',
        verifiedFee: string | undefined,
        verifiedMethod: PaymentRecord['paymentMethod'];
      for (let page = 0; page < 5 && !verifiedSignature; page++) {
        const signatures = await rpc.getSignaturesForAddress(
          row.pubkey,
          {limit: 100, ...(before ? {before} : {})},
          'confirmed'
        );
        for (const entry of signatures) {
          if (entry.err) continue;
          const result = await verifyPayment(rpc, entry.signature, intent);
          if (result?.sender === receipt.payer) {
            verifiedSignature = entry.signature;
            verifiedFee = result.feeLamports;
            verifiedMethod = result.paymentMethod;
            break;
          }
        }
        if (signatures.length < 100) break;
        before = signatures.at(-1)!.signature;
      }
      if (!verifiedSignature) continue;
      const record: PaymentRecord = {
        ...previous,
        id:
          previous?.id ||
          `${CLUSTER}:${receipt.reference}:${
            direction === 'received' ? receipt.payer + ':' : ''
          }${direction}`,
        walletAddress: owner,
        cluster: CLUSTER,
        direction,
        origin: 'tappay',
        paymentMethod: previous?.paymentMethod || verifiedMethod || 'unknown',
        counterparty,
        amount,
        mint: receipt.mint,
        tokenSymbol: getTokenByMint(receipt.mint)?.symbol || 'SPL',
        signature: verifiedSignature,
        reference: receipt.reference,
        status: 'confirmed',
        feeLamports: verifiedFee,
        programReceipt: row.pubkey.toBase58(),
        timestamp:
          previous?.timestamp || new Date(receipt.paidAt).toISOString(),
        confirmedAt: new Date(receipt.paidAt).toISOString(),
        intent,
      };
      await recordTransaction(record);
      count++;
    }
    lastSync.set(scope, Date.now());
    return count;
  })().finally(() => running.delete(scope));
  running.set(scope, run);
  return run;
}
