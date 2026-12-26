import React, { useCallback, useEffect, useMemo, useState } from 'react';
import UsernameOnboardingPrompt from '../components/UsernameOnboardingPrompt';
import {
  View,
  Text,
  ScrollView,
  RefreshControl,
  StyleSheet,
  useWindowDimensions,
  Alert,
} from 'react-native';
import { useNavigation, useIsFocused } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useWallet } from '../context/WalletContext';
import { useTheme } from '../context/ThemeContext';
import { RootStackParamList } from '../navigation/AppNavigator';
import {
  getTransactionHistory,
  subscribeHistory,
  initHistory,
  getTxTokenSymbol,
  TransactionRecord,
} from '../services/history';
import { reconcilePendingTransactions } from '../services/txReconcile';
import { formatAtomic } from '../utils/amounts';
import { truncateAddress } from '../utils/format';
import { paymentMethodLabel } from '../utils/paymentPresentation';
import { preloadSounds } from '../utils/sounds';
import DetailIcon from '../components/DetailIcon';
import BrandLogo from '../components/BrandLogo';
import PressableScale from '../components/PressableScale';
import SendMethodSheet, { SendMethod } from '../components/SendMethodSheet';
import { ContactlessMark } from '../components/OnboardingIcons';
import {
  ArrowDownLeftIcon,
  ArrowUpRightIcon,
  ClockIcon,
} from '../components/HomeIcons';
import type { AppColors } from '../theme';
export function shortWhen(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  if (date.toDateString() === now.toDateString())
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  return date.toDateString() === yesterday.toDateString()
    ? 'Yesterday'
    : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}
