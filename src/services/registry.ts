/**
 * Registry Service — Supabase is the single source of truth for usernames.
 *
 * Usernames live in the Supabase `usernames` table (one row per wallet, mainnet chain 143).
 * Registration and release require a wallet signature verified by the register-username Edge
 * Function. Resolution and reverse-resolution are exact-match RPCs (`resolve_username`,
 * `reverse_resolve_address`): the table is not publicly readable, so it cannot be scraped.
 * The on-chain UsernameRegistry contract exists but is intentionally NOT used by the app: do not
 * add a second, divergent lookup path.
 */

import {ethers} from 'ethers';
import {loadPrivateKey} from './wallet';
import {supabase} from '../config/supabase';
import {MONAD_CONFIG} from '../config/monad';
import {buildUsernameAuthMessage, normalizeUsername, UsernameAction} from './usernameAuth';
import {TtlLruCache} from '../utils/ttlLruCache';

const ACTIVE_CHAIN_ID = MONAD_CONFIG.chainId;
const REGISTRY_CACHE_MAX_ENTRIES = 256;
const REGISTRY_HIT_TTL_MS = 5 * 60 * 1000;
const REGISTRY_MISS_TTL_MS = 30 * 1000;

const forwardCache = new TtlLruCache<string | null>(
  REGISTRY_CACHE_MAX_ENTRIES,
  REGISTRY_HIT_TTL_MS,
);
const detailsCache = new TtlLruCache<UsernameResolution | null>(
  REGISTRY_CACHE_MAX_ENTRIES,
  REGISTRY_HIT_TTL_MS,
);
const reverseCache = new TtlLruCache<string | null>(
  REGISTRY_CACHE_MAX_ENTRIES,
  REGISTRY_HIT_TTL_MS,
);

/** Clear all in-memory username lookup caches (e.g. on account switch or tests). */
export function clearRegistryCache(): void {
  forwardCache.clear();
  detailsCache.clear();
  reverseCache.clear();
}

function invalidateRegistryCache(username?: string, address?: string): void {
  if (username) {
    const normalized = normalizeUsername(username);
    forwardCache.delete(normalized);
    detailsCache.delete(normalized);
  }
  if (address) {
    reverseCache.delete(address.toLowerCase());
  }
}

/**
 * Sign an ownership proof with `wallet` and send it to the register-username Edge Function.
 * The wallet key never leaves the device; only the signature is sent. The server recovers the
 * signer and refuses to write or delete a row for any wallet the caller cannot sign for.
 */
async function invokeUsernameAction(
  action: UsernameAction,
  username: string,
  wallet: ethers.Wallet,
): Promise<{data?: any; error?: string}> {
  const walletAddress = wallet.address.toLowerCase();
  const issuedAt = new Date().toISOString();
  const message = buildUsernameAuthMessage({
    action,
    username,
    walletAddress,
    chainId: ACTIVE_CHAIN_ID,
    issuedAt,
  });
  const signature = await wallet.signMessage(message);

  const {data, error} = await supabase.functions.invoke('register-username', {
    body: {
      action,
      username: username.toLowerCase(),
      walletAddress,
      chainId: ACTIVE_CHAIN_ID,
      issuedAt,
      signature,
    },
  });

  if (error) {
    // supabase-js exposes the function's JSON body on error.context for non-2xx responses.
    let body: any;
    try {
      body = await error.context?.json?.();
    } catch {
      body = undefined;
    }
    const bodyError = typeof body?.error === 'string' && body.error.trim() ? body.error : undefined;
    const bodyMessage =
      typeof body?.message === 'string' && body.message.trim() ? body.message : undefined;
    return {error: bodyError || bodyMessage || error.message || 'Request failed', data: body};
  }
  return {data};
}

/**
 * Register a username, proving ownership of the wallet with a signature.
 * @returns Object with username on success, or error/suggestions on failure
 */
export async function registerUsername(
  username: string,
): Promise<{username?: string; address?: string; error?: string; suggestions?: string[]}> {
  try {
    const key = await loadPrivateKey('Authenticate to claim this username');
    if (!key) {
      return {error: 'Authentication cancelled or wallet not found'};
    }
    const wallet = new ethers.Wallet(key);
    const result = await invokeUsernameAction('register', username, wallet);
    if (result.error) {
      if (result.data?.reason === 'taken') {
        return {error: 'Username taken', suggestions: await suggestUsernames(username)};
      }
      if (result.data?.reason === 'released_recently') {
        return {error: result.error, suggestions: await suggestUsernames(username)};
      }
      if (result.data?.reason === 'wallet_taken') {
        return {error: 'This address already has a registered username'};
      }
      return {error: result.error};
    }
    const address = wallet.address.toLowerCase();
    invalidateRegistryCache(username, address);
    return {username, address};
  } catch (error: any) {
    return {error: error?.message || 'Network error'};
  }
}

