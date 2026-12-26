import React, { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import Svg, { Rect } from 'react-native-svg';
import { useTheme } from '../context/ThemeContext';
import PressableScale from './PressableScale';

export type WalletRecoveryData = {
  phrase?: string;
  path?: string;
  hasPassphrase?: boolean;
  privateKey: string;
};

export default function WalletRecoveryDetails({
  data,
}: {
  data: WalletRecoveryData;
}) {
  const { colors } = useTheme();
  const [copied, setCopied] = useState<string | null>(null);
  const clipboardValue = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const clear = async () => {
      const value = clipboardValue.current;
      clipboardValue.current = null;
      if (timer.current) clearTimeout(timer.current);
      if (value && (await Clipboard.getString()) === value)
        Clipboard.setString('');
    };
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        setCopied(null);
        void clear().catch(() => {});
      }
    });
    return () => {
      subscription.remove();
      void clear().catch(() => {});
    };
  }, []);

  const copy = (label: string, value: string) => {
    if (AppState.currentState !== 'active') return;
    Clipboard.setString(value);
    clipboardValue.current = value;
    setCopied(label);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      clipboardValue.current = null;
      setCopied(null);
      void Clipboard.getString()
        .then(current => {
          if (current === value) Clipboard.setString('');
        })
        .catch(() => {});
    }, 30000);
  };

  const credential = (label: string, value: string) => (
    <View style={[styles.card, { borderColor: colors.border }]}>
      <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
      <Text style={[styles.value, { color: colors.text }]}>{value}</Text>
      <PressableScale
        onPress={() => copy(label, value)}
        accessibilityLabel={`Copy ${label.toLowerCase()}`}
        contentStyle={styles.copy}
      >
        <Svg
          width={18}
          height={18}
          viewBox="0 0 24 24"
          fill="none"
          stroke={colors.accent}
          strokeWidth={1.7}
        >
          <Rect x={8} y={8} width={12} height={13} rx={2} />
          <Rect x={3} y={3} width={12} height={13} rx={2} />
        </Svg>
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: colors.accent, fontSize: 14 }}
        >
          {copied === label ? 'Copied' : `Copy ${label.toLowerCase()}`}
        </Text>
      </PressableScale>
    </View>
  );

  return (
    <View style={styles.container}>
      <Text style={[styles.note, { color: colors.danger }]}>
        Keep these private. Anyone with your phrase or private key can control
        your funds. Copied data clears after 30 seconds or when you leave this
        screen.
      </Text>
      {data.phrase ? (
        credential('Recovery phrase', data.phrase)
      ) : (
        <Text style={[styles.note, { color: colors.textMuted }]}>
          This wallet was imported with a private key. A recovery phrase is not
          available.
        </Text>
      )}
      {data.path && (
        <Text style={[styles.note, { color: colors.textMuted }]}>
          Derivation path: {data.path}
        </Text>
      )}
      {data.hasPassphrase && (
        <Text style={[styles.note, { color: colors.textMuted }]}>
          Keep a separate backup of your BIP39 passphrase.
        </Text>
      )}
      {credential('Private key', data.privateKey)}
      <Text style={[styles.note, { color: colors.textMuted }]}>
        This base58 Solana secret key restores this account.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 10 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 8 },
  label: { fontSize: 14, fontWeight: '600' },
  value: { fontSize: 14, lineHeight: 22, fontFamily: 'monospace' },
  copy: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 },
  note: { fontSize: 12, lineHeight: 18 },
});
