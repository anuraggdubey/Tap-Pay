/**
 * Token Transfer Service — Send any supported ERC-20 or Native Token
 *
 * Handles on-chain transfers via MultiTokenLedger when configured:
 *   - AUSD, USDC, USDT → approve + payERC20WithLog
 *   - MON → payWithLog (native)
 * Falls back to direct transfer if MultiTokenLedger is not configured.
 *
 * NOTE: This is a NEW file. Does NOT modify wallet.ts or tapPayment.ts.
 *       It IMPORTS from wallet.ts (read-only) for provider and gas estimation.
 */

import {ethers} from 'ethers';
import {getProvider, getWalletAddress, loadPrivateKey} from '../wallet';
import {SUPPORTED_TOKENS, ERC20_ABI, parseTokenAmount} from '../../config/tokens';
import {
  isMultiTokenLedgerEnabled,
  sendErc20ViaMultiTokenLedger,
  sendMonViaMultiTokenLedger,
} from '../multiTokenLedger';
import {notifyOptimisticPayment} from '../paymentStream';
import {tapReadySession} from '../tapReadySession';

// ─── Types ────────────────────────────────────────────────────────

export interface TransferResult {
  /** Transaction hash if successful */
  txHash: string | null;
  /** Whether the transfer was initiated successfully */
  success: boolean;
  /** Error message if failed */
  error?: string;
  /** Token symbol that was transferred */
  tokenSymbol: string;
  /** Amount transferred (human-readable) */
  amount: string;
}

export interface TransferParams {
  /** Recipient address (0x...) */
  to: string;
  /** Amount to send (human-readable, e.g., "10.50") */
  amount: string;
  /** Token symbol (AUSD, USDC, USDT, MON) */
  tokenSymbol: string;
  /** Optional NFC tap session hash to bind the on-chain PaymentLogged event */
  sessionIdHash?: string;
  /** Prefer 1-tx EIP-2612 permit on MultiTokenLedger (defaults to true, falls back cleanly). */
  preferPermit?: boolean;
  /** Consume a pre-armed Tap-Ready biometric session when constraints match strictly. */
  useTapReadySession?: boolean;
}

// ─── Core Transfer Function ───────────────────────────────────────

/**
 * Send a token transfer (ERC-20 or native MON).
 *
 * This is the main function for all token transfers in the bounty feature.
 * It automatically routes to the correct transfer method based on token type.
 *
 * @param params TransferParams with recipient, amount, and token
 * @returns TransferResult with tx hash or error
 */
export async function sendTokenTransfer(
  params: TransferParams,
): Promise<TransferResult> {
  const {to, amount, tokenSymbol, sessionIdHash} = params;

  // Validate token
  const token = SUPPORTED_TOKENS[tokenSymbol.toUpperCase()];
  if (!token) {
    return {
      txHash: null,
      success: false,
      error: `Unsupported token: ${tokenSymbol}`,
      tokenSymbol,
      amount,
    };
  }

  // Validate recipient address
  if (!ethers.isAddress(to)) {
    return {
      txHash: null,
      success: false,
      error: 'Invalid recipient address',
      tokenSymbol,
      amount,
    };
  }

  // Validate amount
  let amountRaw: bigint;
  try {
    amountRaw = parseTokenAmount(amount, token.decimals);
    if (amountRaw <= 0n) {
      return {
        txHash: null,
        success: false,
        error: 'Amount must be greater than zero',
        tokenSymbol,
        amount,
      };
    }
  } catch {
    return {
      txHash: null,
      success: false,
      error: 'Invalid amount format',
      tokenSymbol,
      amount,
    };
  }

  // The signing key is only ever obtained through phone authentication (either an active
  // pre-armed Tap-Ready biometric window with strict cap/token/address matching, or an
  // interactive fingerprint / face / screen-lock prompt).
  let signer: ethers.Wallet | undefined;
  if (params.useTapReadySession !== false && tapReadySession.getStatus().armed) {
    const cachedAddress =
      typeof getWalletAddress === 'function' ? await getWalletAddress() : null;
    if (cachedAddress) {
      const armedWallet = tapReadySession.consume(
        cachedAddress,
        token.symbol,
        amountRaw,
      );
      if (armedWallet) {
        signer = armedWallet.provider
          ? armedWallet
          : armedWallet.connect(getProvider());
      }
    }
  }

  if (!signer) {
    const pk = await loadPrivateKey('Authenticate to send payment');
    if (pk) {
      signer = new ethers.Wallet(pk, getProvider());
    }
  }

  if (!signer) {
    return {
      txHash: null,
      success: false,
      error: 'Authentication failed or cancelled. Please authenticate to continue.',
      tokenSymbol,
      amount,
    };
  }

  // Route to correct transfer type
  if (token.isNative) {
    return await sendNativeTransfer(
      signer,
      to,
      amountRaw,
      token.symbol,
      amount,
      sessionIdHash,
    );
  }

  if (!token.contractAddress) {
    return {
      txHash: null,
      success: false,
      error: `${token.symbol} contract address not configured for this network`,
      tokenSymbol,
      amount,
    };
  }

  return await sendERC20Transfer(
    signer,
    to,
    amountRaw,
    token.contractAddress,
    token.symbol,
    amount,
    sessionIdHash,
    params.preferPermit ?? true,
  );
}

