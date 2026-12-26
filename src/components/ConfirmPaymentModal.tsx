/**
 * ConfirmPaymentModal — Apple Pay-style confirmation sheet (light glass).
 */

import React, {useEffect, useMemo, useRef} from 'react';
import {
  View,
  Text,
  Modal,
  StyleSheet,
  ActivityIndicator,
  Animated,
  Easing,
} from 'react-native';
import {formatAtomic} from '../utils/amounts';
const formatSol = (value: bigint) => `${formatAtomic(value, 9)} SOL`;
import {CLUSTER} from '../config/solana';
const NETWORK_CONFIG = {chainName: `Solana ${CLUSTER}`};
import PressableScale from './PressableScale';
import {useTheme} from '../context/ThemeContext';
import {motion} from '../theme';
import type {AppColors, AppGlass} from '../theme';

interface Props {
  visible: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  recipient: string;
  recipientUsername?: string | null;
  amountAtomic: bigint;
  feeLamports: bigint;
  loading?: boolean;
  tokenSymbol?: string;
  displayAmount?: string;
  reviewDetails?: string;
  inputDescription?: string;
}

const EASE_SHEET = Easing.bezier(
  motion.easeSheet.x1,
  motion.easeSheet.y1,
  motion.easeSheet.x2,
  motion.easeSheet.y2,
);

export default function ConfirmPaymentModal({
  visible,
  onConfirm,
  onCancel,
  recipient,
  recipientUsername,
  amountAtomic,
  feeLamports,
  loading = false,
  tokenSymbol = 'SOL',
  displayAmount,
  reviewDetails,
  inputDescription,
}: Props) {
  const {colors, glass, isDark} = useTheme();
  const styles = useMemo(
    () => createConfirmationStyles(colors, glass, isDark),
    [colors, glass, isDark],
  );
  const isSol = tokenSymbol === 'SOL';
  const totalLamports = amountAtomic + feeLamports;
  const amountStr = displayAmount
    ? `${displayAmount} ${tokenSymbol}`
    : formatSol(amountAtomic);
  const totalStr = inputDescription
    ? `${inputDescription} + ~${formatSol(feeLamports)}`
    : isSol && !displayAmount
    ? formatSol(totalLamports)
    : `${
        displayAmount ?? formatSol(amountAtomic).replace(/ SOL$/, '')
      } ${tokenSymbol} + ~${formatSol(feeLamports)}`;

  const translateY = useRef(new Animated.Value(40)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) {
      translateY.setValue(40);
      opacity.setValue(0);
      return;
    }
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: motion.sheetMs,
        easing: EASE_SHEET,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: motion.sheetMs,
        easing: EASE_SHEET,
        useNativeDriver: true,
      }),
    ]).start();
  }, [visible, translateY, opacity]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={onCancel}>
      <View style={styles.overlay}>
        <Animated.View
          style={[styles.sheetContainer, {opacity, transform: [{translateY}]}]}>
          <View style={styles.grabber} />

          <Text style={styles.title}>Confirm Payment</Text>
          <Text style={styles.networkBadge}>
            {NETWORK_CONFIG.chainName} • Wallet approval
            {reviewDetails ? `\n${reviewDetails}` : ''}
          </Text>

          <View style={styles.amountBox}>
            <Text style={styles.amountNumber}>{amountStr}</Text>
          </View>

          <View style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.label}>To</Text>
              <View style={styles.recipientContainer}>
                {recipientUsername && (
                  <Text style={styles.username}>@{recipientUsername}</Text>
                )}
                <Text style={styles.address} selectable>
                  {recipient}
                </Text>
              </View>
            </View>

            <View style={styles.divider} />

            <View style={styles.row}>
              <Text style={styles.label}>Fee + account rent</Text>
              <Text style={styles.value}>{formatSol(feeLamports)}</Text>
            </View>

            <View style={styles.divider} />

            <View style={styles.row}>
              <Text style={styles.totalLabel}>Total</Text>
              <Text style={styles.totalValue}>{totalStr}</Text>
            </View>
          </View>

          <PressableScale
            style={[styles.confirmButton, loading && styles.disabledButton]}
            contentStyle={styles.confirmButtonInner}
            onPress={onConfirm}
            disabled={loading}>
            {loading ? (
              <ActivityIndicator color={colors.background} />
            ) : (
              <Text style={styles.confirmText}>Confirm & Pay</Text>
            )}
          </PressableScale>

          <PressableScale
            style={styles.cancelButton}
            contentStyle={styles.cancelButtonInner}
            onPress={onCancel}
            disabled={loading}>
            <Text style={styles.cancelText}>Cancel</Text>
          </PressableScale>
        </Animated.View>
      </View>
    </Modal>
  );
}

export function createConfirmationStyles(colors: AppColors, _glass: AppGlass, isDark: boolean) {
  const glass = isDark ? 'rgba(255,255,255,0.08)' : colors.surfaceElevated;
  const rim = isDark ? 'rgba(255,255,255,0.2)' : colors.border;
  return StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    backgroundColor: isDark ? 'rgba(40,40,44,0.97)' : '#FFFFFF',
    borderTopLeftRadius: 38,
    borderTopRightRadius: 38,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 36,
    borderTopWidth: 1,
    borderColor: rim,
  },
  grabber: {
    width: 40,
    height: 4,
    backgroundColor: isDark ? '#48484A' : '#C7C7CC',
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 18,
  },
  title: {fontSize: 19, fontWeight: '700', color: colors.text, textAlign: 'center', marginBottom: 4, letterSpacing: 0.3},
  networkBadge: {fontSize: 13, color: colors.textMuted, textAlign: 'center', marginBottom: 18},
  amountBox: {alignItems: 'center', marginBottom: 18},
  amountNumber: {fontSize: 39, fontWeight: '700', color: colors.text, letterSpacing: -1},
  card: {backgroundColor: glass, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 6, marginBottom: 20, borderWidth: 1, borderColor: rim},
  row: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12},
  divider: {height: StyleSheet.hairlineWidth, backgroundColor: colors.separator},
  label: {fontSize: 13, color: colors.textMuted},
  value: {fontSize: 13, color: colors.text, fontWeight: '500'},
  recipientContainer: {flex: 1, marginLeft: 12, alignItems: 'flex-end'},
  username: {fontSize: 13, fontWeight: '600', color: colors.text},
  address: {fontSize: 11, color: colors.textMuted, fontFamily: 'monospace', textAlign: 'right'},
  totalLabel: {fontSize: 13, fontWeight: '600', color: colors.text},
  totalValue: {fontSize: 13, fontWeight: '700', color: colors.text},
  confirmButton: {backgroundColor: colors.text, borderRadius: 28, marginBottom: 6, overflow: 'hidden'},
  confirmButtonInner: {paddingVertical: 16, alignItems: 'center', justifyContent: 'center', minHeight: 56},
  disabledButton: {opacity: 0.55},
  confirmText: {fontSize: 15, fontWeight: '600', color: colors.background},
  cancelButton: {borderRadius: 12},
  cancelButtonInner: {paddingVertical: 12, alignItems: 'center'},
  cancelText: {fontSize: 15, color: colors.accent},
});
}
