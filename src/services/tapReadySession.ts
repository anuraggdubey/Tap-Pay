/**
 * Pre-Armed "Tap-Ready" Biometric Session
 *
 * Allows a user to authenticate once via biometrics *before* bringing phones together
 * (similar to Apple Pay / Google Wallet Express Tap), cutting ~500–1,200ms from the
 * physical NFC tap moment while preserving strict non-custodial safety invariants:
 *
 * - Signer reference stays strictly in volatile RAM (never written to disk or logged).
 * - Hard maximum TTL of 60 seconds with automatic timer teardown.
 * - Strict spend cap (`maxAmountWei`) + exact wallet address & token symbol binding.
 * - Single-use by default: immediately disarms upon consumption.
 * - Immediately disarms on cancel, screen exit, app background, or wallet reset.
 */

import {ethers} from 'ethers';

export const DEFAULT_TAP_READY_TTL_MS = 45_000;
export const MAX_TAP_READY_TTL_MS = 60_000;

export interface ArmTapReadyParams {
  wallet: ethers.Wallet;
  tokenSymbol: string;
  maxAmountWei: bigint;
  ttlMs?: number;
  singleUse?: boolean;
}

export interface TapReadyStatus {
  armed: boolean;
  walletAddress: string | null;
  tokenSymbol: string | null;
  maxAmountWei: bigint | null;
  expiresAt: number | null;
  remainingMs: number;
}

interface ArmedSession {
  wallet: ethers.Wallet;
  walletAddress: string;
  tokenSymbol: string;
  maxAmountWei: bigint;
  expiresAt: number;
  singleUse: boolean;
}

export class TapReadySessionManager {
  private session: ArmedSession | null = null;
  private disarmTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Arm an in-memory tap session after explicit biometric verification.
   * Any previously armed session is replaced and its timer cleared.
   */
  arm(params: ArmTapReadyParams): TapReadyStatus {
    if (!params.wallet?.address) {
      throw new Error('wallet with a valid address is required to arm a Tap-Ready session');
    }
    const normalizedToken = params.tokenSymbol.trim().toUpperCase();
    if (!normalizedToken) {
      throw new Error('tokenSymbol is required to arm a Tap-Ready session');
    }
    if (params.maxAmountWei <= 0n) {
      throw new Error('maxAmountWei must be greater than zero');
    }
    const rawTtl =
      typeof params.ttlMs === 'number' && Number.isFinite(params.ttlMs)
        ? params.ttlMs
        : DEFAULT_TAP_READY_TTL_MS;
    const clampedTtl = Math.min(Math.max(1_000, rawTtl), MAX_TAP_READY_TTL_MS);

    this.disarm();

    const now = Date.now();
    const expiresAt = now + clampedTtl;
    this.session = {
      wallet: params.wallet,
      walletAddress: params.wallet.address.trim().toLowerCase(),
      tokenSymbol: normalizedToken,
      maxAmountWei: params.maxAmountWei,
      expiresAt,
      singleUse: params.singleUse ?? true,
    };

    const timer = setTimeout(() => {
      this.disarm();
    }, clampedTtl);
    if (typeof timer === 'object' && timer !== null && 'unref' in timer) {
      (timer as {unref?: () => void}).unref?.();
    }
    this.disarmTimer = timer;

    return this.getStatus(now);
  }

  /**
   * Inspect non-sensitive session state (never exposes signer or key material).
   */
  getStatus(now = Date.now()): TapReadyStatus {
    if (!this.session || now >= this.session.expiresAt) {
      if (this.session) {
        this.disarm();
      }
      return {
        armed: false,
        walletAddress: null,
        tokenSymbol: null,
        maxAmountWei: null,
        expiresAt: null,
        remainingMs: 0,
      };
    }

    return {
      armed: true,
      walletAddress: this.session.walletAddress,
      tokenSymbol: this.session.tokenSymbol,
      maxAmountWei: this.session.maxAmountWei,
      expiresAt: this.session.expiresAt,
      remainingMs: Math.max(0, this.session.expiresAt - now),
    };
  }

  /**
   * Consume the armed signer if and only if the requested address, token, amount
   * (`<= maxAmountWei`), and expiration all match strictly.
   *
   * Single-use sessions immediately disarm upon returning the signer.
   * Returns `null` if disarmed, expired, or if any constraint fails (falling back
   * cleanly to interactive biometric authentication).
   */
  consume(
    walletAddress: string,
    tokenSymbol: string,
    amountWei: bigint,
    now = Date.now(),
  ): ethers.Wallet | null {
    if (!this.session) {
      return null;
    }
    if (now >= this.session.expiresAt) {
      this.disarm();
      return null;
    }
    if (amountWei <= 0n || amountWei > this.session.maxAmountWei) {
      return null;
    }
    if (walletAddress.trim().toLowerCase() !== this.session.walletAddress) {
      return null;
    }
    if (tokenSymbol.trim().toUpperCase() !== this.session.tokenSymbol) {
      return null;
    }

    const wallet = this.session.wallet;
    if (this.session.singleUse) {
      this.disarm();
    }
    return wallet;
  }

  /**
   * Immediately clear the armed signer from memory and cancel its expiry timer.
   */
  disarm(): void {
    if (this.disarmTimer !== null) {
      clearTimeout(this.disarmTimer);
      this.disarmTimer = null;
    }
    this.session = null;
  }
}

export const tapReadySession = new TapReadySessionManager();
