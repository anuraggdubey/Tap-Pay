import {USDC_MINT} from './solana';
export interface TokenInfo {name: string; symbol: string; decimals: number; mint: string | null; isNative: boolean}
export const TOKENS: TokenInfo[] = [
  {name: 'USD Coin', symbol: 'USDC', decimals: 6, mint: USDC_MINT.toBase58(), isNative: false},
  {name: 'Solana', symbol: 'SOL', decimals: 9, mint: null, isNative: true},
];
export const getTokenByMint = (mint: string | null): TokenInfo | undefined => TOKENS.find(t => t.mint === mint);
