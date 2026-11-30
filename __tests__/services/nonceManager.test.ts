import {NonceManager} from '../../src/services/nonceManager';

const WALLET_A = '0x1111111111111111111111111111111111111111';
const WALLET_B = '0x2222222222222222222222222222222222222222';

describe('NonceManager', () => {
  it('assigns strictly monotonic nonces across concurrent sends when RPC lags', async () => {
    const manager = new NonceManager();
    const assigned: number[] = [];

    // Simulate an RPC that keeps returning stale pending nonce 5 while 3 sends fire concurrently.
    const send = (label: string) =>
      manager.withManagedNonce(
        WALLET_A,
        async () => 5,
        async nonce => {
          assigned.push(nonce);
          await new Promise<void>(resolve => setTimeout(resolve, 10));
          return `${label}:${nonce}`;
        },
      );

    const results = await Promise.all([send('tx1'), send('tx2'), send('tx3')]);

    expect(assigned).toEqual([5, 6, 7]);
    expect(results).toEqual(['tx1:5', 'tx2:6', 'tx3:7']);
    expect(manager.peekNextNonce(WALLET_A)).toBe(8);
  });

  it('uses chain pending nonce when chain is ahead of local watermark', async () => {
    const manager = new NonceManager();

    await manager.withManagedNonce(WALLET_A, async () => 2, async n => n);
    expect(manager.peekNextNonce(WALLET_A)).toBe(3);

    // Another device sent txs 3..9, so RPC reports pending = 10.
    const next = await manager.withManagedNonce(WALLET_A, async () => 10, async n => n);
    expect(next).toBe(10);
    expect(manager.peekNextNonce(WALLET_A)).toBe(11);
  });

  it('does not advance watermark on broadcast failure and resyncs on nonce errors', async () => {
    const manager = new NonceManager();

    await manager.withManagedNonce(WALLET_A, async () => 4, async n => n);
    expect(manager.peekNextNonce(WALLET_A)).toBe(5);

    // Transient network error: watermark stays at 5.
    await expect(
      manager.withManagedNonce(
        WALLET_A,
        async () => 4,
        async () => {
          throw new Error('request timed out');
        },
      ),
    ).rejects.toThrow('request timed out');
    expect(manager.peekNextNonce(WALLET_A)).toBe(5);

    // Nonce-related RPC error: clears local state so next attempt trusts chain.
    await expect(
      manager.withManagedNonce(
        WALLET_A,
        async () => 4,
        async () => {
          throw new Error('nonce too low');
        },
      ),
    ).rejects.toThrow('nonce too low');
    expect(manager.peekNextNonce(WALLET_A)).toBeUndefined();

    const resynced = await manager.withManagedNonce(WALLET_A, async () => 4, async n => n);
    expect(resynced).toBe(4);
  });

  it('allows independent wallets to broadcast concurrently without blocking each other', async () => {
    const manager = new NonceManager();
    const order: string[] = [];

    let releaseA!: () => void;
    const gateA = new Promise<void>(resolve => {
      releaseA = resolve;
    });

    const txA = manager.withManagedNonce(
      WALLET_A,
      async () => 1,
      async nonce => {
        order.push(`A-start:${nonce}`);
        await gateA;
        order.push(`A-end:${nonce}`);
      },
    );

    const txB = manager.withManagedNonce(
      WALLET_B,
      async () => 9,
      async nonce => {
        order.push(`B:${nonce}`);
      },
    );

    await txB;
    releaseA();
    await txA;

    expect(order).toEqual(['A-start:1', 'B:9', 'A-end:1']);
  });

  it('supports resetting one address or all addresses', async () => {
    const manager = new NonceManager();
    await manager.withManagedNonce(WALLET_A, async () => 1, async n => n);
    await manager.withManagedNonce(WALLET_B, async () => 2, async n => n);

    manager.reset(WALLET_A.toUpperCase());
    expect(manager.peekNextNonce(WALLET_A)).toBeUndefined();
    expect(manager.peekNextNonce(WALLET_B)).toBe(3);

    manager.reset();
    expect(manager.peekNextNonce(WALLET_B)).toBeUndefined();
  });
});
