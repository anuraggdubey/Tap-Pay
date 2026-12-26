import { Buffer } from 'buffer';
import { PublicKey } from '@solana/web3.js';
import { PAYMENT_PROGRAM_ADDRESS } from '../config/paymentProgram';
export function paymentReceiptAddress(
  payer: PublicKey,
  reference: string,
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [
      Buffer.from('payment'),
      payer.toBuffer(),
      new PublicKey(reference).toBuffer(),
    ],
    new PublicKey(PAYMENT_PROGRAM_ADDRESS),
  )[0];
}
