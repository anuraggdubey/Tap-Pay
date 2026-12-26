/**
 * AccountInfoScreen — profile header, username (with claim), wallet address and
 * recovery data (phone-authentication protected) as iOS grouped lists.
 */

import React, {useState, useEffect, useRef, useMemo, useCallback} from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  ScrollView,
  Alert,
  Animated,
  ActivityIndicator,
  AppState,
} from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import {useFocusEffect} from '@react-navigation/native';
import {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useWallet} from '../context/WalletContext';
import {useTheme} from '../context/ThemeContext';
import {RootStackParamList} from '../navigation/AppNavigator';
import {triggerHaptic} from '../utils/haptics';
import {validateUsername} from '../utils/validation';
import {cacheWalletUsername} from '../services/walletProfiles';
import {
  resolveUsername,
  registerUsername,
  releaseUsername,
} from '../services/registry';
import AmbientBackground from '../components/AmbientBackground';
import {Group, Row, tileColors} from '../components/IosList';
import PressableScale from '../components/PressableScale';
import type {AppColors} from '../theme';
import {readLocalWallet} from '../services/localWalletStore';
import {getWalletSession} from '../services/wallet';
import {exportLocalSecretKey} from '../services/localWalletKeys';
import WalletRecoveryDetails, {type WalletRecoveryData} from '../components/WalletRecoveryDetails';

type Props = {
  navigation: NativeStackNavigationProp<RootStackParamList, 'AccountInfo'>;
};

