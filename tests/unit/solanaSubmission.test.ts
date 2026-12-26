jest.mock('../../src/utils/apdu', () => ({
  encodePaymentRequest: () => 'request',
  decodePaymentRequest: () => ({}),
}));
jest.mock('@solana/web3.js', () => ({
  Keypair: { generate: () => ({ publicKey: { toBase58: () => 'ref' } }) },
  PublicKey: jest.fn(),
}));
jest.mock('../../src/config/solana', () => ({
  CLUSTER: 'devnet',
  QUOTE_TTL_MS: 30000,
  SESSION_TIMEOUT_MS: 120000,
  USDC_MINT: { toBase58: () => 'USDC' },
}));
jest.mock('../../src/config/tokens', () => ({
  getTokenByMint: () => ({ symbol: 'SOL' }),
}));
jest.mock('../../src/services/wallet', () => ({
  getWalletSession: jest.fn(() => ({
    address: '11111111111111111111111111111111',
  })),
  signAndSend: jest.fn(),
}));
jest.mock('../../src/services/connection', () => ({ readyConnection: jest.fn() }));
jest.mock('../../src/services/history', () => ({
  initHistory: jest.fn(),
  recordTransaction: jest.fn(),
  getTransactionHistory: jest.fn(() => []),
}));
jest.mock('../../src/services/solanaTransactions', () => ({
  buildDirectPayment: jest.fn(),
  findPayment: jest.fn(),
  verifyPayment: jest.fn(),
}));
jest.mock('../../src/services/swapPayment', () => ({
  buildSwapPayment: jest.fn(),
}));
import {
  sendPreparedPayment,
  reconcileRecord,
} from '../../src/services/tapPayment';
import { getWalletSession, signAndSend } from '../../src/services/wallet';
import { readyConnection } from '../../src/services/connection';
import {
  recordTransaction,
  getTransactionHistory,
} from '../../src/services/history';
import { findPayment, verifyPayment } from '../../src/services/solanaTransactions';
const owner = '11111111111111111111111111111111';
const preview = () =>
  ({
    owner,
    intent: {
      version: 1,
      cluster: 'devnet',
      recipient: 'So11111111111111111111111111111111111111112',
      reference: Math.random().toString(),
      amount: '1',
      mint: null,
      expiresAt: Date.now() + 120000,
    },
    built: { transaction: {}, lastValidBlockHeight: 100, feeLamports: 5000n },
    createdAt: Date.now(),
    inputMint: null,
    inputAmount: '1',
    inputSymbol: 'SOL',
  } as any);
beforeEach(() => {
  jest.clearAllMocks();
  (getWalletSession as jest.Mock).mockReturnValue({ address: owner });
  (getTransactionHistory as jest.Mock).mockReturnValue([]);
  (readyConnection as jest.Mock).mockResolvedValue({
    getBlockHeight: async () => 50,
    getSignatureStatuses: async () => ({ value: [null] }),
  });
  (findPayment as jest.Mock).mockResolvedValue(null);
});
it('persists an intent before wallet invocation and preserves unknown submissions as pending', async () => {
  let durable = false;
  (recordTransaction as jest.Mock).mockImplementation(async () => {
    durable = true;
  });
  (signAndSend as jest.Mock).mockImplementation(async () => {
    expect(durable).toBe(true);
    throw new Error('Wallet response lost');
  });
  await expect(sendPreparedPayment(preview())).rejects.toThrow(
    'Wallet response lost',
  );
  expect((recordTransaction as jest.Mock).mock.calls.at(-1)[0].status).toBe(
    'pending',
  );
});
it('refuses to open a wallet when durable storage fails', async () => {
  (recordTransaction as jest.Mock).mockRejectedValue(
    new Error('Keystore unavailable'),
  );
  await expect(sendPreparedPayment(preview())).rejects.toThrow(
    'Keystore unavailable',
  );
  expect(signAndSend).not.toHaveBeenCalled();
});
it('rejects expired quotes, changed wallets and duplicate active references before signing', async () => {
  (recordTransaction as jest.Mock).mockResolvedValue(undefined);
  let p = preview();
  p.createdAt = Date.now() - 31000;
  await expect(sendPreparedPayment(p)).rejects.toThrow('expired');
  p = preview();
  (getWalletSession as jest.Mock).mockReturnValue({
    address: 'anotherAccount',
  });
  await expect(sendPreparedPayment(p)).rejects.toThrow('Wallet changed');
  (getWalletSession as jest.Mock).mockReturnValue({ address: owner });
  (getTransactionHistory as jest.Mock).mockReturnValue([
    { reference: p.intent.reference, status: 'pending' },
  ]);
  await expect(sendPreparedPayment(p)).rejects.toThrow('already recorded');
  expect(signAndSend).not.toHaveBeenCalled();
});
it('recovers an interrupted send by verified reference and allows incoming payer to differ from recipient', async () => {
  (recordTransaction as jest.Mock).mockResolvedValue(undefined);
  (findPayment as jest.Mock).mockResolvedValue({
    signature: 'verified',
    payment: { sender: owner },
  });
  const row: any = {
    status: 'pending',
    direction: 'sent',
    cluster: 'devnet',
    walletAddress: owner,
    signature: '',
    intent: preview().intent,
  };
  expect((await reconcileRecord(row)).status).toBe('confirmed');
  (findPayment as jest.Mock).mockResolvedValue({
    signature: 'incoming',
    payment: { sender: 'differentPayer' },
  });
  expect(
    (await reconcileRecord({ ...row, direction: 'received' })).status,
  ).toBe('confirmed');
});
it('confirmed RPC status alone is insufficient without settlement verification', async () => {
  (readyConnection as jest.Mock).mockResolvedValue({
    getSignatureStatuses: async () => ({
      value: [{ confirmationStatus: 'confirmed' }],
    }),
  });
  (verifyPayment as jest.Mock).mockResolvedValue(null);
  const row: any = {
    status: 'pending',
    direction: 'sent',
    cluster: 'devnet',
    walletAddress: owner,
    signature: 'unrelated',
    intent: preview().intent,
  };
  expect((await reconcileRecord(row)).status).toBe('pending');
});

it('rechecks the review deadline after wallet authorization before requesting a signature', async () => {
  const p = preview();
  (recordTransaction as jest.Mock).mockResolvedValue(undefined);
  (signAndSend as jest.Mock).mockImplementation(
    async (_tx, _owner, beforeSigning) => {
      p.createdAt = Date.now() - 31000;
      await beforeSigning();
      throw new Error('must not reach signing');
    },
  );
  await expect(sendPreparedPayment(p)).rejects.toThrow(
    'expired while authorizing',
  );
  expect((recordTransaction as jest.Mock).mock.calls.at(-1)[0].status).toBe(
    'pending',
  );
});
