import {ethers} from 'ethers';
import {
  sendErc20ViaMultiTokenLedger,
  signErc20Permit,
} from '../../src/services/multiTokenLedger';

jest.mock('../../src/utils/paymentSession', () => ({
  createSessionIdHash: () => '0x' + 'aa'.repeat(32),
}));

jest.mock('ethers', () => {
  const original = jest.requireActual('ethers');
  return {...original, ethers: {...original.ethers, Contract: jest.fn()}};
});

const TOKEN = '0x2222222222222222222222222222222222222222';
const RECIPIENT = '0x3333333333333333333333333333333333333333';
const DOMAIN_SEP = '0x' + 'bb'.repeat(32);

const approvalInterface = new ethers.Interface([
  'function approve(address spender, uint256 amount) returns (bool)',
]);
const boolTrue = approvalInterface.encodeFunctionResult('approve', [true]);

describe('multiTokenLedger EIP-2612 permit flow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('signs EIP-2612 permit and settles in 1 tx via payERC20WithPermit when preferPermit is true', async () => {
    const wallet = ethers.Wallet.createRandom() as unknown as ethers.Wallet;
    const payERC20WithPermit = Object.assign(
      jest.fn().mockResolvedValue({hash: '0xpermit_tx'}),
      {staticCall: jest.fn().mockResolvedValue(undefined)},
    );
    const payERC20WithLog = jest.fn();

    (ethers.Contract as unknown as jest.Mock).mockImplementation((_addr, abi: string[]) => {
      if (abi.some(entry => entry.includes('DOMAIN_SEPARATOR'))) {
        return {
          name: jest.fn().mockResolvedValue('Agora Dollar'),
          version: jest.fn().mockRejectedValue(new Error('no version')),
          nonces: jest.fn().mockResolvedValue(7n),
          DOMAIN_SEPARATOR: jest.fn().mockResolvedValue(DOMAIN_SEP),
        };
      }
      return {payERC20WithPermit, payERC20WithLog};
    });

    const tx = await sendErc20ViaMultiTokenLedger(
      wallet,
      TOKEN,
      RECIPIENT,
      5_000_000n,
      undefined,
      {preferPermit: true, permitDeadlineSec: 1_900_000_000},
    );

    expect(tx).toEqual({hash: '0xpermit_tx'});
    expect(payERC20WithPermit.staticCall).toHaveBeenCalledTimes(1);
    expect(payERC20WithPermit).toHaveBeenCalledTimes(1);
    expect(payERC20WithLog).not.toHaveBeenCalled();
  });

  it('falls back cleanly to approve + payERC20WithLog when token does not support EIP-2612', async () => {
    const realWallet = ethers.Wallet.createRandom() as unknown as ethers.Wallet;
    const call = jest.fn().mockResolvedValue(boolTrue);
    const sendTransaction = jest.fn().mockResolvedValue({
      wait: jest.fn().mockResolvedValue({status: 1}),
    });
    const signer = Object.assign(realWallet, {call, sendTransaction});
    const payERC20WithLog = jest.fn().mockResolvedValue({hash: '0xfallback_tx'});

    (ethers.Contract as unknown as jest.Mock).mockImplementation((_addr, abi: string[]) => {
      if (abi.some(entry => entry.includes('DOMAIN_SEPARATOR'))) {
        return {
          name: jest.fn().mockResolvedValue('Legacy Token'),
          nonces: jest.fn().mockRejectedValue(new Error('not supported')),
          DOMAIN_SEPARATOR: jest.fn().mockRejectedValue(new Error('not supported')),
        };
      }
      if (abi.some(entry => entry.includes('allowance('))) {
        return {allowance: jest.fn().mockResolvedValue(0n)};
      }
      return {payERC20WithLog};
    });

    const tx = await sendErc20ViaMultiTokenLedger(
      signer,
      TOKEN,
      RECIPIENT,
      1000n,
      undefined,
      {preferPermit: true},
    );

    expect(tx).toEqual({hash: '0xfallback_tx'});
    expect(sendTransaction).toHaveBeenCalledTimes(1);
    expect(payERC20WithLog).toHaveBeenCalledTimes(1);
  });

  it('falls back to approve + payERC20WithLog when deployed ledger v1 reverts staticCall', async () => {
    const realWallet = ethers.Wallet.createRandom() as unknown as ethers.Wallet;
    const call = jest.fn().mockResolvedValue(boolTrue);
    const sendTransaction = jest.fn().mockResolvedValue({
      wait: jest.fn().mockResolvedValue({status: 1}),
    });
    const signer = Object.assign(realWallet, {call, sendTransaction});
    const payERC20WithPermit = Object.assign(jest.fn(), {
      staticCall: jest.fn().mockRejectedValue(new Error('CALL_EXCEPTION: unknown selector')),
    });
    const payERC20WithLog = jest.fn().mockResolvedValue({hash: '0xv1_fallback'});

    (ethers.Contract as unknown as jest.Mock).mockImplementation((_addr, abi: string[]) => {
      if (abi.some(entry => entry.includes('DOMAIN_SEPARATOR'))) {
        return {
          name: jest.fn().mockResolvedValue('Agora Dollar'),
          version: jest.fn().mockResolvedValue('1'),
          nonces: jest.fn().mockResolvedValue(0n),
          DOMAIN_SEPARATOR: jest.fn().mockResolvedValue(DOMAIN_SEP),
        };
      }
      if (abi.some(entry => entry.includes('allowance('))) {
        return {allowance: jest.fn().mockResolvedValue(0n)};
      }
      return {payERC20WithPermit, payERC20WithLog};
    });

    const tx = await sendErc20ViaMultiTokenLedger(
      signer,
      TOKEN,
      RECIPIENT,
      2000n,
      undefined,
      {preferPermit: true},
    );

    expect(tx).toEqual({hash: '0xv1_fallback'});
    expect(payERC20WithPermit).not.toHaveBeenCalled();
    expect(sendTransaction).toHaveBeenCalledTimes(1);
    expect(payERC20WithLog).toHaveBeenCalledTimes(1);
  });

  it('returns null from signErc20Permit when signer cannot sign typed data', async () => {
    const minimalSigner = {address: RECIPIENT} as unknown as ethers.Wallet;
    await expect(
      signErc20Permit(minimalSigner, TOKEN, RECIPIENT, 100n),
    ).resolves.toBeNull();
  });
});
