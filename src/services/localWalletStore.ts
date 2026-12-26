import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import { NativeModules, Platform } from 'react-native';
import {
  addressOfLocalSecret,
  type LocalWalletSecret,
} from './localWalletKeys';

const SERVICE = 'tappay.solana.local-wallet.v1';
const META = '@tappay_local_wallet_v1';
const ACCOUNTS = '@tappay_local_wallet_accounts_v2';
export interface LocalWalletInfo {
  address: string;
  kind: LocalWalletSecret['kind'];
  biometricProtected: true;
  keyService?: string;
}
const keyService = (info?: LocalWalletInfo | null) => {
  const service = info?.keyService || SERVICE;
  const accountServices = info
    ? [
        `${SERVICE}.account.${info.address}.stage1`,
        `${SERVICE}.account.${info.address}.stage2`,
      ]
    : [];
  if (
    ![
      SERVICE,
      `${SERVICE}.stage1`,
      `${SERVICE}.stage2`,
      ...accountServices,
    ].includes(service)
  )
    throw new Error('Invalid secure wallet storage reference');
  return service;
};
let saving = false;

export async function listLocalWallets(): Promise<LocalWalletInfo[]> {
  const raw = await AsyncStorage.getItem(ACCOUNTS);
  const rows: LocalWalletInfo[] = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(rows)) throw new Error('Saved wallet list is invalid');
  const active = await AsyncStorage.getItem(META);
  const merged = new Map(
    rows.map(row => {
      keyService(row);
      return [row.address, row] as const;
    }),
  );
  if (active) {
    const info = JSON.parse(active) as LocalWalletInfo;
    keyService(info);
    merged.set(info.address, info);
  }
  return [...merged.values()];
}

export async function localWalletInfo(): Promise<LocalWalletInfo | null> {
  const raw = await AsyncStorage.getItem(META);
  if (!raw) {
    // A metadata write interrupted after Keychain creation must not permit overwrite.
    if (await Keychain.hasGenericPassword({ service: SERVICE }))
      throw new Error(
        'A protected wallet exists. Unlock it before creating another wallet.',
      );
    return null;
  }
  return JSON.parse(raw) as LocalWalletInfo;
}

export async function saveLocalWallet(
  secret: LocalWalletSecret,
  expectedAddress?: string,
  restoreSameAccount = false,
  allowAdditionalAccount = false,
): Promise<LocalWalletInfo> {
  if (saving) throw new Error('A wallet operation is already running');
  saving = true;
  try {
    const existing = await localWalletInfo();
    if (existing && !restoreSameAccount && !allowAdditionalAccount)
      throw new Error(
        'A wallet already exists on this device. Log in to it or explicitly remove it first.',
      );
    if (
      Platform.OS === 'android' &&
      !(await NativeModules.DeviceAuth?.isDeviceSecure())
    )
      throw new Error(
        'Set a phone screen lock and enroll fingerprint or face unlock before storing a wallet.',
      );
    const address = addressOfLocalSecret(secret);
    if (expectedAddress && expectedAddress !== address)
      throw new Error('Recovered wallet does not match the backup account');
    if (existing && existing.address !== address && !allowAdditionalAccount)
      throw new Error(
        'Another wallet exists on this device. Remove it explicitly before importing a different account.',
      );
    const accounts = await listLocalWallets();
    const prior = accounts.find(account => account.address === address);
    const previousService = prior ? keyService(prior) : undefined;
    const prefix =
      previousService?.startsWith(`${SERVICE}.account.`) ||
      (allowAdditionalAccount && (!existing || existing.address !== address))
        ? `${SERVICE}.account.${address}`
        : SERVICE;
    const nextService =
      previousService || restoreSameAccount || allowAdditionalAccount
        ? previousService === `${prefix}.stage1`
          ? `${prefix}.stage2`
          : `${prefix}.stage1`
        : SERVICE;
    const saved = await Keychain.setGenericPassword(
      'solana-wallet',
      JSON.stringify({ address, secret }),
      {
        service: nextService,
        accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        accessControl:
          Keychain.ACCESS_CONTROL.BIOMETRY_CURRENT_SET_OR_DEVICE_PASSCODE,
        storage: Keychain.STORAGE_TYPE.AES_GCM,
        authenticationPrompt: { title: 'Protect your TapPay wallet' },
      },
    );
    if (!saved)
      throw new Error('Could not protect this wallet in secure storage');
    const info: LocalWalletInfo = {
      address,
      kind: secret.kind,
      biometricProtected: true,
      keyService: nextService,
    };
    await AsyncStorage.setItem(
      ACCOUNTS,
      JSON.stringify([
        ...accounts.filter(account => account.address !== address),
        info,
      ]),
    );
    await AsyncStorage.setItem(META, JSON.stringify(info));
    // Commit the new protected entry before retiring an old/inaccessible one.
    if (previousService && previousService !== nextService)
      await Keychain.resetGenericPassword({ service: previousService });
    return info;
  } finally {
    saving = false;
  }
}

export async function readLocalWallet(
  title: string,
  expectedAddress?: string,
): Promise<{ address: string; secret: LocalWalletSecret }> {
  const raw = await AsyncStorage.getItem(META);
  const selected = expectedAddress
    ? (await listLocalWallets()).find(
        account => account.address === expectedAddress,
      )
    : raw
    ? (JSON.parse(raw) as LocalWalletInfo)
    : undefined;
  if (expectedAddress && !selected)
    throw new Error('This wallet is not saved on this phone');
  const service = keyService(selected);
  const stored = await Keychain.getGenericPassword({
    service,
    accessControl:
      Keychain.ACCESS_CONTROL.BIOMETRY_CURRENT_SET_OR_DEVICE_PASSCODE,
    authenticationPrompt: { title, cancel: 'Cancel' },
  });
  if (!stored) throw new Error('No protected TapPay wallet found');
  const value = JSON.parse(stored.password) as {
    address: string;
    secret: LocalWalletSecret;
  };
  if (
    addressOfLocalSecret(value.secret) !== value.address ||
    (selected && selected.address !== value.address) ||
    (expectedAddress && value.address !== expectedAddress)
  )
    throw new Error('Wallet account does not match this operation');
  // Also repairs metadata if the initial installation was interrupted.
  await AsyncStorage.setItem(
    META,
    JSON.stringify({
      address: value.address,
      kind: value.secret.kind,
      biometricProtected: true,
      keyService: service,
    }),
  );
  return value;
}

/** Explicit forget only. Normal logout must not delete keys, backups or history. */
export async function forgetLocalWallet(): Promise<void> {
  const wallet = await readLocalWallet('Confirm removal of this device wallet');
  const info = await localWalletInfo();
  const prefix = info?.keyService?.startsWith(`${SERVICE}.account.`)
    ? `${SERVICE}.account.${wallet.address}`
    : SERVICE;
  for (const service of [prefix, `${prefix}.stage1`, `${prefix}.stage2`])
    await Keychain.resetGenericPassword({ service });
  const remaining = (await listLocalWallets()).filter(
    account => account.address !== wallet.address,
  );
  await AsyncStorage.setItem(ACCOUNTS, JSON.stringify(remaining));
  if (remaining.length)
    await AsyncStorage.setItem(META, JSON.stringify(remaining[0]));
  else await AsyncStorage.removeItem(META);
}
