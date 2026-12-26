import React, { useMemo, useState, useEffect } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  View,
  NativeModules,
  AppState,
} from 'react-native';
import * as Keychain from 'react-native-keychain';
import { useWallet } from '../context/WalletContext';
import { useTheme } from '../context/ThemeContext';
import { Group, Row, tileColors } from '../components/IosList';
import AmbientBackground from '../components/AmbientBackground';
import PressableScale from '../components/PressableScale';
import type { AppColors } from '../theme';
import { getWalletSession } from '../services/wallet';
import {
  getPasskeyStatus,
  linkPasskeyBackup,
  removePasskeyBackup,
  type PasskeyStatus,
} from '../services/passkeyRecovery';
export default function PasskeyRecoveryScreen() {
  const { address } = useWallet(),
    { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [busy, setBusy] = useState(false),
    [status, setStatus] = useState<PasskeyStatus>({ linked: false });
  const available = getWalletSession()?.kind === 'embedded';
  const [biometry, setBiometry] = useState('Screen lock');
  useEffect(() => {
    const update = () => {
      void Keychain.getSupportedBiometryType()
        .then(value => setBiometry(value || 'Screen lock'))
        .catch(() => setBiometry('Screen lock'));
    };
    update();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') update();
    });
    return () => listener.remove();
  }, []);
  useEffect(() => {
    let active = true;
    setStatus({ linked: false });
    if (address)
      void getPasskeyStatus(address).then(value => {
        if (active) setStatus(value);
      });
    return () => {
      active = false;
    };
  }, [address]);
  const link = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await linkPasskeyBackup();
      setStatus(result);
      if (!result.linked) {
        Alert.alert(
          'Online backup not verified',
          result.syncError ||
            'Saved on this phone. Keep your recovery phrase and retry before reinstalling.',
        );
        return;
      }
      Alert.alert(
        'Recovery backup verified',
        'Your encrypted wallet backup is linked to this passkey. Keep access to your passkey provider and your recovery phrase backup.',
      );
    } catch (error) {
      Alert.alert('Recovery not linked', (error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const confirmLink = () =>
    Alert.alert(
      'Back up with a passkey',
      'Your passkey provider will ask for fingerprint, face or screen lock. Only an encrypted wallet backup is uploaded. Keep your recovery phrase: losing both it and your recovery passkey means losing access.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Create recovery backup', onPress: () => void link() },
      ],
    );
  const remove = () =>
    Alert.alert(
      'Remove this recovery backup?',
      'This removes the encrypted backup linked on this device. Your local wallet and payment history stay intact. Keep your recovery phrase.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove backup',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              if (address) {
                await removePasskeyBackup(address);
                setStatus({ linked: false });
              }
            } catch (error) {
              Alert.alert('Wallet connection', (error as Error).message);
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  const updated = status.updatedAt
    ? new Date(status.updatedAt).toLocaleDateString()
    : undefined;

  return (
    <View style={styles.container}>
      <AmbientBackground />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>⚿</Text>
          </View>
          <Text style={styles.title}>Wallet Recovery</Text>
          <Text style={styles.sub}>
            {available
              ? 'Fingerprint, face or screen lock protects this device wallet. Add a recovery passkey to unlock an encrypted backup after logout, reinstall or changing phones.'
              : 'Your external wallet manages its own keys and recovery. Passkey backup is available for a wallet created or imported into TapPay.'}
          </Text>
        </View>

        <Group title="Device authentication">
          <Row
            icon={{ bg: tileColors.green, glyph: '◉' }}
            title="Fingerprint / face unlock"
            value={biometry}
            subtitle="Enroll biometrics in your phone settings. Device screen lock remains available."
            onPress={() => {
              void NativeModules.DeviceAuth?.openBiometricSettings().catch(() =>
                Alert.alert(
                  'Device authentication',
                  'Open your phone Settings to enroll fingerprint or face unlock.',
                ),
              );
            }}
          />
        </Group>
        <Group title="Recovery backup">
          <Row
            icon={{
              bg: status.linked ? tileColors.green : tileColors.gray,
              glyph: status.linked ? '✓' : '–',
            }}
            title={
              !available
                ? 'External wallet'
                : status.linked
                ? 'Backup verified'
                : status.deviceBackup
                ? 'On this phone only'
                : 'Not set up'
            }
            subtitle={
              !available
                ? 'Manage recovery in your external wallet.'
                : status.linked && updated
                ? `Connected ${updated}`
                : status.syncError
            }
            chevron={false}
          />
        </Group>

        {available ? (
          <Group footer="The server stores ciphertext only. Recovery requires the same passkey from your passkey provider; biometric enrollment by itself cannot decrypt the backup.">
            <PressableScale
              onPress={confirmLink}
              disabled={busy || status.linked}
              accessibilityLabel="Wallet recovery instructions"
            >
              <View style={styles.action}>
                {busy ? (
                  <ActivityIndicator color={colors.accent} />
                ) : (
                  <Text style={styles.actionText}>
                    {status.linked
                      ? 'Recovery backup linked'
                      : status.deviceBackup
                      ? 'Retry online backup'
                      : 'Set Up Passkey Recovery'}
                  </Text>
                )}
              </View>
            </PressableScale>
            {status.linked ? (
              <PressableScale
                onPress={remove}
                disabled={busy}
                accessibilityLabel="Remove this recovery backup"
              >
                <View style={styles.action}>
                  <Text style={[styles.actionText, { color: colors.danger }]}>
                    Remove this recovery backup
                  </Text>
                </View>
              </PressableScale>
            ) : null}
          </Group>
        ) : null}

        <Group title="How it works">
          <Row
            title="Protected on this phone"
            subtitle="Fingerprint, supported face unlock or your device screen lock is required for wallet access and signing."
            chevron={false}
          />
          <Row
            title="Encrypted passkey backup"
            subtitle="A compatible passkey provider must support PRF. Keep its account and synced passkeys accessible on your next device."
            chevron={false}
          />
          <Row
            title="Log in to the same wallet"
            subtitle="Use Unlock Wallet on this phone or Recover with Passkey after reinstall. Your username and verified chain history belong to the exact Solana address."
            chevron={false}
          />
        </Group>
      </ScrollView>
    </View>
  );
}
function createStyles(c: AppColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    content: { padding: 20, paddingBottom: 48 },
    header: { alignItems: 'center', paddingVertical: 12, gap: 6 },
    badge: {
      width: 72,
      height: 72,
      borderRadius: 18,
      backgroundColor: '#0A84FF',
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeText: { fontSize: 30, color: '#FFFFFF' },
    title: { fontSize: 21, fontWeight: '700', color: c.text, marginTop: 6 },
    sub: {
      fontSize: 13,
      color: c.textMuted,
      textAlign: 'center',
      lineHeight: 21,
      maxWidth: 320,
    },
    action: {
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 50,
      paddingHorizontal: 16,
    },
    actionText: { fontSize: 15, color: c.accent },
  });
}
