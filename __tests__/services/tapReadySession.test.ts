import {ethers} from 'ethers';
import {
  MAX_TAP_READY_TTL_MS,
  TapReadySessionManager,
} from '../../src/services/tapReadySession';

describe('TapReadySessionManager', () => {
  let manager: TapReadySessionManager;
  let wallet: ethers.Wallet;

  beforeEach(() => {
    manager = new TapReadySessionManager();
    wallet = ethers.Wallet.createRandom() as unknown as ethers.Wallet;
  });

  afterEach(() => {
    manager.disarm();
  });

  test('arms a single-use session and consumes once within cap, then auto-disarms', () => {
    const status = manager.arm({
      wallet,
      tokenSymbol: 'ausd',
      maxAmountWei: 20_000_000n,
      ttlMs: 30_000,
    });

    expect(status.armed).toBe(true);
    expect(status.tokenSymbol).toBe('AUSD');
    expect(status.walletAddress).toBe(wallet.address.toLowerCase());
    expect(status.maxAmountWei).toBe(20_000_000n);

    // Valid consumption succeeds
    const consumed = manager.consume(wallet.address.toUpperCase(), 'AUSD', 15_000_000n);
    expect(consumed).toBe(wallet);

    // Immediately disarmed after single use
    expect(manager.getStatus().armed).toBe(false);
    expect(manager.consume(wallet.address, 'AUSD', 1_000_000n)).toBeNull();
  });

  test('rejects consumption when amount exceeds cap, token mismatches, or address mismatches', () => {
    manager.arm({
      wallet,
      tokenSymbol: 'MON',
      maxAmountWei: 5_000_000_000_000_000_000n,
    });

    // Over cap
    expect(
      manager.consume(wallet.address, 'MON', 5_000_000_000_000_000_001n),
    ).toBeNull();
    // Zero amount
    expect(manager.consume(wallet.address, 'MON', 0n)).toBeNull();
    // Wrong token
    expect(manager.consume(wallet.address, 'AUSD', 1n)).toBeNull();
    // Wrong wallet address
    expect(
      manager.consume('0x1111111111111111111111111111111111111111', 'MON', 1n),
    ).toBeNull();

    // Still armed after rejected attempts until valid consume or disarm
    expect(manager.getStatus().armed).toBe(true);
  });

  test('clamps TTL to MAX_TAP_READY_TTL_MS and rejects expired sessions', () => {
    const status = manager.arm({
      wallet,
      tokenSymbol: 'AUSD',
      maxAmountWei: 10_000_000n,
      ttlMs: 999_999_999,
    });

    expect(status.remainingMs).toBeLessThanOrEqual(MAX_TAP_READY_TTL_MS);
    const pastExpiry = (status.expiresAt ?? Date.now()) + 1;
    expect(manager.consume(wallet.address, 'AUSD', 1n, pastExpiry)).toBeNull();
    expect(manager.getStatus(pastExpiry).armed).toBe(false);
  });

  test('validates arming inputs and supports explicit disarm', () => {
    expect(() =>
      manager.arm({wallet, tokenSymbol: '   ', maxAmountWei: 1n}),
    ).toThrow();
    expect(() =>
      manager.arm({wallet, tokenSymbol: 'MON', maxAmountWei: 0n}),
    ).toThrow();

    manager.arm({wallet, tokenSymbol: 'MON', maxAmountWei: 100n});
    manager.disarm();
    expect(manager.getStatus().armed).toBe(false);
  });
});
