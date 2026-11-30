/**
 * Tap Payment Orchestrator — End-to-end One-Way NFC contactless payment flow
 */

import {ethers} from 'ethers';
import {MONAD_CONFIG, SESSION_TIMEOUT_MS} from '../config/monad';
import {
  createHceReceiverLease,
  stopHceSession,
} from './hce';
import {
  readReceiverAddress,
  cancelNfcRead,
  stopContinuousHceScan,
} from './nfcReader';
import {
  corroborateLog,
  getActiveRpcUrl,
  getProvider,
  getWalletAddress,
  sendPayment,
  withRpcFailover,
} from './wallet';
import {sendTokenTransfer} from './tokens/tokenTransfer';
import {reverseResolveAddress} from './registry';
import {
  getPaymentStreamUrl,
  notifyOptimisticPayment,
  PaymentStreamHint,
  subscribeToPaymentStream,
} from './paymentStream';
import {warmErc20PermitPreflight, warmFeeData} from './preflightCache';
import {
  createSessionIdHash,
  hashSessionId,
} from '../utils/paymentSession';
import {SUPPORTED_TOKENS} from '../config/tokens';

// TapPayLedger logs native MON payments; MultiTokenLedger logs native + ERC-20 payments.
const TAPPAY_LEDGER_EVENT_ABI = [
  'event PaymentLogged(address indexed from, address indexed to, uint256 amount, bytes32 sessionId, uint256 timestamp)',
];
const MULTI_LEDGER_EVENT_ABI = [
  'event PaymentLogged(address indexed from, address indexed to, address indexed token, uint256 amount, bytes32 sessionIdHash)',
];

export type IncomingPaymentInfo = {
  detected: boolean;
  senderAddress?: string;
  /** Raw amount in the token's smallest unit (wei for MON). */
  amountWei?: bigint;
  /** Human-readable amount string (token-decimals aware). */
  amountDisplay?: string;
  tokenSymbol?: string;
  txHash?: string;
};

/** Resolve a PaymentLogged token address to its symbol and decimals. */
function describeToken(tokenAddress?: string): {symbol: string; decimals: number} {
  if (!tokenAddress || tokenAddress === ethers.ZeroAddress) {
    return {symbol: 'MON', decimals: 18};
  }
  const token = Object.values(SUPPORTED_TOKENS).find(
    t => t.contractAddress && t.contractAddress.toLowerCase() === tokenAddress.toLowerCase(),
  );
  return token ? {symbol: token.symbol, decimals: token.decimals} : {symbol: 'TOKEN', decimals: 18};
}

export type TapSenderPhase =
  | 'idle'
  | 'reading'
  | 'confirming'
  | 'broadcasting'
  | 'completed'
  | 'failed';

export type TapRecipient = {
  receiverAddress: string;
  receiverUsername?: string;
  sessionNonce?: string;
  requestedAmount?: string;
  requestedToken?: string;
  expiresAt?: number;
};

export type ExpectedPaymentRequest = {
  amountWei: bigint;
  tokenSymbol: string;
};

export type IncomingPaymentFilter =
  | string
  | ExpectedPaymentRequest
  | {
      sessionIdHash?: string;
      paymentRequest?: ExpectedPaymentRequest;
    };

export {
  createSessionId,
  createSessionIdHash,
  createTapSessionNonce,
  hashSessionId,
} from '../utils/paymentSession';

/**
 * Step 1 — read the receiver's address over NFC. Does NOT sign or broadcast anything.
 * The caller MUST show this recipient to the user and get explicit confirmation before
 * calling broadcastTapPayment(). A stray NFC tag or relay can answer the read, so the
 * user confirming the exact address they see is the protection against paying the wrong
 * party.
 */
export async function readTapRecipient(
  senderAddress: string,
  onHint?: (hint: string) => void,
  options?: {skipUsernameLookup?: boolean},
): Promise<{recipient?: TapRecipient; error?: string}> {
  const readResult = await readReceiverAddress({onHint});

  if (readResult.status !== 'SUCCESS' || !readResult.receiverAddress) {
    await stopContinuousHceScan();
    return {error: readResult.errorMessage || 'Failed to read receiver address.'};
  }

  // Normalise + checksum; reject anything that is not a valid EVM address.
  let receiverAddress: string;
  try {
    receiverAddress = ethers.getAddress(readResult.receiverAddress);
  } catch {
    await stopContinuousHceScan();
    return {error: 'The other device sent an invalid address. Please try again.'};
  }

  await stopContinuousHceScan(); // Stop reading once we have a candidate address.

  if (receiverAddress.toLowerCase() === senderAddress.toLowerCase()) {
    return {error: 'Cannot send payment to your own address.'};
  }

  if (readResult.expiresAt !== undefined && Date.now() >= readResult.expiresAt) {
    return {error: 'The receiver session has expired. Ask them to reopen Receive and tap again.'};
  }

  let receiverUsername: string | undefined;
  if (!options?.skipUsernameLookup) {
    try {
      receiverUsername = (await reverseResolveAddress(receiverAddress)) || undefined;
    } catch {
      // Username is optional; the address is what the user confirms.
    }
  }

  return {
    recipient: {
      receiverAddress,
      receiverUsername,
      sessionNonce: readResult.sessionNonce,
      requestedAmount: readResult.requestedAmount,
      requestedToken: readResult.requestedToken,
      expiresAt: readResult.expiresAt,
    },
  };
}

