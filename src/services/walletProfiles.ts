import AsyncStorage from '@react-native-async-storage/async-storage';
import { CLUSTER } from '../config/solana';
import { isSupabaseConfigured } from '../config/supabase';
import { reverseResolveAddress } from './registry';

const profileKey = (address: string) =>
  `@tappay_public_username_v1:${CLUSTER}:${address}`;
const onboardingKey = (address: string) =>
  `@tappay_username_onboarding_v1:${CLUSTER}:${address}`;

/** Public display metadata only; never used to choose or authorize a wallet. */
export async function cacheWalletUsername(
  address: string,
  username: string | null,
) {
  if (username) await AsyncStorage.setItem(profileKey(address), username);
  else await AsyncStorage.removeItem(profileKey(address));
}
export async function savedWalletUsernames(
  addresses: string[],
): Promise<Record<string, string | null>> {
  const pairs = await Promise.all(
    addresses.map(async address => {
      let name: string | null;
      try {
        if (!isSupabaseConfigured)
          throw new Error('Username lookup unavailable');
        name = await reverseResolveAddress(address);
        await cacheWalletUsername(address, name).catch(() => {});
      } catch {
        name = await AsyncStorage.getItem(profileKey(address)).catch(
          () => null,
        );
      }
      return [address, name] as const;
    }),
  );
  return Object.fromEntries(pairs);
}
export async function requestUsernameOnboarding(address: string) {
  await AsyncStorage.setItem(onboardingKey(address), 'pending');
}
export async function dismissUsernameOnboarding(address: string) {
  await AsyncStorage.removeItem(onboardingKey(address));
}
export async function shouldPromptForUsername(
  address: string,
): Promise<boolean> {
  if (
    !isSupabaseConfigured ||
    (await AsyncStorage.getItem(onboardingKey(address))) !== 'pending'
  )
    return false;
  // A failed lookup must never be interpreted as "this wallet has no username".
  const username = await reverseResolveAddress(address);
  await cacheWalletUsername(address, username).catch(() => {});
  if (username) {
    await dismissUsernameOnboarding(address);
    return false;
  }
  return true;
}
