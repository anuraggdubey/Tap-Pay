import {PublicKey} from '@solana/web3.js';
import bs58 from 'bs58';
import {parseAtomic} from './amounts';
export function validateAddress(value: string): boolean {
  try { return new PublicKey(value).toBase58() === value; } catch { return false; }
}
export function validateSignature(value: string): boolean {
  try { return bs58.decode(value).length === 64; } catch { return false; }
}
export function validateAmount(amount: string, decimals = 9): {valid: boolean; error?: string} {
  try {
    if (parseAtomic(amount, decimals) <= 0n) throw new Error('Amount must be positive');
    return {valid: true};
  } catch (error) { return {valid: false, error: (error as Error).message}; }
}
export function validateUsername(value: string): {valid: boolean; error?: string} {
  return /^[a-z0-9]{3,20}$/.test(value) ? {valid: true}
    : {valid: false, error: 'Use 3–20 lowercase letters or numbers'};
}
