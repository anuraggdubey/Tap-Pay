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
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useWallet } from '../context/WalletContext';
import { useTheme } from '../context/ThemeContext';
import { RootStackParamList } from '../navigation/AppNavigator';
import { validateAmount } from '../utils/validation';
import { truncateAddress } from '../utils/format';
import { formatAtomic, parseAtomic } from '../utils/amounts';
import {
  initNfc,
  isNfcEnabled,
  openNfcSettings,
  readReceiverAddress,
  cancelNfcRead,
} from '../services/nfcReader';
import {
  preparePayment,
  sendPreparedPayment,
  type PaymentPreview,
} from '../services/tapPayment';
import { readyConnection } from '../services/connection';
import { CLUSTER, USDC_MINT } from '../config/solana';
import { getTransactionHistory, recordTransaction } from '../services/history';
import { reverseResolveAddress } from '../services/registry';
import { TOKENS, getTokenByMint } from '../config/tokens';
import type { PaymentIntent } from '../types/payment';
import ConfirmPaymentModal from '../components/ConfirmPaymentModal';
import InsufficientBalanceModal from '../components/InsufficientBalanceModal';
import NfcNotAvailableModal from '../components/NfcNotAvailableModal';
import NfcWaitingCard from '../components/NfcWaitingCard';
import { CrossIcon } from '../components/AppIcons';
import { triggerHaptic } from '../utils/haptics';
import AmbientBackground from '../components/AmbientBackground';
import type { AppColors } from '../theme';
import PressableScale from '../components/PressableScale';
type Props = {
  navigation: NativeStackNavigationProp<RootStackParamList, 'SendTap'>;
};
const KEYS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['.', '0', '⌫'],
] as const;
const formatSol = (value: bigint) => `${formatAtomic(value, 9)} SOL`;
const SUPPORTED_TOKENS = Object.fromEntries(
  TOKENS.map(token => [token.symbol, token]),
);
type Recipient = {
  receiverAddress: string;
  receiverUsername?: string;
  requestedAmount: string;
  requestedToken: string;
  intent: PaymentIntent;
};
export default function SendTapScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets(),
    { address, balance } = useWallet(),
    { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const [amount, setAmount] = useState(''),
    [phase, setPhase] = useState<
      | 'idle'
      | 'reading'
      | 'confirming'
      | 'broadcasting'
      | 'completed'
      | 'failed'
    >('idle'),
    [loading, setLoading] = useState(false),
    [estimatedFeeLamports, setEstimatedFee] = useState<bigint | null>(null),
    [timeLeft, setTimeLeft] = useState(120),
    [activeAmount, setActiveAmount] = useState('');
  const [balanceModalVisible, setBalanceModalVisible] = useState(false),
    [nfcModalVisible, setNfcModalVisible] = useState(false),
    [pendingRecipient, setPendingRecipient] = useState<Recipient | null>(null),
    [confirmVisible, setConfirmVisible] = useState(false),
    [confirming, setConfirming] = useState(false),
    [scanHint, setScanHint] = useState<string | null>(null),
    [tapReadyArmed, setTapReadyArmed] = useState(false),
    [preview, setPreview] = useState<PaymentPreview | null>(null);
  const balanceCheckData = preview
    ? {
        requiredTotal:
          preview.built.feeLamports +
          preview.built.rentLamports +
          (preview.intent.mint ? 0n : parseAtomic(preview.intent.amount, 9)),
        balance,
      }
    : null;
  const live = useRef(false),
    scanEpoch = useRef(0);
  useEffect(() => {
    navigation.setOptions({ headerShown: false });
  }, [navigation]);
  useFocusEffect(
    useCallback(() => {
      live.current = true;
      return () => {
        live.current = false;
        scanEpoch.current++;
        void cancelNfcRead();
      };
    }, []),
  );
  useEffect(() => {
    const expiry = pendingRecipient?.intent.expiresAt;
    if (!expiry) return;
    const update = () =>
      setTimeLeft(Math.max(0, Math.ceil((expiry - Date.now()) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [pendingRecipient]);
  const acceptIntent = async (request: PaymentIntent, method: 'nfc' | 'qr') => {
    request = { ...request, paymentMethod: method };
    if (
      (CLUSTER === 'mainnet-beta' && request.mint === USDC_MINT.toBase58()) ||
      (!request.amount && !amount)
    ) {
      navigation.replace('SendPayment', {
        intent: { ...request, amount: request.amount || amount },
      });
      return;
    }
    const intent = { ...request, amount: request.amount || amount };
    setPhase('reading');
    setActiveAmount(intent.amount);
    setLoading(true);
    try {
      const result = await preparePayment(intent);
      if (!live.current) return;
      setPreview(result);
      setEstimatedFee(result.built.feeLamports + result.built.rentLamports);
      const recipient: Recipient = {
        receiverAddress: intent.recipient,
        requestedAmount: intent.amount,
        requestedToken: getTokenByMint(intent.mint)?.symbol || 'SPL',
        intent,
      };
      setPendingRecipient(recipient);
      setPhase('confirming');
      setConfirmVisible(true);
      triggerHaptic.impactMedium();
      void reverseResolveAddress(intent.recipient)
        .then(name => {
          if (live.current && name)
            setPendingRecipient(current =>
              current?.intent.reference === intent.reference
                ? { ...current, receiverUsername: name }
                : current,
            );
        })
        .catch(() => {});
    } catch (error) {
      if (live.current) {
        setPhase('idle');
        Alert.alert('Payment review', (error as Error).message);
      }
    } finally {
      if (live.current) setLoading(false);
    }
  };
  const scanNfc = async () => {
    if (loading || confirming) return;
    const generation = ++scanEpoch.current;
    setLoading(true);
    try {
      if (!(await initNfc())) {
        setNfcModalVisible(true);
        return;
      }
      if (!(await isNfcEnabled())) {
        await openNfcSettings();
        return;
      }
      setPhase('reading');
      setScanHint(null);
      const response = await readReceiverAddress({
        onHint: hint => {
          if (live.current) setScanHint(hint);
        },
      });
      await cancelNfcRead();
      if (!live.current || scanEpoch.current !== generation) return;
      if (response.status === 'CANCELLED') {
        setPhase('idle');
        return;
      }
      if (response.status !== 'SUCCESS' || !response.intent)
        throw new Error(
          response.errorMessage || 'No valid payment request found',
        );
      await acceptIntent(response.intent, 'nfc');
    } catch (error) {
      if (live.current) {
        setPhase('idle');
        Alert.alert('NFC payment', (error as Error).message);
      }
    } finally {
      if (live.current) setLoading(false);
    }
  };
  const handleArm = () => {
    if (validateAmount(amount, 9).valid) void scanNfc();
  };
  const handleScanRequest = () =>
    Alert.alert(
      'Scan Payment Request',
      'Choose how to read the recipient request.',
      [
        { text: 'NFC', onPress: () => void scanNfc() },
        {
          text: 'QR Code',
          onPress: () => {
            void cancelNfcRead();
            navigation.navigate('ScanPayment', { amount });
          },
        },
        { text: 'Cancel', style: 'cancel' },
      ],
    );
  const handleCancel = () => {
    if (confirming) return;
    scanEpoch.current++;
    void cancelNfcRead();
    setConfirmVisible(false);
    setPendingRecipient(null);
    setPreview(null);
    setPhase('idle');
    setLoading(false);
  };
  const handleConfirmSend = async () => {
    if (!preview || confirming) return;
    setConfirming(true);
    setPhase('broadcasting');
    try {
      const row = await sendPreparedPayment({
        ...preview,
        counterpartyUsername: pendingRecipient?.receiverUsername,
      });
      if (pendingRecipient?.receiverUsername)
        await recordTransaction({
          ...row,
          counterpartyUsername: pendingRecipient.receiverUsername,
        });
      if (live.current) {
        setConfirmVisible(false);
        navigation.replace('TransactionStatus', {
          recordId: row.id,
          celebrate: true,
        });
      }
    } catch (error) {
      if (live.current) {
        setConfirmVisible(false);
        const row = address
          ? getTransactionHistory(address).find(
              item =>
                item.reference === preview.intent.reference &&
                item.direction === 'sent',
            )
          : undefined;
        if (row) navigation.replace('TransactionStatus', { recordId: row.id });
        else setPhase('idle');
        Alert.alert('Payment status', (error as Error).message);
      }
    } finally {
      if (live.current) setConfirming(false);
    }
  };
  const handleToggleTapReady = async () => {
    if (tapReadyArmed) {
      setTapReadyArmed(false);
      return;
    }
    try {
      if (!(await initNfc())) {
        setNfcModalVisible(true);
        return;
      }
      await readyConnection();
      setTapReadyArmed(true);
      triggerHaptic.impactMedium();
    } catch (error) {
      Alert.alert('Tap Ready', (error as Error).message);
    }
  };
  const onKeyPress = (key: string) => {
    if (loading) return;
    triggerHaptic.selection();
    setEstimatedFee(null);
    setTapReadyArmed(false);
    setAmount(current => {
      if (key === '⌫') return current.slice(0, -1);
      if (key === '.')
        return current.includes('.') ? current : current ? current + '.' : '0.';
      const next = current === '0' ? key : current + key;
      return next.length <= 22 && (next.split('.')[1]?.length || 0) <= 9
        ? next
        : current;
    });
  };
  if (phase !== 'idle') {
    const isBusy = phase === 'broadcasting';
    const isCompleted = phase === 'completed';

    // Map TapSenderPhase to NfcWaitingCard visual phase
    let visualPhase: 'searching' | 'broadcasting' | 'success' | 'failed';
    if (phase === 'reading' || phase === 'confirming') {
      visualPhase = 'searching';
    } else if (phase === 'broadcasting') {
      visualPhase = 'broadcasting';
    } else if (phase === 'completed') {
      visualPhase = 'success';
    } else {
      visualPhase = 'failed';
    }

    const gasDisplay = estimatedFeeLamports
      ? formatSol(estimatedFeeLamports).replace(/ SOL$/, '')
      : '—';

    const confirmToken = (
      pendingRecipient?.requestedToken || 'SOL'
    ).toUpperCase();
    const confirmDecimals = SUPPORTED_TOKENS[confirmToken]?.decimals ?? 9;
    const confirmDisplayAmount =
      pendingRecipient?.requestedAmount || activeAmount || amount || '0';
    let confirmAmountAtomic = 0n;
    try {
      confirmAmountAtomic = parseAtomic(confirmDisplayAmount, confirmDecimals);
    } catch {
      confirmAmountAtomic = 0n;
    }

    return (
      <>
        <NfcWaitingCard
          accent="blue"
          phase={visualPhase}
          direction="send"
          amount={pendingRecipient?.requestedAmount || activeAmount || amount}
          tokenSymbol={confirmToken}
          timeLeft={timeLeft}
          gasEstimate={gasDisplay}
          hint={scanHint}
          onClose={isBusy ? undefined : handleCancel}
          footer={
            !isBusy && !isCompleted ? (
              <TouchableOpacity
                style={styles.cancelLink}
                onPress={handleCancel}
                activeOpacity={0.7}
              >
                <Text style={styles.cancelLinkText}>Cancel</Text>
              </TouchableOpacity>
            ) : null
          }
        />
        <ConfirmPaymentModal
          visible={confirmVisible && !!pendingRecipient}
          recipient={pendingRecipient?.receiverAddress ?? ''}
          recipientUsername={pendingRecipient?.receiverUsername}
          amountAtomic={confirmAmountAtomic}
          feeLamports={estimatedFeeLamports ?? 0n}
          reviewDetails={
            preview?.intent.fiatAmount
              ? `INR ${preview.intent.fiatAmount} • Price data by CoinGecko`
              : undefined
          }
          loading={confirming}
          tokenSymbol={confirmToken}
          displayAmount={
            pendingRecipient?.requestedAmount || confirmToken !== 'SOL'
              ? confirmDisplayAmount
              : undefined
          }
          onConfirm={handleConfirmSend}
          onCancel={handleCancel}
        />
      </>
    );
  }

  const displayAmount = amount === '' ? '0' : amount;
  const canPay = validateAmount(amount).valid && !loading;

  return (
    <View
      style={[
        styles.payRoot,
        { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12 },
      ]}
    >
      <AmbientBackground />
      <View style={styles.payHeader}>
        <TouchableOpacity
          style={styles.closeBtn}
          onPress={() => navigation.goBack()}
          activeOpacity={0.8}
        >
          <CrossIcon size={16} color={colors.text} />
        </TouchableOpacity>

        <View style={styles.payHeaderCenter}>
          <Text style={styles.payHeaderTitle}>
            {address ? truncateAddress(address, 6, 4) : 'Tap Pay'}
          </Text>
          <Text style={styles.payHeaderBalance}>
            {formatSol(balance).replace(/ SOL$/, '')} SOL available
          </Text>
        </View>

        <View style={styles.closeBtnSpacer} />
      </View>

      <View style={styles.amountStage}>
        <Text style={styles.bigAmount} numberOfLines={1} adjustsFontSizeToFit>
          {displayAmount}
        </Text>
        <View style={styles.currencyRow}>
          <Text style={styles.currencyText}>SOL</Text>
          {estimatedFeeLamports !== null && validateAmount(amount).valid && (
            <Text style={styles.gasHint}>
              Gas ~{formatSol(estimatedFeeLamports).replace(/ SOL$/, '')}
            </Text>
          )}
          {validateAmount(amount).valid && !loading && (
            <TouchableOpacity
              style={[
                styles.tapReadyPill,
                tapReadyArmed && styles.tapReadyPillArmed,
              ]}
              onPress={handleToggleTapReady}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel={
                tapReadyArmed
                  ? 'Disarm Tap-Ready session'
                  : 'Pre-arm Tap-Ready session'
              }
            >
              <Text
                style={[
                  styles.tapReadyPillText,
                  tapReadyArmed && styles.tapReadyPillTextArmed,
                ]}
              >
                {tapReadyArmed ? 'Tap-Ready Armed' : 'Arm Tap-Ready'}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      <View style={styles.keypad}>
        {KEYS.map(row => (
          <View key={row.join('-')} style={styles.keypadRow}>
            {row.map(key => (
              <PressableScale
                key={key}
                style={styles.key}
                contentStyle={styles.keyInner}
                onPress={() => onKeyPress(key)}
                scaleTo={0.92}
              >
                <Text style={styles.keyText}>{key}</Text>
              </PressableScale>
            ))}
          </View>
        ))}
      </View>

      <PressableScale
        style={[styles.payButton, !canPay && styles.payButtonDisabled]}
        contentStyle={styles.payButtonInner}
        onPress={handleArm}
        disabled={!canPay}
      >
        {loading ? (
          <ActivityIndicator color={colors.background} />
        ) : (
          <Text style={styles.payButtonText}>Pay</Text>
        )}
      </PressableScale>

      <TouchableOpacity
        style={styles.scanRequestBtn}
        onPress={handleScanRequest}
        disabled={loading}
        activeOpacity={0.7}
      >
        <Text style={styles.scanRequestBtnText}>Scan Payment Request</Text>
      </TouchableOpacity>

      {balanceCheckData && (
        <InsufficientBalanceModal
          visible={balanceModalVisible}
          onClose={() => setBalanceModalVisible(false)}
          requiredLamports={balanceCheckData.requiredTotal}
          currentBalanceLamports={balanceCheckData.balance}
          userAddress={address || ''}
        />
      )}

      <NfcNotAvailableModal
        visible={nfcModalVisible}
        onClose={() => setNfcModalVisible(false)}
        onSwitchToUsernamePay={() => {
          setNfcModalVisible(false);
          navigation.navigate('SendPayment');
        }}
      />
    </View>
  );
}
function createStyles(colors: AppColors, isDark: boolean) {
  const rim = isDark ? 'rgba(255,255,255,0.18)' : colors.border;
  return StyleSheet.create({
    payRoot: {
      flex: 1,
      backgroundColor: colors.background,
      paddingHorizontal: 20,
    },
    payHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 8,
    },
    closeBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: isDark ? 'rgba(255,255,255,0.16)' : colors.surfaceSolid,
      borderWidth: 1,
      borderColor: rim,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeBtnSpacer: {
      width: 36,
    },
    payHeaderCenter: {
      alignItems: 'center',
      flex: 1,
    },
    payHeaderTitle: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.text,
    },
    payHeaderBalance: {
      marginTop: 3,
      fontSize: 13,
      color: colors.textMuted,
      fontWeight: '500',
    },
    amountStage: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 12,
    },
    bigAmount: {
      fontSize: 56,
      fontWeight: '700',
      color: colors.text,
      letterSpacing: -1.5,
      maxWidth: '100%',
    },
    currencyRow: {
      marginTop: 8,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    currencyText: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textMuted,
    },
    gasHint: {
      fontSize: 12,
      color: colors.textSubtle,
      fontWeight: '500',
    },
    tapReadyPill: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    tapReadyPillArmed: {
      borderColor: colors.accent,
      backgroundColor: colors.accent,
    },
    tapReadyPillText: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.textMuted,
    },
    tapReadyPillTextArmed: {
      color: colors.background,
    },
    keypad: {
      paddingBottom: 8,
    },
    keypadRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    key: {
      width: '33.33%',
    },
    keyInner: {
      height: 64,
      alignItems: 'center',
      justifyContent: 'center',
    },
    keyText: {
      fontSize: 26,
      fontWeight: '400',
      color: colors.text,
    },
    payButton: {
      backgroundColor: colors.text,
      borderRadius: 28,
      marginTop: 8,
      overflow: 'hidden',
    },
    payButtonInner: {
      minHeight: 56,
      alignItems: 'center',
      justifyContent: 'center',
    },
    payButtonDisabled: {
      opacity: 0.35,
    },
    payButtonText: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.background,
    },
    cancelLink: {
      marginTop: 20,
      paddingVertical: 10,
      paddingHorizontal: 16,
    },
    cancelLinkText: {
      fontSize: 13,
      fontWeight: '400',
      color: colors.accent,
    },
    scanRequestBtn: {
      alignSelf: 'center',
      paddingVertical: 10,
      paddingHorizontal: 16,
    },
    scanRequestBtnText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.accent,
    },
  });
}
