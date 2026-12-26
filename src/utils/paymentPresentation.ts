import type {PaymentRecord} from '../types/payment';
export function paymentMethodLabel(
  record: Pick<PaymentRecord, 'paymentMethod' | 'origin'>
): string {
  switch (record.paymentMethod) {
    case 'nfc':
      return 'NFC tap';
    case 'qr':
      return 'QR code';
    case 'username':
      return 'Username';
    case 'address':
      return 'Wallet address';
    case 'wallet-transfer':
      return 'Wallet transfer';
    default:
      return record.origin === 'chain'
        ? 'Wallet transfer'
        : 'TapPay (method unavailable)';
  }
}
export const paymentDirectionLabel = (direction: PaymentRecord['direction']) =>
  direction === 'received' ? 'Received' : 'Sent';
