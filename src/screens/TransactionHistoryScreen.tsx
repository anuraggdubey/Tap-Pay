/**
 * TransactionHistoryScreen — Activity: large title, search, All/Sent/Received filter, and a
 * date-grouped list of glass rows. Presentation only; history data + navigation unchanged.
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SectionList,
  RefreshControl,
  Alert,
  TextInput,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import {
  getTransactionHistory,
  getTxTokenSymbol,
  subscribeHistory,
  initHistory,
  isStuck,
  TransactionRecord,
} from '../services/history';
import { reconcilePendingTransactions } from '../services/txReconcile';
import { triggerHaptic } from '../utils/haptics';
import { truncateAddress } from '../utils/format';
import { groupByDay } from '../utils/historyGroups';
import { paymentMethodLabel } from '../utils/paymentPresentation';
import { useWallet } from '../context/WalletContext';
import { useTheme } from '../context/ThemeContext';
import AmbientBackground from '../components/AmbientBackground';
import PressableScale from '../components/PressableScale';
import type { AppColors } from '../theme';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;
type FilterTab = 'all' | 'sent' | 'received' | 'nfc';

const FILTERS: Array<{ key: FilterTab; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'sent', label: 'Sent' },
  { key: 'received', label: 'Received' },
  { key: 'nfc', label: 'NFC Tap' },
];

function timeOf(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function syncMessage(error: unknown): string {
  return /429|too many requests|rate.limit/i.test(
    String((error as Error)?.message || error),
  )
    ? 'History sync is rate limited. Try refreshing again in a minute.'
    : 'Unable to finish syncing activity. Check your connection and try again.';
}

export default function TransactionHistoryScreen() {
  const insets = useSafeAreaInsets();
  const { address } = useWallet();
  const navigation = useNavigation<NavigationProp>();
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const [history, setHistory] = useState<TransactionRecord[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [filter, setFilter] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const loadHistory = useCallback(() => {
    setHistory(address ? getTransactionHistory(address) : []);
  }, [address]);

  useEffect(() => {
    if (!address) {
      setHistory([]);
      return;
    }
    initHistory(address)
      .then(() => {
        loadHistory();
        return reconcilePendingTransactions(address);
      })
      .then(() => setSyncError(''))
      .catch(error => setSyncError(syncMessage(error)));
    const unsubscribe = subscribeHistory(() => loadHistory());
    return () => unsubscribe();
  }, [address, loadHistory]);

  const onRefresh = async () => {
    triggerHaptic.impactMedium();
    setRefreshing(true);
    try {
      if (address) await reconcilePendingTransactions(address, true);
      loadHistory();
      setSyncError('');
    } catch (error) {
      setSyncError(syncMessage(error));
      Alert.alert('History refresh unavailable', syncMessage(error));
    } finally {
      setRefreshing(false);
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredHistory = useMemo(
    () =>
      history.filter(tx => {
        if (filter === 'nfc' && tx.paymentMethod !== 'nfc') return false;
        if (filter === 'sent' && tx.direction !== 'sent') {
          return false;
        }
        if (filter === 'received' && tx.direction !== 'received') {
          return false;
        }
        if (!normalizedQuery) {
          return true;
        }
        return [
          tx.counterparty,
          tx.counterpartyUsername || '',
          tx.signature,
          tx.direction,
          tx.status,
          tx.amount,
          getTxTokenSymbol(tx),
          paymentMethodLabel(tx),
        ].some(value => value.toLowerCase().includes(normalizedQuery));
      }),
    [history, filter, normalizedQuery],
  );
  const sections = useMemo(
    () => groupByDay(filteredHistory),
    [filteredHistory],
  );

  const openTx = (item: TransactionRecord) => {
    triggerHaptic.selection();
    navigation.navigate('TransactionStatus', { recordId: item.id });
  };

  const renderItem = ({
    item,
    index,
    section,
  }: {
    item: TransactionRecord;
    index: number;
    section: { data: TransactionRecord[] };
  }) => {
    const isSent = item.direction === 'sent';
    const first = index === 0;
    const last = index === section.data.length - 1;
    const counterparty = item.counterpartyUsername
      ? `@${item.counterpartyUsername}`
      : truncateAddress(item.counterparty, 6, 4);
    const stuck = isStuck(item);
    const notSent = item.status === 'expired';
    const statusColor =
      item.status === 'confirmed' || notSent
        ? colors.textMuted
        : item.status === 'pending'
        ? colors.warning
        : colors.danger;
    const statusLabel = {
      confirmed: '',
      pending: stuck ? ' · Stuck' : ' · Pending',
      failed: ' · Failed',
      expired: ' · Expired',
    }[item.status];

    return (
      <PressableScale
        scaleTo={0.99}
        accessibilityLabel={`${
          isSent ? 'Sent to' : 'Received from'
        } ${counterparty}, ${item.amount} ${getTxTokenSymbol(item)}`}
        onPress={() => openTx(item)}
      >
        <View
          style={[
            styles.row,
            first && styles.rowFirst,
            last && styles.rowLast,
            !first && styles.rowDivider,
          ]}
        >
          <View style={styles.icon}>
            <Text
              style={[
                styles.iconText,
                { color: isSent ? colors.text : colors.success },
              ]}
            >
              {(item.counterpartyUsername ||
                item.counterparty)[0].toUpperCase()}
            </Text>
          </View>
          <View style={styles.meta}>
            <Text style={styles.name} numberOfLines={1}>
              {counterparty}
            </Text>
            <Text
              style={[styles.sub, { color: statusColor }]}
              numberOfLines={1}
            >
              {paymentMethodLabel(item)} · {timeOf(item.timestamp)}
              {statusLabel}
            </Text>
          </View>
          <Text
            style={[
              styles.amount,
              { color: isSent ? colors.danger : colors.success },
              (item.status === 'failed' || notSent) && styles.amountFailed,
            ]}
          >
            {item.amount} {getTxTokenSymbol(item)}
          </Text>
        </View>
      </PressableScale>
    );
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top + 8 }]}>
      <AmbientBackground />
      <View style={styles.header}>
        <Text style={styles.title}>History</Text>
        <View style={styles.searchBox}>
          <Text style={styles.searchGlyph}>⌕</Text>
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search"
            placeholderTextColor={colors.textSubtle}
            style={styles.searchInput}
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Search transactions"
            underlineColorAndroid="transparent"
          />
          {searchQuery.length > 0 && (
            <PressableScale
              onPress={() => setSearchQuery('')}
              accessibilityLabel="Clear search"
              hitSlop={10}
            >
              <Text style={styles.clear}>×</Text>
            </PressableScale>
          )}
        </View>
        <View style={styles.segment}>
          {FILTERS.map(f => (
            <PressableScale
              key={f.key}
              style={[
                styles.segmentItem,
                filter === f.key && styles.segmentActive,
              ]}
              accessibilityState={{ selected: filter === f.key }}
              onPress={() => {
                triggerHaptic.selection();
                setFilter(f.key);
              }}
            >
              <Text
                style={[
                  styles.segmentText,
                  filter === f.key && styles.segmentTextActive,
                ]}
              >
                {f.label}
              </Text>
            </PressableScale>
          ))}
        </View>
      </View>

      {!!syncError && (
        <Text
          accessibilityRole="alert"
          style={[styles.emptyHint, { color: colors.warning }]}
        >
          {syncError} Your saved history is preserved.
        </Text>
      )}

      {sections.length === 0 ? (
        <View style={styles.empty}>
          <View style={styles.emptyIcon}>
            <Text style={styles.emptyIconText}>⇅</Text>
          </View>
          <Text style={styles.emptyTitle}>
            {normalizedQuery
              ? 'No Results'
              : filter === 'all'
              ? 'No Transactions'
              : filter === 'sent'
              ? 'Nothing Sent Yet'
              : filter === 'nfc'
              ? 'No NFC Payments Yet'
              : 'Nothing Received Yet'}
          </Text>
          <Text style={styles.emptyHint}>
            {normalizedQuery
              ? 'Try a different name, address or transaction hash.'
              : syncError
              ? 'Pull to refresh when your connection is available.'
              : 'Payments and deposits appear here. Pull to refresh and load older activity.'}
          </Text>
        </View>
      ) : (
        <SectionList
          sections={sections}
          renderItem={renderItem}
          renderSectionHeader={({ section }) => (
            <Text style={styles.sectionTitle}>{section.title}</Text>
          )}
          keyExtractor={item => item.id}
          contentContainerStyle={[
            styles.list,
            { paddingBottom: insets.bottom + 120 },
          ]}
          showsVerticalScrollIndicator={false}
          stickySectionHeadersEnabled={false}
          ListFooterComponent={
            <PressableScale
              onPress={() => void onRefresh()}
              disabled={refreshing}
              accessibilityLabel="Load older activity"
            >
              <Text style={styles.emptyHint}>
                {refreshing
                  ? 'Refreshing activity…'
                  : 'Refresh and load older activity'}
              </Text>
            </PressableScale>
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.textMuted}
              colors={[colors.accent]}
            />
          }
        />
      )}
    </View>
  );
}
function createStyles(c: AppColors, _isDark: boolean) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    header: { paddingHorizontal: 20, marginBottom: 8 },
    title: {
      fontSize: 30,
      fontWeight: '700',
      color: c.text,
      letterSpacing: -1,
      marginVertical: 16,
    },
    searchBox: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: c.surfaceSolidElevated,
      borderRadius: 24,
      paddingHorizontal: 14,
      height: 40,
      gap: 8,
    },
    searchGlyph: { fontSize: 19, color: c.textMuted },
    searchInput: { flex: 1, fontSize: 13, color: c.text, paddingVertical: 0 },
    clear: { fontSize: 19, color: c.textMuted },
    segment: { flexDirection: 'row', gap: 8, marginTop: 18, marginBottom: 8 },
    segmentItem: {
      flex: 1,
      paddingVertical: 12,
      borderRadius: 24,
      alignItems: 'center',
      backgroundColor: c.surfaceSolidElevated,
    },
    segmentActive: { backgroundColor: c.text },
    segmentText: { fontSize: 13, fontWeight: '600', color: c.textMuted },
    segmentTextActive: { color: c.background },
    list: { paddingHorizontal: 20 },
    sectionTitle: {
      fontSize: 12,
      fontWeight: '600',
      color: c.textMuted,
      marginTop: 24,
      marginBottom: 8,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 16,
      backgroundColor: c.background,
    },
    rowFirst: {},
    rowLast: {},
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.separator,
    },
    icon: {
      width: 45,
      height: 45,
      borderRadius: 24,
      backgroundColor: c.surfaceElevated,
      alignItems: 'center',
      justifyContent: 'center',
    },
    iconText: { fontSize: 16, fontWeight: '600' },
    meta: { flex: 1 },
    name: { fontSize: 16, fontWeight: '600', color: c.text },
    sub: { fontSize: 12, marginTop: 5 },
    amount: { fontSize: 13, fontWeight: '600', maxWidth: '40%' },
    amountFailed: { color: c.textSubtle, textDecorationLine: 'line-through' },
    empty: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 40,
      paddingBottom: 80,
    },
    emptyIcon: {
      width: 64,
      height: 64,
      borderRadius: 32,
      backgroundColor: c.surfaceSolidElevated,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 16,
    },
    emptyIconText: { fontSize: 25, color: c.textMuted },
    emptyTitle: {
      fontSize: 18,
      fontWeight: '700',
      color: c.text,
      textAlign: 'center',
    },
    emptyHint: {
      fontSize: 12,
      color: c.textMuted,
      textAlign: 'center',
      marginTop: 8,
      lineHeight: 21,
    },
  });
}
