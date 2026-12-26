jest.mock('@react-native-clipboard/clipboard', () => ({
  __esModule: true,
  default: { setString: jest.fn() },
}));
jest.mock('../../src/components/BrandLogo', () => () => null);
jest.mock('../../src/context/WalletContext', () => ({
  useWallet: () => ({
    address: 'recipient-wallet',
    username: 'receiver',
    refresh: jest.fn().mockResolvedValue(undefined),
  }),
}));
jest.mock('../../src/context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      text: '#000',
      textMuted: '#777',
      background: '#fff',
      accent: '#00f',
      success: '#0f0',
      separator: '#ddd',
    },
  }),
}));
jest.mock('../../src/services/history', () => ({
  getTransactionHistory: jest.fn(),
  initHistory: jest.fn().mockResolvedValue(undefined),
  subscribeHistory: jest.fn(() => () => {}),
}));
jest.mock('../../src/services/txReconcile', () => ({
  reconcilePendingTransactions: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/config/solana', () => ({
  CLUSTER: 'devnet',
  getExplorerTxUrl: (signature: string) =>
    `https://explorer.solana.com/tx/${signature}?cluster=devnet`,
}));
jest.mock('../../src/components/AmbientBackground', () => () => null);
jest.mock('../../src/components/SuccessBurst', () => {
  const React = require('react');
  return ({ onStart }: { onStart?: () => void }) => {
    const started = React.useRef(false);
    React.useEffect(() => {
      if (!started.current) {
        started.current = true;
        onStart?.();
      }
    }, [onStart]);
    return null;
  };
});
jest.mock('../../src/components/AppIcons', () => ({
  ExternalLinkIcon: () => null,
  ContactlessWave: () => null,
}));
jest.mock('../../src/utils/sounds', () => ({
  playSound: jest.fn(),
  announcePayment: jest.fn(),
}));
jest.mock('../../src/utils/haptics', () => ({
  triggerHaptic: { notificationSuccess: jest.fn() },
}));
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Text, Share, Alert } from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import PressableScale from '../../src/components/PressableScale';
import Receipt from '../../src/screens/TransactionStatusScreen';
import { getTransactionHistory } from '../../src/services/history';
import { announcePayment, playSound } from '../../src/utils/sounds';
jest.useRealTimers();
jest.setTimeout(30000);
const signature = 'transaction-hash-full-for-test';
const row = {
  id: 'incoming',
  walletAddress: 'recipient-wallet',
  counterparty: 'sender-wallet-full',
  counterpartyUsername: 'sender',
  cluster: 'devnet',
  direction: 'received',
  status: 'confirmed',
  amount: '1.25',
  mint: null,
  tokenSymbol: 'SOL',
  signature,
  reference: 'request-reference',
  paymentMethod: 'nfc',
  timestamp: new Date().toISOString(),
};
beforeEach(() => {
  jest.clearAllMocks();
  (getTransactionHistory as jest.Mock).mockReturnValue([row]);
});
const props = (celebrate = false) =>
  ({
    navigation: {
      setOptions: jest.fn(),
      popToTop: jest.fn(),
      navigate: jest.fn(),
    },
    route: { params: { recordId: 'incoming', celebrate } },
  } as unknown as React.ComponentProps<typeof Receipt>);
it('renders received receipt, both parties, shortened transaction hash and payment method, and celebrates a fresh incoming payment once', async () => {
  let tree: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<Receipt {...props(true)} />);
  });
  const text = tree!.root
    .findAllByType(Text)
    .map(node => node.props.children)
    .flat(Infinity)
    .filter(value => typeof value === 'string')
    .join(' ');
  expect(text).toContain('Payment received');
  expect(text).not.toContain('Payment sent');
  expect(text).toContain('@sender');

  expect(text).toContain('@receiver');
  expect(text).not.toContain(signature);
  expect(text).toContain('tran');
  expect(text).toContain('NFC tap');
  expect(playSound).toHaveBeenCalledTimes(1);
  expect(announcePayment).toHaveBeenCalledWith('received', '1.25', 'SOL');
  await act(async () => tree!.update(<Receipt {...props(true)} />));
  expect(playSound).toHaveBeenCalledTimes(1);
  await act(async () => tree!.unmount());
});
it('opening an already confirmed history receipt does not announce a new payment', async () => {
  let tree: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<Receipt {...props(false)} />);
  });
  expect(announcePayment).not.toHaveBeenCalled();
  expect(playSound).not.toHaveBeenCalled();
  await act(async () => tree!.unmount());
});

it('copies the complete transaction ID, shares the receipt, and prefills pay again without submitting', async () => {
  const screenProps = props();
  const share = jest
    .spyOn(Share, 'share')
    .mockResolvedValue({ action: Share.sharedAction });
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  let tree: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<Receipt {...screenProps} />);
  });
  const buttons = tree!.root.findAllByType(PressableScale);
  await act(async () => {
    buttons
      .find(
        button => button.props.accessibilityLabel === 'Copy transaction ID',
      )!
      .props.onPress();
  });
  expect(Clipboard.setString).toHaveBeenCalledWith(signature);
  await act(async () => {
    await buttons
      .find(button => button.props.accessibilityLabel === 'Share receipt')!
      .props.onPress();
  });
  expect(share).toHaveBeenCalledWith(
    expect.objectContaining({ message: expect.stringContaining(signature) }),
  );
  const pay = buttons.find(
    button => button.props.accessibilityLabel === 'Pay this recipient again',
  )!;
  await act(async () => {
    pay.props.onPress();
  });
  expect(screenProps.navigation.navigate).toHaveBeenCalledWith('SendPayment', {
    recipient: row.counterparty,
    recipientUsername: 'sender',
  });
  await act(async () => tree!.unmount());
  share.mockRestore();
});
