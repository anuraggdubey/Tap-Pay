/**
 * Local Pending-Nonce Manager
 *
 * Serializes EVM nonce allocation + broadcast per wallet address so rapid
 * back-to-back payments never collide on the same pending nonce when RPC nodes
 * lag behind mempool propagation.
 */

const NONCE_RESYNC_PATTERNS = [
  /nonce too low/i,
  /nonce has already been used/i,
  /already known/i,
  /replacement transaction underpriced/i,
  /nonce too high/i,
];

function isNonceError(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null && 'message' in error
      ? String((error as {message?: unknown}).message ?? '')
      : String(error ?? '');
  return NONCE_RESYNC_PATTERNS.some(pattern => pattern.test(msg));
}

const DEFAULT_WATERMARK_TTL_MS = 30_000;

interface NonceWatermark {
  nextNonce: number;
  /** Timestamp when the local watermark first advanced ahead of chainPending. */
  firstPendingAt: number;
}

export class NonceManager {
  private readonly nextByAddress = new Map<string, NonceWatermark>();
  private readonly queues = new Map<string, Promise<void>>();
  private readonly watermarkTtlMs: number;

  constructor(watermarkTtlMs = DEFAULT_WATERMARK_TTL_MS) {
    this.watermarkTtlMs = watermarkTtlMs;
  }

  private normalize(address: string): string {
    return address.trim().toLowerCase();
  }

  /**
   * Run `fn` exclusively for `address` so concurrent sends from the same wallet
   * allocate and broadcast nonces strictly in order.
   */
  private async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>(resolve => {
      release = resolve;
    });
    const tail = prev.then(() => next);
    this.queues.set(key, tail);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.queues.get(key) === tail) {
        this.queues.delete(key);
      }
    }
  }

  /**
   * Atomically allocate the next safe pending nonce for `address` and invoke
   * `broadcast(nonce)`. Advances the local pending watermark only after
   * `broadcast` resolves; expires stale watermarks after `watermarkTtlMs` so a
   * dropped transaction never blocks subsequent taps, and clears local state on
   * nonce-related RPC errors to resync from the chain.
   */
  async withManagedNonce<T>(
    address: string,
    fetchChainPendingNonce: () => Promise<number>,
    broadcast: (nonce: number) => Promise<T>,
  ): Promise<T> {
    const key = this.normalize(address);
    return this.withLock(key, async () => {
      const chainPending = await fetchChainPendingNonce();
      if (!Number.isSafeInteger(chainPending) || chainPending < 0) {
        throw new Error(`Invalid pending nonce returned by RPC: ${String(chainPending)}`);
      }
      const now = Date.now();
      const entry = this.nextByAddress.get(key);
      const localNext =
        entry !== undefined && now - entry.firstPendingAt <= this.watermarkTtlMs
          ? entry.nextNonce
          : undefined;
      if (entry !== undefined && localNext === undefined) {
        this.nextByAddress.delete(key);
      }
      const usingLocalAhead = localNext !== undefined && localNext > chainPending;
      const assigned = usingLocalAhead ? localNext : chainPending;

      try {
        const result = await broadcast(assigned);
        const firstPendingAt =
          usingLocalAhead && entry !== undefined ? entry.firstPendingAt : Date.now();
        this.nextByAddress.set(key, {nextNonce: assigned + 1, firstPendingAt});
        return result;
      } catch (error) {
        if (isNonceError(error)) {
          this.nextByAddress.delete(key);
        }
        throw error;
      }
    });
  }

  /** Inspect the locally tracked next pending nonce (for diagnostics/tests). */
  peekNextNonce(address: string): number | undefined {
    const entry = this.nextByAddress.get(this.normalize(address));
    if (!entry) {
      return undefined;
    }
    if (Date.now() - entry.firstPendingAt > this.watermarkTtlMs) {
      this.nextByAddress.delete(this.normalize(address));
      return undefined;
    }
    return entry.nextNonce;
  }

  /** Reset tracked nonces for one address or all addresses (e.g. on wallet reset). */
  reset(address?: string): void {
    if (address === undefined) {
      this.nextByAddress.clear();
      return;
    }
    this.nextByAddress.delete(this.normalize(address));
  }
}

export const nonceManager = new NonceManager();
