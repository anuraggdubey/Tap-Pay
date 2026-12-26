/** Native payment routes with a simple three-tab navigation bar. */

import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, Linking, Alert } from 'react-native';
import {
  NavigationContainer,
  DefaultTheme,
  DarkTheme,
  useNavigationContainerRef,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import {
  createBottomTabNavigator,
  BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import WalletSetupScreen from '../screens/WalletSetupScreen';
import MyQrScreen from '../screens/MyQrScreen';
import ScanPaymentScreen from '../screens/ScanPaymentScreen';
import HomeScreen from '../screens/HomeScreen';
import SendTapScreen from '../screens/SendTapScreen';
import ReceiveTapScreen from '../screens/ReceiveTapScreen';
import SendPaymentScreen from '../screens/SendPaymentScreen';
import TransactionStatusScreen from '../screens/TransactionStatusScreen';
import TransactionHistoryScreen from '../screens/TransactionHistoryScreen';
import SettingsScreen from '../screens/SettingsScreen';
import AccountInfoScreen from '../screens/AccountInfoScreen';
import PasskeyRecoveryScreen from '../screens/PasskeyRecoveryScreen';
import AboutScreen from '../screens/AboutScreen';
import AppInfoScreen from '../screens/AppInfoScreen';
import NetworkScreen from '../screens/NetworkScreen';
import { decodePaymentQr } from '../utils/paymentQr';
import type { PaymentIntent } from '../types/payment';
import { useWallet } from '../context/WalletContext';
import { useTheme } from '../context/ThemeContext';
import { HomeIcon, HistoryIcon, SettingsIcon } from '../components/AppIcons';
import PressableScale from '../components/PressableScale';

export type RootStackParamList = {
  WalletSetup: undefined;
  MainTabs: undefined;
  SendTap: undefined;
  ReceiveTap: undefined;
  MyQr: undefined;
  ScanPayment: { amount?: string } | undefined;
  SendPayment:
    | {
        intent?: import('../types/payment').PaymentIntent;
        mode?: 'username' | 'address';
        recipient?: string;
        recipientUsername?: string;
      }
    | undefined;
  TransactionStatus: { recordId: string; celebrate?: boolean };
  AccountInfo: undefined;
  PasskeyRecovery: undefined;
  AboutTapPay: undefined;
  NetworkInfo: undefined;
  AppInfo: { page: 'terms' | 'privacy' | 'updates' | 'releases' | 'market' };
  History: undefined;
  Settings: undefined;
};

export type TabParamList = {
  Home: undefined;
  History: undefined;
  Settings: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

function FloatingTabBar({ state, navigation }: BottomTabBarProps) {
  const { colors } = useTheme(),
    insets = useSafeAreaInsets();
  return (
    <View
      style={{
        flexDirection: 'row',
        backgroundColor: colors.background,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderColor: colors.separator,
        paddingTop: 12,
        paddingBottom: Math.max(insets.bottom, 12),
      }}
    >
      {['Home', 'History', 'Settings'].map(name => {
        const index = state.routes.findIndex(route => route.name === name),
          route = state.routes[index],
          focused = state.index === index,
          color = focused ? colors.text : colors.textSubtle;
        const Icon =
          name === 'Home'
            ? HomeIcon
            : name === 'History'
            ? HistoryIcon
            : SettingsIcon;
        return (
          <PressableScale
            key={name}
            testID={`tab-${name.toLowerCase()}`}
            accessibilityLabel={name}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            style={{ flex: 1 }}
            contentStyle={{ alignItems: 'center', gap: 6 }}
            onPress={() => {
              const event = navigation.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!event.defaultPrevented) navigation.navigate(route.name);
            }}
          >
            <Icon size={24} color={color} focused={focused} />
            <Text style={{ fontSize: 12, color }}>{name}</Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

function MainTabs() {
  return (
    <Tab.Navigator
      tabBar={props => <FloatingTabBar {...props} />}
      screenOptions={{
        headerShown: false,
      }}
    >
      <Tab.Screen
        name="Home"
        component={HomeScreen}
        options={{ tabBarLabel: 'Home' }}
      />
      <Tab.Screen
        name="History"
        component={TransactionHistoryScreen}
        options={{ tabBarLabel: 'History' }}
      />
      <Tab.Screen
        name="Settings"
        component={SettingsScreen}
        options={{ tabBarLabel: 'Settings' }}
      />
    </Tab.Navigator>
  );
}

export default function AppNavigator() {
  const { isInitialized, isLoading, address } = useWallet();
  const navRef = useNavigationContainerRef<RootStackParamList>();
  const pendingLink = useRef<PaymentIntent | null>(null);
  const openPending = useCallback(() => {
    if (isInitialized && navRef.isReady() && pendingLink.current) {
      const intent = pendingLink.current;
      pendingLink.current = null;
      navRef.navigate('SendPayment', { intent });
    }
  }, [isInitialized, navRef]);
  useEffect(() => {
    const handle = (url: string | null | undefined) => {
      if (!url?.startsWith('solana:')) return;
      const intent = decodePaymentQr(url);
      if (!intent) {
        Alert.alert(
          'Invalid payment request',
          'The Solana request is expired, malformed or for another network.',
        );
        return;
      }
      pendingLink.current = intent;
      openPending();
    };
    void Linking.getInitialURL().then(handle);
    const sub = Linking.addEventListener('url', event => handle(event.url));
    return () => sub.remove();
  }, [openPending]);
  useEffect(openPending, [openPending]);
  const { colors, glass, isDark } = useTheme();

  const navTheme = useMemo(
    () => ({
      ...(isDark ? DarkTheme : DefaultTheme),
      colors: {
        ...(isDark ? DarkTheme.colors : DefaultTheme.colors),
        background: colors.background,
        card: colors.surfaceSolid,
        text: colors.text,
        border: glass.borderSubtle,
        primary: colors.accent,
      },
    }),
    [colors, glass, isDark],
  );

  if (isLoading) {
    return null;
  }

  return (
    <NavigationContainer
      key={address || 'disconnected'}
      ref={navRef}
      onReady={openPending}
      theme={navTheme}
    >
      <Stack.Navigator
        initialRouteName={isInitialized ? 'MainTabs' : 'WalletSetup'}
        screenOptions={{
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.accent,
          headerTitleStyle: {
            fontWeight: '600',
            fontSize: 17,
            color: colors.text,
          },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.background },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen
          name="WalletSetup"
          component={WalletSetupScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="MainTabs"
          component={MainTabs}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="SendTap"
          component={SendTapScreen}
          options={{ title: 'Send via Tap', headerBackTitle: 'Back' }}
        />
        <Stack.Screen
          name="ReceiveTap"
          component={ReceiveTapScreen}
          options={{ title: 'Receive via Tap', headerBackTitle: 'Back' }}
        />
        <Stack.Screen
          name="SendPayment"
          component={SendPaymentScreen}
          options={{ title: 'Send Payment', headerBackTitle: 'Back' }}
        />
        <Stack.Screen
          name="TransactionStatus"
          component={TransactionStatusScreen}
          options={{ title: 'Transaction', headerBackVisible: false }}
        />
        <Stack.Screen
          name="AccountInfo"
          component={AccountInfoScreen}
          options={{ title: 'Account Info', headerBackTitle: 'Back' }}
        />
        <Stack.Screen
          name="PasskeyRecovery"
          component={PasskeyRecoveryScreen}
          options={{ title: 'Wallet Recovery', headerBackTitle: 'Back' }}
        />
        <Stack.Screen
          name="AboutTapPay"
          component={AboutScreen}
          options={{ title: 'About TapPay', headerBackTitle: 'Back' }}
        />
        <Stack.Screen
          name="NetworkInfo"
          component={NetworkScreen}
          options={{ title: 'Network', headerBackTitle: 'Back' }}
        />
        <Stack.Screen
          name="AppInfo"
          component={AppInfoScreen}
          options={{ title: 'TapPay', headerBackTitle: 'Back' }}
        />
        <Stack.Screen
          name="History"
          component={TransactionHistoryScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="MyQr"
          component={MyQrScreen}
          options={{ title: 'Receive', headerBackTitle: 'Back' }}
        />
        <Stack.Screen
          name="ScanPayment"
          component={ScanPaymentScreen}
          options={{ headerShown: false }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
