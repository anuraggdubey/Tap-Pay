import bs58 from 'npm:bs58@6.0.0';
import {
  buildUsernameAuthMessage,
  normalizeUsername,
  type UsernameProof,
} from './message.ts';
import { trustedClientIp } from '../_shared/client_ip.ts';
export interface Config {
  url: string;
  key: string;
  origins: string[];
}
const reserved = new Set([
  'admin',
  'support',
  'tappay',
  'solana',
  'coingecko',
  'official',
  'help',
  'security',
]);
const reply = (
  status: number,
  body: unknown,
  headers: Record<string, string>,
) => new Response(JSON.stringify(body), { status, headers });
export function createHandler(config: Config, fetcher: typeof fetch = fetch) {
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('origin');
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      Vary: 'Origin',
    };
    if (origin && config.origins.includes(origin))
      Object.assign(headers, {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers':
          'authorization, apikey, content-type, x-client-info',
      });
    if (origin && !config.origins.includes(origin))
      return reply(403, { error: 'Origin not allowed' }, headers);
    if (request.method === 'OPTIONS')
      return new Response(null, { status: 204, headers });
    if (request.method !== 'POST')
      return reply(405, { error: 'Use POST' }, headers);
    if (!config.url || !config.key)
      return reply(
        503,
        { error: 'Identity service is not configured' },
        headers,
      );
    try {
      const text = await request.text();
      if (
        text.length > 8192 ||
        !request.headers.get('content-type')?.includes('application/json')
      )
        return reply(400, { error: 'Invalid request' }, headers);
      const body = JSON.parse(text);
      const api = async (path: string, value?: unknown, method = 'POST') =>
        fetcher(`${config.url}/rest/v1/${path}`, {
          method,
          headers: {
            apikey: config.key,
            Authorization: `Bearer ${config.key}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          },
          body: method === 'GET' ? undefined : JSON.stringify(value),
          signal: AbortSignal.timeout(10000),
        });
      const ip = trustedClientIp(request);
      if (!ip)
        return reply(
          503,
          { error: 'Trusted client address unavailable' },
          headers,
        );
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(`${config.key}:identity:${ip}`),
      );
      const bucket = Array.from(new Uint8Array(digest), n =>
        n.toString(16).padStart(2, '0'),
      ).join('');
      const rate = await api('rpc/consume_identity_rate_limit', {
        p_bucket: bucket,
      });
      if (!rate.ok)
        return reply(503, { error: 'Rate limiter unavailable' }, headers);
      if (Number(await rate.json()) > 30)
        return reply(
          429,
          { error: 'Too many attempts. Try again later.' },
          headers,
        );
      if (body.action === 'challenge') {
        const { username, walletAddress, cluster, requestedAction } = body;
        if (
          typeof username !== 'string' ||
          !/^[a-z0-9]{3,20}$/.test(username) ||
          reserved.has(normalizeUsername(username)) ||
          typeof walletAddress !== 'string' ||
          walletAddress.length > 44 ||
          bs58.decode(walletAddress).length !== 32 ||
          !['devnet', 'mainnet-beta'].includes(cluster) ||
          !['register', 'release'].includes(requestedAction)
        )
          return reply(
            400,
            { error: 'Invalid username, wallet or cluster' },
            headers,
          );
        const response = await api('username_challenges', {
          username,
          wallet_address: walletAddress,
          cluster,
          action: requestedAction,
        });
        if (!response.ok)
          return reply(
            503,
            { error: 'Could not issue ownership challenge' },
            headers,
          );
        const [row] = await response.json();
        const proof: UsernameProof = {
          action: row.action,
          username: row.username,
          walletAddress: row.wallet_address,
          cluster: row.cluster,
          nonce: row.nonce,
          expiresAt: row.expires_at,
        };
        return reply(
          200,
          { proof, message: buildUsernameAuthMessage(proof) },
          headers,
        );
      }
      if (
        body.action !== 'prove' ||
        typeof body.nonce !== 'string' ||
        !/^[0-9a-f-]{36}$/.test(body.nonce) ||
        typeof body.signature !== 'string' ||
        body.signature.length !== 88
      )
        return reply(400, { error: 'Invalid proof' }, headers);
      const response = await api(
        `username_challenges?nonce=eq.${body.nonce}&select=*`,
        undefined,
        'GET',
      );
      if (!response.ok)
        return reply(503, { error: 'Challenge lookup unavailable' }, headers);
      const [row] = await response.json();
      if (!row || row.consumed_at || Date.parse(row.expires_at) <= Date.now())
        return reply(
          409,
          { error: 'Challenge expired or already used' },
          headers,
        );
      const proof: UsernameProof = {
        action: row.action,
        username: row.username,
        walletAddress: row.wallet_address,
        cluster: row.cluster,
        nonce: row.nonce,
        expiresAt: row.expires_at,
      };
      const signature = Uint8Array.from(atob(body.signature), c =>
        c.charCodeAt(0),
      );
      const key = await crypto.subtle.importKey(
        'raw',
        new Uint8Array(bs58.decode(proof.walletAddress)).buffer,
        { name: 'Ed25519' },
        false,
        ['verify'],
      );
      if (
        signature.length !== 64 ||
        !(await crypto.subtle.verify(
          'Ed25519',
          key,
          signature,
          new TextEncoder().encode(buildUsernameAuthMessage(proof)),
        ))
      )
        return reply(401, { error: 'Wallet signature is invalid' }, headers);
      const applied = await api('rpc/apply_username_proof', {
        p_nonce: proof.nonce,
      });
      if (!applied.ok) {
        const failure = await applied.json();
        return reply(
          409,
          {
            error:
              failure.message === 'username_cooldown'
                ? 'This handle is reserved for its previous owner for 60 days.'
                : 'Handle unavailable, wallet already registered, or proof already used.',
          },
          headers,
        );
      }
      return reply(
        200,
        {
          ok: true,
          username: proof.username,
          walletAddress: proof.walletAddress,
        },
        headers,
      );
    } catch {
      return reply(
        400,
        { error: 'Invalid or unavailable identity request' },
        headers,
      );
    }
  };
}
