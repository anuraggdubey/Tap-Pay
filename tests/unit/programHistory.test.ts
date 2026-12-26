jest.mock('@solana/web3.js', () => ({
  PublicKey: class {
    value: string;
    constructor(value: string) {
      this.value = value;
    }
    toBase58() {
      return this.value;
    }
  },
}));
jest.mock('@solana/spl-token', () => ({
  getMint: jest.fn(),
  TOKEN_PROGRAM_ID: {},
}));
jest.mock('../../src/config/solana', () => ({
  CLUSTER: 'devnet',
  USDC_MINT: { toBase58: () => 'USDC' },
}));
jest.mock('../../src/config/tokens', () => ({
  getTokenByMint: () => ({ symbol: 'SOL' }),
}));
jest.mock('../../src/services/connection', () => ({ readyConnection: jest.fn() }));
jest.mock('../../src/services/history', () => ({
  getTransactionHistory: jest.fn(),
  recordTransaction: jest.fn(),
}));
jest.mock('../../src/services/solanaTransactions', () => ({
  verifyPayment: jest.fn(),
}));
jest.mock('../../src/services/paymentProgram', () => ({
  PAYMENT_PROGRAM_ID: { toBase58: () => 'program' },
  PAYMENT_RECEIPT_SIZE: 163,
  decodeProgramReceipt: jest.fn(),
  paymentReceiptAddress: () => ({ equals: () => true }),
}));
import { recoverProgramHistory } from '../../src/services/onchainHistory';
import { readyConnection } from '../../src/services/connection';
import {
  recordTransaction,
  getTransactionHistory,
} from '../../src/services/history';
import { verifyPayment } from '../../src/services/solanaTransactions';
import { decodeProgramReceipt } from '../../src/services/paymentProgram';
const rpc = {
  getProgramAccounts: jest.fn(),
  getSignaturesForAddress: jest.fn(),
};
beforeEach(() => {
  jest.clearAllMocks();
  (readyConnection as jest.Mock).mockResolvedValue(rpc);
  rpc.getProgramAccounts.mockResolvedValue([
    {
      pubkey: { toBase58: () => 'receipt' },
      account: { owner: { equals: () => true }, data: Buffer.alloc(163) },
    },
  ]);
  rpc.getSignaturesForAddress.mockResolvedValue([
    { signature: 'settled', err: null },
  ]);
  (decodeProgramReceipt as jest.Mock).mockReturnValue({
    payer: 'owner',
    recipient: 'merchant',
    reference: 'ref',
    mint: null,
    amount: 1000n,
    paidAt: Date.now() - 1000,
    expiresAt: Date.now() + 1000,
  });
  (getTransactionHistory as jest.Mock).mockReturnValue([]);
  (recordTransaction as jest.Mock).mockResolvedValue(undefined);
  (verifyPayment as jest.Mock).mockResolvedValue({ sender: 'owner' });
});
it('recovers a cold-install receipt only after verifying its actual transfer', async () => {
  expect(await recoverProgramHistory('owner', true)).toBe(1);
  expect(recordTransaction).toHaveBeenCalledWith(
    expect.objectContaining({
      walletAddress: 'owner',
      direction: 'sent',
      status: 'confirmed',
      signature: 'settled',
      programReceipt: 'receipt',
      amount: '0.000001',
    }),
  );
  expect(verifyPayment).toHaveBeenCalledTimes(1);
});
it('does not turn unverified program-account data into successful history', async () => {
  (verifyPayment as jest.Mock).mockResolvedValue(null);
  expect(await recoverProgramHistory('owner', true)).toBe(0);
  expect(recordTransaction).not.toHaveBeenCalled();
});
it('preserves a durable pending send identity while recovering its lost wallet response', async () => {
  (getTransactionHistory as jest.Mock).mockReturnValue([
    {
      id: 'durable',
      reference: 'ref',
      direction: 'sent',
      status: 'pending',
      counterpartyUsername: 'merchantname',
    },
  ]);
  await recoverProgramHistory('owner', true);
  expect(recordTransaction).toHaveBeenCalledWith(
    expect.objectContaining({
      id: 'durable',
      counterpartyUsername: 'merchantname',
      status: 'confirmed',
    }),
  );
});
it('skips already confirmed receipts and rejects accounts unrelated to the connected owner', async () => {
  (getTransactionHistory as jest.Mock).mockReturnValue([
    { programReceipt: 'receipt', status: 'confirmed' },
  ]);
  expect(await recoverProgramHistory('owner', true)).toBe(0);
  expect(rpc.getSignaturesForAddress).not.toHaveBeenCalled();
  (getTransactionHistory as jest.Mock).mockReturnValue([]);
  expect(await recoverProgramHistory('unrelated', true)).toBe(0);
  expect(recordTransaction).not.toHaveBeenCalled();
});
