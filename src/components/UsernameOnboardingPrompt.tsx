import React, { useEffect, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { Sheet } from './ReferenceUI';
import PressableScale from './PressableScale';
import {
  dismissUsernameOnboarding,
  shouldPromptForUsername,
} from '../services/walletProfiles';

export default function UsernameOnboardingPrompt({
  address,
  username,
  onCreate,
  active = true,
}: {
  address: string | null;
  username: string | null;
  onCreate: () => void;
  active?: boolean;
}) {
  const { colors } = useTheme();
  const [owner, setOwner] = useState<string | null>(null);
  useEffect(() => {
    let live = true,
      checking = false;
    setOwner(null);
    if (!address || username || !active) return;
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        if ((await shouldPromptForUsername(address)) && live) setOwner(address);
      } catch {
        /* Retry when the app returns online/foreground. */
      } finally {
        checking = false;
      }
    };
    void check();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') void check();
    });
    return () => {
      live = false;
      listener.remove();
    };
  }, [address, username, active]);
  const dismiss = () => {
    const current = owner;
    setOwner(null);
    if (current) void dismissUsernameOnboarding(current).catch(() => {});
  };
  return (
    <Sheet
      title="Create your username"
      visible={active && !!owner && owner === address && !username}
      onClose={dismiss}
    >
      <View style={{ padding: 24, gap: 18 }}>
        <Text style={{ color: colors.textMuted, fontSize: 14, lineHeight: 21 }}>
          Choose an @username so people can pay you without copying your wallet
          address.
        </Text>
        <PressableScale
          accessibilityLabel="Create a username"
          onPress={() => {
            dismiss();
            onCreate();
          }}
          contentStyle={{
            backgroundColor: colors.text,
            padding: 16,
            borderRadius: 24,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: colors.background, fontWeight: '600' }}>
            Create a username
          </Text>
        </PressableScale>
        <PressableScale
          accessibilityLabel="Set up username later"
          onPress={dismiss}
          contentStyle={{ padding: 12, alignItems: 'center' }}
        >
          <Text style={{ color: colors.textMuted }}>Later</Text>
        </PressableScale>
      </View>
    </Sheet>
  );
}
