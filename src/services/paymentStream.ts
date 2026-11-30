/**
 * Opt-in WebSocket Payment Stream Client
 *
 * Subscribes to a TapPay push gateway (e.g. the Rust `axum` + `alloy` indexer)
 * for low-latency PaymentLogged notifications. Push messages are treated strictly
 * as untrusted wake-up hints: ReceiveTapScreen / tapPayment still verifies every
 * payment on-chain with multi-endpoint corroboration (#123), and falls back to
 * standard eth_getLogs polling whenever the stream is unconfigured or offline.
 */

import {ethers} from 'ethers';
import {MONAD_CONFIG} from '../config/monad';

const TX_HASH_REGEX = /^0x[0-9a-fA-F]{64}$/;
const INITIAL_RECONNECT_MS = 1000;
const MAX_RECONNECT_MS = 15000;

export interface PaymentStreamHint {
  chainId: number;
  from: string;
  to: string;
  token?: string;
  tokenSymbol?: string;
  amountWei: bigint;
  sessionIdHash?: string;
  txHash: string;
  blockNumber: number;
  /** `true` for indexed on-chain `payment_logged`; `false` for stage-1 `tx_pending_verified`. */
  finalized: boolean;
}

export interface OptimisticPaymentNotification {
  chainId?: number;
  txHash: string;
  from: string;
  to: string;
  token?: string;
  tokenSymbol?: string;
  amountWei: bigint | string;
  sessionIdHash?: string;
  /** Optional explicit wss:// gateway URL override (defaults to configured global URL). */
  url?: string | null;
}

export interface PaymentStreamSubscriptionParams {
  address: string;
  sessionIdHash?: string;
  expectedAmountWei?: bigint;
  expectedTokenSymbol?: string;
  /** Optional explicit gateway URL override (defaults to configured global URL). */
  url?: string | null;
}

export interface WebSocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: {data?: unknown}) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

let configuredStreamUrl: string | null = null;

/** Validate that a payment stream gateway URL uses encrypted wss:// with no embedded credentials. */
export function validatePaymentStreamUrl(
  raw: string,
): {ok: true; url: string} | {ok: false; error: string} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {ok: false, error: 'Payment stream URL cannot be empty.'};
  }
  if (!/^wss:\/\//i.test(trimmed)) {
    return {ok: false, error: 'Payment stream URL must use wss://.'};
  }
  const withoutScheme = trimmed.slice('wss://'.length);
  const slashIdx = withoutScheme.indexOf('/');
  const authority = slashIdx === -1 ? withoutScheme : withoutScheme.slice(0, slashIdx);
  if (!authority || authority.includes('@') || /\s/.test(trimmed)) {
    return {ok: false, error: 'Payment stream URL must be a valid wss:// endpoint without credentials.'};
  }
  return {ok: true, url: trimmed};
}

/** Configure or disable (null) the global WebSocket payment stream gateway URL. */
export function setPaymentStreamUrl(
  url: string | null,
): {ok: true} | {ok: false; error: string} {
  if (url === null || !url.trim()) {
    configuredStreamUrl = null;
    return {ok: true};
  }
  const check = validatePaymentStreamUrl(url);
  if (!check.ok) {
    return check;
  }
  configuredStreamUrl = check.url;
  return {ok: true};
}

/** Currently configured wss:// payment stream gateway URL, or null when disabled. */
export function getPaymentStreamUrl(): string | null {
  return configuredStreamUrl;
}

/**
 * Parse and validate an incoming WebSocket message against the active receiver
 * subscription. Returns null for heartbeats, malformed frames, wrong chain/recipient,
 * or mismatched session/amount/token filters.
 */
