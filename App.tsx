/**
 * TapPay App Root
 * Native Solana Mobile payments with server-side CoinGecko pricing
 */

import React from 'react';
import {StatusBar} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import AppNavigator from './src/navigation/AppNavigator';
import {WalletProvider} from './src/context/WalletContext';
import {ThemeProvider, useTheme} from './src/context/ThemeContext';


function AppStatusBar() {
  const {isDark} = useTheme();
  return (
    <StatusBar
      barStyle={isDark ? 'light-content' : 'dark-content'}
    />
  );
}

function App() {

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AppStatusBar />
        <WalletProvider>
          <AppNavigator />
        </WalletProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

export default App;
