import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Alert,
  StatusBar,
} from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import { useWallet } from '../context/WalletContext';
import DetailIcon from '../components/DetailIcon';
import BrandLogo from '../components/BrandLogo';
import PressableScale from '../components/PressableScale';
import WalletAccessSheet from '../components/WalletAccessSheet';
import { Sheet, ChoiceRow } from '../components/ReferenceUI';
import {
  localWalletInfo,
  listLocalWallets,
  type LocalWalletInfo,
} from '../services/localWalletStore';
import { unlockLocalWallet } from '../services/wallet';
import { savedWalletUsernames } from '../services/walletProfiles';
import { recoverWithPasskey } from '../services/passkeyRecovery';
import { truncateAddress } from '../utils/format';
import { WalletIcon, FingerprintIcon } from '../components/OnboardingIcons';
export default function WalletSetupScreen() {
  const insets = useSafeAreaInsets(),
    { connect } = useWallet(),
    navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [hasLocal, setHasLocal] = useState(false),
    [loading, setLoading] = useState(false),
    [importOpen, setImportOpen] = useState(false),
    [accountOpen, setAccountOpen] = useState(false),
    [accounts, setAccounts] = useState<LocalWalletInfo[]>([]),
    [accountNames, setAccountNames] = useState<Record<string, string | null>>(
      {},
    ),
    [mode, setMode] = useState<'create' | 'import' | null>(null),
    [importKind, setImportKind] = useState<'phrase' | 'key'>('phrase');
  useEffect(() => {
    void listLocalWallets()
      .then(setAccounts)
      .catch(() => {});
    void localWalletInfo()
      .then(value => setHasLocal(!!value))
      .catch(() => setHasLocal(true));
  }, []);
  useEffect(() => {
    let live = true;
    void savedWalletUsernames(accounts.map(account => account.address))
      .then(names => {
        if (live) setAccountNames(names);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [accounts, accountOpen]);
  const run = async (action: () => Promise<unknown>) => {
    if (loading) return;
    setLoading(true);
    try {
      await action();
    } catch (e) {
      const message = (e as Error).message;
      if (message.startsWith('This saved passkey has no encrypted'))
        Alert.alert('Passkey backup not found', message, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Import wallet', onPress: () => setImportOpen(true) },
        ]);
      else Alert.alert('Wallet access', message);
    } finally {
      setLoading(false);
    }
  };
  const biometrics = () => {
    if (accounts.length) setAccountOpen(true);
    else void run(recoverWithPasskey);
  };
  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" />
      <View pointerEvents="none" style={s.rings}>
        <Svg width="100%" height="100%" viewBox="0 0 400 600">
          {[75, 140, 205, 270].map(r => (
            <Circle
              key={r}
              cx="405"
              cy="170"
              r={r}
              stroke="#202327"
              strokeWidth="1"
              fill="none"
            />
          ))}
        </Svg>
      </View>
      <ScrollView
        bounces={false}
        contentContainerStyle={[
          s.content,
          { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 22 },
        ]}
      >
        <BrandLogo size={30} showWordmark color="#FFF" />
        <View style={{ flexGrow: 1, minHeight: 110 }} />
        <Text style={s.headline}>Tap. Pay.{'\n'}Onchain.</Text>
        <Text style={s.subtitle}>
          Crypto and local payments, with a simple tap.
        </Text>
        <View style={{ gap: 12, marginTop: 28 }}>
          <PressableScale
            disabled={loading}
            onPress={() =>
              hasLocal ? void run(unlockLocalWallet) : setMode('create')
            }
            contentStyle={[s.button, { backgroundColor: '#FFF' }]}
          >
            <Text style={[s.buttonText, { color: '#0D0F11' }]}>
              {hasLocal ? 'Unlock TapPay' : 'Create with TapPay'} →
            </Text>
            {loading && <ActivityIndicator color="#0D0F11" />}
          </PressableScale>
          <PressableScale
            disabled={loading}
            onPress={() => setImportOpen(true)}
            contentStyle={s.button}
          >
            <WalletIcon size={22} color="#FFF" />
            <Text style={s.buttonText}>
              {hasLocal ? 'Add or import wallet' : 'Import Wallet'}
            </Text>
          </PressableScale>
          <PressableScale
            disabled={loading}
            onPress={biometrics}
            contentStyle={s.button}
          >
            <FingerprintIcon size={24} color="#FFF" />
            <Text style={s.buttonText}>Use Biometrics</Text>
          </PressableScale>
        </View>
        <Text style={s.legal}>
          By continuing, you agree to TapPay’s{' '}
          <Text
            accessibilityRole="link"
            onPress={() => navigation.navigate('AppInfo', { page: 'terms' })}
          >
            Terms of Service
          </Text>{' '}
          and{' '}
          <Text
            accessibilityRole="link"
            onPress={() => navigation.navigate('AppInfo', { page: 'privacy' })}
          >
            Privacy Policy
          </Text>
          .
        </Text>
      </ScrollView>
      <Sheet
        dark
        visible={accountOpen}
        title="Choose a wallet"
        onClose={() => setAccountOpen(false)}
      >
        {accounts.map(account => (
          <ChoiceRow
            key={account.address}
            dark
            title={
              accountNames[account.address]
                ? `@${accountNames[account.address]}`
                : truncateAddress(account.address, 7, 5)
            }
            subtitle={
              accountNames[account.address]
                ? `${truncateAddress(
                    account.address,
                    7,
                    5,
                  )} · Saved on this phone`
                : 'Saved on this phone · Unlock with biometrics'
            }
            icon={<WalletIcon size={22} color="#FFF" />}
            onPress={() => {
              setAccountOpen(false);
              void run(() => unlockLocalWallet(account.address));
            }}
          />
        ))}
        <ChoiceRow
          dark
          title="Choose a saved passkey"
          subtitle="Restore the wallet linked to your selected passkey"
          icon={<FingerprintIcon size={22} color="#FFF" />}
          onPress={() => {
            setAccountOpen(false);
            void run(recoverWithPasskey);
          }}
        />
      </Sheet>
      <Sheet
        dark
        visible={importOpen}
        title="Import Wallet"
        onClose={() => setImportOpen(false)}
      >
        {hasLocal && (
          <ChoiceRow
            dark
            title="Create another wallet"
            subtitle="Keep your existing wallets on this phone"
            icon={<WalletIcon size={22} color="#FFF" />}
            onPress={() => {
              setImportOpen(false);
              setMode('create');
            }}
          />
        )}
        <ChoiceRow
          dark
          title="Import with Secret Passphrase"
          subtitle="12 or 24-word recovery phrase"
          icon={<DetailIcon name="phrase" color="#FFF" />}
          onPress={() => {
            setImportOpen(false);
            setImportKind('phrase');
            setMode('import');
          }}
        />
        <ChoiceRow
          dark
          title="Import with Private Key"
          subtitle="Paste your Solana private key"
          icon={<DetailIcon name="key" color="#FFF" />}
          onPress={() => {
            setImportOpen(false);
            setImportKind('key');
            setMode('import');
          }}
        />
        <ChoiceRow
          dark
          title="Import External Wallet"
          subtitle="Connect Phantom or another wallet"
          icon={<DetailIcon name="plug" color="#FFF" />}
          onPress={() => {
            setImportOpen(false);
            void run(connect);
          }}
        />
      </Sheet>
      <WalletAccessSheet
        key={`${mode}-${importKind}`}
        mode={mode}
        importKind={importKind}
        onClose={() => setMode(null)}
      />
    </View>
  );
}
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#090B0D' },
  rings: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: '100%',
    height: '65%',
  },
  content: { flexGrow: 1, paddingHorizontal: 24 },
  headline: {
    fontSize: 49,
    lineHeight: 54,
    fontWeight: '700',
    letterSpacing: -2.2,
    color: '#FFF',
  },
  subtitle: { fontSize: 14, lineHeight: 23, color: '#8B9099', marginTop: 24 },
  button: {
    minHeight: 56,
    borderRadius: 32,
    backgroundColor: '#141619',
    borderWidth: 1,
    borderColor: '#292C32',
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  buttonText: { fontSize: 15, fontWeight: '600', color: '#FFF' },
  legal: {
    fontSize: 12,
    lineHeight: 18,
    color: '#767C85',
    textAlign: 'center',
    marginTop: 22,
  },
  importGlyph: { fontSize: 22, color: '#FFF' },
});
