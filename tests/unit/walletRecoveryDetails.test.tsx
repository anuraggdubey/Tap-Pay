jest.mock('../../src/context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      text: '#fff',
      textMuted: '#aaa',
      danger: '#f00',
      accent: '#00f',
      border: '#333',
    },
  }),
}));
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { AppState } from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import WalletRecoveryDetails from '../../src/components/WalletRecoveryDetails';
import PressableScale from '../../src/components/PressableScale';

jest.setTimeout(30000);

let tree: renderer.ReactTestRenderer;
let clipboard = '';
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  clipboard = '';
  Object.defineProperty(AppState, 'currentState', {
    value: 'active',
    configurable: true,
  });
  (Clipboard.setString as jest.Mock).mockImplementation(value => {
    clipboard = value;
  });
  (Clipboard.getString as jest.Mock).mockImplementation(async () => clipboard);
});
afterEach(async () => {
  if (tree) await act(async () => tree.unmount());
  jest.useRealTimers();
});
const renderDetails = async (phrase?: string) => {
  await act(async () => {
    tree = renderer.create(
      <WalletRecoveryDetails
        data={{
          phrase,
          privateKey: 'test-base58-key',
          path: phrase ? "m/44'/501'/0'/0'" : undefined,
        }}
      />,
    );
  });
};
const copy = async (label: string) => {
  await act(async () =>
    tree.root
      .findAllByType(PressableScale)
      .find(button => button.props.accessibilityLabel === label)!
      .props.onPress(),
  );
};
it('copies only the requested credential and clears the secret after 30 seconds', async () => {
  await renderDetails('test recovery words');
  await copy('Copy recovery phrase');
  expect(clipboard).toBe('test recovery words');
  await copy('Copy private key');
  expect(clipboard).toBe('test-base58-key');
  await act(async () => jest.advanceTimersByTime(30000));
  expect(clipboard).toBe('');
});
it('clears copied data when hidden but preserves unrelated clipboard content', async () => {
  await renderDetails('test recovery words');
  await copy('Copy recovery phrase');
  await act(async () => tree.unmount());
  expect(clipboard).toBe('');
  await renderDetails();
  await copy('Copy private key');
  clipboard = 'another copied value';
  await act(async () => jest.advanceTimersByTime(30000));
  expect(clipboard).toBe('another copied value');
});
it('provides only private key export for a wallet imported without a phrase', async () => {
  await renderDetails();
  const buttons = tree.root.findAllByType(PressableScale);
  expect(buttons.map(button => button.props.accessibilityLabel)).toEqual([
    'Copy private key',
  ]);
  expect(JSON.stringify(tree.toJSON())).toContain(
    'A recovery phrase is not available',
  );
});
