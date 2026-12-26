import React, { useCallback, useRef } from 'react';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import PaymentQrScanner from '../components/PaymentQrScanner';
import type { RootStackParamList } from '../navigation/AppNavigator';
export default function ScanPaymentScreen({
  navigation,
  route,
}: NativeStackScreenProps<RootStackParamList, 'ScanPayment'>) {
  const read = useRef(false);
  const close = useCallback(() => navigation.goBack(), [navigation]);
  return (
    <PaymentQrScanner
      inline
      visible
      onClose={close}
      onRead={intent => {
        if (read.current) return;
        read.current = true;
        navigation.replace('SendPayment', {
          intent: {
            ...intent,
            amount: intent.amount || route.params?.amount || '',
          },
        });
      }}
    />
  );
}