/** Suggest up to 3 available variants of a taken username (public reads only). */
async function suggestUsernames(username: string): Promise<string[]> {
  const suggestions: string[] = [];
  let counter = 0;
  while (suggestions.length < 3 && counter < 50) {
    const suffix = Math.floor(Math.random() * 1000).toString();
    const candidate = `${username}${suffix}`.slice(0, 20).toLowerCase();
    counter++;
    if (!suggestions.includes(candidate) && !(await resolveUsername(candidate))) {
      suggestions.push(candidate);
    }
  }
  return suggestions;
}

/**
 * Release the username held by the current wallet (signature-proved).
 */
export async function releaseUsername(): Promise<{error?: string}> {
  try {
    const key = await loadPrivateKey('Authenticate to release your username');
    if (!key) {
      return {error: 'Authentication cancelled or wallet not found'};
    }
    const wallet = new ethers.Wallet(key);
    const address = wallet.address.toLowerCase();
    invalidateRegistryCache(undefined, address);
    const current = await reverseResolveAddress(address);
    if (!current) {
      return {error: 'This wallet has no registered username'};
    }
    const result = await invokeUsernameAction('release', current, wallet);
    if (!result.error) {
      invalidateRegistryCache(current, address);
    }
    return result.error ? {error: result.error} : {};
  } catch (error: any) {
    return {error: error?.message || 'Network error'};
  }
}

/**
 * Resolve a username to a wallet address
 * @returns The address, or null if not found
 */
export async function resolveUsername(username: string): Promise<string | null> {
  const normalized = normalizeUsername(username);
  return forwardCache.getOrLoad(normalized, async () => {
    try {
      // Exact-match RPC. The usernames table itself is not readable by the public role, so the
      // handle directory cannot be bulk-downloaded.
      const {data, error} = await supabase.rpc('resolve_username', {p_username: normalized});
      if (error) {
        return {value: null, cacheable: false};
      }
      if (typeof data === 'string') {
        return {value: data, cacheable: true, ttlMs: REGISTRY_HIT_TTL_MS};
      }
      if (data === null) {
        return {value: null, cacheable: true, ttlMs: REGISTRY_MISS_TTL_MS};
      }
      return {value: null, cacheable: false};
    } catch {
      return {value: null, cacheable: false};
    }
  });
}

export type UsernameResolution = {
  address: string;
  /** When the handle was registered to this wallet (ISO time), or null if the backend is older. */
  registeredAt: string | null;
};

/**
 * Resolve a username to its wallet address and registration time, so the Pay UI can warn about a
 * handle that is new or now points to a different wallet (#129).
 * @returns null if the username is not registered
 */
export async function resolveUsernameDetails(username: string): Promise<UsernameResolution | null> {
  const normalized = normalizeUsername(username);
  return detailsCache.getOrLoad(normalized, async () => {
    try {
      const {data, error} = await supabase.rpc('resolve_username_details', {
        p_username: normalized,
      });
      if (!error) {
        const row = Array.isArray(data) ? data[0] : null;
        if (!row || typeof row.wallet_address !== 'string') {
          return {value: null, cacheable: Array.isArray(data) && data.length === 0, ttlMs: REGISTRY_MISS_TTL_MS};
        }
        const resolved: UsernameResolution = {
          address: row.wallet_address,
          registeredAt: typeof row.registered_at === 'string' ? row.registered_at : null,
        };
        forwardCache.set(normalized, resolved.address, REGISTRY_HIT_TTL_MS);
        return {value: resolved, cacheable: true, ttlMs: REGISTRY_HIT_TTL_MS};
      }
    } catch (error: any) {
      console.warn('Username details lookup failed, using the basic lookup:', error?.message || error);
    }
    // Backends without migration 011 only offer the address. Do not cache this
    // fallback in detailsCache so transient RPC errors retry on the next lookup.
    const address = await resolveUsername(username);
    if (!address) {
      return {value: null, cacheable: false};
    }
    return {value: {address, registeredAt: null}, cacheable: false};
  });
}

/**
 * Reverse-resolve an address to a username
 * @returns The username, or null if not registered
 */
export async function reverseResolveAddress(address: string): Promise<string | null> {
  const normalizedAddress = address.toLowerCase();
  return reverseCache.getOrLoad(normalizedAddress, async () => {
    try {
      const {data, error} = await supabase.rpc('reverse_resolve_address', {
        p_address: normalizedAddress,
      });
      if (error) {
        return {value: null, cacheable: false};
      }
      if (typeof data === 'string') {
        return {value: data, cacheable: true, ttlMs: REGISTRY_HIT_TTL_MS};
      }
      if (data === null) {
        return {value: null, cacheable: true, ttlMs: REGISTRY_MISS_TTL_MS};
      }
      return {value: null, cacheable: false};
    } catch {
      return {value: null, cacheable: false};
    }
  });
}

/**
 * Alias for reverseResolveAddress
 */
export const reverseResolve = reverseResolveAddress;
