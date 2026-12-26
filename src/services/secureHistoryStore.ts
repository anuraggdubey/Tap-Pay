import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import {gcm} from '@noble/ciphers/aes.js';
import {Buffer} from 'buffer';
import {base64, fromBase64, randomBytes, utf8} from '../utils/bytes';
const SERVICE = 'tappay.solana.history.key.v1';
let keyPromise: Promise<Uint8Array> | null = null;
async function key(): Promise<Uint8Array> {
  keyPromise ??= (async () => {
    const stored = await Keychain.getGenericPassword({service: SERVICE});
    if (stored) {
      const bytes = fromBase64(stored.password);
      if (bytes.length !== 32) throw new Error('History key is invalid');
      return bytes;
    }
    const bytes = randomBytes(32);
    if (!await Keychain.setGenericPassword('history', base64(bytes), {service: SERVICE,
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY, storage: Keychain.STORAGE_TYPE.AES_GCM_NO_AUTH})) throw new Error('History secure storage unavailable');
    return bytes;
  })().catch(error => { keyPromise = null; throw error; });
  return keyPromise;
}
const storageKey = (scope: string) => `tappay:solana:history:v1:${scope}`;
export async function loadHistoryJson(scope: string): Promise<string | null> {
  const stored = await AsyncStorage.getItem(storageKey(scope));
  if (!stored) return null;
  const envelope = JSON.parse(stored);
  if (envelope.v !== 1) throw new Error('Unsupported history format');
  return Buffer.from(gcm(await key(), fromBase64(envelope.n), utf8(scope)).decrypt(fromBase64(envelope.c))).toString('utf8');
}
export async function saveHistoryJson(scope: string, json: string): Promise<void> {
  const nonce = randomBytes(12);
  const ciphertext = gcm(await key(), nonce, utf8(scope)).encrypt(utf8(json));
  await AsyncStorage.setItem(storageKey(scope), JSON.stringify({v: 1, n: base64(nonce), c: base64(ciphertext)}));
}
