jest.mock('rpc-websockets', () => ({
  CommonClient: class {},
  WebSocket: class {},
}));
jest.mock('../../src/context/ThemeContext', () => ({
  useTheme: () => ({
    colors: { background: '#fff', text: '#111', textMuted: '#777' },
  }),
}));
import React from 'react';
import { AppState, NativeModules, TextInput } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import Scanner from '../../src/components/PaymentQrScanner.android';
import { accountQrPayload } from '../../src/utils/paymentQr';

const startScan = jest.fn(),
  cancelScan = jest.fn();
const qr = accountQrPayload('11111111111111111111111111111111');
beforeEach(() => {
  jest.clearAllMocks();
  NativeModules.PaymentQrScanner = { startScan, cancelScan };
  startScan.mockReset().mockResolvedValue(qr);
});
async function render(onRead = jest.fn()) {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <Scanner inline visible onClose={jest.fn()} onRead={onRead} />,
    );
  });
  return tree;
}
function press(tree: renderer.ReactTestRenderer, label: string) {
  tree.root
    .findAll(
      node =>
        node.props.accessibilityLabel === label &&
        typeof node.props.onPress === 'function',
    )[0]
    .props.onPress();
}
it('returns the native scan to validated payment review without opening another camera session', async () => {
  const read = jest.fn(),
    tree = await render(read);
  expect(startScan).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0][0].recipient).toBe(
    '11111111111111111111111111111111',
  );
  expect(cancelScan).not.toHaveBeenCalled();
  await act(async () => tree.unmount());
});
it('does not cancel its native activity when React goes into the background', async () => {
  startScan.mockReturnValue(new Promise(() => {}));
  const tree = await render();
  AppState.currentState = 'background';
  await act(async () =>
    tree.update(
      <Scanner inline visible onClose={jest.fn()} onRead={jest.fn()} />,
    ),
  );
  expect(startScan).toHaveBeenCalledTimes(1);
  expect(cancelScan).not.toHaveBeenCalled();
  await act(async () => tree.unmount());
  expect(cancelScan).toHaveBeenCalledTimes(1);
  AppState.currentState = 'active';
});
it('ignores late results after leaving the scanner', async () => {
  let finish!: (value: string) => void;
  startScan.mockReturnValue(
    new Promise(resolve => {
      finish = resolve;
    }),
  );
  const read = jest.fn(),
    tree = await render(read);
  await act(async () => tree.unmount());
  await act(async () => finish(qr));
  expect(read).not.toHaveBeenCalled();
});
it('treats closing the native camera as cancellation and lets the user scan again', async () => {
  startScan.mockRejectedValueOnce(
    Object.assign(new Error('Scan closed'), { code: 'scanner/cancelled' }),
  );
  const read = jest.fn(),
    tree = await render(read);
  expect(read).not.toHaveBeenCalled();
  expect(JSON.stringify(tree.toJSON())).not.toContain('Scan closed');
  await act(async () => press(tree, 'Open camera'));
  expect(startScan).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => tree.unmount());
});
it('rejects invalid native scan results and supports validated paste', async () => {
  startScan.mockResolvedValueOnce('https://unrelated.example');
  const read = jest.fn(),
    tree = await render(read);
  expect(read).not.toHaveBeenCalled();
  await act(async () => tree.root.findByType(TextInput).props.onChangeText(qr));
  await act(async () => press(tree, 'Read payment link'));
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => tree.unmount());
});