export default function AccountInfoScreen(_props: Props) {
  const {address, username, refresh} = useWallet();
  const {colors} = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [showSecretKey, setShowSecretKey] = useState(false);
  const [recoveryData, setRecoveryData] = useState<WalletRecoveryData | null>(null);
  const unlockAttempt = useRef(0);
  const [copiedAddr, setCopiedAddr] = useState(false);
  const autoHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fadeAnim = useRef(new Animated.Value(0)).current;

  const [claimInput, setClaimInput] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [availability, setAvailability] = useState(
    'Pick a unique handle so people can pay you without an address.'
  );
  const claimingNow = useRef(false);
  useEffect(() => {
    const value = claimInput.trim().toLowerCase();
    let active = true;
    if (!value) {
      setAvailability(
        'Pick a unique handle so people can pay you without an address.'
      );
      return;
    }
    if (!validateUsername(value).valid) {
      setAvailability(validateUsername(value).error || 'Invalid username');
      return;
    }
    setAvailability('Checking username…');
    const timer = setTimeout(() => {
      void resolveUsername(value)
        .then(found => {
          if (active)
            setAvailability(
              found
                ? 'This username is already registered.'
                : 'Not currently registered. Ownership and cooldown are checked when you claim.'
            );
        })
        .catch(() => {
          if (active)
            setAvailability('Availability check unavailable. Try again.');
        });
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [claimInput]);

  const hideSecretKey = useCallback(() => {
    setShowSecretKey(false);
    setRecoveryData(null);
    fadeAnim.setValue(0);
  }, [fadeAnim]);

  useFocusEffect(useCallback(() => () => {
    unlockAttempt.current += 1;
    hideSecretKey();
  }, [hideSecretKey]));
  useEffect(() => {
    unlockAttempt.current += 1;
    hideSecretKey();
  }, [address, hideSecretKey]);

  useEffect(() => {
    if (showSecretKey) {
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 300,
        useNativeDriver: true,
      }).start();
      autoHideTimer.current = setTimeout(() => {
        hideSecretKey();
      }, 30000);
    }
    return () => {
      if (autoHideTimer.current) {
        clearTimeout(autoHideTimer.current);
      }
    };
  }, [showSecretKey, fadeAnim, hideSecretKey]);

  // Never leave the phrase on screen when the app is backgrounded.
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        hideSecretKey();
      }
    });
    return () => sub.remove();
  }, [hideSecretKey]);

  const copyAddress = () => {
    if (!address) {
      return;
    }
    triggerHaptic.impactMedium();
    Clipboard.setString(address);
    setCopiedAddr(true);
    setTimeout(() => setCopiedAddr(false), 2000);
  };

  const handleClaimUsername = async () => {
    if (claimingNow.current) return;
    const trimmed = claimInput.trim().toLowerCase();
    const validation = validateUsername(trimmed);
    if (!validation.valid) {
      triggerHaptic.notificationError();
      Alert.alert('Invalid Username', validation.error);
      return;
    }

    claimingNow.current = true;
    setClaiming(true);
    try {
      const existing = await resolveUsername(trimmed);
      if (existing) {
        setClaiming(false);
        triggerHaptic.notificationError();
        Alert.alert('Username Taken', `@${trimmed} is already registered.`);
        return;
      }

      await registerUsername(trimmed);
      if (address) await cacheWalletUsername(address, trimmed).catch(() => {});
      await refresh();
      triggerHaptic.notificationSuccess();
      setClaimInput('');
      Alert.alert('Success', `@${trimmed} is now your username!`);
    } catch (error) {
      triggerHaptic.notificationError();
      Alert.alert('Username not registered', (error as Error).message);
    } finally {
      claimingNow.current = false;
      setClaiming(false);
    }
  };

  const handleUnlockSecretKey = async () => {
    if (getWalletSession()?.kind !== 'embedded') {
      _props.navigation.navigate('PasskeyRecovery');
      return;
    }
    if (showSecretKey) {
      hideSecretKey();
      return;
    }
    const attempt = ++unlockAttempt.current;
    try {
      const wallet = await readLocalWallet(
        'Authenticate to show wallet recovery data',
        address || undefined
      );
      if (
        attempt !== unlockAttempt.current ||
        getWalletSession()?.address !== address ||
        AppState.currentState !== 'active'
      )
        throw new Error('Wallet access changed. Authenticate again.');
      setRecoveryData({
        ...(wallet.secret.kind === 'mnemonic' ? {
          phrase: wallet.secret.value,
          path: wallet.secret.path,
          hasPassphrase: !!wallet.secret.passphrase,
        } : {}),
        privateKey: exportLocalSecretKey(wallet.secret),
      });
      setShowSecretKey(true);
    } catch (error) {
      Alert.alert('Wallet recovery', (error as Error).message);
    }
  };

  return (
    <View style={styles.container}>
      <AmbientBackground />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>
              {(username || 'U').charAt(0).toUpperCase()}
            </Text>
          </View>
          <Text style={styles.name}>
            {username ? `@${username}` : 'No Username'}
          </Text>
          <Text style={styles.sub}>
            {username ? 'Your TapPay identity' : 'Claim a username below'}
          </Text>
        </View>

        {username ? (
          <Group title="Username">
            <Row
              icon={{bg: tileColors.green, glyph: '@'}}
              title="Username"
              value={`@${username}`}
              onPress={() =>
                Alert.alert(
                  'Release username?',
                  'This handle stays reserved for your wallet for 60 days.',
                  [
                    {text: 'Cancel', style: 'cancel'},
                    {
                      text: 'Release',
                      style: 'destructive',
                      onPress: async () => {
                        try {
                          await releaseUsername(username);
                          if (address) await cacheWalletUsername(address, null).catch(() => {});
                          await refresh();
                        } catch (error) {
                          Alert.alert('Username', (error as Error).message);
                        }
                      },
                    },
                  ]
                )
              }
            />
          </Group>
        ) : (
          <Group title="Claim a Username" footer={availability}>
            <View style={styles.claimRow}>
              <Text style={styles.at}>@</Text>
              <TextInput
                style={styles.input}
                placeholder="username"
                placeholderTextColor={colors.textSubtle}
                value={claimInput}
                onChangeText={setClaimInput}
                autoCapitalize="none"
                autoCorrect={false}
                underlineColorAndroid="transparent"
              />
            </View>
            <PressableScale onPress={handleClaimUsername} disabled={claiming}>
              <View style={styles.actionRow}>
                {claiming ? (
                  <ActivityIndicator color={colors.accent} size="small" />
                ) : (
                  <Text style={styles.actionText}>Claim Username</Text>
                )}
              </View>
            </PressableScale>
          </Group>
        )}

        <Group
          title="Wallet Address"
          footer="This is your public address. It is safe to share."
        >
          <View style={styles.addressRow}>
            <Text selectable style={styles.address}>
              {address || 'Not connected'}
            </Text>
          </View>
          <PressableScale onPress={copyAddress} disabled={!address}>
            <View style={styles.actionRow}>
              <Text style={styles.actionText}>
                {copiedAddr ? 'Copied' : 'Copy Address'}
              </Text>
            </View>
          </PressableScale>
        </Group>

        <Group
          title="Wallet Recovery"
          footer="Keep your recovery data private. Passkey recovery can be set up from Settings."
        >
          <Row
            icon={{bg: tileColors.red, glyph: '⚿'}}
            title="Recovery Options"
            subtitle={
              getWalletSession()?.kind === 'embedded'
                ? 'Protected by your phone authentication'
                : 'Managed in your external wallet'
            }
            chevron={false}
          />
          <PressableScale onPress={handleUnlockSecretKey}>
            <View style={styles.actionRow}>
              <Text
                style={[
                  styles.actionText,
                  showSecretKey && {color: colors.danger},
                ]}
              >
                {showSecretKey
                  ? 'Hide recovery data'
                  : getWalletSession()?.kind === 'embedded'
                  ? 'Show recovery phrase and private key'
                  : 'Wallet Recovery Instructions'}
              </Text>
            </View>
          </PressableScale>
          {showSecretKey && recoveryData ? (
            <Animated.View style={[styles.phraseBox, {opacity: fadeAnim}]}>
              <WalletRecoveryDetails data={recoveryData} />
            </Animated.View>
          ) : null}
        </Group>
      </ScrollView>
    </View>
  );
}
function createStyles(c: AppColors) {
  return StyleSheet.create({
    container: {flex: 1, backgroundColor: c.background},
    content: {padding: 20, paddingBottom: 48},
    header: {alignItems: 'center', paddingVertical: 12, gap: 4},
    avatar: {width: 88, height: 88, borderRadius: 44, backgroundColor: c.surfaceElevated, alignItems: 'center', justifyContent: 'center', marginBottom: 8},
    avatarText: {fontSize: 33, fontWeight: '500', color: c.text},
    name: {fontSize: 21, fontWeight: '700', color: c.text},
    sub: {fontSize: 13, color: c.textMuted},
    claimRow: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, minHeight: 48},
    at: {fontSize: 15, color: c.textMuted, marginRight: 4},
    input: {flex: 1, fontSize: 15, color: c.text, paddingVertical: 12},
    actionRow: {alignItems: 'center', justifyContent: 'center', minHeight: 48, paddingHorizontal: 16},
    actionText: {fontSize: 15, color: c.accent},
    addressRow: {paddingHorizontal: 16, paddingVertical: 14},
    address: {fontSize: 13, color: c.text, fontFamily: 'monospace', lineHeight: 22},
    phraseBox: {paddingHorizontal: 16, paddingVertical: 14, gap: 10},
    warn: {fontSize: 13, color: c.danger, lineHeight: 18},
    phrase: {fontSize: 15, color: c.text, fontFamily: 'monospace', lineHeight: 28},
  });
}
