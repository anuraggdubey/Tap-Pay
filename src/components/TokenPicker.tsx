import React, { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator } from 'react-native';
import { Sheet } from './ReferenceUI';
import PressableScale from './PressableScale';
import { useTheme } from '../context/ThemeContext';
import { TOKENS } from '../config/tokens';
import { getTokenBalance } from '../services/tokens/tokenBalance';
const EXTRA = [
  { symbol: 'USDT', name: 'Tether', color: '#24A17E', glyph: '₮' },
  { symbol: 'EURC', name: 'Euro Coin', color: '#244FA6', glyph: '€' },
  { symbol: 'PYUSD', name: 'PayPal USD', color: '#123C70', glyph: '$' },
  { symbol: 'BONK', name: 'Bonk', color: '#B87517', glyph: 'B' },
];
export default function TokenPicker({
  visible,
  onClose,
  onSelect,
  selected,
  address,
}: {
  visible: boolean;
  onClose: () => void;
  onSelect: (symbol: string) => void;
  selected: string;
  address: string | null;
}) {
  const { colors } = useTheme();
  const [balances, setBalances] = useState<Record<string, string>>({}),
    [loading, setLoading] = useState(false);
  useEffect(() => {
    let active = true;
    if (visible && address) {
      setLoading(true);
      setBalances({});
      void Promise.allSettled(
        TOKENS.map(async token => ({
          symbol: token.symbol,
          balance: (await getTokenBalance(address, token.mint)).display,
        })),
      ).then(results => {
        if (active) {
          const next: Record<string, string> = {};
          results.forEach(result => {
            if (result.status === 'fulfilled')
              next[result.value.symbol] = result.value.balance;
          });
          setBalances(next);
          setLoading(false);
        }
      });
    }
    return () => {
      active = false;
    };
  }, [visible, address]);
  const options = [
    ...TOKENS.map(t => ({
      ...t,
      color: t.symbol === 'SOL' ? '#0D0F11' : '#2875CC',
      glyph: t.symbol === 'SOL' ? '≋' : '$',
      available: true,
    })),
    ...EXTRA.map(t => ({ ...t, available: false })),
  ];
  return (
    <Sheet visible={visible} title="Pay with" onClose={onClose}>
      {options.map(token => (
        <PressableScale
          key={token.symbol}
          disabled={!token.available}
          accessibilityLabel={`${token.symbol}${
            token.available ? '' : ', unavailable on devnet'
          }`}
          accessibilityState={{
            disabled: !token.available,
            selected: token.symbol === selected,
          }}
          onPress={() => {
            onSelect(token.symbol);
            onClose();
          }}
          contentStyle={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingVertical: 14,
            paddingHorizontal: 24,
            opacity: token.available ? 1 : 0.5,
            backgroundColor:
              token.symbol === selected
                ? colors.surfaceSolidElevated
                : colors.background,
          }}
        >
          <View
            style={{
              width: 42,
              height: 42,
              borderRadius: 22,
              backgroundColor: token.color,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ fontSize: 21, color: '#FFF', fontWeight: '600' }}>
              {token.glyph}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text
              style={{ fontSize: 15, fontWeight: '600', color: colors.text }}
            >
              {token.symbol}
            </Text>
            <Text
              style={{ fontSize: 13, color: colors.textMuted, marginTop: 3 }}
            >
              {token.name}
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            {token.available ? (
              <Text style={{ fontSize: 13, color: colors.text }}>
                {balances[token.symbol] || (loading ? '…' : 'Unavailable')}
              </Text>
            ) : (
              <Text style={{ fontSize: 11, color: colors.textMuted }}>
                Unavailable on devnet
              </Text>
            )}
            {token.symbol === selected && (
              <Text style={{ color: colors.text }}>✓</Text>
            )}
          </View>
        </PressableScale>
      ))}
      <View style={{ padding: 24 }}>
        {loading && <ActivityIndicator color={colors.text} />}
        <Text style={{ fontSize: 12, lineHeight: 18, color: colors.textMuted }}>
          This build supports SOL and USDC on Solana devnet. Other currencies
          need supported network and token configuration.
        </Text>
      </View>
    </Sheet>
  );
}
