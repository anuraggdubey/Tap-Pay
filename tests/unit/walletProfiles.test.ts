jest.mock('rpc-websockets', () => ({
  CommonClient: class {},
  WebSocket: class {},
}));
jest.mock('../../src/config/supabase', () => ({ isSupabaseConfigured: true }));
jest.mock('../../src/services/registry', () => ({
  reverseResolveAddress: jest.fn(),
}));
import AsyncStorage from '@react-native-async-storage/async-storage';
import { reverseResolveAddress } from '../../src/services/registry';
import {
  cacheWalletUsername,
  requestUsernameOnboarding,
  dismissUsernameOnboarding,
  shouldPromptForUsername,
  savedWalletUsernames,
} from '../../src/services/walletProfiles';
const lookup = reverseResolveAddress as jest.Mock;
beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
  lookup.mockReset();
});
it('prompts a newly created wallet only after a successful lookup confirms no username', async () => {
  await requestUsernameOnboarding('wallet-A');
  lookup.mockResolvedValue(null);
  expect(await shouldPromptForUsername('wallet-A')).toBe(true);
  await dismissUsernameOnboarding('wallet-A');
  expect(await shouldPromptForUsername('wallet-A')).toBe(false);
});
it('does not prompt when the wallet already has a registered username', async () => {
  await requestUsernameOnboarding('wallet-A');
  lookup.mockResolvedValue('alice');
  expect(await shouldPromptForUsername('wallet-A')).toBe(false);
  lookup.mockClear();
  expect(await shouldPromptForUsername('wallet-A')).toBe(false);
  expect(lookup).not.toHaveBeenCalled();
});
it('does not interpret lookup errors as a missing username, and preserves the pending check', async () => {
  await requestUsernameOnboarding('wallet-A');
  lookup.mockRejectedValueOnce(new Error('offline'));
  await expect(shouldPromptForUsername('wallet-A')).rejects.toThrow('offline');
  lookup.mockResolvedValue(null);
  expect(await shouldPromptForUsername('wallet-A')).toBe(true);
});
it('does not prompt an unrelated existing or imported wallet', async () => {
  await requestUsernameOnboarding('wallet-A');
  expect(await shouldPromptForUsername('wallet-B')).toBe(false);
  expect(lookup).not.toHaveBeenCalled();
});
it('associates each visible username with its exact selected wallet address', async () => {
  lookup.mockImplementation(async address =>
    address === 'wallet-A' ? 'alice' : 'bob',
  );
  expect(await savedWalletUsernames(['wallet-B', 'wallet-A'])).toEqual({
    'wallet-A': 'alice',
    'wallet-B': 'bob',
  });
});
it('keeps address-scoped cached labels offline, without borrowing another account’s name', async () => {
  await cacheWalletUsername('wallet-A', 'alice');
  lookup.mockRejectedValue(new Error('offline'));
  expect(await savedWalletUsernames(['wallet-A', 'wallet-B'])).toEqual({
    'wallet-A': 'alice',
    'wallet-B': null,
  });
});
it('removes a cached label when a fresh lookup confirms the handle was released', async () => {
  await cacheWalletUsername('wallet-A', 'alice');
  lookup.mockResolvedValue(null);
  expect(await savedWalletUsernames(['wallet-A'])).toEqual({
    'wallet-A': null,
  });
  lookup.mockRejectedValue(new Error('offline'));
  expect(await savedWalletUsernames(['wallet-A'])).toEqual({
    'wallet-A': null,
  });
});
