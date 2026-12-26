import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import { useTheme } from '../context/ThemeContext';
import { APP_IDENTITY } from '../config/solana';
import { getPrices, PriceSnapshot } from '../services/prices';
import PressableScale from '../components/PressableScale';
const VERSION = require('../../package.json').version as string;
const TITLES = {
  terms: 'Terms & Conditions',
  privacy: 'Privacy Policy',
  updates: 'Check for Updates',
  releases: 'What’s New',
  market: 'Market Data',
};
const TERMS = [
  [
    'Using TapPay',
    'TapPay lets you create or connect a Solana wallet and request or send payments by NFC, username, address, or QR. This build uses Solana devnet. Devnet tokens are for testing and have no monetary value.',
  ],
  [
    'Your wallet',
    'You control your wallet. Keep your recovery phrase and private key safe and verify your backup. Device biometrics or screen lock protect wallet access. Losing your device and backups can prevent recovery.',
  ],
  [
    'Approving a payment',
    'Check the recipient, network, token, amount, and fee before approving. Usernames may change ownership. Confirm the current recipient before paying again. A submitted blockchain transaction cannot be reversed by TapPay.',
  ],
  [
    'Fees and availability',
    'Solana charges network fees in SOL. Token account creation may require rent in addition to the network fee. Network availability and third-party wallet or market services may vary. Price estimates can change.',
  ],
  [
    'Responsible use',
    'Use TapPay only with wallets you own or are authorized to use. Do not use the service for fraud, unauthorized access, or unlawful transfers.',
  ],
  [
    'Support',
    'Visit the TapPay website for project information and support resources. These terms describe this application and its current testing network.',
  ],
];
const PRIVACY = [
  [
    'Wallet data',
    'Your public wallet address and public blockchain transactions are visible on Solana. TapPay stores payment history on your device and can retrieve public activity from the configured RPC provider.',
  ],
  [
    'Protected keys',
    'Device wallet secrets use native protected storage. External wallets manage their own keys. Optional passkey recovery stores an encrypted backup; recovery depends on your passkey provider.',
  ],
  [
    'Connected services',
    'Username lookups, blockchain requests, and market prices use the configured services. Requests can disclose public addresses and connection metadata to those services.',
  ],
  [
    'Your choices',
    'You can log out, remove a device wallet after making a backup, and control sounds and appearance in Settings. Removing local data does not erase public blockchain records.',
  ],
];
export default function AppInfoScreen({
  route,
  navigation,
}: NativeStackScreenProps<RootStackParamList, 'AppInfo'>) {
  const page = route.params.page,
    { colors } = useTheme();
  const [prices, setPrices] = useState<PriceSnapshot | null>(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState('');
  useEffect(
    () => navigation.setOptions({ title: TITLES[page] }),
    [navigation, page],
  );
  const load = async () => {
    setLoading(true);
    setError('');
    try {
      setPrices(await getPrices());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    if (page === 'market') void load();
  }, [page]);
  const heading = (text: string) => (
    <Text
      style={{
        fontSize: 18,
        fontWeight: '700',
        color: colors.text,
        marginBottom: 10,
      }}
    >
      {text}
    </Text>
  );
  const paragraph = (text: string) => (
    <Text
      style={{
        fontSize: 13,
        lineHeight: 23,
        color: colors.textMuted,
        marginBottom: 24,
      }}
    >
      {text}
    </Text>
  );
  const button = (label: string, action: () => void) => (
    <PressableScale
      onPress={action}
      contentStyle={{
        backgroundColor: colors.text,
        borderRadius: 28,
        padding: 17,
        alignItems: 'center',
        marginTop: 12,
      }}
    >
      <Text
        style={{ color: colors.background, fontSize: 14, fontWeight: '600' }}
      >
        {label}
      </Text>
    </PressableScale>
  );
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 24, paddingBottom: 40 }}
    >
      {(page === 'terms' || page === 'privacy') &&
        (page === 'terms' ? TERMS : PRIVACY).map(([title, body]) => (
          <View key={title}>
            {heading(title)}
            {paragraph(body)}
          </View>
        ))}
      {page === 'releases' && (
        <>
          {heading(`TapPay ${VERSION}`)}
          {paragraph(
            'A simpler way to pay. The refreshed home puts frequent recipients within reach. Send by tap, username, or address; browse a clean payment history; copy transaction IDs and share compact receipts. Device wallets support protected biometric access and recovery backups.',
          )}
          {paragraph('Your installed build uses Solana devnet for testing.')}
        </>
      )}
      {page === 'updates' && (
        <>
          {heading(`Installed version ${VERSION}`)}
          {paragraph(
            'Automatic update checking is not configured for this build. Visit the official TapPay download page to check release availability. Your wallet and recovery backup stay on your device.',
          )}
          {button(
            'View official downloads',
            () =>
              void Linking.openURL(`${APP_IDENTITY.uri}/download`).catch(() =>
                setError('Unable to open the download page.'),
              ),
          )}
        </>
      )}
      {page === 'market' && (
        <>
          {heading('Live market rates')}
          {paragraph(
            'Market reference prices in USD and INR. Devnet balances have no monetary value.',
          )}
          {loading && <ActivityIndicator color={colors.text} />}
          {prices && (
            <>
              {[
                ['Solana', prices.solana],
                ['USD Coin', prices['usd-coin']],
              ].map(([name, rate]) => (
                <View
                  key={String(name)}
                  style={{
                    paddingVertical: 18,
                    borderBottomWidth: 1,
                    borderColor: colors.separator,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 16,
                      fontWeight: '600',
                      color: colors.text,
                    }}
                  >
                    {String(name)}
                  </Text>
                  <Text
                    style={{
                      fontSize: 14,
                      color: colors.textMuted,
                      marginTop: 8,
                    }}
                  >
                    ${(rate as PriceSnapshot['solana']).usd} · ₹
                    {(rate as PriceSnapshot['solana']).inr}
                  </Text>
                </View>
              ))}
              {paragraph(
                `${prices.stale ? 'Stale prices · ' : ''}Updated ${new Date(
                  prices.updatedAt,
                ).toLocaleString()}`,
              )}
              <Text
                accessibilityRole="link"
                style={{ color: colors.text }}
                onPress={() => void Linking.openURL(prices.attributionUrl)}
              >
                {prices.attribution}
              </Text>
            </>
          )}
          {button('Refresh rates', () => void load())}
        </>
      )}
      {!!error && (
        <Text
          accessibilityRole="alert"
          style={{ color: colors.danger, marginTop: 20 }}
        >
          {error}
        </Text>
      )}
    </ScrollView>
  );
}
