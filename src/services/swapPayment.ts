import { Buffer } from 'buffer';
import {
  PublicKey,
  TransactionInstruction,
  ComputeBudgetProgram,
  SystemProgram,
  SystemInstruction,
  type Connection,
} from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getMint,
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  decodeCloseAccountInstruction,
} from '@solana/spl-token';
import {
  CLUSTER,
  USDC_MINT,
  WRAPPED_SOL_MINT,
  MEMO_PROGRAM,
} from '../config/solana';
import { gateway, getTokenMarket } from './prices';
import {
  compilePayment,
  referenceInstruction,
  type BuiltPayment,
} from './solanaTransactions';
import { parseAtomic } from '../utils/amounts';
import type { PaymentIntent } from '../types/payment';
const JUPITER = new PublicKey('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4');
interface ApiInstruction {
  programId: string;
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: string;
}
interface Route {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  otherAmountThreshold: string;
  swapMode: string;
  expiresAt: number;
  computeBudgetInstructions: ApiInstruction[];
  setupInstructions: ApiInstruction[];
  swapInstruction: ApiInstruction;
  cleanupInstruction?: ApiInstruction;
  otherInstructions: ApiInstruction[];
  tipInstruction?: ApiInstruction;
  addressesByLookupTableAddress: Record<string, string[]> | null;
}
const instruction = (raw: ApiInstruction) =>
  new TransactionInstruction({
    programId: new PublicKey(raw.programId),
    keys: raw.accounts.map(k => ({ ...k, pubkey: new PublicKey(k.pubkey) })),
    data: Buffer.from(raw.data, 'base64'),
  });
