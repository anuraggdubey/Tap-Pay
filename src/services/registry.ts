import { CLUSTER } from '../config/solana';
import { supabase, isSupabaseConfigured } from '../config/supabase';
import { signMessage, getWalletSession } from './wallet';
import { validateUsername, validateAddress } from '../utils/validation';
import { buildUsernameAuthMessage, type UsernameProof } from './usernameAuth';
export interface UsernameResolution {
  address: string;
  registeredAt: string | null;
}
export const normalizeUsername = (value: string): string =>
  value.replace(/0/g, 'o').replace(/1/g, 'l').toLowerCase();
export async function resolveUsernameDetails(
  username: string,
): Promise<UsernameResolution | null> {
  if (!isSupabaseConfigured) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.rpc('resolve_username_details', {
    p_username: normalizeUsername(username),
    p_cluster: CLUSTER,
  });
  if (error) throw new Error('Username lookup unavailable');
  const row = data?.[0];
  return row && validateAddress(row.wallet_address)
    ? { address: row.wallet_address, registeredAt: row.registered_at }
    : null;
}
export async function resolveUsername(
  username: string,
): Promise<string | null> {
  return (await resolveUsernameDetails(username))?.address || null;
}
export async function reverseResolveAddress(
  address: string,
): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  const { data, error } = await supabase.rpc('reverse_resolve_address', {
    p_address: address,
    p_cluster: CLUSTER,
  });
  if (error) throw new Error('Reverse username lookup unavailable');
  return typeof data === 'string' ? data : null;
}
export const reverseResolve = reverseResolveAddress;
async function invoke(
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!isSupabaseConfigured) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.functions.invoke('register-username', {
    body,
  });
  if (error) {
    let message = 'Username request failed';
    try {
      message = (await error.context?.json())?.error || message;
    } catch {
      /* generic safe error */
    }
    throw new Error(message);
  }
  return data;
}
export async function usernameAction(
  action: 'register' | 'release',
  username: string,
): Promise<void> {
  const owner = getWalletSession()?.address;
  const name = username.trim().replace(/^@/, '').toLowerCase();
  if (!owner || !validateUsername(name).valid)
    throw new Error('Connect a wallet and enter a valid username');
  const result = await invoke({
    action: 'challenge',
    requestedAction: action,
    username: name,
    walletAddress: owner,
    cluster: CLUSTER,
  });
  const proof = result.proof as UsernameProof;
  if (
    !proof ||
    proof.action !== action ||
    proof.username !== name ||
    proof.walletAddress !== owner ||
    proof.cluster !== CLUSTER ||
    Date.parse(proof.expiresAt) <= Date.now() ||
    Date.parse(proof.expiresAt) > Date.now() + 310000 ||
    result.message !== buildUsernameAuthMessage(proof)
  )
    throw new Error('Server returned an invalid ownership challenge');
  const signature = await signMessage(result.message as string, owner);
  if (getWalletSession()?.address !== owner)
    throw new Error('Wallet changed during username registration');
  await invoke({ action: 'prove', nonce: proof.nonce, signature });
}
export const registerUsername = (name: string): Promise<void> =>
  usernameAction('register', name);
export const releaseUsername = (name: string): Promise<void> =>
  usernameAction('release', name);
