import { createHandler } from './handler.ts';
const plan = Deno.env.get('COINGECKO_API_PLAN') || 'pro';
const cluster = Deno.env.get('SOLANA_CLUSTER') || 'devnet';
if (
  !['pro', 'demo'].includes(plan) ||
  !['devnet', 'mainnet-beta'].includes(cluster)
)
  throw new Error('Invalid gateway configuration');
Deno.serve(
  createHandler({
    url: Deno.env.get('SUPABASE_URL') || '',
    serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '',
    coingeckoKey: Deno.env.get('COINGECKO_API_KEY') || '',
    plan: plan as 'pro' | 'demo',
    jupiterKey: Deno.env.get('JUPITER_API_KEY') || '',
    cluster: cluster as 'devnet' | 'mainnet-beta',
    minReserve: 100000,
    origins: (Deno.env.get('ALLOWED_ORIGINS') || '').split(',').filter(Boolean),
  }),
);
