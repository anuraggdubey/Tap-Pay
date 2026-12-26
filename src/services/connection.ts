import {Connection} from '@solana/web3.js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {CLUSTER, RPC_URL, GENESIS_HASHES} from '../config/solana';
let current = new Connection(RPC_URL, 'confirmed');
let verified: Promise<void> | undefined;
export const getConnection = (): Connection => current;
export async function assertCluster(connection = current): Promise<void> {
  if (await connection.getGenesisHash() !== GENESIS_HASHES[CLUSTER]) throw new Error(`RPC is not on ${CLUSTER}`);
}
export async function readyConnection(): Promise<Connection> {
  verified ??= assertCluster().catch(error => { verified = undefined; throw error; });
  await verified;
  return current;
}
export async function setCustomRpc(raw: string): Promise<void> {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('Use an HTTPS RPC without credentials or fragments');
  const candidate = new Connection(raw, 'confirmed');
  await assertCluster(candidate);
  await AsyncStorage.setItem(`tappay:rpc:${CLUSTER}`, raw);
  current = candidate;
  verified = Promise.resolve();
}
export async function loadRpc(): Promise<void> {
  const stored = await AsyncStorage.getItem(`tappay:rpc:${CLUSTER}`);
  if (stored) { current = new Connection(stored, 'confirmed'); verified = undefined; }
}
export const getActiveRpcUrl = (): string => current.rpcEndpoint;

export async function resetRpc(): Promise<void> {
 const candidate = new Connection(RPC_URL, 'confirmed');
 await assertCluster(candidate);
 await AsyncStorage.removeItem(`tappay:rpc:${CLUSTER}`);
 current=candidate; verified=Promise.resolve();
}
