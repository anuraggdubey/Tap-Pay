import {paymentReceiptAddress} from './programAddress';
import {PAYMENT_PROGRAM_ADDRESS} from '../config/paymentProgram';
import {encodePaymentRequest, decodePaymentRequest} from '../utils/apdu';
import {Keypair, PublicKey} from '@solana/web3.js';
import {
  CLUSTER,
  SESSION_TIMEOUT_MS,
  USDC_MINT,
  QUOTE_TTL_MS,
} from '../config/solana';
import {readyConnection} from './connection';
import {
  buildDirectPayment,
  findPayment,
  verifyPayment,
  type BuiltPayment,
} from './solanaTransactions';
import {buildSwapPayment} from './swapPayment';
import {signAndSend, getWalletSession} from './wallet';
import {recordTransaction, initHistory, getTransactionHistory} from './history';
import {getTokenByMint} from '../config/tokens';
import type {PaymentIntent, PaymentRecord} from '../types/payment';
export function createIntent(
  recipient: string,
  amount: string,
  mint: string | null = USDC_MINT.toBase58(),
  fiatAmount?: string
): PaymentIntent {
  return {
    version: 1,
    programId: PAYMENT_PROGRAM_ADDRESS,
    cluster: CLUSTER,
    recipient,
    reference: Keypair.generate().publicKey.toBase58(),
    amount,
    mint,
    expiresAt: Math.floor((Date.now() + SESSION_TIMEOUT_MS) / 1000) * 1000,
    ...(fiatAmount ? {fiatAmount, fiatCurrency: 'INR' as const} : {}),
  };
}
export interface PaymentPreview {
  intent: PaymentIntent;
  owner: string;
  built: BuiltPayment;
  createdAt: number;
  inputMint: string | null;
  inputAmount: string;
  inputSymbol: string;
  counterpartyUsername?: string;
  priceUpdatedAt?: number;
  routeExpiresAt?: number;
}
export async function preparePayment(
  intent: PaymentIntent,
  swap?: {mint: string; amount: string}
): Promise<PaymentPreview> {
  if (!intent.amount || !decodePaymentRequest(encodePaymentRequest(intent)))
    throw new Error('Invalid payment request');
  intent = {...intent, programId: PAYMENT_PROGRAM_ADDRESS};
  const owner = getWalletSession()?.address;
  if (!owner) throw new Error('Connect a wallet first');
  if (intent.cluster !== CLUSTER || intent.expiresAt <= Date.now())
    throw new Error('Payment request expired or belongs to another cluster');
  if (swap) {
    const result = await buildSwapPayment(
      await readyConnection(),
      owner,
      intent,
      swap.mint,
      swap.amount
    );
    return {
      owner,
      intent,
      built: result.built,
      createdAt: Date.now(),
      inputMint: swap.mint,
      inputAmount: swap.amount,
      inputSymbol: result.symbol,
      routeExpiresAt: result.routeExpiresAt,
    };
  }
  const built = await buildDirectPayment(
    await readyConnection(),
    owner,
    intent
  );
  return {
    owner,
    intent,
    built,
    createdAt: Date.now(),
    inputMint: intent.mint,
    inputAmount: intent.amount,
    inputSymbol: getTokenByMint(intent.mint)?.symbol || 'SPL',
  };
}
const sending = new Set<string>();
export async function sendPreparedPayment(
  preview: PaymentPreview
): Promise<PaymentRecord> {
  const {owner, intent, built} = preview;
  if (sending.has(intent.reference))
    throw new Error('This payment is already being submitted');
  sending.add(intent.reference);
  try {
    await initHistory(owner);
    if (
      getTransactionHistory(owner).some(
        row =>
          row.reference === intent.reference &&
          (row.status === 'pending' || row.status === 'confirmed')
      )
    )
      throw new Error(
        'This payment is already recorded. Check its status before retrying.'
      );
    if (getWalletSession()?.address !== owner || intent.cluster !== CLUSTER)
      throw new Error('Wallet changed; review again');
    if (
      Date.now() >
      Math.min(
        intent.expiresAt,
        preview.createdAt + QUOTE_TTL_MS,
        preview.routeExpiresAt || Infinity
      )
    )
      throw new Error('Quote expired. Review the payment again.');
    const rpc = await readyConnection();
    if ((await rpc.getBlockHeight('confirmed')) > built.lastValidBlockHeight)
      throw new Error('Transaction expired. Review again.');
    const id = `${CLUSTER}:${intent.reference}:sent`;
    const record: PaymentRecord = {
      id,
      walletAddress: owner,
      cluster: CLUSTER,
      direction: 'sent',
      origin: 'tappay',
      paymentMethod:
        intent.paymentMethod ||
        (preview.counterpartyUsername ? 'username' : 'address'),
      programReceipt: intent.programId
        ? paymentReceiptAddress(
            new PublicKey(owner),
            intent.reference
          ).toBase58()
        : undefined,
      counterparty: intent.recipient,
      counterpartyUsername: preview.counterpartyUsername,
      amount: intent.amount,
      mint: intent.mint,
      tokenSymbol: getTokenByMint(intent.mint)?.symbol || 'SPL',
      signature: '',
      reference: intent.reference,
      status: 'pending',
      timestamp: new Date().toISOString(),
      intent,
      lastValidBlockHeight: built.lastValidBlockHeight,
      inputMint: preview.inputMint,
      inputAmount: preview.inputAmount,
      fiatAmount: intent.fiatAmount,
      feeLamports: built.feeLamports.toString(),
    };
    // Persist the intent BEFORE opening the wallet: a lost wallet/broadcast response is reconciled by reference.
    await recordTransaction(record);
    try {
      record.signature = await signAndSend(
        built.transaction,
        owner,
        async () => {
          if (
            Date.now() >
            Math.min(
              intent.expiresAt,
              preview.createdAt + QUOTE_TTL_MS,
              preview.routeExpiresAt || Infinity
            )
          )
            throw new Error(
              'Payment review expired while authorizing wallet. Check History before retrying.'
            );
          // Do not await RPC work after handing Android foreground to the wallet.
          // Height is checked before association; the wallet's preflight also
          // rejects an expired blockhash. The review deadline is rechecked here.
        }
      );
      await recordTransaction(record);
    } catch (error) {
      record.error =
        'Wallet request ended without a verified settlement. Check status before retrying.';
      await recordTransaction(record);
      throw error;
    }
    return record;
  } finally {
    sending.delete(intent.reference);
  }
}
export async function reconcileRecord(
  record: PaymentRecord
): Promise<PaymentRecord> {
  if (record.origin === 'chain' || !record.intent) return record;
  const intent = record.intent;
  if (
    (record.status !== 'pending' &&
      !(record.status === 'expired' && record.direction === 'received')) ||
    record.cluster !== CLUSTER
  )
    return record;
  const rpc = await readyConnection();
  if (record.signature) {
    const status = (
      await rpc.getSignatureStatuses([record.signature], {
        searchTransactionHistory: true,
      })
    ).value[0];
    if (status?.err) {
      record = {
        ...record,
        status: 'failed',
        error: 'Transaction failed on chain',
      };
    } else if (
      status?.confirmationStatus === 'confirmed' ||
      status?.confirmationStatus === 'finalized'
    ) {
      const verified = await verifyPayment(rpc, record.signature, intent);
      if (
        verified &&
        (record.direction === 'received' ||
          verified.sender === record.walletAddress)
      )
        record = {
          ...record,
          status: 'confirmed',
          confirmedAt: new Date().toISOString(),
          feeLamports: verified.feeLamports,
          amount:
            record.direction === 'received' ? verified.amount : record.amount,
          paymentMethod: verified.paymentMethod || record.paymentMethod,
          counterparty:
            record.direction === 'received'
              ? verified.sender
              : record.counterparty,
        };
    }
  } else {
    const found = await findPayment(rpc, intent);
    if (
      found &&
      (record.direction === 'received' ||
        found.payment.sender === record.walletAddress)
    )
      record = {
        ...record,
        signature: found.signature,
        amount:
          record.direction === 'received'
            ? found.payment.amount
            : record.amount,
        counterparty:
          record.direction === 'received'
            ? found.payment.sender
            : record.counterparty,
        status: 'confirmed',
        confirmedAt: new Date().toISOString(),
        paymentMethod: found.payment.paymentMethod || record.paymentMethod,
      };
  }
  if (
    record.status === 'pending' &&
    record.lastValidBlockHeight &&
    (await rpc.getBlockHeight('finalized')) > record.lastValidBlockHeight
  ) {
    // Final lookup after expiry: only then may an unsigned/unknown attempt be retried.
    const found = await findPayment(rpc, intent);
    if (
      found &&
      (record.direction === 'received' ||
        found.payment.sender === record.walletAddress)
    )
      record = {
        ...record,
        signature: found.signature,
        amount:
          record.direction === 'received'
            ? found.payment.amount
            : record.amount,
        counterparty:
          record.direction === 'received'
            ? found.payment.sender
            : record.counterparty,
        status: 'confirmed',
        confirmedAt: new Date().toISOString(),
        paymentMethod: found.payment.paymentMethod || record.paymentMethod,
      };
    else if (
      !record.signature ||
      !(
        await rpc.getSignatureStatuses([record.signature], {
          searchTransactionHistory: true,
        })
      ).value[0]
    )
      record = {...record, status: 'expired'};
  }
  if (
    record.direction === 'received' &&
    record.status === 'pending' &&
    Date.now() > intent.expiresAt
  )
    record = {...record, status: 'expired'};
  await recordTransaction(record);
  return record;
}
export async function waitForIncomingPayment(
  intent: PaymentIntent,
  signal: AbortSignal,
  onFound: (record: PaymentRecord) => void
): Promise<void> {
  await recordIncomingIntent(intent);
  const rpc = await readyConnection();
  while (!signal.aborted) {
    const found = await findPayment(rpc, intent);
    if (found && !signal.aborted) {
      const record: PaymentRecord = {
        id: `${CLUSTER}:${intent.reference}:received`,
        walletAddress: intent.recipient,
        cluster: CLUSTER,
        direction: 'received',
        origin: 'tappay',
        paymentMethod:
          found.payment.paymentMethod || intent.paymentMethod || 'unknown',
        counterparty: found.payment.sender,
        programReceipt: intent.programId
          ? paymentReceiptAddress(
              new PublicKey(found.payment.sender),
              intent.reference
            ).toBase58()
          : undefined,
        amount: found.payment.amount,
        mint: intent.mint,
        tokenSymbol: getTokenByMint(intent.mint)?.symbol || 'SPL',
        signature: found.signature,
        reference: intent.reference,
        status: 'confirmed',
        timestamp: new Date().toISOString(),
        confirmedAt: new Date().toISOString(),
        intent: {...intent, amount: found.payment.amount},
        fiatAmount: intent.fiatAmount,
      };
      await recordTransaction(record);
      onFound(record);
      return;
    }
    await new Promise<void>(resolve => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, 1500);
      signal.addEventListener('abort', done, {once: true});
    });
  }
}
export {PublicKey};

export async function recordIncomingIntent(
  intent: PaymentIntent
): Promise<void> {
  const id = `${CLUSTER}:${intent.reference}:received`;
  await initHistory(intent.recipient);
  if (getTransactionHistory(intent.recipient).some(row => row.id === id))
    return;
  await recordTransaction({
    id,
    walletAddress: intent.recipient,
    cluster: CLUSTER,
    direction: 'received',
    origin: 'tappay',
    paymentMethod: intent.paymentMethod || 'unknown',
    counterparty: 'Awaiting payer',
    amount: intent.amount,
    mint: intent.mint,
    tokenSymbol: getTokenByMint(intent.mint)?.symbol || 'SPL',
    signature: '',
    reference: intent.reference,
    status: 'pending',
    timestamp: new Date().toISOString(),
    intent,
    fiatAmount: intent.fiatAmount,
  });
}
