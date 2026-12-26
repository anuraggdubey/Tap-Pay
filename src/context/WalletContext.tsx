import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import {
  connectWallet,
  disconnectWallet,
  getWalletSession,
  restoreAuthorization,
  subscribeWallet,
} from '../services/wallet';
import { getBalances } from '../services/tokens/tokenBalance';
import { reverseResolve } from '../services/registry';
import { initHistory } from '../services/history';
import { reconcilePendingTransactions } from '../services/txReconcile';
import { loadRpc } from '../services/connection';
interface WalletState {
  address: string | null;
  balance: bigint;
  usdcBalance: bigint;
  username: string | null;
  isLoading: boolean;
  isInitialized: boolean;
  error: string;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  refresh: () => Promise<void>;
}
const Context = createContext<WalletState | null>(null);
export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null),
    [balance, setBalance] = useState(0n),
    [usdcBalance, setUsdc] = useState(0n),
    [username, setUsername] = useState<string | null>(null),
    [isLoading, setLoading] = useState(true),
    [error, setError] = useState('');
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const owner = getWalletSession()?.address;
    if (!owner) return;
    const current = generation.current;
    const results = await Promise.allSettled([
      getBalances(owner),
      reverseResolve(owner),
      initHistory(owner).then(() => reconcilePendingTransactions(owner)),
    ]);
    if (generation.current !== current || getWalletSession()?.address !== owner)
      return;
    const [balances, name, history] = results;
    if (balances.status === 'fulfilled') {
      setBalance(balances.value.sol);
      setUsdc(balances.value.usdc);
    }
    if (name.status === 'fulfilled') setUsername(name.value);
    const failed = [balances, history].find(x => x.status === 'rejected');
    setError(
      failed?.status === 'rejected'
        ? String(failed.reason?.message || 'Unable to refresh wallet')
        : '',
    );
  }, []);
  useEffect(() => {
    let currentAddress: string | null = null;
    const update = () => {
      const next = getWalletSession()?.address || null;
      if (next !== currentAddress) {
        currentAddress = next;
        generation.current++;
        setAddress(next);setBalance(0n);setUsdc(0n);setUsername(null);
      }
      void refresh();
    };
    const unsub = subscribeWallet(update);
    void (async () => {
      try {
        await loadRpc();
        await restoreAuthorization();
        update();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    })();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refresh();
    }, 15000);
    const subscription = AppState.addEventListener('change', s => {
      if (s === 'active') void refresh();
    });
    return () => {
      unsub();
      clearInterval(timer);
      subscription.remove();
    };
  }, [refresh]);
  return (
    <Context.Provider
      value={{
        address,
        balance,
        usdcBalance,
        username,
        isLoading,
        isInitialized: !!address,
        error,
        refresh,
        connect: async () => {
          await connectWallet();
        },
        disconnect: disconnectWallet,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function useWallet() {
  const value = useContext(Context);
  if (!value) throw new Error('WalletProvider missing');
  return value;
}
