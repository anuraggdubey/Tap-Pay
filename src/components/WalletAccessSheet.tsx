import React, { useState, useEffect } from 'react';
import {
  Modal,
  Text,
  TextInput,
  ScrollView,
  Alert,
  ActivityIndicator,
  StyleSheet,
  AppState,
} from 'react-native';
import { useTheme } from '../context/ThemeContext';
import PressableScale from './PressableScale';
import {
  newWalletSecret,
  importWalletSecret,
  addressOfLocalSecret,
  exportLocalSecretKey,
  DEFAULT_DERIVATION_PATH,
  type LocalWalletSecret,
} from '../services/localWalletKeys';
import {
  installLocalWallet,
  openAdditionalLocalWallet,
} from '../services/wallet';
import { localWalletInfo } from '../services/localWalletStore';
import {requestUsernameOnboarding} from '../services/walletProfiles';
import WalletRecoveryDetails, {
  type WalletRecoveryData,
} from './WalletRecoveryDetails';

export default function WalletAccessSheet({
  mode,
  onClose,
  importKind = 'phrase',
}: {
  mode: 'create' | 'import' | null;
  importKind?: 'phrase' | 'key';
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const [input, setInput] = useState(''),
    [path, setPath] = useState(DEFAULT_DERIVATION_PATH),
    [passphrase, setPassphrase] = useState('');
  const [draft, setDraft] = useState<LocalWalletSecret | null>(null),
    [preview, setPreview] = useState(''),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false);
  const [recoveryData, setRecoveryData] = useState<WalletRecoveryData | null>(
    null,
  );
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        setInput('');
        setPassphrase('');
        setDraft(null);
        setRecoveryData(null);
        setPreview('');
        setSaved(false);
      }
    });
    return () => subscription.remove();
  }, []);
  const close = () => {
    if (busy) return;
    setInput('');
    setPassphrase('');
    setDraft(null);
    setRecoveryData(null);
    setPreview('');
    setSaved(false);
    onClose();
  };
  const prepare = () => {
    try {
      const secret =
        mode === 'create'
          ? newWalletSecret()
          : importWalletSecret(input, path, passphrase);
      if (
        mode === 'import' &&
        ((importKind === 'phrase' && secret.kind !== 'mnemonic') ||
          (importKind === 'key' && secret.kind !== 'secretKey'))
      )
        throw new Error(
          importKind === 'phrase'
            ? 'Enter a recovery phrase for this import method.'
            : 'Enter a Solana private key for this import method.',
        );
      setPreview(addressOfLocalSecret(secret));
      setRecoveryData(
        mode === 'create'
          ? {
              ...(secret.kind === 'mnemonic'
                ? { phrase: secret.value, path: secret.path }
                : {}),
              privateKey: exportLocalSecretKey(secret),
            }
          : null,
      );
      setDraft(secret);
      setInput('');
      setPassphrase('');
    } catch (error) {
      Alert.alert('Wallet import', (error as Error).message);
    }
  };
  const finish = async () => {
    if (!draft || busy || (mode === 'create' && !saved)) return;
    setBusy(true);
    try {
      const existing = await localWalletInfo();
      if (mode === 'create') await requestUsernameOnboarding(preview);
      if (existing) await openAdditionalLocalWallet(draft, preview);
      else await installLocalWallet(draft, preview);
      setDraft(null);
      setRecoveryData(null);
      setInput('');
      setPassphrase('');
      onClose();
    } catch (error) {
      Alert.alert('Wallet setup', (error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const button = (label: string, action: () => void, disabled = false) => (
    <PressableScale
      onPress={action}
      disabled={disabled || busy}
      accessibilityLabel={label}
      style={[
        s.button,
        { backgroundColor: colors.text, opacity: disabled ? 0.5 : 1 },
      ]}
    >
      <Text
        style={{ color: colors.background, fontSize: 14, fontWeight: '600' }}
      >
        {label}
      </Text>
    </PressableScale>
  );
  return (
    <Modal visible={!!mode} animationType="slide" onRequestClose={close}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          s.content,
          { backgroundColor: colors.background },
        ]}
      >
        <Text style={[s.title, { color: colors.text }]}>
          {mode === 'create'
            ? 'Create TapPay Wallet'
            : importKind === 'phrase'
            ? 'Import Secret Passphrase'
            : 'Import Private Key'}
        </Text>
        <Text style={{ color: colors.textMuted }}>
          Your wallet stays encrypted on this phone. Fingerprint, face unlock or
          your phone screen lock protects login and signing.
        </Text>
        {!draft ? (
          <>
            {mode === 'import' && (
              <>
                <Text style={{ color: colors.text }}>
                  {importKind === 'phrase'
                    ? '12 or 24-word recovery phrase'
                    : 'Solana private key'}
                </Text>
                <TextInput
                  accessibilityLabel="Recovery phrase or Solana secret key"
                  value={input}
                  onChangeText={setInput}
                  secureTextEntry
                  multiline={false}
                  autoCapitalize="none"
                  autoCorrect={false}
                  spellCheck={false}
                  textContentType="none"
                  importantForAutofill="no"
                  style={[
                    s.input,
                    { color: colors.text, borderColor: colors.border },
                  ]}
                />
                <Text style={{ color: colors.textMuted }}>
                  Use a valid English recovery phrase, base58 Solana secret key,
                  or 64-byte JSON keypair. An Ethereum private key does not
                  restore an Ethereum account on Solana.
                </Text>
                <Text style={{ color: colors.text }}>
                  Solana derivation path
                </Text>
                <TextInput
                  accessibilityLabel="Solana derivation path"
                  value={path}
                  onChangeText={setPath}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[
                    s.input,
                    { color: colors.text, borderColor: colors.border },
                  ]}
                />
                <Text style={{ color: colors.textMuted }}>
                  Phantom account 1: m/44'/501'/0'/0'. Change the account index
                  or path if your wallet used another Solana account.
                </Text>
                <TextInput
                  accessibilityLabel="Optional BIP39 passphrase"
                  placeholder="BIP39 passphrase (optional)"
                  placeholderTextColor={colors.textMuted}
                  secureTextEntry
                  value={passphrase}
                  onChangeText={setPassphrase}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[
                    s.input,
                    { color: colors.text, borderColor: colors.border },
                  ]}
                />
              </>
            )}
            {button(
              mode === 'create'
                ? 'Generate recovery phrase'
                : 'Preview wallet address',
              prepare,
            )}
          </>
        ) : (
          <>
            {mode === 'create' && (
              <>
                <Text style={{ color: colors.text }}>
                  Write down all 24 words in order. Anyone with them controls
                  this wallet. Keep a phrase backup even after linking a
                  recovery passkey.
                </Text>
                {recoveryData && <WalletRecoveryDetails data={recoveryData} />}
                {button(
                  saved ? 'Phrase saved ✓' : 'I have saved my recovery phrase',
                  () => setSaved(!saved),
                )}
              </>
            )}
            <Text style={{ color: colors.text }}>
              Confirm this is your intended Solana address
            </Text>
            <Text
              selectable
              style={{ color: colors.text, fontFamily: 'monospace' }}
            >
              {preview}
            </Text>
            <Text style={{ color: colors.textMuted }}>
              An imported phrase can produce multiple accounts. Compare the
              address with your other wallet before continuing.
            </Text>
            {button(
              'Protect and open this wallet',
              () => void finish(),
              mode === 'create' && !saved,
            )}
            {mode === 'import' &&
              button('Choose another account or path', () => {
                setDraft(null);
                setPreview('');
              })}
          </>
        )}
        {busy && <ActivityIndicator color={colors.accent} />}
        {button('Cancel', close)}
      </ScrollView>
    </Modal>
  );
}
const s = StyleSheet.create({
  content: {
    flexGrow: 1,
    padding: 24,
    paddingTop: 60,
    paddingBottom: 48,
    gap: 18,
  },
  title: { fontSize: 21, lineHeight: 30, fontWeight: '700' },
  input: { borderWidth: 1, borderRadius: 14, padding: 14, fontSize: 13 },
  secret: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 20,
    fontSize: 17,
    lineHeight: 30,
  },
  button: { padding: 17, borderRadius: 24, alignItems: 'center' },
});
