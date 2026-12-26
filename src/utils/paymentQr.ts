import { Keypair } from '@solana/web3.js';
import {
  CLUSTER,
  SESSION_TIMEOUT_MS,
  type SolanaCluster,
} from '../config/solana';
import { PAYMENT_PROGRAM_ADDRESS } from '../config/paymentProgram';
import { validateAddress } from './validation';
import { decodePaymentRequest } from './apdu';
import type { PaymentIntent } from '../types/payment';

/** Stable account identity; an amount and unique payment reference are chosen by the payer. */
export function accountQrPayload(
  address: string,
  cluster: SolanaCluster = CLUSTER,
): string {
  if (!validateAddress(address)) throw new Error('Invalid wallet address');
  return `solana:${address}?cluster=${cluster}`;
}
export function decodePaymentQr(
  text: string,
  cluster: SolanaCluster = CLUSTER,
): PaymentIntent | null {
  const value = text.trim();
  const request = decodePaymentRequest(value, cluster);
  if (request) return { ...request, paymentMethod: 'qr' };
  // A broken/expired transfer request must never become an unrestricted account QR.
  const match = /^solana:([^?]+)\?cluster=(devnet|mainnet-beta)$/.exec(value);
  const address =
    match && match[2] === cluster
      ? match[1]
      : validateAddress(value)
      ? value
      : null;
  if (!address || !validateAddress(address)) return null;
  return {
    version: 1,
    programId: PAYMENT_PROGRAM_ADDRESS,
    cluster,
    recipient: address,
    reference: Keypair.generate().publicKey.toBase58(),
    amount: '',
    mint: null,
    expiresAt: Math.floor((Date.now() + SESSION_TIMEOUT_MS) / 1000) * 1000,
    paymentMethod: 'qr',
    flexibleToken: true,
  };
}
