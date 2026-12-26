jest.mock('rpc-websockets', () => ({
  CommonClient: class {},
  WebSocket: class {},
}));
import { Keypair } from '@solana/web3.js';
import { accountQrPayload, decodePaymentQr } from '../../src/utils/paymentQr';
import { encodePaymentRequest } from '../../src/utils/apdu';
import { PAYMENT_PROGRAM_ADDRESS } from '../../src/config/paymentProgram';
const first = Keypair.generate().publicKey.toBase58(),
  second = Keypair.generate().publicKey.toBase58();
it('assigns each account a stable QR and creates a fresh reference on every scan', () => {
  const value = accountQrPayload(first);
  expect(accountQrPayload(first)).toBe(value);
  expect(accountQrPayload(second)).not.toBe(value);
  const a = decodePaymentQr(value)!,
    b = decodePaymentQr(value)!;
  expect(a.recipient).toBe(first);
  expect(a.reference).not.toBe(b.reference);
  expect(a.amount).toBe('');
  expect(a.flexibleToken).toBe(true);
  expect(a.paymentMethod).toBe('qr');
});
it('accepts an account address and strict current transfer QR, without submitting payments', () => {
  expect(decodePaymentQr(first)?.recipient).toBe(first);
  const request = {
    version: 1 as const,
    programId: PAYMENT_PROGRAM_ADDRESS,
    cluster: 'devnet' as const,
    recipient: first,
    reference: Keypair.generate().publicKey.toBase58(),
    amount: '0.1',
    mint: null,
    expiresAt: Math.floor(Date.now() / 1000) * 1000 + 60000,
  };
  expect(
    decodePaymentQr(encodePaymentRequest(request))?.flexibleToken,
  ).not.toBe(true);
  expect(decodePaymentQr(encodePaymentRequest(request))).toMatchObject({
    recipient: first,
    amount: '0.1',
    reference: request.reference,
  });
});
it('does not reinterpret expired, malformed or other-network transfer requests as account QR codes', () => {
  expect(decodePaymentQr(`solana:${first}?cluster=mainnet-beta`)).toBeNull();
  expect(
    decodePaymentQr(`solana:${first}?cluster=devnet&amount=1&exp=1`),
  ).toBeNull();
  expect(
    decodePaymentQr(`solana:${first}?cluster=devnet&cluster=devnet`),
  ).toBeNull();
  expect(decodePaymentQr('https://example.com')).toBeNull();
});
