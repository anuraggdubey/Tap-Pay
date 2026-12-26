import React from 'react';
import { Text } from 'react-native';
import { Sheet, ChoiceRow } from './ReferenceUI';
import { ContactlessMark } from './OnboardingIcons';
import { useTheme } from '../context/ThemeContext';
export type SendMethod = 'nfc' | 'username' | 'address';
export default function SendMethodSheet({
  visible,
  onClose,
  onSelect,
  onScan,
}: {
  visible: boolean;
  onClose: () => void;
  onSelect: (method: SendMethod) => void;
  onScan?: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Sheet visible={visible} title="Send via" onClose={onClose}>
      <ChoiceRow
        title="Tap to Pay"
        subtitle="Hold phones together via NFC"
        icon={<ContactlessMark size={25} color={colors.text} />}
        onPress={() => onSelect('nfc')}
      />
      <ChoiceRow
        title="Username"
        subtitle="Pay a @tappay handle"
        icon={<Text style={{ fontSize: 27, color: colors.text }}>@</Text>}
        onPress={() => onSelect('username')}
      />
      <ChoiceRow
        title="Plain Address"
        subtitle="Paste a Solana address"
        icon={<Text style={{ fontSize: 27, color: colors.text }}>#</Text>}
        onPress={() => onSelect('address')}
      />
      {onScan && (
        <ChoiceRow
          title="Scan QR Code"
          subtitle="Scan a payment QR"
          icon={<Text style={{ fontSize: 26, color: colors.text }}>▦</Text>}
          onPress={onScan}
        />
      )}
    </Sheet>
  );
}
