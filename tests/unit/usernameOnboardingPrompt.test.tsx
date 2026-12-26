jest.mock('../../src/context/ThemeContext', () => ({
  useTheme: () => ({
    colors: { text: '#111', background: '#fff', textMuted: '#777' },
  }),
}));
jest.mock('../../src/services/walletProfiles', () => ({
  shouldPromptForUsername: jest.fn(),
  dismissUsernameOnboarding: jest.fn(async () => {}),
}));
jest.mock('../../src/components/ReferenceUI', () => ({
  Sheet: ({ visible, children }: { visible: boolean; children: unknown }) =>
    visible
      ? require('react').createElement(
          require('react-native').View,
          null,
          children,
        )
      : null,
}));
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import Prompt from '../../src/components/UsernameOnboardingPrompt';
import {
  shouldPromptForUsername,
  dismissUsernameOnboarding,
} from '../../src/services/walletProfiles';
beforeEach(() => {
  jest.clearAllMocks();
  (shouldPromptForUsername as jest.Mock).mockResolvedValue(true);
});
it('never shows a create-username popup for an account with a username', async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <Prompt address="wallet-A" username="alice" onCreate={jest.fn()} />,
    );
  });
  expect(tree.toJSON()).toBeNull();
  expect(shouldPromptForUsername).not.toHaveBeenCalled();
  await act(async () => tree.unmount());
});
it('opens username creation for a confirmed new unnamed wallet', async () => {
  let tree!: renderer.ReactTestRenderer;
  const create = jest.fn();
  await act(async () => {
    tree = renderer.create(
      <Prompt address="wallet-A" username={null} onCreate={create} />,
    );
  });
  const button = tree.root.findAll(
    node =>
      node.props.accessibilityLabel === 'Create a username' &&
      typeof node.props.onPress === 'function',
  )[0];
  await act(async () => button.props.onPress());
  expect(dismissUsernameOnboarding).toHaveBeenCalledWith('wallet-A');
  expect(create).toHaveBeenCalledTimes(1);
  await act(async () => tree.unmount());
});
it('ignores a late result from a different wallet after the selected account changes', async () => {
  let finish!: (value: boolean) => void;
  (shouldPromptForUsername as jest.Mock).mockReturnValue(
    new Promise(resolve => {
      finish = resolve;
    }),
  );
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <Prompt address="wallet-A" username={null} onCreate={jest.fn()} />,
    );
  });
  await act(async () =>
    tree.update(
      <Prompt address="wallet-B" username="bob" onCreate={jest.fn()} />,
    ),
  );
  await act(async () => finish(true));
  expect(tree.toJSON()).toBeNull();
  await act(async () => tree.unmount());
});