/**
 * Best-effort pre-tap warmup: populates gas fee snapshot and (for ERC-20 tokens)
 * immutable EIP-2612 metadata + permit nonce before phones physically touch.
 */
export async function warmTapPreflight(tokenSymbol?: string): Promise<void> {
  const provider = getProvider();
  const tasks: Array<Promise<unknown>> = [warmFeeData(provider)];
  const tokensToWarm = tokenSymbol
    ? [SUPPORTED_TOKENS[tokenSymbol.toUpperCase()]].filter(Boolean)
    : Object.values(SUPPORTED_TOKENS).filter(t => !t.isNative && Boolean(t.contractAddress));

  const erc20Tokens = tokensToWarm.filter(
    t => t && !t.isNative && Boolean(t.contractAddress),
  );
  if (erc20Tokens.length > 0 && typeof getWalletAddress === 'function') {
    const owner = await getWalletAddress().catch(() => null);
    if (owner) {
      for (const token of erc20Tokens) {
        if (token.contractAddress) {
          tasks.push(
            warmErc20PermitPreflight(
              provider,
              token.contractAddress,
              owner,
              BigInt(MONAD_CONFIG.chainId),
            ),
          );
        }
      }
    }
  }
  await Promise.allSettled(tasks);
}

/**
 * Step 2 — sign and broadcast to a recipient the user has ALREADY confirmed on screen.
 * Uses a pre-armed Tap-Ready session when constraints match strictly; otherwise triggers
 * the device biometric / screen-lock prompt.
 */
export async function broadcastTapPayment(
  receiverAddress: string,
  amountWei: bigint,
  tokenSymbolOrSessionNonce?: string,
  displayAmount?: string,
  sessionNonceArg?: string,
): Promise<{txHash: string | null; error?: string}> {
  const isTokenSymbol =
    typeof tokenSymbolOrSessionNonce === 'string' &&
    Boolean(SUPPORTED_TOKENS[tokenSymbolOrSessionNonce.toUpperCase()]);
  const tokenSymbol = isTokenSymbol ? tokenSymbolOrSessionNonce : 'MON';
  const sessionNonce = isTokenSymbol ? sessionNonceArg : tokenSymbolOrSessionNonce;

  const normalizedToken = tokenSymbol.toUpperCase();
  if (normalizedToken !== 'MON') {
    const token = SUPPORTED_TOKENS[normalizedToken];
    if (!token) {
      return {txHash: null, error: `Unsupported token: ${tokenSymbol}`};
    }
    const amountStr = displayAmount ?? ethers.formatUnits(amountWei, token.decimals);
    const transferParams = sessionNonce
      ? {
          to: receiverAddress,
          amount: amountStr,
          tokenSymbol: normalizedToken,
          sessionIdHash: hashSessionId(sessionNonce),
        }
      : {
          to: receiverAddress,
          amount: amountStr,
          tokenSymbol: normalizedToken,
        };
    const tokenResult = await sendTokenTransfer(transferParams);
    if (!tokenResult.txHash) {
      return {
        txHash: null,
        error: tokenResult.error || 'Transaction could not be broadcast.',
      };
    }
    return {txHash: tokenResult.txHash};
  }

  const sessionIdHash = sessionNonce ? hashSessionId(sessionNonce) : createSessionIdHash();

  const result = await sendPayment(
    receiverAddress,
    amountWei,
    sessionIdHash,
    'Confirm to send this payment',
  );

  if (!result.txHash) {
    return {txHash: null, error: result.error || 'Transaction could not be broadcast.'};
  }

  const broadcastTxHash = result.txHash;
  if (getPaymentStreamUrl() && typeof getWalletAddress === 'function') {
    getWalletAddress()
      .then(senderAddr => {
        if (!senderAddr) {
          return;
        }
        return notifyOptimisticPayment({
          txHash: broadcastTxHash,
          from: senderAddr,
          to: receiverAddress,
          tokenSymbol: 'MON',
          amountWei,
          sessionIdHash,
        });
      })
      .catch(() => {});
  }

  return {txHash: broadcastTxHash};
}

