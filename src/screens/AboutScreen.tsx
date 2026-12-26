import React from 'react';
import { View, Text, ScrollView, Linking, Alert } from 'react-native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import { useTheme } from '../context/ThemeContext';
import { APP_IDENTITY, CLUSTER } from '../config/solana';
import DetailIcon from '../components/DetailIcon';
import BrandLogo from '../components/BrandLogo';
import { ChoiceRow } from '../components/ReferenceUI';
const VERSION = require('../../package.json').version as string;
export default function AboutScreen({
  navigation,
}: {
  navigation: NativeStackNavigationProp<RootStackParamList, 'AboutTapPay'>;
}) {
  const { colors } = useTheme();
  const row = (
    title: string,
    subtitle: string,
    icon: React.ComponentProps<typeof DetailIcon>['name'],
    onPress: () => void,
  ) => (
    <ChoiceRow
      key={title}
      title={title}
      subtitle={subtitle}
      icon={<DetailIcon name={icon} color={colors.text} />}
      onPress={onPress}
    />
  );
  const info = (page: 'terms' | 'updates' | 'releases' | 'market') =>
    navigation.navigate('AppInfo', { page });
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 20, flexGrow: 1, paddingBottom: 24 }}
    >
      <View
        style={{
          alignItems: 'center',
          paddingTop: 30,
          paddingBottom: 34,
          gap: 20,
        }}
      >
        <BrandLogo size={54} showWordmark color={colors.text} />
        <Text
          style={{
            fontSize: 12,
            color: colors.textMuted,
            backgroundColor: colors.surfaceSolidElevated,
            borderRadius: 20,
            paddingHorizontal: 16,
            paddingVertical: 8,
          }}
        >
          Version {VERSION}
        </Text>
        <Text
          style={{ fontSize: 14, color: colors.textMuted, textAlign: 'center' }}
        >
          Fast, contactless payments on Solana.
        </Text>
      </View>
      <View
        style={{
          backgroundColor: colors.surfaceSolidElevated,
          borderRadius: 24,
          overflow: 'hidden',
        }}
      >
        {row(
          'Website',
          APP_IDENTITY.uri.replace('https://', ''),
          'globe',
          () =>
            void Linking.openURL(APP_IDENTITY.uri).catch(() =>
              Alert.alert('Website unavailable', 'Please try again.'),
            ),
        )}
        {row('What’s New', 'Release notes', 'sparkle', () => info('releases'))}
        {row('Check for Updates', 'View installed version', 'refresh', () =>
          info('updates'),
        )}
      </View>
      <View
        style={{
          backgroundColor: colors.surfaceSolidElevated,
          borderRadius: 24,
          overflow: 'hidden',
          marginTop: 16,
        }}
      >
        {row('Market Data', 'Live rates', 'market', () => info('market'))}
        {row(
          'Network',
          `Solana ${CLUSTER === 'mainnet-beta' ? 'Mainnet' : 'Devnet'}`,
          'network',
          () => navigation.navigate('NetworkInfo'),
        )}
        {row('Terms & Conditions', 'Using TapPay', 'document', () =>
          info('terms'),
        )}
      </View>
      <View style={{ flexGrow: 1, minHeight: 40 }} />
      <Text
        style={{ textAlign: 'center', color: colors.textSubtle, fontSize: 13 }}
      >
        © {new Date().getFullYear()} TapPay
      </Text>
    </ScrollView>
  );
}
