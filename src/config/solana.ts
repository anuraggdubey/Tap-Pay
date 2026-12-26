import {PublicKey} from '@solana/web3.js';

export type SolanaCluster = 'devnet' | 'mainnet-beta';
const configuredCluster = process.env.SOLANA_CLUSTER || 'devnet';
if (configuredCluster !== 'devnet') {
  throw new Error('This build is restricted to Solana devnet');
}
export const CLUSTER = configuredCluster as SolanaCluster;
export const USDC_MINTS = {
  devnet: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
  'mainnet-beta': 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
} as const;
export const USDC_MINT = new PublicKey(USDC_MINTS[CLUSTER]);
export const WRAPPED_SOL_MINT = 'So11111111111111111111111111111111111111112';
export const RPC_URL =
  process.env.SOLANA_RPC_URL ||
  (CLUSTER === 'devnet'
    ? 'https://api.devnet.solana.com'
    : 'https://api.mainnet-beta.solana.com');
export const PRICE_PROXY_URL = (process.env.PRICE_PROXY_URL || '').replace(
  /\/$/,
  ''
);
export const APP_IDENTITY = {
  name: 'TapPay Seeker',
  uri: process.env.TAPPAY_APP_URL || 'https://tappay-seeker.vercel.app',
  icon: 'favicon.ico',
};
export const GENESIS_HASHES = {
  devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  'mainnet-beta': '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
} as const;
export const SESSION_TIMEOUT_MS = 120_000;
export const QUOTE_TTL_MS = 30_000;
export const MEMO_PROGRAM = new PublicKey(
  'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'
);
export function getExplorerTxUrl(
  signature: string,
  cluster: SolanaCluster = CLUSTER
): string {
  return `https://explorer.solana.com/tx/${encodeURIComponent(signature)}${
    cluster === 'devnet' ? '?cluster=devnet' : ''
  }`;
}
export function getExplorerAddressUrl(address: string): string {
  return `https://explorer.solana.com/address/${encodeURIComponent(address)}${
    CLUSTER === 'devnet' ? '?cluster=devnet' : ''
  }`;
}
