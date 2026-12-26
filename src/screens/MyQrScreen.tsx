import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Share,
  useWindowDimensions,
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import Clipboard from '@react-native-clipboard/clipboard';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useTheme } from '../context/ThemeContext';
import { useWallet } from '../context/WalletContext';
import { CLUSTER } from '../config/solana';
import { accountQrPayload } from '../utils/paymentQr';
import BrandLogo from '../components/BrandLogo';
import PressableScale from '../components/PressableScale';
import type { RootStackParamList } from '../navigation/AppNavigator';
export default function MyQrScreen({
  navigation,
}: NativeStackScreenProps<RootStackParamList, 'MyQr'>) {
  const { address, username } = useWallet(),
    { colors } = useTheme(),
    { width } = useWindowDimensions();
  const [copied, setCopied] = useState(false),
    [shareError, setShareError] = useState('');
  const payload = useMemo(
    () => (address ? accountQrPayload(address) : null),
    [address],
  );
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{
        flexGrow: 1,
        padding: 24,
        paddingBottom: 36,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <BrandLogo size={27} showWordmark color={colors.text} />
      <Text
        style={{
          fontSize: 21,
          fontWeight: '700',
          color: colors.text,
          marginTop: 28,
        }}
      >
        Your payment QR
      </Text>
      <Text
        style={{
          fontSize: 14,
          color: colors.textMuted,
          marginTop: 8,
          marginBottom: 28,
        }}
      >
        {username ? `@${username}` : 'Your Solana wallet'}
      </Text>
      {payload && (
        <View
          style={{
            padding: 20,
            backgroundColor: '#FFF',
            borderRadius: 24,
            borderWidth: 1,
            borderColor: '#ECEEF1',
          }}
        >
          <QRCode
            value={payload}
            size={Math.min(240, width - 96)}
            color="#0D0F11"
            backgroundColor="#FFFFFF"
            quietZone={12}
          />
        </View>
      )}
      <Text
        selectable
        style={{
          fontSize: 12,
          color: colors.textMuted,
          textAlign: 'center',
          marginTop: 22,
          lineHeight: 19,
        }}
      >
        {address}
      </Text>
      <Text style={{ fontSize: 12, color: colors.textSubtle, marginTop: 10 }}>
        Solana {CLUSTER === 'devnet' ? 'Devnet' : 'Mainnet'} · SOL and supported
        tokens
      </Text>
      <View style={{ width: '100%', marginTop: 28, gap: 10 }}>
        <PressableScale
          accessibilityLabel="Share payment QR link"
          onPress={() => {
            if (payload)
              void Share.share({
                message: payload,
                title: 'My TapPay payment QR',
              }).catch(() =>
                setShareError(
                  'Could not open sharing. Copy your address instead.',
                ),
              );
          }}
          contentStyle={{
            backgroundColor: colors.text,
            borderRadius: 28,
            padding: 16,
            alignItems: 'center',
          }}
        >
          <Text
            style={{
              fontSize: 14,
              fontWeight: '600',
              color: colors.background,
            }}
          >
            Share payment link
          </Text>
        </PressableScale>
        <PressableScale
          onPress={() => {
            if (address) {
              Clipboard.setString(address);
              setCopied(true);
            }
          }}
          contentStyle={{
            backgroundColor: colors.surfaceSolidElevated,
            borderRadius: 28,
            padding: 16,
            alignItems: 'center',
          }}
        >
          <Text style={{ fontSize: 14, color: colors.text }}>
            {copied ? 'Address copied' : 'Copy wallet address'}
          </Text>
        </PressableScale>
        <PressableScale
          onPress={() => navigation.navigate('ReceiveTap')}
          contentStyle={{ padding: 14, alignItems: 'center' }}
        >
          <Text style={{ fontSize: 14, color: colors.text }}>
            Receive via NFC or request an amount →
          </Text>
        </PressableScale>
      </View>
      {!!shareError && (
        <Text
          accessibilityRole="alert"
          style={{ fontSize: 12, color: colors.danger }}
        >
          {shareError}
        </Text>
      )}
    </ScrollView>
  );
}
