import bs58 from 'npm:bs58@6.0.0';
import { trustedClientIp } from '../_shared/client_ip.ts';
export interface Config {
  url: string;
  serviceKey: string;
  coingeckoKey: string;
  plan: 'demo' | 'pro';
  jupiterKey: string;
  cluster: 'devnet' | 'mainnet-beta';
  minReserve: number;
  origins: string[];
}
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  WSOL = 'So11111111111111111111111111111111111111112';
class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
function validKey(s: unknown): s is string {
  try {
    return (
      typeof s === 'string' && s.length <= 44 && bs58.decode(s).length === 32
    );
  } catch {
    return false;
  }
}
const positive = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
};
export function priceResponse(raw: Record<string, any>, now = Date.now()) {
  const out: any = {
    attribution: 'Price data provided by CoinGecko',
    attributionUrl: 'https://www.coingecko.com/en/api',
    stale: false,
    updatedAt: now,
  };
  for (const id of ['solana', 'usd-coin']) {
    out[id] = {};
    for (const currency of ['usd', 'inr']) {
      if (!positive(raw[id]?.[currency]))
        throw new HttpError(502, 'Incomplete price response');
      out[id][currency] = String(raw[id][currency]);
    }
    const updated = Number(raw[id].last_updated_at) * 1000;
    if (!Number.isFinite(updated) || updated > now + 5000 || updated <= 0)
      throw new HttpError(502, 'Invalid price timestamp');
    out.updatedAt = Math.min(out.updatedAt, updated);
  }
  out.stale = now - out.updatedAt > 120000;
  return out;
}
export function createHandler(config: Config, fetcher: typeof fetch = fetch) {
  const cache = new Map<string, { data: any; at: number }>(),
    pending = new Map<string, Promise<any>>();
  async function upstream(path: string) {
    if (!config.coingeckoKey)
      throw new HttpError(503, 'CoinGecko API key is not configured');
    const root =
      config.plan === 'demo'
        ? 'https://api.coingecko.com/api/v3'
        : 'https://pro-api.coingecko.com/api/v3';
    const r = await fetcher(root + path, {
      headers: {
        [config.plan === 'demo' ? 'x-cg-demo-api-key' : 'x-cg-pro-api-key']:
          config.coingeckoKey,
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok)
      throw new HttpError(
        r.status === 429 ? 429 : 502,
        r.status === 429
          ? 'Pricing provider rate limit reached'
          : 'Pricing provider unavailable',
      );
    return r.json();
  }
  async function cached(path: string) {
    const old = cache.get(path);
    if (old && Date.now() - old.at < 25000) return old.data;
    if (pending.has(path)) return pending.get(path);
    if (pending.size >= 64)
      throw new HttpError(429, 'Gateway query capacity reached');
    const call = upstream(path)
      .then(data => {
        if (cache.size >= 256) cache.delete(cache.keys().next().value!);
        cache.set(path, { data, at: Date.now() });
        return data;
      })
      .finally(() => pending.delete(path));
    pending.set(path, call);
    return call;
  }
  async function token(mint: string) {
    const [price, info, pools] = await Promise.all([
      cached(`/onchain/simple/networks/solana/token_price/${mint}`),
      cached(`/onchain/networks/solana/tokens/${mint}/info`),
      cached(`/onchain/networks/solana/tokens/${mint}/pools`),
    ]);
    const a = info.data?.attributes || {},
      priceUsd = positive(price.data?.attributes?.token_prices?.[mint]);
    const reserves = (pools.data || [])
        .map((p: any) => positive(p.attributes?.reserve_in_usd))
        .filter((x: number | null) => x !== null),
      reserve = reserves.length ? Math.max(...reserves) : null;
    const reasons: string[] = [];
    if (!priceUsd) reasons.push('Market price unavailable');
    if (mint !== USDC && mint !== WSOL) {
      if (a.mint_authority !== 'no')
        reasons.push('Mint authority active or unknown');
      if (a.freeze_authority !== 'no')
        reasons.push('Freeze authority active or unknown');
      if (!reserve || reserve < config.minReserve)
        reasons.push('Pool reserve insufficient or unknown');
    }
    const paths = [
      `/onchain/simple/networks/solana/token_price/${mint}`,
      `/onchain/networks/solana/tokens/${mint}/info`,
      `/onchain/networks/solana/tokens/${mint}/pools`,
    ];
    return {
      mint,
      symbol: a.symbol || 'SPL',
      name: a.name || 'Unknown token',
      priceUsd: priceUsd ? String(priceUsd) : null,
      reserveUsd: reserve ? String(reserve) : null,
      mintAuthority: a.mint_authority || null,
      freezeAuthority: a.freeze_authority || null,
      verified: a.gt_verified === true,
      eligible: !reasons.length,
      reasons,
      updatedAt: Math.min(...paths.map(p => cache.get(p)?.at || 0)),
      attribution: 'Token market data provided by GeckoTerminal',
    };
  }
  return async (req: Request) => {
    const origin = req.headers.get('origin'),
      headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        Vary: 'Origin',
      };
    if (origin && config.origins.includes(origin))
      Object.assign(headers, {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Access-Control-Allow-Headers':
          'authorization,apikey,content-type,x-client-info',
      });
    const reply = (status: number, data: unknown) =>
      new Response(JSON.stringify(data), { status, headers });
    if (origin && !config.origins.includes(origin))
      return reply(403, { error: 'Origin not allowed' });
    if (req.method === 'OPTIONS')
      return new Response(null, { status: 204, headers });
    const path = new URL(req.url).pathname.replace(/^.*\/market-gateway/, '');
    if (req.method === 'GET' && path === '/health')
      return reply(200, {
        status: 'ok',
        cluster: config.cluster,
        pricesConfigured: !!config.coingeckoKey,
        swapsConfigured: !!config.jupiterKey,
      });
    try {
      const ip = trustedClientIp(req);
      if (!ip || !config.url || !config.serviceKey)
        throw new HttpError(503, 'Gateway rate limiter unavailable');
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(`${config.serviceKey}:market:${ip}`),
      );
      const bucket = Array.from(new Uint8Array(digest), x =>
        x.toString(16).padStart(2, '0'),
      ).join('');
      const rate = await fetcher(
        `${config.url}/rest/v1/rpc/consume_identity_rate_limit`,
        {
          method: 'POST',
          headers: {
            apikey: config.serviceKey,
            Authorization: `Bearer ${config.serviceKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ p_bucket: bucket }),
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!rate.ok)
        throw new HttpError(503, 'Gateway rate limiter unavailable');
      if (Number(await rate.json()) > 1200)
        throw new HttpError(429, 'Too many market requests');
      if (req.method === 'GET' && path === '/v1/prices') {
        const pricePath =
          '/simple/price?ids=solana,usd-coin&vs_currencies=inr,usd&include_last_updated_at=true&include_24hr_change=true';
        try {
          return reply(200, priceResponse(await cached(pricePath)));
        } catch (e) {
          const old = cache.get(pricePath);
          if (old)
            return reply(200, { ...priceResponse(old.data), stale: true });
          throw e;
        }
      }
      if (req.method === 'GET' && path.startsWith('/v1/tokens/')) {
        const mint = decodeURIComponent(path.slice('/v1/tokens/'.length));
        if (!validKey(mint)) throw new HttpError(400, 'Invalid Solana mint');
        return reply(200, await token(mint));
      }
      if (req.method === 'POST' && path === '/v1/swaps/build') {
        if (config.cluster !== 'mainnet-beta')
          throw new HttpError(400, 'Swaps are only available on mainnet');
        const text = await req.text();
        if (text.length > 8192) throw new HttpError(413, 'Request too large');
        let b;
        try {
          b = JSON.parse(text);
        } catch {
          throw new HttpError(400, 'Invalid JSON');
        }
        const u64 = (s: unknown) =>
          typeof s === 'string' &&
          /^[1-9]\d{0,19}$/.test(s) &&
          BigInt(s) <= 18446744073709551615n;
        if (
          !validKey(b.inputMint) ||
          !validKey(b.taker) ||
          !u64(b.amount) ||
          !u64(b.minimumUsdc) ||
          Object.keys(b).some(
            k => !['inputMint', 'taker', 'amount', 'minimumUsdc'].includes(k),
          )
        )
          throw new HttpError(400, 'Invalid swap fields');
        if (b.inputMint !== WSOL && !(await token(b.inputMint)).eligible)
          throw new HttpError(400, 'Token did not pass acceptance checks');
        if (!config.jupiterKey)
          throw new HttpError(503, 'Jupiter API key is not configured');
        const query = new URLSearchParams({
          inputMint: b.inputMint,
          outputMint: USDC,
          amount: b.amount,
          taker: b.taker,
          slippageBps: '50',
          transactionVersion: '0',
          maxAccounts: '48',
        });
        const response = await fetcher(
          `https://api.jup.ag/swap/v2/build?${query}`,
          {
            headers: { 'x-api-key': config.jupiterKey },
            signal: AbortSignal.timeout(10000),
          },
        );
        if (!response.ok)
          throw new HttpError(502, 'No executable swap route returned');
        const route = await response.json();
        if (
          route.inputMint !== b.inputMint ||
          route.outputMint !== USDC ||
          route.inAmount !== b.amount ||
          route.swapMode !== 'ExactIn' ||
          !u64(route.otherAmountThreshold) ||
          BigInt(route.otherAmountThreshold) < BigInt(b.minimumUsdc)
        )
          throw new HttpError(
            422,
            'Route cannot guarantee merchant USDC amount',
          );
        return reply(200, { ...route, expiresAt: Date.now() + 30000 });
      }
      return reply(404, { error: 'Route not found' });
    } catch (e) {
      return reply(e instanceof HttpError ? e.status : 502, {
        error:
          e instanceof HttpError ? e.message : 'Market service unavailable',
      });
    }
  };
}
