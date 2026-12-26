jest.mock('rpc-websockets', () => ({
  CommonClient: class {},
  WebSocket: class {},
}));
jest.mock('../../src/config/supabase', () => ({
  supabase: { functions: { invoke: jest.fn() } },
}));
jest.mock('../../src/services/localWalletStore', () => ({
  readLocalWallet: jest.fn(),
}));
jest.mock('../../src/services/wallet', () => ({
  getWalletSession: jest.fn(),
  openAdditionalLocalWallet: jest.fn(),
  signMessage: jest.fn(),
}));
jest.mock('../../src/services/passkeyRecovery/provider', () => ({
  getRecoveryPasskey: jest.fn(),
  createRecoveryPasskey: jest.fn(),
}));
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../../src/config/supabase';
import { readLocalWallet } from '../../src/services/localWalletStore';
import {
  getWalletSession,
  openAdditionalLocalWallet,
} from '../../src/services/wallet';
import {
  getRecoveryPasskey,
  createRecoveryPasskey,
} from '../../src/services/passkeyRecovery/provider';
import {
  recoverWithPasskey,
  linkPasskeyBackup,
  getPasskeyStatus,
} from '../../src/services/passkeyRecovery';
import { encryptRecovery } from '../../src/services/passkeyRecovery/crypto';
import {
  importWalletSecret,
  addressOfLocalSecret,
} from '../../src/services/localWalletKeys';
import { PASSKEY_RP_ID } from '../../src/config/passkey';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
const first = importWalletSecret(
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
);
const second = importWalletSecret(bs58.encode(Keypair.generate().secretKey));
const firstAddress = addressOfLocalSecret(first),
  secondAddress = addressOfLocalSecret(second);
const ids = ['passkey_credential_first_123', 'passkey_credential_second_456'];
const bytes = new Uint8Array(32).fill(9);
const credential = (id: string) => ({
  credentialId: id,
  prf: new Uint8Array(bytes),
});
const stored = (index: number) => {
  const secret = index ? second : first,
    address = index ? secondAddress : firstAddress;
  return {
    walletAddress: address,
    rpId: PASSKEY_RP_ID,
    blob: encryptRecovery(secret, bytes, ids[index], address),
  };
};
beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
  (getWalletSession as jest.Mock).mockReturnValue(null);
  (openAdditionalLocalWallet as jest.Mock).mockResolvedValue({});
});
it('restores the exact account selected in the native passkey picker after reinstall, for either saved credential', async () => {
  (getRecoveryPasskey as jest.Mock)
    .mockResolvedValueOnce(credential(ids[0]))
    .mockResolvedValueOnce(credential(ids[1]));
  (supabase.functions.invoke as jest.Mock).mockImplementation(
    async (_name, { body }) => ({
      data: stored(ids.indexOf(body.credentialId)),
      error: null,
    }),
  );
  await recoverWithPasskey();
  await recoverWithPasskey();
  expect(openAdditionalLocalWallet).toHaveBeenNthCalledWith(
    1,
    first,
    firstAddress,
  );
  expect(openAdditionalLocalWallet).toHaveBeenNthCalledWith(
    2,
    second,
    secondAddress,
  );
  expect((await getPasskeyStatus(firstAddress)).linked).toBe(true);
  expect((await getPasskeyStatus(secondAddress)).linked).toBe(true);
});
it('never opens a different wallet when the selected credential has no encrypted backup', async () => {
  const chosen = credential(ids[1]);
  (getRecoveryPasskey as jest.Mock).mockResolvedValue(chosen);
  (supabase.functions.invoke as jest.Mock).mockResolvedValue({
    data: null,
    error: {
      context: {
        status: 404,
        json: async () => ({ error: 'Recovery backup unavailable' }),
      },
    },
  });
  await expect(recoverWithPasskey()).rejects.toThrow(
    'recovery phrase or private key',
  );
  expect(openAdditionalLocalWallet).not.toHaveBeenCalled();
  expect(chosen.prf.every(byte => byte === 0)).toBe(true);
});
it('rejects another credential’s ciphertext even if the service returns it', async () => {
  (getRecoveryPasskey as jest.Mock).mockResolvedValue(credential(ids[1]));
  (supabase.functions.invoke as jest.Mock).mockResolvedValue({
    data: stored(0),
    error: null,
  });
  await expect(recoverWithPasskey()).rejects.toThrow('Could not unlock');
  expect(openAdditionalLocalWallet).not.toHaveBeenCalled();
});
it('keeps a PRF-encrypted device backup when upload fails and reuses the same credential on retry', async () => {
  (getWalletSession as jest.Mock).mockReturnValue({
    kind: 'embedded',
    address: firstAddress,
  });
  (readLocalWallet as jest.Mock).mockResolvedValue({
    address: firstAddress,
    secret: first,
  });
  (createRecoveryPasskey as jest.Mock).mockResolvedValueOnce(
    credential(ids[0]),
  );
  (getRecoveryPasskey as jest.Mock).mockImplementation(async () =>
    credential(ids[0]),
  );
  (supabase.functions.invoke as jest.Mock).mockResolvedValue({
    error: new Error('offline'),
  });
  const status = await linkPasskeyBackup();
  expect(status.linked).toBe(false);
  expect(status.deviceBackup).toBe(true);
  await linkPasskeyBackup();
  expect(createRecoveryPasskey).toHaveBeenCalledTimes(1);
  expect(getRecoveryPasskey).toHaveBeenCalledWith(ids[0]);
  const cached = await AsyncStorage.getItem(
    `@tappay_passkey_blob_v2:devnet:${ids[0]}`,
  );
  expect(cached).not.toContain('abandon');
  (getWalletSession as jest.Mock).mockReturnValue(null);
  (supabase.functions.invoke as jest.Mock).mockClear();
  await recoverWithPasskey();
  expect(openAdditionalLocalWallet).toHaveBeenCalledWith(first, firstAddress);
  expect(supabase.functions.invoke).not.toHaveBeenCalled();
});
