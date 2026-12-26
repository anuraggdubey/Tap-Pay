import Decimal from 'decimal.js';
import {PRICE_PROXY_URL} from '../config/solana';
export interface PriceSnapshot {
  solana: {inr: string; usd: string}; 'usd-coin': {inr: string; usd: string};
  updatedAt: number; stale: boolean; attribution: string; attributionUrl: string;
}
export interface TokenMarket {
  mint: string; symbol: string; name: string; priceUsd: string | null;
  reserveUsd: string | null; mintAuthority: string | null; freezeAuthority: string | null;
  verified: boolean; eligible: boolean; reasons: string[]; updatedAt: number;
}
export async function gateway<T>(path: string, body?: unknown): Promise<T> {
  if (!PRICE_PROXY_URL) throw new Error('Configure PRICE_PROXY_URL before requesting prices');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`${PRICE_PROXY_URL}${path}`, {method: body ? 'POST' : 'GET',
      headers: {'Content-Type': 'application/json', ...(PRICE_PROXY_URL === `${process.env.TAPPAY_SUPABASE_URL}/functions/v1/market-gateway` ? {apikey: process.env.TAPPAY_SUPABASE_ANON_KEY || '', Authorization: `Bearer ${process.env.TAPPAY_SUPABASE_ANON_KEY || ''}`} : {})}, body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `Gateway unavailable (${response.status})`);
    return data as T;
  } finally { clearTimeout(timer); }
}
export async function getPrices(): Promise<PriceSnapshot> {
  const result = await gateway<PriceSnapshot>('/v1/prices?ids=solana,usd-coin&vs=inr,usd');
  for (const id of ['solana', 'usd-coin'] as const) {
    for (const vs of ['inr', 'usd'] as const) {
      const price = new Decimal(result[id]?.[vs] || 0);
      if (!price.isFinite() || price.lte(0)) throw new Error('Price feed returned invalid data');
    }
  }
  if (!Number.isFinite(result.updatedAt) || result.updatedAt > Date.now() + 5000) throw new Error('Invalid price timestamp');
  return result;
}
export function requireFreshPrices(prices: PriceSnapshot): void {
  if (prices.stale || Date.now() - prices.updatedAt > 120_000) throw new Error('Prices are stale. Refresh before paying.');
}
export const getTokenMarket = (mint: string): Promise<TokenMarket> => gateway(`/v1/tokens/${encodeURIComponent(mint)}`);
