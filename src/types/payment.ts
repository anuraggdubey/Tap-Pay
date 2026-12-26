import type {SolanaCluster} from '../config/solana';

export interface PaymentIntent {
  /** Client-only account QR marker; never accepted from transfer URL parameters. */
  flexibleToken?: boolean;
  paymentMethod?: 'nfc' | 'qr' | 'username' | 'address';
  version: 1;
  programId?: string;
  cluster: SolanaCluster;
  recipient: string;
  reference: string;
  amount: string;
  mint: string | null;
  expiresAt: number;
  fiatCurrency?: 'INR';
  fiatAmount?: string;
}
export type PaymentStatus = 'pending' | 'confirmed' | 'failed' | 'expired';
export interface PaymentRecord {
  origin?: 'tappay' | 'chain';
  paymentMethod?:
    | PaymentIntent['paymentMethod']
    | 'wallet-transfer'
    | 'unknown';
  counterpartyKind?: 'wallet' | 'token-account' | 'multiple' | 'mint-authority';
  relatedAddresses?: string[];
  counterpartyUsernameSource?: 'payment' | 'current';
  id: string;
  walletAddress: string;
  cluster: SolanaCluster;
  direction: 'sent' | 'received';
  counterparty: string;
  counterpartyUsername?: string;
  amount: string;
  mint: string | null;
  tokenSymbol: string;
  signature: string;
  programReceipt?: string;
  reference: string;
  status: PaymentStatus;
  timestamp: string;
  confirmedAt?: string;
  lastValidBlockHeight?: number;
  intent?: PaymentIntent;
  inputAmount?: string;
  inputMint?: string | null;
  fiatAmount?: string;
  feeLamports?: string;
  note?: string;
  error?: string;
}
