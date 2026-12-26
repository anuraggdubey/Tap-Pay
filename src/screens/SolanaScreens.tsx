import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  useFocusEffect,
  useNavigation,
  useRoute,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import QRCode from 'react-native-qrcode-svg';
import {
  Camera,
  useCameraDevice,
  useCodeScanner,
} from 'react-native-vision-camera';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { useTheme } from '../context/ThemeContext';
import { useWallet } from '../context/WalletContext';
import {
  CLUSTER,
  USDC_MINT,
  WRAPPED_SOL_MINT,
  getExplorerTxUrl,
} from '../config/solana';
import {
  formatAtomic,
  fiatToAtomic,
  estimateSwapInput,
} from '../utils/amounts';
import { validateAddress, validateAmount } from '../utils/validation';
import { decodePaymentRequest, encodePaymentRequest } from '../utils/apdu';
import {
  createIntent,
  preparePayment,
  sendPreparedPayment,
  waitForIncomingPayment,
  type PaymentPreview,
} from '../services/tapPayment';
import {
  getPrices,
  getTokenMarket,
  requireFreshPrices,
  type PriceSnapshot,
} from '../services/prices';
import {
  registerUsername,
  releaseUsername,
  resolveUsernameDetails,
} from '../services/registry';
import {
  getTransactionHistory,
  initHistory,
  subscribeHistory,
} from '../services/history';
import { reconcilePendingTransactions } from '../services/txReconcile';
import { createHceReceiverLease } from '../services/hce';
import {
  cancelNfcRead,
  initNfc,
  isNfcEnabled,
  openNfcSettings,
  readReceiverAddress,
} from '../services/nfcReader';
import { getTokenBalance } from '../services/tokens/tokenBalance';
import { getActiveRpcUrl, setCustomRpc } from '../services/connection';
import type { PaymentIntent, PaymentRecord } from '../types/payment';
const useNav = () =>
  useNavigation<NativeStackNavigationProp<RootStackParamList>>();
