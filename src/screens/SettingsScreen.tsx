/**
 * SettingsScreen — iOS Settings structure: profile row, then inset grouped lists.
 */

import React, {useEffect, useMemo, useState} from 'react';
import {View, Text, StyleSheet, ScrollView, Alert} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {NativeStackNavigationProp} from '@react-navigation/native-stack';

import {useWallet} from '../context/WalletContext';
import {useTheme} from '../context/ThemeContext';
import {RootStackParamList} from '../navigation/AppNavigator';
import {triggerHaptic} from '../utils/haptics';
import {truncateAddress} from '../utils/format';
import {CLUSTER} from '../config/solana';
import {getSoundEnabled, setSoundEnabled, playSound} from '../utils/sounds';
import {
  Group,
  Row,
  ToggleRow,
  LargeTitle,
  tileColors,
} from '../components/IosList';
import PressableScale from '../components/PressableScale';
import GlassSurface from '../components/GlassSurface';
import AmbientBackground from '../components/AmbientBackground';

import type {AppColors} from '../theme';
import {getWalletSession} from '../services/wallet';

type Props = {
  navigation: NativeStackNavigationProp<RootStackParamList>;
};

export default function SettingsScreen({navigation}: Props) {
  const insets = useSafeAreaInsets();
  const {address, username, disconnect} = useWallet();
  const {colors, isDark, setDarkMode} = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [soundOn, setSoundOn] = useState(true);

  useEffect(() => {
    getSoundEnabled().then(setSoundOn);
  }, []);

  const handleResetWallet = () => {
    triggerHaptic.notificationError();
    Alert.alert(
      getWalletSession()?.kind === 'embedded'
        ? 'Log out of TapPay?'
        : 'Disconnect Wallet',
      'Your payment history is preserved. Log in to the same Solana address to see it again. A TapPay device wallet stays encrypted and can be unlocked with fingerprint, face or screen lock.',
      [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Log out',
          style: 'destructive',
          onPress: async () => {
            try {
              await disconnect();
            } catch (error) {
              Alert.alert('Wallet connection', (error as Error).message);
            }
          },
        },
      ]
    );
  };

  const initial = (username || 'T').charAt(0).toUpperCase();

  return (
    <View style={styles.screen}>
      <AmbientBackground />
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {paddingTop: insets.top + 8, paddingBottom: insets.bottom + 120},
        ]}
        showsVerticalScrollIndicator={false}
      >
        <LargeTitle>Settings</LargeTitle>

        <GlassSurface radius={26} style={styles.profileGroup}>
          <PressableScale
            scaleTo={0.99}
            onPress={() => navigation.navigate('AccountInfo')}
          >
            <View style={styles.profile}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{initial}</Text>
              </View>
              <View style={styles.flex}>
                <Text style={styles.name} numberOfLines={1}>
                  {username ? `@${username}` : 'TapPay Wallet'}
                </Text>
                <Text style={styles.sub}>Username, Address and Wallet</Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </View>
          </PressableScale>
        </GlassSurface>

        <Group title="Wallet">
          <Row
            icon={{bg: tileColors.blue, glyph: '▣'}}
            title="Wallet Address"
            value={address ? truncateAddress(address, 5, 4) : 'Not linked'}
            mono
            onPress={() => navigation.navigate('AccountInfo')}
          />
          <Row
            icon={{bg: tileColors.red, glyph: '⚿'}}
            title="Wallet Recovery"
            onPress={() => navigation.navigate('PasskeyRecovery')}
          />
          <Row
            icon={{bg: tileColors.indigo, glyph: '◉'}}
            title="Wallet Connection"
            value={address ? 'Connected' : 'Not connected'}
            onPress={() => navigation.navigate('PasskeyRecovery')}
          />
          <Row
            icon={{bg: tileColors.green, glyph: '◍'}}
            title="Network"
            value={`Solana ${CLUSTER}`}
            onPress={() => navigation.navigate('NetworkInfo')}
          />
        </Group>

        <Group
          title="Preferences"
          footer="Sound plays a short chime when a payment completes."
        >
          <ToggleRow
            icon={{bg: tileColors.orange, glyph: '♪'}}
            title="Sound Effects"
            value={soundOn}
            onChange={v => {
              setSoundOn(v);
              setSoundEnabled(v);
              triggerHaptic.selection();
              if (v) {
                playSound('tap_connect');
              }
            }}
          />
          <ToggleRow
            icon={{bg: tileColors.indigo, glyph: '☾'}}
            title="Dark Mode"
            value={isDark}
            onChange={v => {
              triggerHaptic.selection();
              setDarkMode(v);
            }}
          />
        </Group>

        <Group>
          <Row
            icon={{bg: tileColors.gray, glyph: 'i'}}
            title="About TapPay"
            value="0.0.1"
            onPress={() => navigation.navigate('AboutTapPay')}
          />
        </Group>

        <Group>
          <Row
            title={
              getWalletSession()?.kind === 'embedded'
                ? 'Log out'
                : 'Disconnect Wallet'
            }
            destructive
            center
            onPress={handleResetWallet}
            chevron={false}
          />
        </Group>
      </ScrollView>
    </View>
  );
}
function createStyles(c: AppColors) {
  return StyleSheet.create({
    screen: {flex: 1, backgroundColor: c.background},
    flex: {flex: 1},
    content: {paddingHorizontal: 20},
    profileGroup: {marginTop: 12},
    profile: {flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16},
    avatar: {width: 60, height: 60, borderRadius: 30, backgroundColor: c.surfaceElevated, alignItems: 'center', justifyContent: 'center'},
    avatarText: {fontSize: 23, fontWeight: '500', color: c.text},
    name: {fontSize: 18, fontWeight: '600', color: c.text},
    sub: {fontSize: 13, color: c.textMuted, marginTop: 2},
    chevron: {fontSize: 19, color: c.textSubtle},
  });
}
