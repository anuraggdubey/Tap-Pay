jest.mock('../../src/config/solana', () => ({CLUSTER: 'devnet'}));
jest.mock('rpc-websockets', () => ({
  CommonClient: class {},
  WebSocket: class {},
}));
jest.mock('../../src/services/connection', () => ({readyConnection: jest.fn()}));
jest.mock('../../src/services/history', () => ({
  recordTransaction: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/services/secureHistoryStore', () => ({
  loadHistoryJson: jest.fn(),
  saveHistoryJson: jest.fn(),
}));
jest.mock('../../src/services/walletActivityParser', () => ({
  activityFromTransaction: jest.fn(() => []),
}));
import {Keypair} from '@solana/web3.js';
import {syncWalletActivity} from '../../src/services/walletActivity';
import {readyConnection} from '../../src/services/connection';
import {
  loadHistoryJson,
  saveHistoryJson,
} from '../../src/services/secureHistoryStore';
import {activityFromTransaction} from '../../src/services/walletActivityParser';
import {recordTransaction} from '../../src/services/history';
const page = (prefix: string, count: number) =>
  Array.from({length: count}, (_, i) => ({
    signature: `${prefix}${i}`,
    err: null,
  }));
let stored: Record<string, string>;
beforeEach(() => {
  jest.clearAllMocks();
  stored = {};
  (loadHistoryJson as jest.Mock).mockImplementation(
    async scope => stored[scope] || null
  );
  (saveHistoryJson as jest.Mock).mockImplementation(async (scope, json) => {
    stored[scope] = json;
  });
  (activityFromTransaction as jest.Mock).mockReturnValue([]);
});
function setup() {
  const owner = Keypair.generate().publicKey.toBase58();
  const rpc = {
    getParsedTokenAccountsByOwner: jest.fn().mockResolvedValue({value: []}),
    getSignaturesForAddress: jest.fn(),
    getParsedTransaction: jest.fn().mockResolvedValue({fixture: true}),
  };
  (readyConnection as jest.Mock).mockResolvedValue(rpc);
  return {owner, rpc, scope: `devnet:${owner}:wallet-activity-index`};
}
it('backfills older signatures while catching up more than one page of new activity without skipping the gap', async () => {
  const {owner, rpc, scope} = setup();
  rpc.getSignaturesForAddress.mockResolvedValueOnce(page('old', 25));
  await syncWalletActivity(owner, true);
  rpc.getSignaturesForAddress
    .mockResolvedValueOnce(page('new', 25))
    .mockResolvedValueOnce(page('backfill', 2));
  await syncWalletActivity(owner, true);
  expect(rpc.getSignaturesForAddress).toHaveBeenLastCalledWith(
    expect.anything(),
    {limit: 25, before: 'old24'},
    'confirmed'
  );
  expect(JSON.parse(stored[scope]).cursors[owner].head).toEqual({
    until: 'old0',
    newest: 'new0',
    before: 'new24',
  });
  rpc.getSignaturesForAddress.mockResolvedValueOnce(page('gap', 3));
  await syncWalletActivity(owner, true);
  expect(rpc.getSignaturesForAddress).toHaveBeenLastCalledWith(
    expect.anything(),
    {limit: 25, before: 'new24', until: 'old0'},
    'confirmed'
  );
  expect(JSON.parse(stored[scope]).cursors[owner]).toMatchObject({
    newest: 'new0',
    before: 'backfill1',
    complete: true,
  });
  expect(JSON.parse(stored[scope]).cursors[owner].head).toBeUndefined();
  expect(rpc.getParsedTransaction).toHaveBeenCalledTimes(55);
});
it('discovers token-account-only deposits, retains closed accounts, and deduplicates a signature shared with the wallet', async () => {
  const {owner, rpc, scope} = setup(),
    account = Keypair.generate().publicKey;
  rpc.getParsedTokenAccountsByOwner
    .mockResolvedValueOnce({
      value: [{pubkey: account, account: {data: {parsed: {info: {owner}}}}}],
    })
    .mockResolvedValue({value: []});
  rpc.getSignaturesForAddress.mockResolvedValue(page('deposit', 1));
  (activityFromTransaction as jest.Mock).mockReturnValue([
    {id: 'token-deposit'},
  ]);
  await syncWalletActivity(owner, true);
  expect(rpc.getParsedTokenAccountsByOwner).toHaveBeenCalledTimes(2);
  expect(rpc.getParsedTransaction).toHaveBeenCalledTimes(1);
  expect(recordTransaction).toHaveBeenCalledTimes(1);
  expect(JSON.parse(stored[scope]).accounts[account.toBase58()]).toBe(owner);
  rpc.getSignaturesForAddress.mockClear().mockResolvedValue([]);
  await syncWalletActivity(owner, true);
  expect(
    rpc.getSignaturesForAddress.mock.calls.map(call => call[0].toBase58())
  ).toContain(account.toBase58());
});
it('retries unavailable transactions and failed history writes without advancing their cursor', async () => {
  const {owner, rpc, scope} = setup();
  rpc.getSignaturesForAddress.mockResolvedValue(page('retry', 2));
  rpc.getParsedTransaction.mockResolvedValueOnce(null);
  await expect(syncWalletActivity(owner, true)).rejects.toThrow(
    'without skipping'
  );
  expect(JSON.parse(stored[scope]).cursors[owner]).toBeUndefined();
  (activityFromTransaction as jest.Mock).mockReturnValue([{id: 'retried'}]);
  (recordTransaction as jest.Mock).mockRejectedValueOnce(
    new Error('storage unavailable')
  );
  await expect(syncWalletActivity(owner, true)).rejects.toThrow(
    'storage unavailable'
  );
  expect(JSON.parse(stored[scope]).cursors[owner]).toBeUndefined();
  await syncWalletActivity(owner, true);
  expect(JSON.parse(stored[scope]).cursors[owner].newest).toBe('retry0');
});
