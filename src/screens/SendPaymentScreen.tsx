import TokenPicker from '../components/TokenPicker';
import { getTokenBalance } from '../services/tokens/tokenBalance';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRoute } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useWallet } from '../context/WalletContext';
import { useTheme } from '../context/ThemeContext';
import { RootStackParamList } from '../navigation/AppNavigator';
import {
  resolveUsernameDetails,
  reverseResolveAddress,
} from '../services/registry';
import {
  validateAmount,
  validateUsername,
  validateAddress,
} from '../utils/validation';
import { truncateAddress } from '../utils/format';
import { formatAtomic, parseAtomic, fiatToAtomic } from '../utils/amounts';
import { TOKENS } from '../config/tokens';
import { CLUSTER, USDC_MINT } from '../config/solana';
import {
  createIntent,
  preparePayment,
  sendPreparedPayment,
  type PaymentPreview,
} from '../services/tapPayment';
import { getPrices, requireFreshPrices } from '../services/prices';
import { decodePaymentQr } from '../utils/paymentQr';
import type { PaymentIntent } from '../types/payment';
import ConfirmPaymentModal from '../components/ConfirmPaymentModal';
import InsufficientBalanceModal from '../components/InsufficientBalanceModal';
import { recordTransaction } from '../services/history';
import SwapFundingModal from '../components/SwapFundingModal';
import { CrossIcon } from '../components/AppIcons';
import { triggerHaptic } from '../utils/haptics';
import AmbientBackground from '../components/AmbientBackground';
import type { AppColors } from '../theme';
type Props = {
  navigation: NativeStackNavigationProp<RootStackParamList, 'SendPayment'>;
};
type PayMode = 'username' | 'address';
const KEYS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['.', '0', '⌫'],
] as const;
const FLOATING_TAB_CLEARANCE = 100;
export default function SendPaymentScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets(),
    route = useRoute(),
    isPayTab = route.name === 'Pay';
  const { address, balance } = useWallet(),
    { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const [mode, setMode] = useState<PayMode>('username'),
    [usernameInput, setUsernameInput] = useState(''),
    [addressInput, setAddressInput] = useState('');
  const [resolvedAddress, setResolvedAddress] = useState<string | null>(null),
    [resolvedUsername, setResolvedUsername] = useState<string | null>(null),
    [searching, setSearching] = useState(false);
  const searchEpoch = useRef(0);
  useEffect(
    () => () => {
      searchEpoch.current++;
    },
    [],
  );
  const [amount, setAmount] = useState(''),
    [selectedToken, setSelectedToken] = useState('USDC'),
    [sending, setSending] = useState(false),
    [estimatedFeeLamports, setEstimatedFee] = useState<bigint | null>(null);
  const [confirmModalVisible, setConfirmModalVisible] = useState(false),
    [insufficientModalVisible, setInsufficientModalVisible] = useState(false),
    [preview, setPreview] = useState<PaymentPreview | null>(null),
    [requestIntent, setRequestIntent] = useState<PaymentIntent | null>(null);
  const [fundingIntent, setFundingIntent] = useState<PaymentIntent | null>(
    null,
  );
  const balanceCheckData = preview
    ? {
        feeLamports: preview.built.feeLamports + preview.built.rentLamports,
        requiredTotal: preview.built.feeLamports + preview.built.rentLamports,
        balance,
      }
    : null;
  const [tokenPicker, setTokenPicker] = useState(false),
    [tokenBalance, setTokenBalance] = useState(''),
    [note, setNote] = useState('');
  useEffect(() => {
    let active = true;
    setTokenBalance('');
    if (address)
      void getTokenBalance(
        address,
        TOKENS.find(t => t.symbol === selectedToken)?.mint || null,
      )
        .then(value => {
          if (active) setTokenBalance(value.display);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [address, selectedToken]);
  useEffect(() => {
    navigation.setOptions({ headerShown: isPayTab ? false : !resolvedAddress });
  }, [navigation, resolvedAddress, isPayTab]);
  useEffect(() => {
    const generation = ++searchEpoch.current;
    setNote('');
    setEstimatedFee(null);
    setConfirmModalVisible(false);
    setSearching(false);
    const requestedMode = (route.params as { mode?: PayMode } | undefined)
      ?.mode;
    if (requestedMode) {
      setMode(requestedMode);
      setResolvedAddress(null);
      setResolvedUsername(null);
      setRequestIntent(null);
      setPreview(null);
      setEstimatedFee(null);
      setAmount('');
    }
    const savedRecipient = route.params as
      | { recipient?: string; recipientUsername?: string }
      | undefined;
    if (
      savedRecipient?.recipient &&
      validateAddress(savedRecipient.recipient)
    ) {
      setResolvedAddress(savedRecipient.recipient);
      setResolvedUsername(null);
      setRequestIntent(null);
      setAmount('');
      setPreview(null);
      if (savedRecipient.recipientUsername)
        void reverseResolveAddress(savedRecipient.recipient)
          .then(name => {
            if (
              generation === searchEpoch.current &&
              name === savedRecipient.recipientUsername
            )
              setResolvedUsername(name);
          })
          .catch(() => {});
    }
    const incoming = (route.params as { intent?: PaymentIntent } | undefined)
      ?.intent;
    if (incoming) {
      setResolvedUsername(null);
      setEstimatedFee(null);
      setConfirmModalVisible(false);
      setRequestIntent(incoming);
      setResolvedAddress(incoming.recipient);
      setAmount(incoming.amount);
      setSelectedToken(incoming.mint ? 'USDC' : 'SOL');
      setPreview(null);
    }
  }, [route.params]);
  const switchMode = (value: PayMode) => {
    searchEpoch.current++;
    setSearching(false);
    triggerHaptic.selection();
    setMode(value);
    setResolvedAddress(null);
    setResolvedUsername(null);
    setUsernameInput('');
    setAddressInput('');
    setAmount('');
    setPreview(null);
    setRequestIntent(null);
    setEstimatedFee(null);
  };
  const clearResolved = () => {
    searchEpoch.current++;
    setSearching(false);
    setResolvedAddress(null);
    setResolvedUsername(null);
    setAmount('');
    setPreview(null);
    setRequestIntent(null);
    setEstimatedFee(null);
  };
  const handleSearchUsername = async () => {
    const value = usernameInput.trim().replace(/^@/, '').toLowerCase(),
      validation = validateUsername(value);
    if (!validation.valid) {
      Alert.alert('Invalid Username', validation.error);
      return;
    }
    setSearching(true);
    const generation = ++searchEpoch.current;
    try {
      const result = await resolveUsernameDetails(value);
      if (generation !== searchEpoch.current) return;
      if (!result)
        throw new Error(
          'This username is not registered on the configured Solana network.',
        );
      const registeredName = await reverseResolveAddress(result.address);
      if (generation !== searchEpoch.current) return;
      setResolvedAddress(result.address);
      setResolvedUsername(registeredName || value);
      setAmount('');
      triggerHaptic.notificationSuccess();
    } catch (error) {
      if (generation === searchEpoch.current)
        Alert.alert('Username lookup', (error as Error).message);
    } finally {
      if (generation === searchEpoch.current) setSearching(false);
    }
  };
  const handleValidateAddress = () => {
    const input = addressInput.trim();
    if (input.startsWith('solana:')) {
      const request = decodePaymentQr(input);
      if (!request) {
        Alert.alert(
          'Invalid request',
          'The payment request is malformed, expired or for another network.',
        );
        return;
      }
      setResolvedUsername(null);
      setPreview(null);
      setEstimatedFee(null);
      setRequestIntent(request);
      setResolvedAddress(request.recipient);
      setAmount(request.amount);
      setSelectedToken(request.mint ? 'USDC' : 'SOL');
      return;
    }
    if (!validateAddress(input)) {
      Alert.alert('Invalid Address', 'Enter a valid Solana wallet address.');
      return;
    }
    setResolvedAddress(input);
    setAmount('');
  };
  const onKeyPress = (key: string) => {
    if (sending || (requestIntent?.amount && !requestIntent.flexibleToken))
      return;
    triggerHaptic.selection();
    setPreview(null);
    setEstimatedFee(null);
    setAmount(current => {
      if (key === '⌫') return current.slice(0, -1);
      if (key === '.')
        return current.includes('.') ? current : current ? current + '.' : '0.';
      const next = current === '0' ? key : current + key;
      const decimals =
        selectedToken === 'SOL' ? 9 : selectedToken === 'INR' ? 2 : 6;
      return next.length <= 22 && (next.split('.')[1]?.length || 0) <= decimals
        ? next
        : current;
    });
  };
  const acceptPreview = (built: PaymentPreview) => {
    setPreview(built);
    setEstimatedFee(built.built.feeLamports + built.built.rentLamports);
    setConfirmModalVisible(true);
  };
  const handleInitiateSend = async () => {
    if (!resolvedAddress || sending) return;
    setSending(true);
    try {
      let intent = requestIntent?.flexibleToken
        ? null
        : requestIntent?.amount
        ? requestIntent
        : requestIntent
        ? { ...requestIntent, amount }
        : null;
      if (!intent) {
        let paymentAmount = amount;
        const inr = selectedToken === 'INR';
        if (inr) {
          const prices = await getPrices();
          requireFreshPrices(prices);
          paymentAmount = formatAtomic(
            fiatToAtomic(amount, prices['usd-coin'].inr, 6),
            6,
          );
        }
        intent = createIntent(
          resolvedAddress,
          paymentAmount,
          selectedToken === 'SOL' ? null : USDC_MINT.toBase58(),
          inr ? amount : undefined,
        );
      }
      if (CLUSTER === 'mainnet-beta' && intent.mint === USDC_MINT.toBase58()) {
        setFundingIntent(intent);
        return;
      }
      intent = {
        ...intent,
        paymentMethod:
          intent.paymentMethod ||
          (requestIntent ? 'qr' : resolvedUsername ? 'username' : 'address'),
      };
      const built = await preparePayment(intent);
      acceptPreview(built);
    } catch (error) {
      Alert.alert('Payment review', (error as Error).message);
    } finally {
      setSending(false);
    }
  };
  const handleConfirmSend = async () => {
    if (!preview || sending) return;
    setSending(true);
    try {
      const record = await sendPreparedPayment({
        ...preview,
        counterpartyUsername: resolvedUsername || undefined,
      });
      if (resolvedUsername || note.trim())
        await recordTransaction({
          ...record,
          counterpartyUsername: resolvedUsername || undefined,
          note: note.trim() || undefined,
        });
      setConfirmModalVisible(false);
      navigation.navigate('TransactionStatus', {
        recordId: record.id,
        celebrate: true,
      });
      setPreview(null);
      setAmount('');
      setNote('');
    } catch (error) {
      setConfirmModalVisible(false);
      Alert.alert(
        'Payment status',
        (error as Error).message + ' Check History before retrying.',
      );
    } finally {
      setSending(false);
    }
  };
  const recipientDisplay = resolvedUsername
    ? `@${resolvedUsername}`
    : truncateAddress(resolvedAddress || '', 6, 4);

  const displayAmount = amount === '' ? '0' : amount;
  const canPay =
    validateAmount(
      amount,
      selectedToken === 'SOL' ? 9 : selectedToken === 'INR' ? 2 : 6,
    ).valid && !sending;

  // Cash App-style amount entry (same pattern as NFC SendTap)
  if (resolvedAddress) {
    const amountBottomPad =
      insets.bottom + 12 + (isPayTab ? FLOATING_TAB_CLEARANCE : 24);
    return (
      <View
        style={[
          styles.payRoot,
          { paddingTop: insets.top + 8, paddingBottom: amountBottomPad },
        ]}
      >
        <AmbientBackground />
        <View style={styles.payHeader}>
          <TouchableOpacity
            style={styles.closeBtn}
            onPress={clearResolved}
            activeOpacity={0.8}
          >
            <CrossIcon size={16} color={colors.text} />
          </TouchableOpacity>

          <View style={styles.payHeaderCenter}>
            {resolvedUsername ? (
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>
                  {resolvedUsername.charAt(0).toUpperCase()}
                </Text>
              </View>
            ) : null}
            <Text style={styles.payHeaderTitle}>{recipientDisplay}</Text>
            <Text style={styles.payHeaderBalance}>
              {formatAtomic(balance, 9)} SOL available
            </Text>
          </View>

          <View style={styles.closeBtnSpacer} />
        </View>

        <View style={styles.amountStage}>
          <Text style={styles.bigAmount} numberOfLines={1} adjustsFontSizeToFit>
            {displayAmount}
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Choose payment coin"
            disabled={!!requestIntent && !requestIntent.flexibleToken}
            onPress={() => setTokenPicker(true)}
            style={{
              borderWidth: 1.5,
              borderColor: colors.text,
              borderRadius: 28,
              paddingHorizontal: 18,
              paddingVertical: 10,
              flexDirection: 'row',
              gap: 12,
              alignItems: 'center',
            }}
          >
            <Text
              style={{ fontSize: 17, fontWeight: '600', color: colors.text }}
            >
              {selectedToken} ⌄
            </Text>
          </TouchableOpacity>
          <Text
            style={{ fontSize: 12, color: colors.textMuted, marginTop: 14 }}
          >
            Balance {tokenBalance || '—'} {selectedToken}
          </Text>
          {estimatedFeeLamports !== null && (
            <Text style={styles.gasHint}>
              Estimated fee and rent {formatAtomic(estimatedFeeLamports, 9)} SOL
            </Text>
          )}
          <Text style={styles.addrHint}>
            {truncateAddress(resolvedAddress, 8, 6)}
          </Text>
        </View>

        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder="Add a note..."
          placeholderTextColor={colors.textSubtle}
          maxLength={140}
          style={{
            backgroundColor: colors.surfaceSolidElevated,
            color: colors.text,
            borderRadius: 20,
            paddingHorizontal: 18,
            paddingVertical: 12,
            marginHorizontal: 24,
            marginBottom: 8,
          }}
          accessibilityLabel="Payment note"
        />
        <TokenPicker
          visible={tokenPicker}
          onClose={() => setTokenPicker(false)}
          selected={selectedToken}
          address={address}
          onSelect={symbol => {
            setSelectedToken(symbol);
            setAmount('');
            setPreview(null);
            setEstimatedFee(null);
          }}
        />
        <View style={styles.keypad}>
          {KEYS.map(row => (
            <View key={row.join('-')} style={styles.keypadRow}>
              {row.map(key => (
                <TouchableOpacity
                  key={key}
                  style={styles.key}
                  onPress={() => onKeyPress(key)}
                  activeOpacity={0.55}
                >
                  <Text style={styles.keyText}>{key}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ))}
        </View>

        <TouchableOpacity
          style={[styles.payButton, !canPay && styles.payButtonDisabled]}
          onPress={handleInitiateSend}
          disabled={!canPay}
          activeOpacity={0.85}
        >
          {sending ? (
            <ActivityIndicator color={colors.background} />
          ) : (
            <Text style={styles.payButtonText}>
              Pay {amount || '0'} {selectedToken}
            </Text>
          )}
        </TouchableOpacity>

        <SwapFundingModal
          intent={fundingIntent}
          onClose={() => setFundingIntent(null)}
          onPrepared={result => {
            setFundingIntent(null);
            acceptPreview(result);
          }}
        />
        {balanceCheckData && (
          <ConfirmPaymentModal
            visible={confirmModalVisible}
            onConfirm={handleConfirmSend}
            onCancel={() => setConfirmModalVisible(false)}
            recipient={resolvedAddress || ''}
            recipientUsername={resolvedUsername}
            amountAtomic={
              preview
                ? parseAtomic(
                    preview.intent.amount,
                    preview.intent.mint ? 6 : 9,
                  )
                : 0n
            }
            feeLamports={balanceCheckData.feeLamports}
            reviewDetails={
              preview
                ? [
                    preview.intent.fiatAmount
                      ? `INR ${preview.intent.fiatAmount} • Price data by CoinGecko`
                      : '',
                    preview.routeExpiresAt
                      ? `Input mint: ${preview.inputMint} • Exact input; excess output stays in your wallet. On-chain data provided by GeckoTerminal.`
                      : '',
                    'Review expires in 30 seconds',
                  ]
                    .filter(Boolean)
                    .join('\n')
                : undefined
            }
            inputDescription={
              preview?.routeExpiresAt
                ? `${preview.inputAmount} ${preview.inputSymbol}`
                : undefined
            }
            loading={sending}
            tokenSymbol={preview?.intent.mint ? 'USDC' : 'SOL'}
            displayAmount={preview?.intent.amount || amount}
          />
        )}
        {balanceCheckData && (
          <InsufficientBalanceModal
            visible={insufficientModalVisible}
            onClose={() => setInsufficientModalVisible(false)}
            requiredLamports={balanceCheckData.requiredTotal}
            currentBalanceLamports={balanceCheckData.balance}
            userAddress={address || ''}
          />
        )}
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <AmbientBackground />
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: isPayTab ? insets.top + 8 : 8,
            paddingBottom: 120,
          },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <Text style={styles.pageTitle}>Send</Text>
          <Text style={styles.pageSubtitle}>
            Pay a TapPay handle or a wallet address.
          </Text>
        </View>

        <View style={styles.modeToggle}>
          <TouchableOpacity
            style={[
              styles.modeTab,
              mode === 'username' && styles.modeTabActive,
            ]}
            onPress={() => switchMode('username')}
            activeOpacity={0.7}
          >
            <Text
              style={[
                styles.modeTabText,
                mode === 'username' && styles.modeTabTextActive,
              ]}
            >
              @Username
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modeTab, mode === 'address' && styles.modeTabActive]}
            onPress={() => switchMode('address')}
            activeOpacity={0.7}
          >
            <Text
              style={[
                styles.modeTabText,
                mode === 'address' && styles.modeTabTextActive,
              ]}
            >
              Address
            </Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.sectionLabel}>Recipient</Text>
        {mode === 'username' ? (
          <View style={styles.inputRow}>
            <View style={styles.inputPrefix}>
              <Text style={styles.inputPrefixText}>@</Text>
            </View>
            <TextInput
              style={styles.recipientInput}
              placeholder="Enter username"
              placeholderTextColor={colors.textSubtle}
              value={usernameInput}
              onChangeText={text => {
                searchEpoch.current++;
                setSearching(false);
                setUsernameInput(text);
                setResolvedAddress(null);
                setResolvedUsername(null);
              }}
              autoCapitalize="none"
              autoCorrect={false}
              underlineColorAndroid="transparent"
            />
            <TouchableOpacity
              style={styles.searchBtn}
              onPress={handleSearchUsername}
              disabled={searching}
              activeOpacity={0.7}
            >
              {searching ? (
                <ActivityIndicator color={colors.background} size="small" />
              ) : (
                <Text style={styles.searchBtnText}>Search</Text>
              )}
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.inputRow}>
            <View style={styles.inputPrefix}>
              <Text style={styles.inputPrefixText}>◎</Text>
            </View>
            <TextInput
              style={styles.recipientInput}
              placeholder="Enter wallet address"
              placeholderTextColor={colors.textSubtle}
              value={addressInput}
              onChangeText={text => {
                setAddressInput(text);
                setResolvedAddress(null);
              }}
              autoCapitalize="none"
              autoCorrect={false}
              underlineColorAndroid="transparent"
            />
            <TouchableOpacity
              style={styles.searchBtn}
              onPress={handleValidateAddress}
              disabled={searching}
              activeOpacity={0.7}
            >
              <Text style={styles.searchBtnText}>Verify</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
function createStyles(colors: AppColors, isDark: boolean) {
  const glass = isDark ? 'rgba(255,255,255,0.08)' : colors.surfaceSolid;
  const glassStrong = isDark ? 'rgba(255,255,255,0.16)' : colors.surfaceSolid;
  const rim = isDark ? 'rgba(255,255,255,0.18)' : colors.border;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    scrollView: { flex: 1 },
    content: { padding: 20, paddingBottom: 120 },
    header: { marginBottom: 18 },
    pageTitle: {
      fontSize: 30,
      fontWeight: '700',
      color: colors.text,
      letterSpacing: 0.4,
    },
    pageSubtitle: { fontSize: 13, color: colors.textMuted, marginTop: 4 },
    modeToggle: {
      flexDirection: 'row',
      backgroundColor: isDark
        ? 'rgba(255,255,255,0.08)'
        : colors.surfaceElevated,
      borderRadius: 22,
      padding: 3,
      marginBottom: 24,
      borderWidth: 1,
      borderColor: rim,
    },
    modeTab: {
      flex: 1,
      paddingVertical: 11,
      borderRadius: 19,
      alignItems: 'center',
    },
    modeTabActive: { backgroundColor: glassStrong },
    modeTabText: { fontSize: 12, fontWeight: '600', color: colors.textMuted },
    modeTabTextActive: { color: colors.text, fontWeight: '700' },
    sectionLabel: {
      fontSize: 13,
      color: colors.textMuted,
      marginBottom: 8,
      marginLeft: 4,
    },
    inputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: glass,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: rim,
      marginBottom: 16,
      paddingRight: 6,
    },
    inputPrefix: { paddingLeft: 18, paddingRight: 4, paddingVertical: 14 },
    inputPrefixText: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.textMuted,
    },
    recipientInput: {
      flex: 1,
      fontSize: 15,
      paddingHorizontal: 8,
      paddingVertical: 14,
      backgroundColor: 'transparent',
      color: colors.text,
    },
    searchBtn: {
      paddingHorizontal: 16,
      height: 36,
      justifyContent: 'center',
      backgroundColor: colors.text,
      borderRadius: 18,
    },
    searchBtnText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.background,
    },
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
      backgroundColor: glassStrong,
      borderWidth: 1,
      borderColor: rim,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeBtnSpacer: { width: 36 },
    payHeaderCenter: { alignItems: 'center', flex: 1 },
    avatar: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: colors.surfaceElevated,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 6,
    },
    avatarText: { fontSize: 16, fontWeight: '600', color: colors.text },
    payHeaderTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
    payHeaderBalance: { marginTop: 3, fontSize: 13, color: colors.textMuted },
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
      marginTop: 10,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap',
      justifyContent: 'center',
    },
    currencyText: { fontSize: 14, fontWeight: '600', color: colors.textMuted },
    gasHint: { fontSize: 12, color: colors.textSubtle },
    addrHint: {
      marginTop: 10,
      fontSize: 12,
      color: colors.textMuted,
      fontFamily: 'monospace',
    },
    tokenPill: {
      paddingHorizontal: 14,
      paddingVertical: 7,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: rim,
      backgroundColor: glass,
    },
    tokenPillActive: { borderColor: colors.text, backgroundColor: colors.text },
    tokenPillText: { fontSize: 12, fontWeight: '600', color: colors.textMuted },
    tokenPillTextActive: { color: colors.background },
    keypad: { paddingBottom: 8 },
    keypadRow: { flexDirection: 'row', justifyContent: 'space-between' },
    key: {
      width: '33.33%',
      height: 64,
      alignItems: 'center',
      justifyContent: 'center',
    },
    keyText: { fontSize: 26, fontWeight: '400', color: colors.text },
    payButton: {
      backgroundColor: colors.text,
      borderRadius: 28,
      minHeight: 56,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 8,
    },
    payButtonDisabled: { opacity: 0.35 },
    payButtonText: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.background,
    },
  });
}
