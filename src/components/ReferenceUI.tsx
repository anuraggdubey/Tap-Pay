import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  Pressable,
  ScrollView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import PressableScale from './PressableScale';

export function Sheet({
  visible,
  title,
  onClose,
  children,
  dark = false,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  dark?: boolean;
}) {
  const { colors } = useTheme(),
    insets = useSafeAreaInsets();
  return (
    <Modal
      transparent
      visible={visible}
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable
          accessibilityLabel="Close sheet"
          onPress={onClose}
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: 'rgba(0,0,0,0.55)' },
          ]}
        />
        <View
          accessibilityViewIsModal
          style={{
            backgroundColor: dark ? '#141619' : colors.background,
            borderTopLeftRadius: 30,
            borderTopRightRadius: 30,
            paddingTop: 10,
            paddingBottom: insets.bottom + 16,
            maxHeight: '88%',
          }}
        >
          <View
            style={{
              width: 40,
              height: 5,
              borderRadius: 3,
              backgroundColor: dark ? '#3C4046' : '#D2D6DC',
              alignSelf: 'center',
              marginBottom: 24,
            }}
          />
          <Text
            accessibilityRole="header"
            style={{
              fontSize: 21,
              fontWeight: '700',
              color: dark ? '#FFF' : colors.text,
              marginHorizontal: 24,
              marginBottom: 20,
            }}
          >
            {title}
          </Text>
          <ScrollView bounces={false} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
export function ChoiceRow({
  title,
  subtitle,
  icon,
  onPress,
  dark = false,
}: {
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  onPress: () => void;
  dark?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      accessibilityLabel={title}
      contentStyle={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 16,
        paddingHorizontal: 24,
        paddingVertical: 16,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: dark ? '#292C32' : colors.separator,
      }}
    >
      <View
        style={{
          width: 48,
          height: 48,
          borderRadius: 16,
          backgroundColor: dark ? '#202327' : colors.surfaceSolidElevated,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {icon}
      </View>
      <View style={{ flex: 1 }}>
        <Text
          style={{
            fontSize: 15,
            fontWeight: '600',
            color: dark ? '#FFF' : colors.text,
          }}
        >
          {title}
        </Text>
        {!!subtitle && (
          <Text
            style={{
              fontSize: 12,
              color: dark ? '#9499A2' : colors.textMuted,
              marginTop: 4,
            }}
          >
            {subtitle}
          </Text>
        )}
      </View>
      <Text style={{ fontSize: 25, color: colors.textSubtle }}>›</Text>
    </PressableScale>
  );
}
