/**
 * NetworkScreen — Solana network details in iOS grouped lists, the endpoint currently serving
 * requests, and an optional "use my own RPC" setting (see docs/RPC_AND_PRIVACY.md).
 */

import React, {useMemo, useState} from 'react';
import {
  ActivityIndicator,
  Linking,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {RootStackParamList} from '../navigation/AppNavigator';
import {PAYMENT_PROGRAM_ADDRESS} from '../config/paymentProgram';
import {CLUSTER, RPC_URL} from '../config/solana';
const NETWORK_CONFIG = {
  chainName: `Solana ${CLUSTER}`,
  chainId: CLUSTER,
  nativeCurrency: {name: 'Solana', symbol: 'SOL', decimals: 9},
};
const SUPPORTED_NETWORKS = [
  {
    key: CLUSTER,
    chainName: NETWORK_CONFIG.chainName,
    chainId: CLUSTER,
    tapSupported: true,
  },
];
import {useTheme} from '../context/ThemeContext';
import {Group, Row} from '../components/IosList';
import AmbientBackground from '../components/AmbientBackground';
import PressableScale from '../components/PressableScale';
import {triggerHaptic} from '../utils/haptics';
const describeRpc = (value: string) => {
  try {
    const url = new URL(value);
    return url.origin + url.pathname + (url.search ? '?…' : '');
  } catch {
    return 'RPC endpoint';
  }
};
import {getActiveRpcUrl, setCustomRpc, resetRpc} from '../services/connection';
import type {AppColors} from '../theme';

type Props = {
  navigation: NativeStackNavigationProp<RootStackParamList, 'NetworkInfo'>;
};

function Dot({color}: {color: string}) {
  return (
    <View
      style={{width: 9, height: 9, borderRadius: 5, backgroundColor: color}}
    />
  );
}

export default function NetworkScreen(_props: Props) {
  const {colors} = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [, setVersion] = useState(0);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);

  const custom = getActiveRpcUrl() === RPC_URL ? null : getActiveRpcUrl();
  const active = getActiveRpcUrl();
  const defaults = [RPC_URL];

  const apply = async (value: string | null) => {
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      if (value === null) await resetRpc();
      else await setCustomRpc(value);
      triggerHaptic.notificationSuccess();
      setInput('');
      setVersion((v) => v + 1);
    } catch (error) {
      triggerHaptic.notificationError();
      Alert.alert('RPC not changed', (error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    Alert.alert(
      'Use your own RPC?',
      'Payments, balances and receipts will use only this endpoint. The public providers are not used as a fallback, and it will see your IP together with your payments. Only use a node you trust.',
      [
        {text: 'Cancel', style: 'cancel'},
        {text: 'Use this RPC', onPress: () => apply(input)},
      ],
    );
  };

  return (
    <View style={styles.container}>
      <AmbientBackground />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>◍</Text>
          </View>
          <Text style={styles.name}>{NETWORK_CONFIG.chainName}</Text>
          <View style={styles.status}>
            <Dot color={colors.success} />
            <Text style={styles.statusText}>Connected</Text>
          </View>
        </View>

        <View style={styles.stats}>
          {[
            ['~400ms', 'Slot time'],
            ['SOL', 'Currency'],
            ['SPL', 'Tokens'],
          ].map(([v, l]) => (
            <View key={l} style={styles.stat}>
              <Text style={styles.statValue}>{v}</Text>
              <Text style={styles.statLabel}>{l}</Text>
            </View>
          ))}
        </View>

        <Group title="Chain">
          <Row title="Network" value={NETWORK_CONFIG.chainName} />
          <Row title="Cluster" value={String(NETWORK_CONFIG.chainId)} />
          <Row
            title="Payment Program"
            value="8XC7SE…TLNfwD"
            onPress={() =>
              void Linking.openURL(
                `https://explorer.solana.com/address/${PAYMENT_PROGRAM_ADDRESS}?cluster=devnet`,
              )
            }
          />
          <Row
            title="Currency"
            value={`${NETWORK_CONFIG.nativeCurrency.name} (${NETWORK_CONFIG.nativeCurrency.symbol})`}
          />
          <Row
            title="Decimals"
            value={String(NETWORK_CONFIG.nativeCurrency.decimals)}
          />
        </Group>

        <Group
          title="Supported Network"
          footer="Payments, balances, identity and NFC requests use the Solana cluster configured for this build.">
          {SUPPORTED_NETWORKS.map((chain) => {
            const isActive = chain.tapSupported;
            return (
              <Row
                key={chain.key}
                title={chain.chainName}
                subtitle={
                  isActive
                    ? `Chain ${chain.chainId} · NFC Tap-to-Pay Live`
                    : `Chain ${chain.chainId} · Coming Soon`
                }
                value={isActive ? 'Active' : 'Read-only'}
                chevron={false}
                right={
                  <Dot color={isActive ? colors.success : colors.textSubtle} />
                }
              />
            );
          })}
        </Group>

        <Group
          title="RPC Endpoints"
          footer={
            custom
              ? 'You are using your own RPC. It is the only endpoint used, with no public fallback.'
              : 'TapPay verifies transfers through the active RPC. Your connected wallet broadcasts payments using its RPC. Use providers you trust.'
          }>
          {custom ? (
            <Row
              title="Your RPC"
              subtitle={describeRpc(custom)}
              chevron={false}
              right={<Dot color={colors.success} />}
            />
          ) : (
            defaults.map((url, i) => (
              <Row
                key={url}
                title={i === 0 ? 'Primary' : `Fallback ${i}`}
                subtitle={describeRpc(url)}
                value={url === active ? 'Active' : undefined}
                chevron={false}
                right={
                  <Dot
                    color={url === active ? colors.success : colors.warning}
                  />
                }
              />
            ))
          )}
        </Group>

        <Group
          title="Your own RPC (optional)"
          footer="Must use HTTPS and report the expected Solana genesis hash. RPC query parameters are stored on this phone.">
          <View style={styles.inputRow}>
            <TextInput
              style={styles.input}
              placeholder="https://your-node.example.com"
              placeholderTextColor={colors.textSubtle}
              value={input}
              onChangeText={setInput}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              underlineColorAndroid="transparent"
              accessibilityLabel="Custom RPC URL"
            />
          </View>
          <PressableScale onPress={save} disabled={busy || !input.trim()}>
            <View style={styles.action}>
              {busy ? (
                <ActivityIndicator color={colors.accent} />
              ) : (
                <Text
                  style={[styles.actionText, !input.trim() && {opacity: 0.4}]}>
                  Verify and Use
                </Text>
              )}
            </View>
          </PressableScale>
          {custom ? (
            <PressableScale onPress={() => apply(null)} disabled={busy}>
              <View style={styles.action}>
                <Text style={[styles.actionText, {color: colors.danger}]}>
                  Use Default Endpoints
                </Text>
              </View>
            </PressableScale>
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
    header: {alignItems: 'center', paddingVertical: 12, gap: 6},
    badge: {width: 72, height: 72, borderRadius: 18, backgroundColor: '#30D158', alignItems: 'center', justifyContent: 'center'},
    badgeText: {fontSize: 30, color: '#FFFFFF'},
    name: {fontSize: 21, fontWeight: '700', color: c.text, marginTop: 6},
    status: {flexDirection: 'row', alignItems: 'center', gap: 6},
    statusText: {fontSize: 13, color: c.textMuted},
    stats: {flexDirection: 'row', gap: 10, marginTop: 14},
    stat: {flex: 1, backgroundColor: c.surfaceSolid, borderRadius: 14, paddingVertical: 14, alignItems: 'center'},
    statValue: {fontSize: 18, fontWeight: '700', color: c.text},
    statLabel: {fontSize: 12, color: c.textMuted, marginTop: 2},
    inputRow: {paddingHorizontal: 16},
    input: {fontSize: 14, color: c.text, paddingVertical: 14},
    action: {alignItems: 'center', justifyContent: 'center', minHeight: 48, paddingHorizontal: 16},
    actionText: {fontSize: 15, color: c.accent},
  });
}