export function createReceiverBroadcastLease() {
  return createHceReceiverLease();
}

export async function cancelTapSession(): Promise<void> {
  await cancelNfcRead();
  await stopContinuousHceScan();
  await stopHceSession();
}

// Monad RPC rejects eth_getLogs queries spanning more than 100 inclusive blocks.
export const MAX_LOG_BLOCK_RANGE = 100;

export type IncomingPaymentMatch = {
  senderAddress: string;
  amountWei: bigint;
  amountDisplay: string;
  tokenSymbol: string;
  txHash: string;
  blockNumber: number;
};

function normalizeIncomingFilter(filter?: IncomingPaymentFilter): {
  expectedSessionIdHash?: string;
  expectedRequest?: ExpectedPaymentRequest;
} {
  if (!filter) {
    return {};
  }
  if (typeof filter === 'string') {
    return {expectedSessionIdHash: filter};
  }
  if ('amountWei' in filter && 'tokenSymbol' in filter) {
    return {expectedRequest: filter};
  }
  return {
    expectedSessionIdHash: filter.sessionIdHash,
    expectedRequest: filter.paymentRequest,
  };
}

type ScanChunkResult = {
  match: IncomingPaymentMatch | null;
  scannedToBlock: number | null;
  head: number | null;
};

async function scanIncomingTapPaymentChunk(
  recipientAddress: string,
  fromBlock: number,
  signal?: AbortSignal,
  expectedFilter?: IncomingPaymentFilter,
  toBlock?: number,
): Promise<ScanChunkResult> {
  const {expectedSessionIdHash, expectedRequest} = normalizeIncomingFilter(expectedFilter);
  const tapLedger = MONAD_CONFIG.contracts.tapPayLedger;
  const multiLedger = MONAD_CONFIG.contracts.multiTokenLedger;

  try {
    return await withRpcFailover(async provider => {
      // The endpoint behind `provider`: a match it reports is checked against another one.
      const foundOn = getActiveRpcUrl();
      if (signal?.aborted) return {match: null, scannedToBlock: null, head: null};
      const head = toBlock ?? (await provider.getBlockNumber());
      if (signal?.aborted) return {match: null, scannedToBlock: null, head: null};
      const start = Math.max(0, fromBlock);
      if (start > head) {
        return {match: null, scannedToBlock: head, head};
      }
      const end = Math.min(start + MAX_LOG_BLOCK_RANGE - 1, head);

      const found: {event: ethers.EventLog; tokenAddress?: string}[] = [];

      if (tapLedger) {
        const c = new ethers.Contract(tapLedger, TAPPAY_LEDGER_EVENT_ABI, provider);
        const events = await c.queryFilter(
          c.filters.PaymentLogged(null, recipientAddress),
          start,
          end,
        );
        if (signal?.aborted) return {match: null, scannedToBlock: null, head: null};
        for (const e of events) {
          found.push({event: e as ethers.EventLog});
        }
      }

      if (multiLedger && ethers.isAddress(multiLedger)) {
        const c = new ethers.Contract(multiLedger, MULTI_LEDGER_EVENT_ABI, provider);
        const events = await c.queryFilter(
          c.filters.PaymentLogged(null, recipientAddress),
          start,
          end,
        );
        if (signal?.aborted) return {match: null, scannedToBlock: null, head: null};
        for (const e of events) {
          const evt = e as ethers.EventLog;
          found.push({event: evt, tokenAddress: evt.args?.token as string});
        }
      }

      if (!found.length) {
        return {match: null, scannedToBlock: end, head};
      }

      // Newest first by (block, logIndex).
      found.sort(
        (a, b) => a.event.blockNumber - b.event.blockNumber || a.event.index - b.event.index,
      );

      // Walk newest→oldest and return the first with a confirmed (status === 1) receipt.
      // If any event has a null receipt (RPC receipt lag), do not advance past its block.
      let earliestPendingBlock: number | null = null;
      for (let i = found.length - 1; i >= 0; i--) {
        const {event, tokenAddress} = found[i];
        const args = event.args;
        if (!args?.from) {
          continue;
        }
        if (expectedSessionIdHash) {
          const eventSessionHash = (args.sessionId ?? args.sessionIdHash) as string | undefined;
          if (
            !eventSessionHash ||
            eventSessionHash.toLowerCase() !== expectedSessionIdHash.toLowerCase()
          ) {
            continue;
          }
        }
        const {symbol, decimals} = describeToken(tokenAddress);
        const amountWei = args.amount as bigint;
        if (expectedRequest) {
          if (
            symbol.toUpperCase() !== expectedRequest.tokenSymbol.toUpperCase() ||
            amountWei !== expectedRequest.amountWei
          ) {
            continue;
          }
        }
        const receipt = await provider.getTransactionReceipt(event.transactionHash);
        if (signal?.aborted) return {match: null, scannedToBlock: null, head: null};
        if (!receipt) {
          if (
            earliestPendingBlock === null ||
            event.blockNumber < earliestPendingBlock
          ) {
            earliestPendingBlock = event.blockNumber;
          }
          continue;
        }
        if (receipt.status !== 1) {
          continue;
        }
        // One endpoint's word is not enough to show the merchant a payment (#123).
        const corroboration = await corroborateLog(
          event.transactionHash,
          {address: event.address, topics: event.topics, data: event.data, index: event.index},
          foundOn,
        );
        if (signal?.aborted) return {match: null, scannedToBlock: null, head: null};
        if (corroboration === 'pending') {
          // Not visible on a second endpoint yet: rescan this block on the next poll.
          if (earliestPendingBlock === null || event.blockNumber < earliestPendingBlock) {
            earliestPendingBlock = event.blockNumber;
          }
          continue;
        }
        if (corroboration === 'mismatch') {
          continue;
        }
        return {
          match: {
            senderAddress: args.from as string,
            amountWei,
            amountDisplay: ethers.formatUnits(amountWei, decimals),
            tokenSymbol: symbol,
            txHash: event.transactionHash,
            blockNumber: event.blockNumber,
          },
          scannedToBlock: end,
          head,
        };
      }

      const safeScannedTo =
        earliestPendingBlock !== null ? Math.min(end, earliestPendingBlock - 1) : end;
      return {match: null, scannedToBlock: safeScannedTo, head};
    });
  } catch {
    return {match: null, scannedToBlock: null, head: null};
  }
}