function Page({ title, children }: { title: string; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: colors.background }}
      edges={['top', 'left', 'right']}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.page}
      >
        <Text style={[styles.brand, { color: colors.accent }]}>
          TAPPAY / {CLUSTER.toUpperCase()}
        </Text>
        <Text
          accessibilityRole="header"
          style={[styles.title, { color: colors.text }]}
        >
          {title}
        </Text>
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}
function Copy({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <Text selectable style={[styles.copy, { color: colors.text }]}>
      {children}
    </Text>
  );
}
function Card({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: colors.surfaceSolid }]}>
      {children}
    </View>
  );
}
function Button({
  title,
  onPress,
  disabled = false,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.button,
        { backgroundColor: colors.accent, opacity: disabled ? 0.45 : 1 },
      ]}
    >
      <Text style={styles.buttonText}>{title}</Text>
    </Pressable>
  );
}
function Field({
  label,
  value,
  onChangeText,
  numeric = false,
}: {
  label: string;
  value: string;
  onChangeText: (s: string) => void;
  numeric?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View>
      <Copy>{label}</Copy>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={numeric ? 'decimal-pad' : 'default'}
        style={[
          styles.field,
          { color: colors.text, borderColor: colors.textMuted },
        ]}
      />
    </View>
  );
}
function ErrorText({ message }: { message: string }) {
  return message ? (
    <Text accessibilityRole="alert" style={styles.error}>
      {message}
    </Text>
  ) : null;
}
function useTask() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError((e as Error).message || 'Request failed');
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}
function Attribution() {
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => void Linking.openURL('https://www.coingecko.com/en/api')}
    >
      <Copy>Price data provided by CoinGecko</Copy>
    </Pressable>
  );
}
export function WalletSetupScreen() {
  const wallet = useWallet(),
    task = useTask();
  return (
    <Page title="Tap. Approve. Paid.">
      <Card>
        <Copy>
          Pay from your Solana wallet. Receive USDC or SOL with NFC and QR. Your
          wallet holds your keys and approves every payment.
        </Copy>
      </Card>
      <Copy>
        Install an Android wallet supporting Mobile Wallet Adapter, then select
        its {CLUSTER} account.
      </Copy>
      <Button
        title={task.busy ? 'Opening wallet...' : 'Connect Solana wallet'}
        disabled={task.busy}
        onPress={() => void task.run(wallet.connect)}
      />
      <ErrorText message={task.error} />
      <Copy>Devnet assets have no monetary value.</Copy>
    </Page>
  );
}
export function HomeScreen() {
  const w = useWallet(),
    nav = useNav(),
    task = useTask(),
    [prices, setPrices] = useState<PriceSnapshot | null>(null);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void getPrices()
        .then(p => {
          if (active) setPrices(p);
        })
        .catch(() => {
          if (active) setPrices(null);
        });
      return () => {
        active = false;
      };
    }, []),
  );
  return (
    <Page title={w.username ? `Hello, @${w.username}` : 'Your everyday wallet'}>
      <Card>
        <Copy>AVAILABLE BALANCE</Copy>
        <Text style={styles.balance}>{formatAtomic(w.balance, 9)} SOL</Text>
        <Text style={styles.balance}>
          {formatAtomic(w.usdcBalance, 6)} USDC
        </Text>
        <Copy>{w.address}</Copy>
      </Card>
      <Button title="Pay with NFC" onPress={() => nav.navigate('SendTap')} />
      <Button
        title="Receive with NFC or QR"
        onPress={() => nav.navigate('ReceiveTap')}
      />
      <Button
        title="Pay an address, @handle or QR"
        onPress={() => nav.navigate('SendPayment')}
      />
      <Button
        title={task.busy ? 'Refreshing...' : 'Refresh wallet'}
        disabled={task.busy}
        onPress={() => void task.run(w.refresh)}
      />
      <ErrorText message={task.error || w.error} />
      {prices ? (
        <Card>
          <Copy>
            1 SOL ~ INR {prices.solana.inr} / 1 USDC ~ INR{' '}
            {prices['usd-coin'].inr}
          </Copy>
          <Copy>
            {prices.stale
              ? 'STALE - unavailable for checkout'
              : `Updated ${new Date(prices.updatedAt).toLocaleTimeString()}`}
          </Copy>
          <Attribution />
        </Card>
      ) : (
        <Copy>
          Live INR pricing unavailable. Token amounts remain available.
        </Copy>
      )}
    </Page>
  );
}
export function SendPaymentScreen() {
  const { address } = useWallet();
  const [marketNote, setMarketNote] = useState('');
  const nav = useNav(),
    route = useRoute(),
    params = route.params as { intent?: PaymentIntent } | undefined;
  const [target, setTarget] = useState(''),
    [amount, setAmount] = useState(''),
    [sol, setSol] = useState(false),
    [intent, setIntent] = useState<PaymentIntent | null>(
      params?.intent || null,
    ),
    [preview, setPreview] = useState<PaymentPreview | null>(null),
    [scan, setScan] = useState(false),
    [resolved, setResolved] = useState('');
  const [swapMint, setSwapMint] = useState(''),
    [swapAmount, setSwapAmount] = useState('');
  const task = useTask(),
    device = useCameraDevice('back');
  useEffect(() => {
    if (params?.intent) {
      setIntent(params.intent);
      setPreview(null);
    }
  }, [params?.intent]);
  useFocusEffect(
    useCallback(
      () => () => {
        setScan(false);
      },
      [],
    ),
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') setScan(false);
    });
    return () => sub.remove();
  }, []);
  const scanner = useCodeScanner({
    codeTypes: ['qr'],
    onCodeScanned: codes => {
      if (!scan) return;
      const request = decodePaymentRequest(codes[0]?.value || '');
      if (request) {
        setIntent(request);
        setPreview(null);
        setScan(false);
      } else task.setError('Invalid, expired or wrong-cluster payment request');
    },
  });
  const review = () =>
    task.run(async () => {
      let request = intent;
      if (!request) {
        if (target.startsWith('solana:')) {
          request = decodePaymentRequest(target);
          if (!request) throw new Error('Invalid payment link');
        } else {
          let address = target.trim();
          if (address.startsWith('@')) {
            const result = await resolveUsernameDetails(address.slice(1));
            if (!result) throw new Error('Username not found');
            address = result.address;
            setResolved(
              `@${target.slice(1)} resolves to ${address}. Registered ${
                result.registeredAt || 'date unavailable'
              }. Verify this address with the recipient.`,
            );
          }
          if (
            !validateAddress(address) ||
            !validateAmount(amount, sol ? 9 : 6).valid
          )
            throw new Error(
              'Enter a valid address or @handle and positive amount',
            );
          request = createIntent(
            address,
            amount,
            sol ? null : USDC_MINT.toBase58(),
          );
        }
        setIntent(request);
      }
      setPreview(
        await preparePayment(
          request,
          swapMint ? { mint: swapMint, amount: swapAmount } : undefined,
        ),
      );
    });
  return (
    <Page title="Send a payment">
      {!intent ? (
        <>
          <Field
            label="Solana address, @handle or payment link"
            value={target}
            onChangeText={setTarget}
          />
          <Field
            label={`Amount (${sol ? 'SOL' : 'USDC'})`}
            value={amount}
            onChangeText={setAmount}
            numeric
          />
          <Button
            title={`Token: ${sol ? 'SOL' : 'USDC'} - change`}
            onPress={() => setSol(!sol)}
          />
          <Button
            title="Scan payment QR"
            onPress={() =>
              void task.run(async () => {
                if ((await Camera.requestCameraPermission()) !== 'granted')
                  throw new Error('Camera permission is required');
                setScan(true);
              })
            }
          />
          {scan && device ? (
            <>
              <Camera
                style={{ height: 300 }}
                device={device}
                isActive={scan}
                codeScanner={scanner}
              />
              <Button title="Close scanner" onPress={() => setScan(false)} />
            </>
          ) : null}
        </>
      ) : (
        <Card>
          <Copy>TO</Copy>
          <Copy>{intent.recipient}</Copy>
          <Text style={styles.balance}>
            {intent.amount} {intent.mint ? 'USDC / SPL' : 'SOL'}
          </Text>
          {intent.fiatAmount ? (
            <Copy>
              Merchant request: INR {intent.fiatAmount}. The token amount above
              is binding.
            </Copy>
          ) : null}
          <Copy>Network: {intent.cluster}</Copy>
          <Copy>Expires {new Date(intent.expiresAt).toLocaleTimeString()}</Copy>
          <Copy>Reference: {intent.reference}</Copy>
          <Copy>{resolved}</Copy>
        </Card>
      )}
      {intent?.mint === USDC_MINT.toBase58() &&
      CLUSTER === 'mainnet-beta' &&
      !preview ? (
        <Card>
          <Copy>
            Optional: pay with another token. The merchant receives the exact
            requested USDC atomically. Excess swap output stays in your wallet.
            Input amount is spent in full; maximum slippage 0.5%.
          </Copy>
          <Field
            label="Input mint (empty = direct USDC)"
            value={swapMint}
            onChangeText={value => {
              setSwapMint(value);
              setSwapAmount('');
              setMarketNote('');
            }}
          />
          <Button
            title="Use native SOL"
            onPress={() => {
              setSwapMint(WRAPPED_SOL_MINT);
              setSwapAmount('');
              setMarketNote('');
            }}
          />
          <Field
            label="Exact input token amount"
            value={swapAmount}
            onChangeText={setSwapAmount}
            numeric
          />
          <Button
            title="Estimate input with CoinGecko"
            disabled={task.busy || !swapMint}
            onPress={() =>
              void task.run(async () => {
                if (!address || !validateAddress(swapMint))
                  throw new Error(
                    'Connect a wallet and enter a valid input mint',
                  );
                const [prices, market, balance] = await Promise.all([
                  getPrices(),
                  getTokenMarket(swapMint),
                  getTokenBalance(
                    address,
                    swapMint === WRAPPED_SOL_MINT ? null : swapMint,
                  ),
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
                setSwapAmount(
                  estimateSwapInput(
                    intent.amount,
                    prices['usd-coin'].usd,
                    market.priceUsd,
                    balance.decimals,
                  ),
                );
                setMarketNote(
                  `${market.symbol} market price $${market.priceUsd}. Balance ${
                    balance.display
                  }. Pool reserve $${
                    market.reserveUsd || 'unknown'
                  }. Metadata ${
                    market.verified ? 'verified by provider' : 'unverified'
                  }. Estimate includes 0.5% slippage margin; review the executable quote before signing.`,
                );
              })
            }
          />
          <Copy>{marketNote}</Copy>
          <Attribution />
        </Card>
      ) : null}
      {preview ? (
        <Card>
          <Copy>
            Network fee: {formatAtomic(preview.built.feeLamports, 9)} SOL
          </Copy>
          <Copy>
            Account rent: {formatAtomic(preview.built.rentLamports, 9)} SOL
          </Copy>
          <Copy>Input mint: {preview.inputMint || 'native SOL'}</Copy>
          <Copy>
            Paying {preview.inputAmount} {preview.inputSymbol}. Approval expires
            30 seconds after review.
          </Copy>
          <Button
            title={task.busy ? 'Waiting for wallet...' : 'Approve in wallet'}
            disabled={task.busy}
            onPress={() =>
              void task.run(async () => {
                const row = await sendPreparedPayment(preview);
                nav.navigate('TransactionStatus', { recordId: row.id });
                setPreview(null);
                setIntent(null);
                setAmount('');
              })
            }
          />
        </Card>
      ) : (
        <Button
          title={task.busy ? 'Simulating payment...' : 'Review payment'}
          disabled={task.busy}
          onPress={() => void review()}
        />
      )}
      <Button
        title="Clear / new payment"
        disabled={task.busy}
        onPress={() => {
          setIntent(null);
          setPreview(null);
          setResolved('');
        }}
      />
      <ErrorText message={task.error} />
    </Page>
  );
}
export function SendTapScreen() {
  const nav = useNav(),
    task = useTask(),
    [hint, setHint] = useState(
      'Keep both phones unlocked. The recipient opens Receive. Hold the backs of the phones together.',
    );
  const active = useRef(false);
  useFocusEffect(
    useCallback(() => {
      active.current = true;
      return () => {
        active.current = false;
        void cancelNfcRead();
      };
    }, []),
  );
  return (
    <Page title="Tap to pay">
      <Copy>{hint}</Copy>
      <Button
        title={task.busy ? 'Listening for recipient...' : 'Start NFC reader'}
        disabled={task.busy}
        onPress={() =>
          void task.run(async () => {
            if (!(await initNfc()))
              throw new Error('NFC unavailable. Use QR instead.');
            if (!(await isNfcEnabled())) {
              await openNfcSettings();
              throw new Error('Enable NFC then try again');
            }
            const result = await readReceiverAddress({ onHint: setHint });
            await cancelNfcRead();
            if (!active.current) return;
            if (result.status !== 'SUCCESS' || !result.intent)
              throw new Error(result.errorMessage || `NFC ${result.status}`);
            nav.replace('SendPayment', { intent: result.intent });
          })
        }
      />
      <Button
        title="Use QR instead"
        onPress={() => nav.replace('SendPayment')}
      />
      <ErrorText message={task.error} />
    </Page>
  );
}
export function ReceiveTapScreen() {
  const w = useWallet(),
    nav = useNav(),
    task = useTask(),
    [amount, setAmount] = useState(''),
    [unit, setUnit] = useState<'INR' | 'USDC' | 'SOL'>('INR'),
    [intent, setIntent] = useState<PaymentIntent | null>(null),
    [nfc, setNfc] = useState(''),
    [expired, setExpired] = useState(false),
    [priceTime, setPriceTime] = useState('');
  useFocusEffect(
    useCallback(() => {
      if (!intent) return;
      let live = true;
      const controller = new AbortController(),
        lease = createHceReceiverLease();
      const stop = () => {
        controller.abort();
        void lease.stop();
      };
      const timer = setTimeout(() => {
        setExpired(true);
        void lease.stop();
      }, Math.max(0, intent.expiresAt - Date.now()));
      const sub = AppState.addEventListener('change', state => {
        if (state !== 'active') {
          stop();
          if (live) {
            setExpired(true);
            setNfc('Session stopped in background. Create a fresh request.');
          }
        }
      });
      void (async () => {
        try {
          const available = (await initNfc()) && (await isNfcEnabled());
          if (!live) return;
          if (
            available &&
            (await lease.start(encodePaymentRequest(intent), intent.expiresAt))
          )
            setNfc('NFC ready - hold phones back to back');
          else setNfc('NFC unavailable - show the QR instead');
        } catch {
          if (live) setNfc('Use QR for this session');
        }
      })();
      void waitForIncomingPayment(intent, controller.signal, row => {
        if (live) {
          stop();
          nav.replace('TransactionStatus', { recordId: row.id });
        }
      }).catch(e => {
        if (live && !controller.signal.aborted)
          setNfc(
            `Settlement lookup interrupted: ${e.message}. Check History before creating another request.`,
          );
      });
      return () => {
        live = false;
        clearTimeout(timer);
        sub.remove();
        stop();
      };
    }, [intent, nav]),
  );
  return (
    <Page title="Receive a payment">
      {intent ? (
        <>
          <Card>
            <Copy>
              {expired ? 'REQUEST EXPIRED - create a fresh request' : nfc}
            </Copy>
            <Text style={styles.balance}>
              {intent.amount} {intent.mint ? 'USDC' : 'SOL'}
            </Text>
            {intent.fiatAmount ? (
              <Copy>
                INR {intent.fiatAmount} - quoted {priceTime}
              </Copy>
            ) : null}
            <View
              style={{
                alignSelf: 'center',
                backgroundColor: 'white',
                padding: 16,
              }}
            >
              <QRCode value={encodePaymentRequest(intent)} size={230} />
            </View>
            <Copy>{intent.recipient}</Copy>
            <Copy>
              Expires {new Date(intent.expiresAt).toLocaleTimeString()}
            </Copy>
          </Card>
          <Button
            title="Share payment link"
            disabled={expired}
            onPress={() =>
              void Share.share({ message: encodePaymentRequest(intent) })
            }
          />
          <Button
            title="New request"
            onPress={() => {
              setIntent(null);
              setExpired(false);
            }}
          />
        </>
      ) : (
        <>
          <Field
            label={`Receive amount (${unit})`}
            value={amount}
            onChangeText={setAmount}
            numeric
          />
          <Button
            title={`Currency: ${unit} - change`}
            onPress={() =>
              setUnit(unit === 'INR' ? 'USDC' : unit === 'USDC' ? 'SOL' : 'INR')
            }
          />
          <Button
            title={
              task.busy ? 'Preparing request...' : 'Create NFC + QR request'
            }
            disabled={task.busy}
            onPress={() =>
              void task.run(async () => {
                if (
                  !w.address ||
                  !validateAmount(
                    amount,
                    unit === 'SOL' ? 9 : unit === 'USDC' ? 6 : 2,
                  ).valid
                )
                  throw new Error(
                    'Enter a positive amount with valid precision',
                  );
                let tokenAmount = amount;
                if (unit === 'INR') {
                  const prices = await getPrices();
                  requireFreshPrices(prices);
                  tokenAmount = formatAtomic(
                    fiatToAtomic(amount, prices['usd-coin'].inr, 6),
                    6,
                  );
                  setPriceTime(new Date(prices.updatedAt).toLocaleTimeString());
                }
                setExpired(false);
                setIntent(
                  createIntent(
                    w.address,
                    tokenAmount,
                    unit === 'SOL' ? null : USDC_MINT.toBase58(),
                    unit === 'INR' ? amount : undefined,
                  ),
                );
              })
            }
          />
        </>
      )}
      <ErrorText message={task.error} />
      <Attribution />
    </Page>
  );
}
function useRows() {
  const { address } = useWallet(),
    [rows, setRows] = useState<PaymentRecord[]>([]);
  useEffect(() => {
    if (!address) {
      setRows([]);
      return;
    }
    const update = () => setRows(getTransactionHistory(address));
    const off = subscribeHistory(update);
    void initHistory(address)
      .then(update)
      .catch(() => {});
    return off;
  }, [address]);
  return rows;
}
export function TransactionHistoryScreen() {
  const rows = useRows(),
    nav = useNav(),
    w = useWallet(),
    task = useTask();
  return (
    <Page title="Payment history">
      <Copy>TapPay payments for this wallet and network.</Copy>
      <Button
        title={task.busy ? 'Checking chain...' : 'Reconcile pending payments'}
        disabled={task.busy}
        onPress={() =>
          void task.run(async () => {
            if (w.address) await reconcilePendingTransactions(w.address);
          })
        }
      />
      <ErrorText message={task.error || w.error} />
      {rows.length ? (
        rows.map(row => (
          <Pressable
            key={row.id}
            onPress={() =>
              nav.navigate('TransactionStatus', { recordId: row.id })
            }
          >
            <Card>
              <Copy>
                {row.direction.toUpperCase()} / {row.status.toUpperCase()}
              </Copy>
              <Text style={styles.balance}>
                {row.amount} {row.tokenSymbol}
              </Text>
              <Copy>{row.counterparty}</Copy>
              <Copy>{new Date(row.timestamp).toLocaleString()}</Copy>
            </Card>
          </Pressable>
        ))
      ) : (
        <Copy>No payments recorded yet.</Copy>
      )}
    </Page>
  );
}
export function TransactionStatusScreen() {
  const rows = useRows(),
    route = useRoute(),
    { address, refresh } = useWallet(),
    task = useTask(),
    row = rows.find(
      r => r.id === (route.params as { recordId: string }).recordId,
    );
  useEffect(() => {
    if (!address || row?.status !== 'pending') return;
    const timer = setInterval(() => {
      void reconcilePendingTransactions(address).catch(() => {});
    }, 2500);
    return () => clearInterval(timer);
  }, [address, row?.status]);
  useEffect(() => {
    if (row?.status === 'confirmed') void refresh();
  }, [row?.status, refresh]);
  return (
    <Page
      title={
        row?.status === 'confirmed'
          ? 'Payment confirmed'
          : row?.status === 'failed'
          ? 'Payment failed'
          : row?.status === 'expired'
          ? 'Attempt expired'
          : 'Checking settlement'
      }
    >
      {row ? (
        <Card>
          <Text style={styles.balance}>
            {row.amount} {row.tokenSymbol}
          </Text>
          <Copy>
            {row.direction} / {row.status}
          </Copy>
          <Copy>{row.counterparty}</Copy>
          <Copy>
            {row.signature ||
              'No signature received. Searching by payment reference.'}
          </Copy>
          <Copy>{row.error}</Copy>
          {row.status === 'pending' ? (
            <Copy>
              Do not pay again while this attempt is pending. Wallet approval
              alone does not confirm settlement.
            </Copy>
          ) : null}
          {row.signature ? (
            <Button
              title="View on Solana Explorer"
              onPress={() =>
                void Linking.openURL(getExplorerTxUrl(row.signature))
              }
            />
          ) : null}
        </Card>
      ) : (
        <ActivityIndicator />
      )}
      <Button
        title="Check status"
        disabled={task.busy}
        onPress={() =>
          void task.run(async () => {
            if (address) await reconcilePendingTransactions(address);
          })
        }
      />
      <ErrorText message={task.error} />
    </Page>
  );
}
export function AccountInfoScreen() {
  const w = useWallet(),
    task = useTask(),
    [name, setName] = useState('');
  return (
    <Page title="Your identity">
      <Card>
        <Copy>{w.address}</Copy>
        <Copy>{w.username ? `@${w.username}` : 'No username registered'}</Copy>
      </Card>
      <Field
        label="Username (3-20 letters or digits)"
        value={name}
        onChangeText={setName}
      />
      <Button
        title={task.busy ? 'Verify in wallet...' : 'Register username'}
        disabled={task.busy || !!w.username}
        onPress={() =>
          void task.run(async () => {
            await registerUsername(name);
            await w.refresh();
          })
        }
      />
      {w.username ? (
        <Button
          title="Release my username"
          disabled={task.busy}
          onPress={() =>
            void task.run(async () => {
              await releaseUsername(w.username!);
              await w.refresh();
            })
          }
        />
      ) : null}
      <Copy>
        Your wallet signs a single-use ownership challenge. Released handles are
        reserved for their previous owner for 60 days.
      </Copy>
      <ErrorText message={task.error} />
    </Page>
  );
}
export function NetworkScreen() {
  const task = useTask(),
    [url, setUrl] = useState(getActiveRpcUrl());
  return (
    <Page title="Solana connection">
      <Copy>
        Network: {CLUSTER}. Requests, balances, identity and history are
        isolated by cluster. Change network through build configuration.
      </Copy>
      <Field label="HTTPS RPC endpoint" value={url} onChangeText={setUrl} />
      <Button
        title="Verify and save RPC"
        disabled={task.busy}
        onPress={() =>
          void task.run(async () => {
            await setCustomRpc(url);
          })
        }
      />
      <ErrorText message={task.error} />
    </Page>
  );
}
export function SettingsScreen() {
  const nav = useNav(),
    w = useWallet(),
    theme = useTheme(),
    task = useTask();
  return (
    <Page title="Settings">
      <Copy>Dark appearance</Copy>
      <Switch
        accessibilityLabel="Dark appearance"
        value={theme.isDark}
        onValueChange={theme.setDarkMode}
      />
      <Button
        title="Account and @username"
        onPress={() => nav.navigate('AccountInfo')}
      />
      <Button
        title="Network and RPC"
        onPress={() => nav.navigate('NetworkInfo')}
      />
      <Button
        title="About TapPay"
        onPress={() => nav.navigate('AboutTapPay')}
      />
      <Button
        title="Disconnect wallet"
        disabled={task.busy}
        onPress={() => void task.run(w.disconnect)}
      />
      <Copy>Manage assets and recovery in your Solana wallet.</Copy>
      <ErrorText message={task.error} />
    </Page>
  );
}
export function AboutScreen() {
  return (
    <Page title="Built for the tap">
      <Copy>
        Native Android payments on Solana. Mobile Wallet Adapter authorizes your
        wallet. NFC or QR shares a Solana Pay request. TapPay verifies the
        transfer before showing success.
      </Copy>
      <Attribution />
      <Copy>
        Quotes are estimates. Fees and account rent are paid in SOL. INR is a
        display currency; settlement uses the token amount shown at approval.
      </Copy>
    </Page>
  );
}
const styles = StyleSheet.create({
  page: { padding: 22, paddingBottom: 125, gap: 16 },
  brand: { fontSize: 11, letterSpacing: 2, fontWeight: '700' },
  title: {
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -1,
    marginBottom: 10,
  },
  copy: { fontSize: 13, lineHeight: 23 },
  card: { padding: 20, borderRadius: 24, gap: 12 },
  balance: { fontSize: 24, fontWeight: '700', color: '#8b71f5' },
  button: { padding: 17, borderRadius: 18, alignItems: 'center' },
  buttonText: { color: '#101015', fontSize: 14, fontWeight: '700' },
  field: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 15,
    fontSize: 14,
    marginTop: 8,
  },
  error: { color: '#ed7878', fontSize: 12, lineHeight: 21 },
});
