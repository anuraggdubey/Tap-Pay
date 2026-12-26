import React, {useState, useRef, useMemo, useCallback} from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  Modal,
  AppState,
  Linking,
} from 'react-native';
import {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useFocusEffect} from '@react-navigation/native';
import QRCode from 'react-native-qrcode-svg';
import {useWallet} from '../context/WalletContext';
import {useTheme} from '../context/ThemeContext';
import {RootStackParamList} from '../navigation/AppNavigator';
import {initNfc, isNfcEnabled} from '../services/nfcReader';
import {createHceReceiverLease} from '../services/hce';
import {
  createIntent,
  waitForIncomingPayment,
  recordIncomingIntent,
} from '../services/tapPayment';
import {getPrices, requireFreshPrices} from '../services/prices';
import {validateAmount} from '../utils/validation';
import {fiatToAtomic, formatAtomic} from '../utils/amounts';
import {encodePaymentRequest} from '../utils/apdu';
import {USDC_MINT} from '../config/solana';
import type {PaymentIntent} from '../types/payment';
import NfcNotAvailableModal from '../components/NfcNotAvailableModal';
import NfcWaitingCard from '../components/NfcWaitingCard';
import {truncateAddress} from '../utils/format';
import PressableScale from '../components/PressableScale';
import type {AppColors} from '../theme';
type Props = {
  navigation: NativeStackNavigationProp<RootStackParamList, 'ReceiveTap'>;
};
export default function ReceiveTapScreen({navigation}: Props) {
  const {address} = useWallet(),
    {colors} = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [nfcModalVisible, setNfcModalVisible] = useState(false),
    [sessionState, setSessionState] = useState<
      'searching' | 'expired' | 'received'
    >('searching'),
    [sessionAttempt, setSessionAttempt] = useState(0);
  const [requestEditorOpen, setRequestEditorOpen] = useState(false),
    [requestAmountInput, setRequestAmountInput] = useState(''),
    [requestTokenInput, setRequestTokenInput] = useState('SOL');
  const [activeRequest, setActiveRequest] = useState<{
      amount: string;
      tokenSymbol: string;
      mint: string | null;
      fiatAmount?: string;
    } | null>(null),
    [intent, setIntent] = useState<PaymentIntent | null>(null),
    [qrVisible, setQrVisible] = useState(false),
    [hint, setHint] = useState<string | null>(null);
  const applying = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!address) return;
      let live = true;
      const controller = new AbortController(),
        lease = createHceReceiverLease();
      let navigateTimer: ReturnType<typeof setTimeout> | undefined;
      const request = createIntent(
        address,
        activeRequest?.amount || '',
        activeRequest?.mint || null,
        activeRequest?.fiatAmount
      );
      setIntent(request);
      setSessionState('searching');
      setHint(null);
      const stop = () => {
        controller.abort();
        void lease.stop();
      };
      const timer = setTimeout(() => {
        if (live) {
          setSessionState('expired');
          void lease.stop();
        }
      }, Math.max(0, request.expiresAt - Date.now()));
      const app = AppState.addEventListener('change', state => {
        if (state !== 'active') {
          stop();
          if (live) {
            setSessionState('expired');
            setQrVisible(false);
          }
        }
      });
      void (async () => {
        try {
          await recordIncomingIntent(request);
          if (!live) return;
          const supported = (await initNfc()) && (await isNfcEnabled());
          if (!live) return;
          if (supported)
            await lease.start(encodePaymentRequest(request), request.expiresAt);
          else setHint('NFC unavailable. Show the payment QR instead.');
        } catch (error) {
          if (live) setHint((error as Error).message);
        }
      })();
      void (async () => {
        while (live && !controller.signal.aborted) {
          try {
            await waitForIncomingPayment(request, controller.signal, row => {
              if (!live) return;
              setSessionState('received');
              void lease.stop();
              navigateTimer = setTimeout(() => {
                if (live)
                  navigation.replace('TransactionStatus', {
                    recordId: row.id,
                    celebrate: true,
                  });
              }, 500);
            });
            return;
          } catch {
            if (live)
              setHint(
                'Checking settlement. Check History if this takes longer than expected.'
              );
            await new Promise(resolve => setTimeout(resolve, 2000));
          }
        }
      })();
      return () => {
        live = false;
        stop();
        clearTimeout(timer);
        if (navigateTimer) clearTimeout(navigateTimer);
        app.remove();
      };
      // Restart deliberately acquires a new native lease and unique reference.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [address, activeRequest, sessionAttempt, navigation])
  );
  const handleApplyRequest = async () => {
    if (applying.current) return;
    applying.current = true;
    try {
      const raw = requestAmountInput.trim();
      if (
        raw &&
        !validateAmount(
          raw,
          requestTokenInput === 'SOL' ? 9 : requestTokenInput === 'INR' ? 2 : 6
        ).valid
      )
        throw new Error('Enter a valid positive amount.');
      let amount = raw;
      if (requestTokenInput === 'INR') {
        if (!raw) throw new Error('Enter an INR amount.');
        const prices = await getPrices();
        requireFreshPrices(prices);
        amount = formatAtomic(fiatToAtomic(raw, prices['usd-coin'].inr, 6), 6);
      }
      setActiveRequest({
        amount,
        tokenSymbol: requestTokenInput === 'INR' ? 'USDC' : requestTokenInput,
        mint: requestTokenInput === 'SOL' ? null : USDC_MINT.toBase58(),
        ...(requestTokenInput === 'INR' ? {fiatAmount: raw} : {}),
      });
      setRequestEditorOpen(false);
    } catch (error) {
      Alert.alert('Payment request', (error as Error).message);
    } finally {
      applying.current = false;
    }
  };
  const tokenSymbols = ['SOL', 'USDC', 'INR'];

  return (
    <View style={styles.root}>
      <NfcWaitingCard
        accent="blue"
        phase={sessionState}
        direction="receive"
        amount={activeRequest?.amount || undefined}
        tokenSymbol={activeRequest?.tokenSymbol || 'SOL'}
        hint={hint}
        onClose={() => navigation.goBack()}
        footer={
          <>
            {sessionState === 'expired' && (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="Restart receive session"
                onPress={() => setSessionAttempt(attempt => attempt + 1)}
              >
                <Text style={styles.restart}>Restart receive session</Text>
              </PressableScale>
            )}
            {sessionState !== 'received' &&
              (requestEditorOpen ? (
                <View style={styles.requestCard}>
                  <View style={styles.tokenRow}>
                    {tokenSymbols.map(sym => {
                      const selected = sym === requestTokenInput;
                      return (
                        <TouchableOpacity
                          key={sym}
                          style={[
                            styles.tokenChip,
                            selected && styles.tokenChipSelected,
                          ]}
                          onPress={() => setRequestTokenInput(sym)}
                          activeOpacity={0.7}
                        >
                          <Text
                            style={[
                              styles.tokenChipText,
                              selected && styles.tokenChipTextSelected,
                            ]}
                          >
                            {sym}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  <View style={styles.requestInputRow}>
                    <TextInput
                      style={styles.requestInput}
                      value={requestAmountInput}
                      onChangeText={setRequestAmountInput}
                      placeholder={`Amount (${requestTokenInput})`}
                      placeholderTextColor={colors.textMuted}
                      keyboardType="decimal-pad"
                    />
                    <TouchableOpacity
                      style={styles.applyBtn}
                      onPress={handleApplyRequest}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.applyBtnText}>Set</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.requestToggle}
                  onPress={() => setRequestEditorOpen(true)}
                  activeOpacity={0.7}
                >
                  <Text style={styles.requestToggleText}>
                    {activeRequest?.amount
                      ? `Requesting ${activeRequest.amount} ${
                          activeRequest.tokenSymbol
                        }${
                          activeRequest.fiatAmount
                            ? ` (INR ${activeRequest.fiatAmount})`
                            : ''
                        } · Edit`
                      : 'Request specific amount'}
                  </Text>
                </TouchableOpacity>
              ))}
            {intent && (
              <TouchableOpacity
                style={styles.requestToggle}
                onPress={() => setQrVisible(true)}
              >
                <Text style={styles.requestToggleText}>Show Payment QR</Text>
              </TouchableOpacity>
            )}
            {activeRequest?.fiatAmount && (
              <Text
                style={styles.walletHint}
                onPress={() =>
                  void Linking.openURL('https://www.coingecko.com/en/api')
                }
              >
                Price data provided by CoinGecko
              </Text>
            )}
            {!!address ? (
              <Text style={styles.walletHint}>
                {truncateAddress(address, 8, 6)}
              </Text>
            ) : null}
          </>
        }
      />

      <Modal
        visible={qrVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setQrVisible(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.65)',
            justifyContent: 'center',
            padding: 24,
          }}
        >
          <View
            style={[
              styles.requestCard,
              {
                backgroundColor: colors.surfaceSolid,
                padding: 24,
                alignItems: 'center',
              },
            ]}
          >
            <Text style={[styles.requestToggleText, {marginBottom: 20}]}>
              Solana payment request
            </Text>
            {intent && (
              <QRCode
                value={encodePaymentRequest(intent)}
                size={230}
                quietZone={16}
              />
            )}
            <TouchableOpacity
              style={styles.requestToggle}
              onPress={() => setQrVisible(false)}
            >
              <Text style={styles.requestToggleText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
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
function createStyles(colors: AppColors) {
  return StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  walletHint: {
    marginTop: 18,
    fontSize: 13,
    color: colors.textMuted,
    fontFamily: 'monospace',
    fontWeight: '600',
    textAlign: 'center',
  },
  restart: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
    padding: 16,
  },
  requestToggle: {
    alignSelf: 'center',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  requestToggleText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  requestCard: {
    width: '100%',
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    backgroundColor: 'rgba(255,255,255,0.06)',
    gap: 10,
  },
  tokenRow: {
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
  },
  tokenChip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  tokenChipSelected: {
    backgroundColor: colors.accent,
  },
  tokenChipText: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  tokenChipTextSelected: {
    color: '#FFFFFF',
  },
  requestInputRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  requestInput: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    paddingHorizontal: 12,
    color: colors.text,
    backgroundColor: 'rgba(255,255,255,0.08)',
    fontSize: 13,
    fontWeight: '600',
  },
  applyBtn: {
    height: 40,
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  });
}