/**
 * Scan both ledgers for a confirmed PaymentLogged event paying `recipientAddress`, in blocks
 * [fromBlock, head] using <= MAX_LOG_BLOCK_RANGE block chunks (newest chunk first). Returns
 * the newest confirmed match (status === 1), or null.
 */
export async function scanForIncomingTapPayment(
  recipientAddress: string,
  fromBlock: number,
  signal?: AbortSignal,
  expectedFilter?: IncomingPaymentFilter,
): Promise<IncomingPaymentMatch | null> {
  if (signal?.aborted) {
    return null;
  }
  let head: number;
  try {
    head = await withRpcFailover(provider => provider.getBlockNumber());
  } catch {
    return null;
  }
  const minBlock = Math.max(0, fromBlock);
  if (minBlock > head) {
    return null;
  }

  for (let chunkEnd = head; chunkEnd >= minBlock; chunkEnd -= MAX_LOG_BLOCK_RANGE) {
    if (signal?.aborted) {
      return null;
    }
    const chunkStart = Math.max(minBlock, chunkEnd - MAX_LOG_BLOCK_RANGE + 1);
    const result = await scanIncomingTapPaymentChunk(
      recipientAddress,
      chunkStart,
      signal,
      expectedFilter,
      chunkEnd,
    );
    if (result.match) {
      return result.match;
    }
  }
  return null;
}

/** Snapshot the current block head so ReceiveTapScreen can run it in parallel with HCE startup (#136). */
export async function snapshotCurrentBlockNumber(): Promise<number | null> {
  try {
    const head = await withRpcFailover(p => p.getBlockNumber());
    return Number.isSafeInteger(head) && head > 0 ? head : null;
  } catch {
    return null;
  }
}

/**
 * Wait for a confirmed incoming TapPay payment to `address`. Detection is driven entirely by a
 * confirmed ledger PaymentLogged event emitted at or after the block where we started listening —
 * never by a raw balance delta — and it reports the real sender, amount and token from that event.
 */
