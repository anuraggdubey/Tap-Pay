import Clipboard from '@react-native-clipboard/clipboard';
import BrandLogo from '../components/BrandLogo';
import { truncateAddress } from '../utils/format';
import { formatAtomic } from '../utils/amounts';
import { CopyIcon } from '../components/HomeIcons';
import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from 'react';
import {
  View,
  Text,
  StyleSheet,
  Linking,
  Animated,
  Easing,
  ScrollView,
  Alert,
  Share,
} from 'react-native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RouteProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RootStackParamList } from '../navigation/AppNavigator';
import { getExplorerTxUrl } from '../config/solana';
import { useWallet } from '../context/WalletContext';
import { triggerHaptic } from '../utils/haptics';
import {
  getTransactionHistory,
  initHistory,
  subscribeHistory,
} from '../services/history';
import { reconcilePendingTransactions } from '../services/txReconcile';
import type { PaymentRecord } from '../types/payment';
import { ExternalLinkIcon, ContactlessWave } from '../components/AppIcons';
import PressableScale from '../components/PressableScale';
import AmbientBackground from '../components/AmbientBackground';
import SuccessBurst from '../components/SuccessBurst';
import { playSound, announcePayment } from '../utils/sounds';
import { useTheme } from '../context/ThemeContext';
import type { AppColors } from '../theme';
import { paymentMethodLabel } from '../utils/paymentPresentation';
type Props = {
  navigation: NativeStackNavigationProp<
    RootStackParamList,
    'TransactionStatus'
  >;
  route: RouteProp<RootStackParamList, 'TransactionStatus'>;
};
export default function TransactionStatusScreen({ navigation, route }: Props) {
  const { address, username, refresh } = useWallet(),
    { colors } = useTheme(),
    insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const getRecord = useCallback(
    () =>
      address
        ? getTransactionHistory(address).find(
            item => item.id === route.params.recordId,
          )
        : undefined,
    [address, route.params.recordId],
  );
  const [record, setRecord] = useState<PaymentRecord | undefined>(getRecord),
    [lookupError, setLookupError] = useState(''),
    [delayed, setDelayed] = useState(false);
  const initialStatus = useRef(getRecord()?.status).current;
  const status =
    record?.status === 'confirmed'
      ? 'confirmed'
      : record?.status === 'failed' || lookupError
      ? 'failed'
      : delayed
      ? 'delayed'
      : 'pending';
  const notSent = record?.status === 'expired',
    isReceived = record?.direction === 'received';
  const amount = record?.amount || '…',
    displaySymbol = record?.tokenSymbol || 'SOL',
    txHash = record?.signature || '',
    isRealTxHash = !!txHash;
  const errorMessage = record?.error || lookupError;
  const own = {
    primary: username ? `@${username}` : address || '',
    secondary: username ? address || '' : undefined,
  };
  const other = {
    primary: record?.counterpartyUsername
      ? `@${record.counterpartyUsername}`
      : record?.counterparty || '',
    secondary: record?.counterpartyUsername ? record.counterparty : undefined,
  };
  const fromParty = isReceived ? other : own,
    toParty = isReceived ? own : other;
  const timestampLabel = new Date(
    record?.confirmedAt || record?.timestamp || Date.now(),
  ).toLocaleString();
  const amountColor = isReceived ? colors.success : colors.text;
  const canReplace = false,
    replacing = false;
  const noReplacement = () =>
    Alert.alert(
      'Payment already submitted',
      'A broadcast Solana payment cannot be cancelled or replaced from this screen. Check its verified status before retrying.',
    );
  const confirmSpeedUp = noReplacement,
    confirmCancel = noReplacement;
  const openExplorer = () => {
    if (txHash) void Linking.openURL(getExplorerTxUrl(txHash, record?.cluster));
  };
  const checkAgain = async () => {
    if (!address) return;
    setDelayed(false);
    try {
      await reconcilePendingTransactions(address);
      setRecord(getRecord());
    } catch (error) {
      Alert.alert('Status unavailable', (error as Error).message);
    }
  };
  const successPlayed = useRef(false);
  const onSuccessStart = () => {
    if (
      !successPlayed.current &&
      (route.params.celebrate || initialStatus !== 'confirmed')
    ) {
      successPlayed.current = true;
      triggerHaptic.notificationSuccess();
      playSound('pay_success');
      if (record)
        void announcePayment(
          record.direction,
          record.amount,
          record.tokenSymbol,
        );
    }
  };
  useEffect(() => {
    navigation.setOptions({ headerShown: false });
  }, [navigation]);
  useEffect(() => {
    if (!address) return;
    const update = () => {
      const found = getRecord();
      setRecord(found);
      if (found) setLookupError('');
    };
    const off = subscribeHistory(update);
    void initHistory(address)
      .then(() => {
        update();
        if (!getRecord()) setLookupError('Receipt unavailable on this device.');
      })
      .catch(error => setLookupError(error.message));
    return off;
  }, [address, getRecord]);
  useEffect(() => {
    if (
      !address ||
      record?.status === 'confirmed' ||
      record?.status === 'failed'
    )
      return;
    const timer = setInterval(() => {
      void reconcilePendingTransactions(address).catch(() => {});
    }, 3000);
    const late = setTimeout(() => setDelayed(true), 30000);
    return () => {
      clearInterval(timer);
      clearTimeout(late);
    };
  }, [address, record?.status]);
  useEffect(() => {
    if (status === 'confirmed') void refresh();
  }, [status, refresh]);
  const background = <AmbientBackground />;

  if (notSent) {
    return (
      <View style={[styles.container, { paddingTop: insets.top + 40 }]}>
        {background}
        <View style={styles.centerState}>
          <Text style={styles.stateTitle}>Payment request expired</Text>
          <Text style={styles.stateHint}>
            The request or transaction validity window has expired. Check
            History before attempting another payment.
          </Text>
          <View style={styles.amountChip}>
            <Text style={styles.amountChipText}>
              {amount} {displaySymbol}
            </Text>
          </View>
        </View>
        <View style={[styles.actions, { paddingBottom: insets.bottom + 20 }]}>
          <PressableScale
            style={styles.primaryBtn}
            contentStyle={styles.btnInner}
            onPress={() => navigation.popToTop()}
          >
            <Text style={styles.primaryBtnText}>Done</Text>
          </PressableScale>
        </View>
      </View>
    );
  }

  if (status === 'pending') {
    return (
      <View style={[styles.container, { paddingTop: insets.top + 40 }]}>
        {background}
        <View style={styles.centerState}>
          <PendingPulse accent={colors.accent} />
          <Text style={styles.stateTitle}>
            {isReceived ? 'Receiving…' : 'Sending…'}
          </Text>
          <Text style={styles.stateHint}>
            {isReceived
              ? 'Waiting for the sender to finish the transfer'
              : 'Waiting for verified Solana confirmation'}
          </Text>
          <View style={styles.amountChip}>
            <Text style={styles.amountChipText}>
              {amount} {displaySymbol}
            </Text>
          </View>
        </View>
      </View>
    );
  }

  if (status === 'delayed') {
    return (
      <View style={[styles.container, { paddingTop: insets.top + 40 }]}>
        {background}
        <View style={styles.centerState}>
          <PendingPulse accent={colors.accent} />
          <Text style={styles.stateTitle}>Still confirming</Text>
          <Text style={styles.stateHint}>
            {isReceived
              ? 'We have not seen this payment yet. It may still arrive. Check History in a moment.'
              : 'This is taking longer than usual. Your payment may still go through, so please do not send it again. It will update in History once the network confirms it.'}
          </Text>
          <View style={styles.amountChip}>
            <Text style={styles.amountChipText}>
              {amount} {displaySymbol}
            </Text>
          </View>
        </View>
        <View style={[styles.actions, { paddingBottom: insets.bottom + 20 }]}>
          {canReplace && (
            <View style={styles.actionRow}>
              <PressableScale
                style={[styles.secondaryBtn, styles.actionRowBtn]}
                contentStyle={styles.btnInner}
                onPress={confirmSpeedUp}
                disabled={replacing}
              >
                <Text style={styles.secondaryBtnText}>Speed Up</Text>
              </PressableScale>
              <PressableScale
                style={[styles.secondaryBtn, styles.actionRowBtn]}
                contentStyle={styles.btnInner}
                onPress={confirmCancel}
                disabled={replacing}
              >
                <Text
                  style={[styles.secondaryBtnText, { color: colors.danger }]}
                >
                  Cancel Payment
                </Text>
              </PressableScale>
            </View>
          )}
          <PressableScale
            style={styles.secondaryBtn}
            contentStyle={styles.btnInner}
            onPress={checkAgain}
          >
            <Text style={styles.secondaryBtnText}>Check Again</Text>
          </PressableScale>
          <PressableScale
            style={styles.primaryBtn}
            contentStyle={styles.btnInner}
            onPress={() => navigation.popToTop()}
          >
            <Text style={styles.primaryBtnText}>Done</Text>
          </PressableScale>
        </View>
      </View>
    );
  }

  if (status === 'failed') {
    return (
      <View style={[styles.container, { paddingTop: insets.top + 40 }]}>
        {background}
        <View style={styles.centerState}>
          <SuccessBurst colors={['#FF453A', '#FF453A']} reduced />
          <Text style={styles.stateTitle}>Payment failed</Text>
          {errorMessage && <Text style={styles.stateHint}>{errorMessage}</Text>}
        </View>
        <View style={[styles.actions, { paddingBottom: insets.bottom + 20 }]}>
          <PressableScale
            style={styles.primaryBtn}
            contentStyle={styles.btnInner}
            onPress={() => navigation.popToTop()}
          >
            <Text style={styles.primaryBtnText}>Done</Text>
          </PressableScale>
        </View>
      </View>
    );
  }

  const network = `Solana ${
    record?.cluster === 'mainnet-beta' ? 'Mainnet' : 'Devnet'
  } (${displaySymbol})`;
  const fee = record?.feeLamports
    ? `${formatAtomic(BigInt(record.feeLamports), 9)} SOL`
    : 'Unavailable';
  const shareReceipt = async () => {
    try {
      await Share.share({
        title: 'TapPay receipt',
        message: `TapPay — Successful Transaction\n${amount} ${displaySymbol}\nRecipient: ${
          toParty.primary
        }\nSender: ${fromParty.primary}\n${timestampLabel}\nMethod: ${
          record ? paymentMethodLabel(record) : 'Unknown'
        }\nNetwork: ${network}\nNetwork fee: ${fee}\n${
          record?.note ? `Note: ${record.note}\n` : ''
        }Transaction ID: ${txHash}\n${getExplorerTxUrl(
          txHash,
          record?.cluster,
        )}`,
      });
    } catch (error) {
      Alert.alert('Share receipt', (error as Error).message);
    }
  };
  const receiptRow = (label: string, value: string, secondary?: string) => (
    <View key={label} style={styles.receiptRow}>
      <Text style={styles.receiptLabel}>{label}</Text>
      <View style={{ flex: 1, alignItems: 'flex-end' }}>
        <Text
          selectable
          numberOfLines={1}
          ellipsizeMode="middle"
          style={styles.receiptValue}
        >
          {value}
        </Text>
        {!!secondary && (
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            style={styles.receiptSecondary}
          >
            {secondary}
          </Text>
        )}
      </View>
    </View>
  );
  return (
    <View style={[styles.container, { paddingTop: insets.top + 10 }]}>
      <View style={styles.receiptHeader}>
        <PressableScale
          onPress={() => navigation.popToTop()}
          accessibilityLabel="Close receipt"
          contentStyle={styles.receiptRound}
        >
          <Text style={{ fontSize: 22, color: colors.text }}>×</Text>
        </PressableScale>
        <BrandLogo size={27} color={colors.text} showWordmark />
        <PressableScale
          onPress={() => void shareReceipt()}
          accessibilityLabel="Share receipt"
          contentStyle={styles.receiptRound}
        >
          <ExternalLinkIcon size={20} color={colors.text} />
        </PressableScale>
      </View>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={styles.receiptBody}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.receiptHero}>
          <Text
            style={[styles.receiptAmount, { color: amountColor }]}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {amount}
            <Text style={{ fontSize: 19, color: colors.textMuted }}>
              {' '}
              {displaySymbol}
            </Text>
          </Text>
          <Text style={styles.receiptSuccess}>✓ Successful Transaction</Text>
          <Text style={styles.receiptDate}>
            {isReceived ? 'Payment received' : 'Payment sent'} ·{' '}
            {timestampLabel}
          </Text>
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              width: 1,
              height: 1,
              overflow: 'hidden',
              opacity: 0,
            }}
          >
            <SuccessBurst
              colors={['#10A34A', '#10A34A']}
              onStart={onSuccessStart}
            />
          </View>
        </View>
        <View style={styles.parties}>
          {receiptRow(
            'Recipient',
            toParty.primary.startsWith('@')
              ? toParty.primary.slice(1)
              : truncateAddress(toParty.primary, 6, 4),
            toParty.primary.startsWith('@') ? toParty.primary : undefined,
          )}
          {receiptRow(
            'Sender',
            fromParty.primary.startsWith('@')
              ? fromParty.primary.slice(1)
              : truncateAddress(fromParty.primary, 6, 4),
            fromParty.primary.startsWith('@') ? fromParty.primary : undefined,
          )}
        </View>
        <Text style={styles.receiptInfoTitle}>Transaction Info</Text>
        {receiptRow('Method', record ? paymentMethodLabel(record) : 'Unknown')}
        {receiptRow('Network', network)}
        {receiptRow('Network Fee', fee)}
        {!!record?.note && receiptRow('Note', record.note)}
        <View style={styles.receiptRow}>
          <Text style={styles.receiptLabel}>Transaction ID</Text>
          {isRealTxHash ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                flex: 1,
                justifyContent: 'flex-end',
              }}
            >
              <PressableScale
                accessibilityLabel="Copy transaction ID"
                onPress={() => {
                  Clipboard.setString(txHash);
                  Alert.alert('Copied', 'Transaction ID copied to clipboard.');
                }}
                contentStyle={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <Text style={styles.receiptValue}>
                  {truncateAddress(txHash, 4, 4)}
                </Text>
                <CopyIcon size={15} color={colors.textMuted} />
              </PressableScale>
              <PressableScale
                accessibilityLabel="Open transaction in explorer"
                onPress={openExplorer}
                contentStyle={{
                  backgroundColor: colors.surfaceSolidElevated,
                  borderRadius: 20,
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '600',
                    color: colors.text,
                  }}
                >
                  Explorer ↗
                </Text>
              </PressableScale>
            </View>
          ) : (
            <Text style={styles.receiptValue}>Unavailable</Text>
          )}
        </View>
      </ScrollView>
      <View style={[styles.actions, { paddingBottom: insets.bottom + 12 }]}>
        {record &&
          (!record.counterpartyKind ||
            record.counterpartyKind === 'wallet') && (
            <PressableScale
              accessibilityLabel="Pay this recipient again"
              style={styles.primaryBtn}
              contentStyle={styles.btnInner}
              onPress={() =>
                navigation.navigate('SendPayment', {
                  recipient: record.counterparty,
                  recipientUsername: record.counterpartyUsername,
                })
              }
            >
              <Text style={styles.primaryBtnText}>
                Pay{' '}
                {record.counterpartyUsername
                  ? `@${record.counterpartyUsername}`
                  : 'again'}
                {record.counterpartyUsername ? ' again' : ''}
              </Text>
            </PressableScale>
          )}
        <PressableScale
          style={[styles.secondaryBtn, { marginBottom: 0, marginTop: 10 }]}
          contentStyle={styles.btnInner}
          onPress={() => void shareReceipt()}
        >
          <Text style={styles.secondaryBtnText}>Share Receipt</Text>
        </PressableScale>
      </View>
    </View>
  );
}