export function validateRouteInstructions(
  route: Route,
  owner: PublicKey,
  inputMint: PublicKey,
  amount: bigint,
): TransactionInstruction[] {
  if (route.tipInstruction || route.otherInstructions?.length)
    throw new Error('Unexpected route instructions; choose a direct payment');
  const inputAta = getAssociatedTokenAddressSync(inputMint, owner);
  const setup = (route.setupInstructions || []).map(instruction);
  for (const ix of setup) {
    if (ix.keys.some(k => k.isSigner && !k.pubkey.equals(owner)))
      throw new Error('Unexpected route signer');
    if (ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
      if (
        !ix.keys[0]?.pubkey.equals(owner) ||
        !ix.keys[2]?.pubkey.equals(owner) ||
        !ix.keys[1]?.pubkey.equals(
          getAssociatedTokenAddressSync(ix.keys[3].pubkey, owner),
        )
      )
        throw new Error('Route account creation is not for your wallet');
    } else if (ix.programId.equals(SystemProgram.programId)) {
      const transfer = SystemInstruction.decodeTransfer(ix);
      if (
        inputMint.toBase58() !== WRAPPED_SOL_MINT ||
        !transfer.fromPubkey.equals(owner) ||
        !transfer.toPubkey.equals(inputAta) ||
        BigInt(transfer.lamports) > amount
      )
        throw new Error('Unexpected SOL route debit');
    } else if (ix.programId.equals(TOKEN_PROGRAM_ID)) {
      // SyncNative only; approval, arbitrary transfers and account authority changes are forbidden.
      if (
        ix.data.length !== 1 ||
        ix.data[0] !== 17 ||
        !ix.keys[0]?.pubkey.equals(inputAta)
      )
        throw new Error('Unexpected token setup instruction');
    } else throw new Error('Unsupported route setup program');
  }
  const swap = instruction(route.swapInstruction);
  if (
    !swap.programId.equals(JUPITER) ||
    swap.keys.some(k => k.isSigner && !k.pubkey.equals(owner))
  )
    throw new Error('Invalid Jupiter swap program or signer');
  const compute = (route.computeBudgetInstructions || []).map(instruction);
  for (const ix of compute) {
    if (!ix.programId.equals(ComputeBudgetProgram.programId) || ix.keys.length)
      throw new Error('Unexpected compute instruction');
    if (ix.data[0] === 3 && ix.data.readBigUInt64LE(1) > 1000000n)
      throw new Error('Priority fee exceeds 1 lamport per compute unit');
    if (![2, 3].includes(ix.data[0]))
      throw new Error('Unsupported compute budget instruction');
  }
  const cleanup = route.cleanupInstruction
    ? instruction(route.cleanupInstruction)
    : null;
  if (cleanup) {
    if (!cleanup.programId.equals(TOKEN_PROGRAM_ID))
      throw new Error('Unexpected cleanup program');
    const close = decodeCloseAccountInstruction(cleanup);
    if (
      !close.keys.account.pubkey.equals(inputAta) ||
      !close.keys.destination.pubkey.equals(owner) ||
      !close.keys.authority.pubkey.equals(owner) ||
      inputMint.toBase58() !== WRAPPED_SOL_MINT
    )
      throw new Error('Unexpected cleanup destination');
  }
  return [...compute, ...setup, swap, ...(cleanup ? [cleanup] : [])];
}
export async function buildSwapPayment(
  rpc: Connection,
  owner: string,
  intent: PaymentIntent,
  inputMint: string,
  inputAmount: string,
): Promise<{ built: BuiltPayment; symbol: string; routeExpiresAt: number }> {
  if (CLUSTER !== 'mainnet-beta' || intent.mint !== USDC_MINT.toBase58())
    throw new Error('Token-to-USDC checkout is available only on mainnet');
  const payer = new PublicKey(owner),
    mint = new PublicKey(inputMint);
  if (payer.toBase58() === intent.recipient || mint.equals(USDC_MINT))
    throw new Error('Choose a different input asset or use direct USDC');
  const info = await getMint(rpc, mint, 'confirmed', TOKEN_PROGRAM_ID);
  if (
    inputMint !== WRAPPED_SOL_MINT &&
    (info.mintAuthority || info.freezeAuthority)
  )
    throw new Error('Token has active mint or freeze authority');
  const market = await getTokenMarket(inputMint);
  if (!market.eligible || Date.now() - market.updatedAt > 120000)
    throw new Error(market.reasons.join('. ') || 'Token market data is stale');
  const amount = parseAtomic(inputAmount, info.decimals),
    minimum = parseAtomic(intent.amount, 6);
  if (amount === 0n) throw new Error('Input amount must be positive');
  const route = await gateway<Route>('/v1/swaps/build', {
    inputMint,
    amount: amount.toString(),
    taker: owner,
    minimumUsdc: minimum.toString(),
  });
  if (
    route.inputMint !== inputMint ||
    route.outputMint !== USDC_MINT.toBase58() ||
    route.inAmount !== amount.toString() ||
    route.swapMode !== 'ExactIn' ||
    BigInt(route.otherAmountThreshold) < minimum ||
    route.expiresAt <= Date.now() ||
    route.expiresAt > Date.now() + 35000
  )
    throw new Error('Swap quote does not guarantee merchant settlement');
  const instructions = validateRouteInstructions(route, payer, mint, amount);
  const source = getAssociatedTokenAddressSync(USDC_MINT, payer),
    recipient = new PublicKey(intent.recipient),
    destination = getAssociatedTokenAddressSync(USDC_MINT, recipient);
  const destinationExists = await rpc.getAccountInfo(destination);
  const rent = destinationExists
    ? 0n
    : BigInt(await rpc.getMinimumBalanceForRentExemption(165));
  instructions.push(
    createAssociatedTokenAccountIdempotentInstruction(
      payer,
      destination,
      recipient,
      USDC_MINT,
    ),
    new TransactionInstruction({
      programId: MEMO_PROGRAM,
      keys: [],
      data: Buffer.from(`tappay:${intent.reference}`),
    }),
    referenceInstruction(
      createTransferCheckedInstruction(
        source,
        USDC_MINT,
        destination,
        payer,
        minimum,
        6,
      ),
      intent.reference,
    ),
  );
  const tables = await Promise.all(
    Object.keys(route.addressesByLookupTableAddress || {}).map(
      async address => {
        const table = (await rpc.getAddressLookupTable(new PublicKey(address)))
          .value;
        if (!table || !table.isActive())
          throw new Error('Swap address table unavailable');
        return table;
      },
    ),
  );
  const built = await compilePayment(rpc, payer, instructions, rent, tables);
  return { built, symbol: market.symbol, routeExpiresAt: route.expiresAt };
}