export async function waitForIncomingPayment(
  address: string,
  timeoutMs = SESSION_TIMEOUT_MS,
  signal?: AbortSignal,
  expectedFilter?: IncomingPaymentFilter,
  initialStartBlockPromise?: Promise<number | null>,
  onOptimisticHint?: (hint: PaymentStreamHint) => void,
): Promise<IncomingPaymentInfo> {
  if (signal?.aborted || timeoutMs <= 0) {
    return {detected: false};
  }
  const deadline = Date.now() + timeoutMs;
  const scanController = new AbortController();
  let finished = false;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let wake: (() => void) | undefined;
  let endWait: () => void = () => {};
  const ended = new Promise<IncomingPaymentInfo>(resolve => {
    endWait = () => resolve({detected: false});
  });
  const expiryTimer = setTimeout(endWait, timeoutMs);
  signal?.addEventListener('abort', endWait);

  const DEFAULT_POLL_INTERVAL_MS = 1000;
  const STREAM_CONNECTED_POLL_INTERVAL_MS = 5000;
  const {expectedSessionIdHash, expectedRequest} = normalizeIncomingFilter(expectedFilter);
  let hintPending = false;

  const wakePoll = () => {
    if (pollTimer !== undefined) {
      clearTimeout(pollTimer);
      pollTimer = undefined;
    }
    const resolveWake = wake;
    wake = undefined;
    resolveWake?.();
  };

  // Optional WebSocket push stream: wakes the corroborated on-chain scanner immediately on
  // PaymentLogged hints and relaxes background eth_getLogs polling while connected.
  // Inert (returns null) when no wss:// gateway URL is configured.
  const streamHandle = subscribeToPaymentStream(
    {
      address,
      sessionIdHash: expectedSessionIdHash,
      expectedAmountWei: expectedRequest?.amountWei,
      expectedTokenSymbol: expectedRequest?.tokenSymbol,
    },
    {
      onHint: () => {
        hintPending = true;
        wakePoll();
      },
      onOptimisticHint: hint => {
        onOptimisticHint?.(hint);
        hintPending = true;
        wakePoll();
      },
      onStatusChange: connected => {
        if (!connected) {
          wakePoll();
        }
      },
    },
    scanController.signal,
  );

  const sleep = () =>
    new Promise<void>(resolve => {
      if (hintPending) {
        hintPending = false;
        resolve();
        return;
      }
      const intervalMs = streamHandle?.isConnected()
        ? STREAM_CONNECTED_POLL_INTERVAL_MS
        : DEFAULT_POLL_INTERVAL_MS;
      wake = resolve;
      pollTimer = setTimeout(() => {
        pollTimer = undefined;
        wake = undefined;
        resolve();
      }, Math.min(intervalMs, Math.max(0, deadline - Date.now())));
    });

  // The scan window MUST start at the chain head when the session began. Never fall back to
  // block 0: that would scan the whole history and report an old payment as this tap (#124).
  // If the head cannot be read, keep retrying until it can or the session ends.
  const readStartBlock = async (): Promise<number | null> => {
    if (initialStartBlockPromise) {
      try {
        const prefetched = await initialStartBlockPromise;
        if (prefetched !== null && Number.isSafeInteger(prefetched) && prefetched > 0) {
          return prefetched;
        }
      } catch {
        // Fall through to standard retry loop.
      }
    }
    while (!finished && !signal?.aborted && Date.now() < deadline) {
      try {
        const head = await withRpcFailover(p => p.getBlockNumber());
        if (Number.isSafeInteger(head) && head > 0) {
          return head;
        }
      } catch {
        // All endpoints failed: retry after a short pause.
      }
      if (finished || signal?.aborted || Date.now() >= deadline) break;
      await sleep();
    }
    return null;
  };

  const poll = async (): Promise<IncomingPaymentInfo> => {
    const startBlock = await readStartBlock();
    if (startBlock === null) {
      return {detected: false};
    }
    let nextFromBlock = startBlock;
    while (!finished && !signal?.aborted && Date.now() < deadline) {
      const {match, scannedToBlock, head} = await scanIncomingTapPaymentChunk(
        address,
        nextFromBlock,
        scanController.signal,
        expectedFilter,
      );
      if (finished || signal?.aborted || Date.now() >= deadline) break;
      if (match) {
        return {
          detected: true,
          senderAddress: match.senderAddress,
          amountWei: match.amountWei,
          amountDisplay: match.amountDisplay,
          tokenSymbol: match.tokenSymbol,
          txHash: match.txHash,
        };
      }
      if (scannedToBlock !== null && head !== null && scannedToBlock >= nextFromBlock) {
        nextFromBlock = scannedToBlock < head ? scannedToBlock + 1 : head;
      }
      await sleep();
    }
    return {detected: false};
  };

  try {
    return await Promise.race([poll(), ended]);
  } finally {
    finished = true;
    streamHandle?.close();
    scanController.abort();
    clearTimeout(expiryTimer);
    if (pollTimer !== undefined) clearTimeout(pollTimer);
    signal?.removeEventListener('abort', endWait);
    wake?.();
  }
}
