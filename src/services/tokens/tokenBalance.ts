import {PublicKey} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID, unpackAccount, getMint} from '@solana/spl-token';
import {readyConnection} from '../connection';
import {formatAtomic} from '../../utils/amounts';
import {USDC_MINT} from '../../config/solana';
export async function getBalances(owner: string): Promise<{sol: bigint; usdc: bigint}> {
  const rpc = await readyConnection();
  const address = new PublicKey(owner);
  const [sol, tokens] = await Promise.all([rpc.getBalance(address), rpc.getTokenAccountsByOwner(address, {mint: USDC_MINT})]);
  const usdc = tokens.value.reduce((sum, item) => sum + unpackAccount(item.pubkey, item.account, TOKEN_PROGRAM_ID).amount, 0n);
  return {sol: BigInt(sol), usdc};
}
export async function getTokenBalance(owner: string, mint: string | null): Promise<{amount: bigint; decimals: number; display: string}> {
  const rpc = await readyConnection();
  if (!mint) { const amount = BigInt(await rpc.getBalance(new PublicKey(owner))); return {amount, decimals: 9, display: formatAtomic(amount, 9)}; }
  const key = new PublicKey(mint);
  const info = await getMint(rpc, key, 'confirmed', TOKEN_PROGRAM_ID);
  const accounts = await rpc.getTokenAccountsByOwner(new PublicKey(owner), {mint: key});
  const amount = accounts.value.reduce((sum, item) => sum + unpackAccount(item.pubkey, item.account, TOKEN_PROGRAM_ID).amount, 0n);
  return {amount, decimals: info.decimals, display: formatAtomic(amount, info.decimals)};
}
