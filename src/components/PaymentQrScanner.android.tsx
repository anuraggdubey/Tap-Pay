import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  NativeModules,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import PressableScale from './PressableScale';
import { decodePaymentQr } from '../utils/paymentQr';
import type { PaymentIntent } from '../types/payment';

/** Android camera ownership lives entirely in PaymentQrScannerActivity. */
export default function PaymentQrScanner({
  visible,
  onClose,
  onRead,
  inline = false,
}: {
  visible: boolean;
  onClose: () => void;
  onRead: (intent: PaymentIntent) => void;
  inline?: boolean;
}) {
  const { colors } = useTheme(),
    insets = useSafeAreaInsets();
  const [attempt, setAttempt] = useState(0),
    [busy, setBusy] = useState(false);
  const [manual, setManual] = useState(''),
    [message, setMessage] = useState('Scan a TapPay wallet or payment QR.');
  const delivered = useRef(false),
    callbacks = useRef({ onClose, onRead });
  callbacks.current = { onClose, onRead };
  const accept = (value: string) => {
    if (delivered.current || !visible) return;
    const intent = decodePaymentQr(value);
    if (!intent) {
      setMessage(
        'This QR is expired, for another network, or is not a supported Solana payment. Scan again.',
      );
      return;
    }
    delivered.current = true;
    if (!inline) callbacks.current.onClose();
    callbacks.current.onRead(intent);
  };
  const acceptRef = useRef(accept);
  acceptRef.current = accept;
  useEffect(() => {
    if (!visible) return;
    let live = true,
      pending = true;
    delivered.current = false;
    setBusy(true);
    void (async () => {
      try {
        const value = await NativeModules.PaymentQrScanner.startScan();
        pending = false;
        if (live) acceptRef.current(value);
      } catch (error) {
        pending = false;
        if (live && (error as { code?: string }).code !== 'scanner/cancelled')
          setMessage(
            (error as Error).message ||
              'Could not open camera. Tap Open camera to retry.',
          );
      } finally {
        if (live) setBusy(false);
      }
    })();
    return () => {
      live = false;
      if (pending) NativeModules.PaymentQrScanner?.cancelScan();
    };
  }, [visible, attempt]);
  const content = (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.background,
        padding: 24,
        paddingTop: insets.top + 24,
        paddingBottom: insets.bottom + 24,
        justifyContent: 'center',
        gap: 18,
      }}
    >
      <Text style={{ color: colors.text, fontSize: 22, fontWeight: '700' }}>
        Scan payment QR
      </Text>
      <Text
        accessibilityLiveRegion="polite"
        style={{ color: colors.textMuted, fontSize: 14 }}
      >
        {message}
      </Text>
      {busy && <ActivityIndicator color={colors.text} />}
      <PressableScale
        disabled={busy}
        accessibilityLabel="Open camera"
        onPress={() => setAttempt(value => value + 1)}
        contentStyle={{
          backgroundColor: colors.text,
          padding: 16,
          borderRadius: 24,
          alignItems: 'center',
        }}
      >
        <Text style={{ color: colors.background }}>Open camera</Text>
      </PressableScale>
      <TextInput
        accessibilityLabel="Paste payment link"
        placeholder="Or paste a Solana payment link"
        placeholderTextColor={colors.textMuted}
        value={manual}
        onChangeText={setManual}
        autoCapitalize="none"
        autoCorrect={false}
        style={{
          color: colors.text,
          backgroundColor: colors.surfaceSolidElevated,
          borderRadius: 20,
          padding: 16,
        }}
      />
      <PressableScale
        accessibilityLabel="Read payment link"
        onPress={() => accept(manual)}
        contentStyle={{ padding: 16, alignItems: 'center' }}
      >
        <Text style={{ color: colors.text }}>Continue with link</Text>
      </PressableScale>
      <PressableScale
        accessibilityLabel="Close scanner"
        onPress={onClose}
        contentStyle={{ padding: 16, alignItems: 'center' }}
      >
        <Text style={{ color: colors.text }}>Close scanner</Text>
      </PressableScale>
    </View>
  );
  return inline ? (
    content
  ) : (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      {content}
    </Modal>
  );
}