function PendingPulse({ accent }: { accent: string }) {
  const p = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(p, {
        toValue: 1,
        duration: 1600,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [p]);
  const ring = (off: number) => {
    const v = Animated.modulo(Animated.add(p, off), 1);
    return (
      <Animated.View
        style={{
          position: 'absolute',
          width: 88,
          height: 88,
          borderRadius: 44,
          borderWidth: 2,
          borderColor: accent,
          opacity: v.interpolate({
            inputRange: [0, 0.2, 1],
            outputRange: [0, 0.6, 0],
          }),
          transform: [
            {
              scale: v.interpolate({
                inputRange: [0, 1],
                outputRange: [1, 2.2],
              }),
            },
          ],
        }}
      />
    );
  };
  return (
    <View
      style={{
        width: 200,
        height: 200,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {ring(0)}
      {ring(0.5)}
      <View
        style={{
          width: 88,
          height: 88,
          borderRadius: 44,
          overflow: 'hidden',
          backgroundColor: '#0A84FF',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <ContactlessWave size={38} color="#FFFFFF" />
      </View>
    </View>
  );
}
function createStyles(colors: AppColors) {
  return StyleSheet.create({
    receiptHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      marginBottom: 8,
    },
    receiptRound: {
      width: 40,
      height: 40,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    receiptBody: {
      flexGrow: 1,
      paddingHorizontal: 20,
      justifyContent: 'center',
      paddingVertical: 8,
    },
    receiptHero: { alignItems: 'center', paddingVertical: 16 },
    receiptAmount: {
      fontSize: 49,
      fontWeight: '700',
      letterSpacing: -2,
      maxWidth: '100%',
    },
    receiptSuccess: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.success,
      marginTop: 14,
    },
    receiptDate: {
      fontSize: 11,
      color: colors.textSubtle,
      marginTop: 10,
      textAlign: 'center',
    },
    parties: {
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderStyle: 'dashed',
      borderColor: colors.border,
      marginTop: 12,
      paddingVertical: 5,
    },
    receiptRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 11,
    },
    receiptLabel: { fontSize: 12, color: colors.textMuted },
    receiptValue: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text,
      textAlign: 'right',
    },
    receiptSecondary: { fontSize: 12, color: colors.textMuted, marginTop: 3 },
    receiptInfoTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.text,
      marginTop: 16,
      marginBottom: 6,
    },
    container: { flex: 1, backgroundColor: colors.background },
    scrollContent: { paddingHorizontal: 20 },
    centerState: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 32,
      gap: 10,
    },
    hero: { alignItems: 'center', marginTop: 4, marginBottom: 8 },
    stateTitle: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.textMuted,
      marginTop: -30,
    },
    stateHint: {
      fontSize: 12,
      color: colors.textMuted,
      textAlign: 'center',
      lineHeight: 20,
    },
    amountChip: {
      marginTop: 8,
      paddingHorizontal: 16,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: colors.surfaceSolid,
      borderWidth: 1,
      borderColor: colors.border,
    },
    amountChipText: { fontSize: 14, fontWeight: '700', color: colors.text },
    bigAmount: {
      fontSize: 39,
      fontWeight: '700',
      letterSpacing: -1,
      marginTop: 6,
      maxWidth: '100%',
    },
    bigUnit: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.textMuted,
      letterSpacing: 0,
    },
    heroSub: { fontSize: 12, color: colors.textMuted, marginTop: 4 },
    ticket: {
      marginTop: 18,
      borderRadius: 26,
      backgroundColor: 'rgba(255,255,255,0.08)',
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.18)',
      paddingHorizontal: 18,
    },
    ticketRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      paddingVertical: 15,
      gap: 16,
    },
    ticketRowBorder: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.separator,
    },
    ticketKey: { fontSize: 13, color: colors.textMuted, fontWeight: '500' },
    ticketValWrap: { flex: 1, alignItems: 'flex-end' },
    ticketVal: { fontSize: 12, color: colors.text, fontWeight: '600' },
    ticketSub: { fontSize: 12, color: colors.textSubtle, marginTop: 2 },
    notch: {
      position: 'absolute',
      top: '50%',
      width: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      marginTop: -9,
    },
    notchL: { left: -10 },
    notchR: { right: -10 },
    explorerLink: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 18,
    },
    explorerLinkText: { fontSize: 13, fontWeight: '400', color: colors.accent },
    actions: { paddingHorizontal: 20, paddingTop: 8 },
    actionRow: { flexDirection: 'row', gap: 12 },
    actionRowBtn: { flex: 1 },
    secondaryBtn: {
      borderRadius: 26,
      overflow: 'hidden',
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 12,
    },
    secondaryBtnText: { fontSize: 15, fontWeight: '600', color: colors.text },
    primaryBtn: {
      borderRadius: 26,
      overflow: 'hidden',
      backgroundColor: colors.text,
    },
    btnInner: { height: 52, alignItems: 'center', justifyContent: 'center' },
    primaryBtnText: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.background,
    },
  });
}
