import {Buffer} from 'buffer';
import {sha256} from '@noble/hashes/sha2.js';

export const utf8 = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, 'utf8'));
export const base64 = (value: Uint8Array): string => Buffer.from(value).toString('base64');
export const fromBase64 = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, 'base64'));
export const digestHex = (value: string): string => Buffer.from(sha256(utf8(value))).toString('hex');
export function randomBytes(length: number): Uint8Array {
  const value = new Uint8Array(length);
  globalThis.crypto.getRandomValues(value);
  return value;
}
