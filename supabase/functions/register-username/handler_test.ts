import { createHandler } from './handler.ts';
import { buildUsernameAuthMessage } from './message.ts';
import bs58 from 'npm:bs58@6.0.0';
function assert(value: unknown, message = 'assertion failed'): asserts value {
  if (!value) throw new Error(message);
}
const config = {
  url: 'https://db.test',
  key: 'service-only',
  origins: ['https://tappay.app'],
};
function request(body: unknown, origin?: string) {
  return new Request('https://edge.test', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'cf-connecting-ip': '192.0.2.1',
      ...(origin ? { origin } : {}),
    },
    body: JSON.stringify(body),
  });
}
Deno.test(
  'identity rejects hostile origins, reserved handles and malformed keys',
  async () => {
    let calls = 0;
    const h = createHandler(config, async () => {
      calls++;
      return Response.json(1);
    });
    assert((await h(request({}, 'https://evil.test'))).status === 403);
    assert(calls === 0);
    assert(
      (
        await h(
          request({
            action: 'challenge',
            requestedAction: 'register',
            username: 'admin',
            cluster: 'devnet',
            walletAddress: '11111111111111111111111111111111',
          }),
        )
      ).status === 400,
    );
    assert(
      (
        await h(
          request({
            action: 'challenge',
            requestedAction: 'register',
            username: 'alice',
            cluster: 'devnet',
            walletAddress: '0x1234',
          }),
        )
      ).status === 400,
    );
  },
);
Deno.test(
  'identity verifies exact signed challenge and applies only once',
  async () => {
    const pair = (await crypto.subtle.generateKey('Ed25519', true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    const publicKey = bs58.encode(
      new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)),
    );
    const row = {
      nonce: '10000000-0000-4000-8000-000000000001',
      action: 'register',
      username: 'alice',
      wallet_address: publicKey,
      cluster: 'devnet' as const,
      expires_at: new Date(Date.now() + 60000).toISOString(),
      consumed_at: null as string | null,
    };
    let applied = 0;
    const h = createHandler(config, async (url, options) => {
      const path = String(url);
      if (path.includes('consume_identity_rate_limit')) return Response.json(1);
      if (path.includes('apply_username_proof')) {
        applied++;
        row.consumed_at = new Date().toISOString();
        return Response.json(null);
      }
      if (options?.method === 'GET') return Response.json([row]);
      return Response.json([row]);
    });
    const c = await h(
      request({
        action: 'challenge',
        requestedAction: 'register',
        username: 'alice',
        cluster: 'devnet',
        walletAddress: publicKey,
      }),
    );
    assert(c.status === 200);
    const challenge = await c.json();
    assert(challenge.message === buildUsernameAuthMessage(challenge.proof));
    const signed = new Uint8Array(
      await crypto.subtle.sign(
        'Ed25519',
        pair.privateKey,
        new TextEncoder().encode(challenge.message),
      ),
    );
    const sig = btoa(String.fromCharCode(...signed));
    assert(
      (
        await h(
          request({
            action: 'prove',
            nonce: row.nonce,
            signature: btoa(String.fromCharCode(...new Uint8Array(64))),
          }),
        )
      ).status === 401,
    );
    assert(Number(applied) === 0);
    assert(
      (await h(request({ action: 'prove', nonce: row.nonce, signature: sig })))
        .status === 200,
    );
    assert(Number(applied) === 1);
    assert(
      (await h(request({ action: 'prove', nonce: row.nonce, signature: sig })))
        .status === 409,
    );
    assert(Number(applied) === 1);
  },
);
Deno.test(
  'identity returns 409 when the username proof cannot be applied',
  async () => {
    const pair = (await crypto.subtle.generateKey('Ed25519', true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    const publicKey = bs58.encode(
      new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)),
    );
    const row = {
      nonce: '10000000-0000-4000-8000-000000000002',
      action: 'register',
      username: 'alice',
      wallet_address: publicKey,
      cluster: 'devnet' as const,
      expires_at: new Date(Date.now() + 60000).toISOString(),
      consumed_at: null as string | null,
    };
    const prove = async (message: string) => {
      const signed = new Uint8Array(
        await crypto.subtle.sign(
          'Ed25519',
          pair.privateKey,
          new TextEncoder().encode(message),
        ),
      );
      return btoa(String.fromCharCode(...signed));
    };
    const handlerFor = (applyStatus: number, applyBody: unknown) =>
      createHandler(config, async (url, options) => {
        const path = String(url);
        if (path.includes('consume_identity_rate_limit')) return Response.json(1);
        if (path.includes('apply_username_proof'))
          return Response.json(applyBody, { status: applyStatus });
        if (options?.method === 'GET') return Response.json([row]);
        return Response.json([row]);
      });
    const challenge = async (handler: ReturnType<typeof createHandler>) => {
      const issued = await handler(
        request({
          action: 'challenge',
          requestedAction: 'register',
          username: 'alice',
          cluster: 'devnet',
          walletAddress: publicKey,
        }),
      );
      assert(issued.status === 200);
      return issued.json();
    };
    const cooldown = handlerFor(409, { message: 'username_cooldown' });
    const cooldownChallenge = await challenge(cooldown);
    const cooldownResponse = await cooldown(
      request({
        action: 'prove',
        nonce: row.nonce,
        signature: await prove(cooldownChallenge.message),
      }),
    );
    assert(cooldownResponse.status === 409);
    assert(
      (await cooldownResponse.json()).error ===
        'This handle is reserved for its previous owner for 60 days.',
    );
    const taken = handlerFor(409, { message: 'duplicate key value' });
    const takenChallenge = await challenge(taken);
    const takenResponse = await taken(
      request({
        action: 'prove',
        nonce: row.nonce,
        signature: await prove(takenChallenge.message),
      }),
    );
    assert(takenResponse.status === 409);
    assert(
      (await takenResponse.json()).error ===
        'Handle unavailable, wallet already registered, or proof already used.',
    );
  },
);
Deno.test(
  'identity fails closed when rate limiter is unavailable or exhausted',
  async () => {
    const exhausted = createHandler(config, async () => Response.json(31));
    assert((await exhausted(request({}))).status === 429);
    const unavailable = createHandler(
      config,
      async () => new Response(null, { status: 503 }),
    );
    assert((await unavailable(request({}))).status === 503);
  },
);