export default function HomeScreen() {
  const { address, balance, usdcBalance, username, refresh } = useWallet(),
    { colors } = useTheme();
  const insets = useSafeAreaInsets(),
    navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { width } = useWindowDimensions();
  const focused = useIsFocused();
  const contactWidth = Math.min(62, (width - 72) / 5);
  const s = useMemo(() => styles(colors, contactWidth), [colors, contactWidth]);
  const [history, setHistory] = useState<TransactionRecord[]>([]),
    [refreshing, setRefreshing] = useState(false),
    [sheet, setSheet] = useState(false),
    [filter, setFilter] = useState('all');
  const load = useCallback(
    () => setHistory(address ? getTransactionHistory(address) : []),
    [address],
  );
  useEffect(() => {
    load();
    preloadSounds();
    const off = subscribeHistory(load);
    if (address)
      void initHistory(address)
        .then(load)
        .then(() => reconcilePendingTransactions(address))
        .catch(() => {});
    return off;
  }, [address, load]);
  const contacts = useMemo(() => {
    const map = new Map<string, { tx: TransactionRecord; count: number }>();
    history
      .filter(
        tx =>
          tx.direction === 'sent' &&
          tx.status === 'confirmed' &&
          (!tx.counterpartyKind || tx.counterpartyKind === 'wallet'),
      )
      .forEach(tx => {
        const prior = map.get(tx.counterparty);
        map.set(tx.counterparty, {
          tx: prior?.tx || tx,
          count: (prior?.count || 0) + 1,
        });
      });
    return [...map.values()].sort((a, b) => b.count - a.count).slice(0, 4);
  }, [history]);
  const recent = history
    .filter(tx => filter === 'all' || tx.direction === filter)
    .slice(0, 3);
  const [whole, cents] = Number(formatAtomic(usdcBalance || 0n, 6))
    .toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
    .split('.');
  const select = (method: SendMethod) => {
    setSheet(false);
    if (method === 'nfc') navigation.navigate('SendTap');
    else navigation.navigate('SendPayment', { mode: method });
  };
  return (
    <View style={s.root}>
      <UsernameOnboardingPrompt address={address} username={username} active={focused} onCreate={() => navigation.navigate('AccountInfo')} />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor="#FFF"
            onRefresh={async () => {
              setRefreshing(true);
              try {
                await refresh();
                if (address) await reconcilePendingTransactions(address);
                load();
              } catch (e) {
                Alert.alert('Refresh unavailable', (e as Error).message);
              } finally {
                setRefreshing(false);
              }
            }}
          />
        }
      >
        <View style={[s.top, { paddingTop: insets.top + 16 }]}>
          <View style={s.header}>
            <BrandLogo size={26} showWordmark color={colors.text} />
            <View style={s.headerActions}>
              <PressableScale
                accessibilityLabel="My payment QR"
                onPress={() => navigation.navigate('MyQr')}
                contentStyle={s.round}
              >
                <DetailIcon name="qr" size={19} color={colors.text} />
              </PressableScale>
              <PressableScale
                accessibilityLabel="Payment history"
                onPress={() => navigation.navigate('History')}
                contentStyle={s.round}
              >
                <ClockIcon size={21} color={colors.text} />
              </PressableScale>
              <PressableScale
                accessibilityLabel="Open profile"
                onPress={() => navigation.navigate('AccountInfo')}
                contentStyle={[s.round, s.avatar]}
              >
                <Text style={s.initial}>
                  {(username || 'A')[0].toUpperCase()}
                </Text>
              </PressableScale>
            </View>
          </View>
          <Text style={s.balanceLabel}>Balance</Text>
          <Text
            style={s.balance}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.5}
            maxFontSizeMultiplier={1.3}
          >
            ${whole}
            <Text style={{ color: colors.textSubtle }}>.{cents}</Text>
          </Text>
          <Text style={s.handle}>USDC · {formatAtomic(balance, 9)} SOL</Text>
          <Text style={s.againTitle}>Pay again</Text>
          <View style={s.contacts}>
            {contacts.map(({ tx }) => (
              <PressableScale
                key={tx.counterparty}
                style={s.contact}
                onPress={() =>
                  navigation.navigate('SendPayment', {
                    recipient: tx.counterparty,
                    recipientUsername: tx.counterpartyUsername,
                  })
                }
                accessibilityLabel={`Pay ${
                  tx.counterpartyUsername || tx.counterparty
                } again`}
                contentStyle={s.contactInner}
              >
                <View style={s.contactAvatar}>
                  <Text style={s.initial}>
                    {(tx.counterpartyUsername ||
                      tx.counterparty)[0].toUpperCase()}
                  </Text>
                </View>
                <Text style={s.handle} numberOfLines={1}>
                  {tx.counterpartyUsername
                    ? `@${tx.counterpartyUsername}`
                    : truncateAddress(tx.counterparty, 3, 3)}
                </Text>
              </PressableScale>
            ))}
            <PressableScale
              style={s.contact}
              onPress={() =>
                navigation.navigate('SendPayment', { mode: 'username' })
              }
              accessibilityLabel="Pay someone new"
              contentStyle={s.contactInner}
            >
              <View style={[s.contactAvatar, s.more]}>
                <Text style={{ fontSize: 26, color: colors.textMuted }}>+</Text>
              </View>
              <Text style={s.handle}>{contacts.length ? 'More' : 'New'}</Text>
            </PressableScale>
            {contacts.length < 3 && (
              <View
                style={{ flex: 1, justifyContent: 'center', paddingLeft: 8 }}
              >
                <Text style={s.contactHint}>
                  {contacts.length
                    ? 'Your frequent payments, one tap away.'
                    : 'Your people belong here.'}
                </Text>
                <Text style={s.handle}>Pay someone to get started.</Text>
              </View>
            )}
          </View>
        </View>
        <View style={s.actions}>
          <PressableScale
            style={s.action}
            onPress={() => setSheet(true)}
            contentStyle={s.actionInner}
          >
            <ArrowUpRightIcon size={19} color="#FFF" />
            <Text style={s.actionText}>Send</Text>
          </PressableScale>
          <PressableScale
            style={s.action}
            onPress={() => navigation.navigate('MyQr')}
            contentStyle={s.actionInner}
          >
            <ArrowDownLeftIcon size={19} color="#FFF" />
            <Text style={s.actionText}>Receive</Text>
          </PressableScale>
          <PressableScale
            style={s.action}
            onPress={() => navigation.navigate('SendTap')}
            contentStyle={s.actionInner}
          >
            <ContactlessMark size={20} color="#FFF" />
            <Text style={s.actionText}>Tap Pay</Text>
          </PressableScale>
        </View>
        <View style={s.transactions}>
          <View style={s.sectionHeader}>
            <Text style={s.title}>Transactions</Text>
            <PressableScale onPress={() => navigation.navigate('History')}>
              <Text style={s.viewAll}>View all ›</Text>
            </PressableScale>
          </View>
          <View style={s.filters}>
            {['all', 'sent', 'received'].map(value => (
              <PressableScale
                key={value}
                onPress={() => setFilter(value)}
                accessibilityState={{ selected: filter === value }}
                contentStyle={[
                  s.pill,
                  filter === value && { backgroundColor: colors.text },
                ]}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '600',
                    color:
                      filter === value ? colors.background : colors.textMuted,
                  }}
                >
                  {value[0].toUpperCase() + value.slice(1)}
                </Text>
              </PressableScale>
            ))}
          </View>
          {recent.map(tx => (
            <PressableScale
              key={tx.id}
              onPress={() =>
                navigation.navigate('TransactionStatus', { recordId: tx.id })
              }
              contentStyle={s.tx}
            >
              <View style={s.txAvatar}>
                <Text style={s.initial}>
                  {(tx.counterpartyUsername ||
                    tx.counterparty)[0].toUpperCase()}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.txName} numberOfLines={1}>
                  {tx.counterpartyUsername ||
                    truncateAddress(tx.counterparty, 4, 4)}
                </Text>
                <Text style={s.txSub} numberOfLines={1}>
                  {paymentMethodLabel(tx)} · {shortWhen(tx.timestamp)}
                  {tx.status !== 'confirmed' ? ` · ${tx.status}` : ''}
                </Text>
              </View>
              <Text
                style={[
                  s.txAmount,
                  {
                    color:
                      tx.status === 'confirmed'
                        ? tx.direction === 'sent'
                          ? colors.danger
                          : colors.success
                        : colors.textMuted,
                  },
                ]}
                numberOfLines={1}
              >
                {tx.amount} {getTxTokenSymbol(tx)}
              </Text>
            </PressableScale>
          ))}
          {!recent.length && (
            <View style={s.empty}>
              <ContactlessMark size={30} color={colors.textMuted} />
              <Text style={s.txName}>Your next payment starts here</Text>
              <Text style={s.txSub}>Send or receive to see your activity.</Text>
            </View>
          )}
        </View>
      </ScrollView>
      <SendMethodSheet
        visible={sheet}
        onClose={() => setSheet(false)}
        onSelect={select}
        onScan={() => {
          setSheet(false);
          setTimeout(() => navigation.navigate('ScanPayment'), 350);
        }}
      />
    </View>
  );
}
function styles(c: AppColors, contactWidth: number) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: '#0D0F11' },
    top: {
      backgroundColor: c.background,
      borderBottomLeftRadius: 30,
      borderBottomRightRadius: 30,
      padding: 20,
      paddingBottom: 22,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    headerActions: { flexDirection: 'row', gap: 8 },
    round: {
      width: 34,
      height: 34,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatar: { backgroundColor: c.surfaceElevated, borderWidth: 0 },
    initial: { fontSize: 17, fontWeight: '600', color: c.text },
    balanceLabel: { fontSize: 13, color: c.textMuted, marginTop: 18 },
    balance: {
      fontSize: 42,
      lineHeight: 52,
      includeFontPadding: false,
      fontWeight: '700',
      letterSpacing: -1.5,
      color: c.text,
      marginTop: 2,
    },
    againTitle: {
      fontSize: 12,
      color: c.textMuted,
      fontWeight: '600',
      marginTop: 18,
      marginBottom: 16,
    },
    contacts: { flexDirection: 'row', gap: 8 },
    contact: { width: contactWidth, flexShrink: 0 },
    contactInner: { alignItems: 'center', gap: 9 },
    contactAvatar: {
      width: Math.min(42, contactWidth - 8),
      height: Math.min(42, contactWidth - 8),
      borderRadius: 24,
      backgroundColor: c.surfaceElevated,
      alignItems: 'center',
      justifyContent: 'center',
    },
    more: {
      backgroundColor: 'transparent',
      borderWidth: 1.5,
      borderStyle: 'dashed',
      borderColor: c.borderStrong,
    },
    handle: { fontSize: 12, color: c.textMuted },
    contactHint: {
      fontSize: 12,
      fontWeight: '600',
      color: c.text,
      marginBottom: 5,
    },
    actions: {
      flexDirection: 'row',
      gap: 10,
      paddingHorizontal: 20,
      paddingVertical: 18,
    },
    action: {
      flex: 1,
      borderWidth: 1,
      borderColor: '#2B2E34',
      borderRadius: 28,
    },
    actionInner: {
      height: 48,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
    },
    actionText: { fontSize: 13, fontWeight: '600', color: '#FFF' },
    transactions: {
      flexGrow: 1,
      backgroundColor: c.background,
      borderTopLeftRadius: 30,
      borderTopRightRadius: 30,
      padding: 20,
      paddingTop: 24,
      minHeight: 260,
    },
    sectionHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 18,
    },
    title: {
      fontSize: 20,
      fontWeight: '700',
      letterSpacing: -0.7,
      color: c.text,
    },
    viewAll: { fontSize: 12, fontWeight: '600', color: c.text },
    filters: { flexDirection: 'row', gap: 8, marginBottom: 6 },
    pill: {
      paddingHorizontal: 17,
      paddingVertical: 10,
      borderRadius: 24,
      backgroundColor: c.surfaceSolidElevated,
    },
    tx: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 15,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: c.separator,
    },
    txAvatar: {
      width: 43,
      height: 43,
      borderRadius: 22,
      backgroundColor: c.surfaceElevated,
      alignItems: 'center',
      justifyContent: 'center',
    },
    txName: { fontSize: 15, fontWeight: '600', color: c.text },
    txSub: { fontSize: 12, color: c.textMuted, marginTop: 4 },
    txAmount: { fontSize: 12, fontWeight: '600', maxWidth: '37%' },
    empty: { alignItems: 'center', gap: 6, paddingVertical: 30 },
  });
}