// ─── Internal Transfer Functions ──────────────────────────────────

/**
 * Send native MON transfer.
 */
async function sendNativeTransfer(
  signer: ethers.Wallet,
  to: string,
  amountWei: bigint,
  symbol: string,
  displayAmount: string,
  sessionIdHash?: string,
): Promise<TransferResult> {
  try {
    const balance = await signer.provider!.getBalance(signer.address);
    if (balance < amountWei) {
      return {
        txHash: null,
        success: false,
        error: `Insufficient ${symbol} balance`,
        tokenSymbol: symbol,
        amount: displayAmount,
      };
    }

    let tx;
    const usedLedger = isMultiTokenLedgerEnabled();
    if (usedLedger) {
      tx = sessionIdHash
        ? await sendMonViaMultiTokenLedger(signer, to, amountWei, sessionIdHash)
        : await sendMonViaMultiTokenLedger(signer, to, amountWei);
    } else {
      tx = await signer.sendTransaction({to, value: amountWei});
    }

    if (usedLedger && tx.hash) {
      notifyOptimisticPayment({
        txHash: tx.hash,
        from: signer.address,
        to,
        tokenSymbol: symbol,
        amountWei,
        sessionIdHash,
      }).catch(() => {});
    }

    return {
      txHash: tx.hash,
      success: true,
      tokenSymbol: symbol,
      amount: displayAmount,
    };
  } catch (error: any) {
    return {
      txHash: null,
      success: false,
      error: parseTransferError(error),
      tokenSymbol: symbol,
      amount: displayAmount,
    };
  }
}

/**
 * Send ERC-20 token transfer via MultiTokenLedger (with EIP-2612 permit fast-path) or direct ERC-20 transfer.
 */
async function sendERC20Transfer(
  signer: ethers.Wallet,
  to: string,
  amountRaw: bigint,
  contractAddress: string,
  symbol: string,
  displayAmount: string,
  sessionIdHash?: string,
  preferPermit = true,
): Promise<TransferResult> {
  try {
    // Create contract instance connected to the signer
    const tokenContract = new ethers.Contract(
      contractAddress,
      ERC20_ABI,
      signer,
    );

    // Pre-check ERC-20 balance
    const balance: bigint = await tokenContract.balanceOf(signer.address);
    if (balance < amountRaw) {
      return {
        txHash: null,
        success: false,
        error: `Insufficient ${symbol} balance. You have ${ethers.formatUnits(balance, 6)} ${symbol}.`,
        tokenSymbol: symbol,
        amount: displayAmount,
      };
    }

    // Also check native MON balance for gas
    const nativeBalance = await signer.provider!.getBalance(signer.address);
    if (nativeBalance < ethers.parseUnits('0.001', 18)) {
      return {
        txHash: null,
        success: false,
        error: 'Insufficient MON for gas fees. You need a small amount of MON to pay for the transaction.',
        tokenSymbol: symbol,
        amount: displayAmount,
      };
    }

    let tx;
    const usedLedger = isMultiTokenLedgerEnabled();
    if (usedLedger) {
      tx = await sendErc20ViaMultiTokenLedger(
        signer,
        contractAddress,
        to,
        amountRaw,
        sessionIdHash,
        {preferPermit},
      );
    } else {
      tx = await tokenContract.transfer(to, amountRaw);
    }

    if (usedLedger && tx.hash) {
      notifyOptimisticPayment({
        txHash: tx.hash,
        from: signer.address,
        to,
        token: contractAddress,
        tokenSymbol: symbol,
        amountWei: amountRaw,
        sessionIdHash,
      }).catch(() => {});
    }

    return {
      txHash: tx.hash,
      success: true,
      tokenSymbol: symbol,
      amount: displayAmount,
    };
  } catch (error: any) {
    return {
      txHash: null,
      success: false,
      error: parseTransferError(error),
      tokenSymbol: symbol,
      amount: displayAmount,
    };
  }
}

// ─── Error Parsing ────────────────────────────────────────────────

/**
 * Parse transfer errors into user-friendly messages.
 */
function parseTransferError(error: any): string {
  const message = error?.message || error?.toString() || 'Unknown error';

  if (message.includes('insufficient funds') || message.includes('exceeds balance')) {
    return 'Insufficient balance for this transfer plus gas fees.';
  }
  if (message.includes('user rejected') || message.includes('User denied')) {
    return 'Transaction cancelled by user.';
  }
  if (message.includes('nonce too low')) {
    return 'Transaction nonce conflict. Please wait a moment and retry.';
  }
  if (message.includes('ERC20: transfer amount exceeds balance')) {
    return 'Token balance too low for this transfer.';
  }
  if (message.includes('ERC20: transfer to the zero address')) {
    return 'Cannot send tokens to the zero address.';
  }
  if (
    message.includes('SessionAlreadyProcessed') ||
    message.includes('SessionAlreadyUsed')
  ) {
    return 'This payment session was already processed. Please try again.';
  }
  if (message.includes('UnsupportedToken')) {
    return 'This token is not enabled on TapPay Ledger.';
  }

  return error?.reason || error?.shortMessage || message;
}