export function parsePaymentStreamHint(
  rawData: unknown,
  params: PaymentStreamSubscriptionParams,
): PaymentStreamHint | null {
  if (typeof rawData !== 'string' || !rawData.trim()) {
    return null;
  }
  let parsed: Record<string, unknown>;
  try {
    const obj = JSON.parse(rawData);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return null;
    }
    parsed = obj as Record<string, unknown>;
  } catch {
    return null;
  }

  const isFinalized = parsed.type === 'payment_logged';
  const isOptimistic = parsed.type === 'tx_pending_verified';
  if (!isFinalized && !isOptimistic) {
    return null;
  }
  if (isOptimistic && parsed.finalized !== false) {
    return null;
  }
  if (parsed.chainId !== MONAD_CONFIG.chainId) {
    return null;
  }
  if (
    typeof parsed.to !== 'string' ||
    !ethers.isAddress(parsed.to) ||
    parsed.to.toLowerCase() !== params.address.toLowerCase()
  ) {
    return null;
  }
  if (typeof parsed.from !== 'string' || !ethers.isAddress(parsed.from)) {
    return null;
  }
  if (typeof parsed.txHash !== 'string' || !TX_HASH_REGEX.test(parsed.txHash)) {
    return null;
  }
  if (
    typeof parsed.blockNumber !== 'number' ||
    !Number.isSafeInteger(parsed.blockNumber) ||
    (isFinalized ? parsed.blockNumber <= 0 : parsed.blockNumber < 0)
  ) {
    return null;
  }

  let amountWei: bigint;
  try {
    if (typeof parsed.amountWei !== 'string' || !/^\d+$/.test(parsed.amountWei)) {
      return null;
    }
    amountWei = BigInt(parsed.amountWei);
    if (amountWei <= 0n) {
      return null;
    }
  } catch {
    return null;
  }

  const sessionIdHash =
    typeof parsed.sessionIdHash === 'string' ? parsed.sessionIdHash : undefined;
  if (params.sessionIdHash) {
    if (!sessionIdHash || sessionIdHash.toLowerCase() !== params.sessionIdHash.toLowerCase()) {
      return null;
    }
  }

  const tokenSymbol =
    typeof parsed.tokenSymbol === 'string' && parsed.tokenSymbol.trim()
      ? parsed.tokenSymbol.trim().toUpperCase()
      : undefined;

  if (params.expectedAmountWei !== undefined && amountWei !== params.expectedAmountWei) {
    return null;
  }
  if (
    params.expectedTokenSymbol &&
    tokenSymbol &&
    tokenSymbol !== params.expectedTokenSymbol.toUpperCase()
  ) {
    return null;
  }

  const token =
    typeof parsed.token === 'string' && ethers.isAddress(parsed.token) ? parsed.token : undefined;

  return {
    chainId: parsed.chainId,
    from: ethers.getAddress(parsed.from),
    to: ethers.getAddress(parsed.to),
    token,
    tokenSymbol,
    amountWei,
    sessionIdHash,
    txHash: parsed.txHash,
    blockNumber: parsed.blockNumber,
    finalized: isFinalized,
  };
}

/**
 * Derive the HTTPS `/v1/tx/optimistic` endpoint from a validated `wss://` stream URL.
 */
export function deriveOptimisticPushUrl(wssUrl: string): string | null {
  const check = validatePaymentStreamUrl(wssUrl);
  if (!check.ok) {
    return null;
  }
  const withoutScheme = check.url.slice('wss://'.length);
  const slashIdx = withoutScheme.indexOf('/');
  const authority = slashIdx === -1 ? withoutScheme : withoutScheme.slice(0, slashIdx);
  if (!authority) {
    return null;
  }
  return `https://${authority}/v1/tx/optimistic`;
}

/**
 * Best-effort stage-1 notification to the Rust gateway after local transaction broadcast.
 * No-op when no `wss://` payment stream gateway is configured. Never throws.
 */
export async function notifyOptimisticPayment(
  params: OptimisticPaymentNotification,
): Promise<boolean> {
  const rawUrl = params.url !== undefined ? params.url : configuredStreamUrl;
  if (!rawUrl) {
    return false;
  }
  const endpoint = deriveOptimisticPushUrl(rawUrl);
  if (!endpoint || typeof fetch !== 'function') {
    return false;
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timeout = controller ? setTimeout(() => controller.abort(), 2_500) : null;
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        chainId: params.chainId ?? MONAD_CONFIG.chainId,
        txHash: params.txHash,
        from: params.from,
        to: params.to,
        token: params.token,
        tokenSymbol: params.tokenSymbol,
        amountWei:
          typeof params.amountWei === 'bigint'
            ? params.amountWei.toString()
            : params.amountWei,
        sessionIdHash: params.sessionIdHash,
      }),
      signal: controller?.signal,
    });
    return resp.ok;
  } catch {
    return false;
  } finally {
    if (timeout !== null) {
      clearTimeout(timeout);
    }
  }
}

