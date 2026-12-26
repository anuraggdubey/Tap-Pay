import { createHandler, priceResponse, type Config } from './handler.ts';
function assert(v: unknown, m = 'assertion failed'): asserts v {
  if (!v) throw new Error(m);
}
const config: Config = {
  url: 'https://db.test',
  serviceKey: 'service-only',
  coingeckoKey: 'server-price-key',
  plan: 'pro',
  jupiterKey: '',
  cluster: 'devnet',
  minReserve: 100000,
  origins: [],
};
const req = (path: string, body?: unknown) =>
  new Request(`https://edge.test/market-gateway${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      'cf-connecting-ip': '192.0.2.1',
      'content-type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
Deno.test(
  'price conversion requires positive prices, original timestamps, and exposes staleness',
  () => {
    const raw = {
      solana: { usd: 120, inr: 10000, last_updated_at: 1000 },
      'usd-coin': { usd: 1, inr: 83, last_updated_at: 1000 },
    };
    assert(priceResponse(raw, 1100000).stale === false);
    assert(priceResponse(raw, 1200001).stale === true);
    let failed = false;
    try {
      priceResponse({ ...raw, solana: { ...raw.solana, usd: 0 } }, 1100000);
    } catch {
      failed = true;
    }
    assert(failed);
  },
);
Deno.test(
  'gateway caches/coalesces fixed CoinGecko prices and keeps API key server-side',
  async () => {
    let upstream = 0;
    const h = createHandler(config, async (url, options) => {
      if (String(url).includes('/rest/v1/rpc/')) return Response.json(1);
      upstream++;
      assert(String(url).startsWith('https://pro-api.coingecko.com/'));
      assert(
        (options?.headers as Record<string, string>)['x-cg-pro-api-key'] ===
          'server-price-key',
      );
      const now = Math.floor(Date.now() / 1000);
      return Response.json({
        solana: { inr: 10000, usd: 120, last_updated_at: now },
        'usd-coin': { inr: 83, usd: 1, last_updated_at: now },
      });
    });
    const responses = await Promise.all([
      h(req('/v1/prices')),
      h(req('/v1/prices')),
    ]);
    for (const r of responses) {
      assert(r.status === 200);
      assert(!(await r.text()).includes('server-price-key'));
    }
    assert(upstream === 1);
  },
);
Deno.test('missing key, invalid mint and devnet swap fail closed', async () => {
  const h = createHandler({ ...config, coingeckoKey: '' }, async () =>
    Response.json(1),
  );
  assert((await h(req('/v1/prices'))).status === 503);
  assert((await h(req('/v1/tokens/0x1234'))).status === 400);
  assert((await h(req('/v1/swaps/build', {}))).status === 400);
});
Deno.test(
  'unknown token authorities or insufficient reserve reject token acceptance',
  async () => {
    const h = createHandler(config, async url => {
      const path = String(url);
      if (path.includes('/rest/')) return Response.json(1);
      if (path.endsWith('/info'))
        return Response.json({
          data: {
            attributes: {
              symbol: 'UNKNOWN',
              mint_authority: 'yes',
              freeze_authority: 'unknown',
              gt_verified: false,
            },
          },
        });
      if (path.endsWith('/pools'))
        return Response.json({
          data: [{ attributes: { reserve_in_usd: '10' } }],
        });
      return Response.json({
        data: {
          attributes: {
            token_prices: { '11111111111111111111111111111111': '1' },
          },
        },
      });
    });
    const response = await h(
      req('/v1/tokens/11111111111111111111111111111111'),
    );
    assert(response.status === 200);
    const data = await response.json();
    assert(!data.eligible && data.reasons.length === 3 && !data.verified);
  },
);
