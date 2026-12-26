import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { useWallet } from '../context/WalletContext';
import { WRAPPED_SOL_MINT } from '../config/solana';
import { estimateSwapInput } from '../utils/amounts';
import { validateAddress, validateAmount } from '../utils/validation';
import {
  getPrices,
  getTokenMarket,
  requireFreshPrices,
} from '../services/prices';
import { getTokenBalance } from '../services/tokens/tokenBalance';
import { preparePayment, type PaymentPreview } from '../services/tapPayment';
import type { PaymentIntent } from '../types/payment';
import { createConfirmationStyles } from './ConfirmPaymentModal';
import PressableScale from './PressableScale';

/** Uses the existing payment sheet design; only the funding choice is new. */
export default function SwapFundingModal({
  intent,
  onClose,
  onPrepared,
}: {
  intent: PaymentIntent | null;
  onClose: () => void;
  onPrepared: (preview: PaymentPreview) => void;
}) {
  const { colors, glass, isDark } = useTheme(),
    { address } = useWallet();
  const styles = useMemo(
    () => createConfirmationStyles(colors, glass, isDark),
    [colors, glass, isDark],
  );
  const [mint, setMint] = useState(''),
    [amount, setAmount] = useState(''),
    [note, setNote] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    setMint('');
    setAmount('');
    setNote('');
  }, [intent]);
  const run = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await operation();
    } catch (error) {
      Alert.alert('Payment funding', (error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const estimate = () =>
    run(async () => {
      if (!intent || !address || !validateAddress(mint))
        throw new Error('Enter a valid Solana input mint');
      const [prices, market, balance] = await Promise.all([
        getPrices(),
        getTokenMarket(mint),
        getTokenBalance(address, mint === WRAPPED_SOL_MINT ? null : mint),
      ]);
      requireFreshPrices(prices);
      if (
        !market.eligible ||
        !market.priceUsd ||
        Date.now() - market.updatedAt > 120000
      )
        throw new Error(
          market.reasons.join('. ') || 'Token pricing unavailable',
        );
      setAmount(
        estimateSwapInput(
          intent.amount,
          prices['usd-coin'].usd,
          market.priceUsd,
          balance.decimals,
        ),
      );
      setNote(
        `${market.symbol} • balance ${balance.display} • pool reserve $${
          market.reserveUsd || 'unknown'
        }. Metadata ${
          market.verified ? 'verified by provider' : 'unverified'
        }. Estimate includes 0.5% slippage margin. Exact input is spent; excess output stays in your wallet.`,
      );
    });
  const review = (swap: boolean) =>
    run(async () => {
      if (!intent) return;
      if (swap && (!validateAddress(mint) || !validateAmount(amount, 18).valid))
        throw new Error('Enter the input mint and exact input amount');
      const result = await preparePayment(
        intent,
        swap ? { mint, amount } : undefined,
      );
      // A changed/closed request must never open a stale confirmation sheet.
      if (result.intent.expiresAt <= Date.now())
        throw new Error('Request expired. Create a new request.');
      onPrepared(result);
    });
  return (
    <Modal
      visible={!!intent}
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (!busy) onClose();
      }}
    >
      <View style={styles.overlay}>
        <View style={styles.sheetContainer}>
          <ScrollView keyboardShouldPersistTaps="handled">
            <View style={styles.grabber} />
            <Text style={styles.title}>Choose payment asset</Text>
            <Text style={styles.networkBadge}>
              Recipient receives {intent?.amount} USDC on Solana mainnet
            </Text>
            <PressableScale
              style={styles.confirmButton}
              contentStyle={styles.confirmButtonInner}
              onPress={() => void review(false)}
              disabled={busy}
            >
              <Text style={styles.confirmText}>Pay with USDC</Text>
            </PressableScale>
            <View style={styles.card}>
              <Text style={styles.label}>
                Or swap SOL / an eligible SPL token atomically
              </Text>
              <TextInput
                accessibilityLabel="Input token mint"
                style={styles.value}
                placeholder="Input token mint"
                placeholderTextColor={colors.textMuted}
                value={mint}
                editable={!busy}
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={value => {
                  setMint(value.trim());
                  setAmount('');
                  setNote('');
                }}
              />
              <PressableScale
                onPress={() => {
                  setMint(WRAPPED_SOL_MINT);
                  setAmount('');
                  setNote('');
                }}
                disabled={busy}
              >
                <Text style={styles.cancelText}>Use native SOL</Text>
              </PressableScale>
              <View style={styles.divider} />
              <TextInput
                accessibilityLabel="Exact input amount"
                style={styles.value}
                placeholder="Exact input amount"
                placeholderTextColor={colors.textMuted}
                value={amount}
                editable={!busy}
                keyboardType="decimal-pad"
                onChangeText={setAmount}
              />
              <PressableScale onPress={() => void estimate()} disabled={busy}>
                <Text style={styles.cancelText}>Estimate with CoinGecko</Text>
              </PressableScale>
              <Text style={styles.networkBadge}>{note}</Text>
              <Text style={styles.networkBadge}>
                Price data by CoinGecko. On-chain data provided by
                GeckoTerminal. Maximum swap slippage 0.5%.
              </Text>
            </View>
            <PressableScale
              style={styles.confirmButton}
              contentStyle={styles.confirmButtonInner}
              onPress={() => void review(true)}
              disabled={busy || !mint || !amount}
            >
              {busy ? (
                <ActivityIndicator color={colors.background} />
              ) : (
                <Text style={styles.confirmText}>Review swap & payment</Text>
              )}
            </PressableScale>
            <PressableScale
              style={styles.cancelButton}
              contentStyle={styles.cancelButtonInner}
              onPress={onClose}
              disabled={busy}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </PressableScale>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