export interface PaymentStreamHandle {
  /** Whether the underlying WebSocket currently has an open connection. */
  isConnected: () => boolean;
  /** Close the connection and cancel any pending reconnect timer. */
  close: () => void;
}

function defaultWebSocketFactory(url: string): WebSocketLike {
  const GlobalWS = (globalThis as {WebSocket?: new (u: string) => WebSocketLike}).WebSocket;
  if (!GlobalWS) {
    throw new Error('WebSocket is not available in this runtime');
  }
  return new GlobalWS(url);
}

/**
 * Subscribe to the configured wss:// payment stream gateway.
 * Returns null immediately when no gateway URL is configured or WebSocket is unavailable,
 * letting callers run pure eth_getLogs polling with zero overhead.
 */
export function subscribeToPaymentStream(
  params: PaymentStreamSubscriptionParams,
  callbacks: {
    onHint: (hint: PaymentStreamHint) => void;
    onOptimisticHint?: (hint: PaymentStreamHint) => void;
    onStatusChange?: (connected: boolean) => void;
  },
  signal?: AbortSignal,
  socketFactory: WebSocketFactory = defaultWebSocketFactory,
): PaymentStreamHandle | null {
  const rawUrl = params.url !== undefined ? params.url : configuredStreamUrl;
  if (!rawUrl || signal?.aborted) {
    return null;
  }
  const validated = validatePaymentStreamUrl(rawUrl);
  if (!validated.ok) {
    return null;
  }

  let closed = false;
  let connected = false;
  let reconnectDelay = INITIAL_RECONNECT_MS;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let activeSocket: WebSocketLike | null = null;

  const setConnected = (next: boolean) => {
    if (connected !== next) {
      connected = next;
      callbacks.onStatusChange?.(next);
    }
  };

  const cleanupSocket = () => {
    if (!activeSocket) {
      return;
    }
    const sock = activeSocket;
    activeSocket = null;
    sock.onopen = null;
    sock.onmessage = null;
    sock.onerror = null;
    sock.onclose = null;
    try {
      sock.close();
    } catch {
      // Ignore close errors during teardown.
    }
  };

  const close = () => {
    if (closed) {
      return;
    }
    closed = true;
    if (reconnectTimer !== undefined) {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    }
    cleanupSocket();
    setConnected(false);
    signal?.removeEventListener('abort', close);
  };

  const scheduleReconnect = () => {
    if (closed || signal?.aborted) {
      return;
    }
    if (reconnectTimer !== undefined) {
      return;
    }
    const delay = reconnectDelay;
    reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_MS);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      connect();
    }, delay);
  };

  const connect = () => {
    if (closed || signal?.aborted) {
      return;
    }
    cleanupSocket();
    let sock: WebSocketLike;
    try {
      sock = socketFactory(validated.url);
    } catch {
      scheduleReconnect();
      return;
    }
    activeSocket = sock;

    sock.onopen = () => {
      if (closed || activeSocket !== sock) {
        return;
      }
      reconnectDelay = INITIAL_RECONNECT_MS;
      setConnected(true);
      try {
        sock.send(
          JSON.stringify({
            type: 'subscribe',
            chainId: MONAD_CONFIG.chainId,
            address: params.address.toLowerCase(),
            ...(params.sessionIdHash ? {sessionIdHash: params.sessionIdHash} : {}),
          }),
        );
      } catch {
        // If send fails, onclose/onerror will trigger reconnect.
      }
    };

    sock.onmessage = event => {
      if (closed || activeSocket !== sock) {
        return;
      }
      let hint: PaymentStreamHint | null = null;
      try {
        hint = parsePaymentStreamHint(event?.data, params);
      } catch {
        return;
      }
      if (!hint) {
        return;
      }
      if (hint.finalized) {
        callbacks.onHint(hint);
      } else {
        callbacks.onOptimisticHint?.(hint);
      }
    };

    sock.onerror = () => {
      if (closed || activeSocket !== sock) {
        return;
      }
      setConnected(false);
    };

    sock.onclose = () => {
      if (closed || activeSocket !== sock) {
        return;
      }
      activeSocket = null;
      setConnected(false);
      scheduleReconnect();
    };
  };

  signal?.addEventListener('abort', close);
  connect();

  return {
    isConnected: () => connected,
    close,
  };
}
