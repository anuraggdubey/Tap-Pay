import { CLUSTER, USDC_MINTS, type SolanaCluster } from '../config/solana';
import { PAYMENT_PROGRAM_ADDRESS } from '../config/paymentProgram';
import { validateAddress, validateAmount } from './validation';
import type { PaymentIntent } from '../types/payment';
const ALLOWED = new Set([
  'amount',
  'spl-token',
  'reference',
  'label',
  'message',
  'memo',
  'cluster',
  'exp',
  'fiat',
  'inr',
  'program',
]);
export function encodePaymentRequest(intent: PaymentIntent): string {
  const fields = new URLSearchParams({
    amount: intent.amount,
    reference: intent.reference,
    label: 'TapPay',
    memo: `tappay:${intent.reference}`,
    cluster: intent.cluster,
    exp: String(Math.floor(intent.expiresAt / 1000)),
  });
  if (intent.programId) fields.set('program', intent.programId);
  if (!intent.amount) fields.delete('amount');
  if (intent.mint) fields.set('spl-token', intent.mint);
  if (intent.fiatAmount) {
    fields.set('fiat', 'INR');
    fields.set('inr', intent.fiatAmount);
  }
  const url = `solana:${intent.recipient}?${fields.toString()}`;
  if (!decodePaymentRequest(url, intent.cluster, false))
    throw new Error('Invalid payment request');
  return url;
}
export function decodePaymentRequest(
  text: string,
  cluster: SolanaCluster = CLUSTER,
  enforceExpiry = true,
): PaymentIntent | null {
  try {
    if (text.length > 4096 || !text.startsWith('solana:')) return null;
    const match = /^solana:([^?]+)\?(.+)$/.exec(text);
    if (!match || !validateAddress(match[1])) return null;
    const params = new URLSearchParams(match[2]);
    const seen = new Set<string>();
    for (const [key] of params) {
      if (!ALLOWED.has(key) || seen.has(key)) return null;
      seen.add(key);
    }
    const programId = params.get('program');
    if (programId && programId !== PAYMENT_PROGRAM_ADDRESS) return null;
    const reference = params.get('reference') || '';
    const mint = params.get('spl-token');
    const amount = params.get('amount') || '';
    if (
      (params.get('cluster') || 'mainnet-beta') !== cluster ||
      !validateAddress(reference) ||
      (mint && mint !== USDC_MINTS[cluster]) ||
      (params.has('amount') && !validateAmount(amount, mint ? 6 : 9).valid)
    )
      return null;
    const exp = params.get('exp');
    if (exp && !/^[1-9]\d{0,11}$/.test(exp)) return null;
    const expiresAt = exp ? Number(exp) * 1000 : Date.now() + 120_000;
    if (
      !Number.isSafeInteger(expiresAt) ||
      (enforceExpiry && expiresAt <= Date.now())
    )
      return null;
    const inr = params.get('inr');
    if (
      (params.has('fiat') || inr) &&
      (!amount ||
        params.get('fiat') !== 'INR' ||
        !inr ||
        !validateAmount(inr, 2).valid)
    )
      return null;
    return {
      version: 1,
      ...(programId ? { programId } : {}),
      cluster,
      recipient: match[1],
      reference,
      amount,
      mint,
      expiresAt,
      ...(inr ? { fiatCurrency: 'INR' as const, fiatAmount: inr } : {}),
    };
  } catch {
    return null;
  }
}
