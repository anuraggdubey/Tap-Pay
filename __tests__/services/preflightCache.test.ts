import {ethers} from 'ethers';
import {
  clearPreflightCache,
  getCachedEip2612Metadata,
  getCachedFeeData,
  getCachedPermitNonce,
  invalidatePermitNonce,
  warmErc20PermitPreflight,
  warmFeeData,
} from '../../src/services/preflightCache';

jest.mock('ethers', () => {
  const original = jest.requireActual('ethers');
  return {...original, ethers: {...original.ethers, Contract: jest.fn()}};
});

const TOKEN = '0x2222222222222222222222222222222222222222';
const OWNER = '0x3333333333333333333333333333333333333333';
const CHAIN_ID = 143n;

describe('preflightCache', () => {
  beforeEach(() => {
    clearPreflightCache();
    (ethers.Contract as unknown as jest.Mock).mockReset();
  });

  test('coalesces concurrent getCachedFeeData calls and reuses hot snapshot', async () => {
    let calls = 0;
    const provider = {
      getFeeData: jest.fn(async () => {
        calls += 1;
        return {
          gasPrice: 50_000_000_000n,
          maxFeePerGas: 60_000_000_000n,
          maxPriorityFeePerGas: 2_000_000_000n,
        } as unknown as ethers.FeeData;
      }),
    };

    const [a, b, c] = await Promise.all([
      getCachedFeeData(provider),
      getCachedFeeData(provider),
      getCachedFeeData(provider),
    ]);

    expect(calls).toBe(1);
    expect(a.maxFeePerGas).toBe(60_000_000_000n);
    expect(b.gasPrice).toBe(50_000_000_000n);
    expect(c.maxPriorityFeePerGas).toBe(2_000_000_000n);

    // Subsequent call hits cache without touching RPC
    const d = await getCachedFeeData(provider);
    expect(calls).toBe(1);
    expect(d.maxFeePerGas).toBe(60_000_000_000n);
  });

  test('does not cache transient getFeeData RPC errors and warmFeeData returns null', async () => {
    const provider = {
      getFeeData: jest
        .fn()
        .mockRejectedValueOnce(new Error('rpc timeout'))
        .mockResolvedValueOnce({
          gasPrice: 40_000_000_000n,
          maxFeePerGas: null,
          maxPriorityFeePerGas: null,
        } as unknown as ethers.FeeData),
    };

    expect(await warmFeeData(provider)).toBeNull();
    const recovered = await getCachedFeeData(provider);
    expect(recovered.gasPrice).toBe(40_000_000_000n);
    expect(provider.getFeeData).toHaveBeenCalledTimes(2);
  });

  test('caches immutable EIP-2612 token metadata and invalidates permit nonce after spend', async () => {
    const mockName = jest.fn().mockResolvedValue('Agora USD');
    const missingVersionErr = Object.assign(new Error('execution reverted'), {
      code: 'CALL_EXCEPTION',
    });
    const mockVersion = jest.fn().mockRejectedValue(missingVersionErr);
    const mockDomainSep = jest.fn().mockResolvedValue('0x' + 'ab'.repeat(32));
    const mockNonces = jest
      .fn()
      .mockResolvedValueOnce(7n)
      .mockResolvedValueOnce(8n);

    (ethers.Contract as unknown as jest.Mock).mockImplementation(() => ({
      name: mockName,
      version: mockVersion,
      DOMAIN_SEPARATOR: mockDomainSep,
      nonces: mockNonces,
    }));

    const runner = {} as ethers.ContractRunner;
    const warmed = await warmErc20PermitPreflight(runner, TOKEN, OWNER, CHAIN_ID);
    expect(warmed).toBe(true);

    // Second metadata & nonce lookup hits cache (0 extra RPC calls)
    const meta = await getCachedEip2612Metadata(runner, TOKEN.toUpperCase(), CHAIN_ID);
    const nonce1 = await getCachedPermitNonce(runner, TOKEN, OWNER.toUpperCase(), CHAIN_ID);
    expect(meta?.name).toBe('Agora USD');
    expect(meta?.version).toBe('1');
    expect(nonce1).toBe(7n);
    expect(mockName).toHaveBeenCalledTimes(1);
    expect(mockNonces).toHaveBeenCalledTimes(1);

    // Invalidating permit nonce after broadcast fetches fresh nonce on next tap
    invalidatePermitNonce(TOKEN, OWNER, CHAIN_ID);
    const nonce2 = await getCachedPermitNonce(runner, TOKEN, OWNER, CHAIN_ID);
    expect(nonce2).toBe(8n);
    expect(mockNonces).toHaveBeenCalledTimes(2);
  });

  test('does not pin version "1" when version() fails with a transient RPC error', async () => {
    const mockName = jest.fn().mockResolvedValue('USD Coin');
    const mockVersion = jest
      .fn()
      .mockRejectedValueOnce(new Error('ETIMEDOUT'))
      .mockResolvedValueOnce('2');
    const mockDomainSep = jest.fn().mockResolvedValue('0x' + 'cd'.repeat(32));

    (ethers.Contract as unknown as jest.Mock).mockImplementation(() => ({
      name: mockName,
      version: mockVersion,
      DOMAIN_SEPARATOR: mockDomainSep,
    }));

    const runner = {} as ethers.ContractRunner;
    const first = await getCachedEip2612Metadata(runner, TOKEN, CHAIN_ID);
    expect(first?.version).toBe('1');

    // Because the first version() failure was transient, the second lookup re-probes and caches "2"
    const second = await getCachedEip2612Metadata(runner, TOKEN, CHAIN_ID);
    expect(second?.version).toBe('2');
    const third = await getCachedEip2612Metadata(runner, TOKEN, CHAIN_ID);
    expect(third?.version).toBe('2');
    expect(mockVersion).toHaveBeenCalledTimes(2);
  });

  test('does not cache stale in-flight fee quotes that resolve after clearPreflightCache', async () => {
    let resolveOldFee!: (value: ethers.FeeData) => void;
    const oldProvider = {
      getFeeData: jest.fn(
        () =>
          new Promise<ethers.FeeData>(resolve => {
            resolveOldFee = resolve;
          }),
      ),
    };
    const newProvider = {
      getFeeData: jest.fn(async () => ({
        gasPrice: 99_000_000_000n,
        maxFeePerGas: 99_000_000_000n,
        maxPriorityFeePerGas: 3_000_000_000n,
      }) as unknown as ethers.FeeData),
    };

    const inFlight = getCachedFeeData(oldProvider);
    clearPreflightCache();
    resolveOldFee({
      gasPrice: 10_000_000_000n,
      maxFeePerGas: 10_000_000_000n,
      maxPriorityFeePerGas: 1_000_000_000n,
    } as unknown as ethers.FeeData);
    await inFlight;

    const fresh = await getCachedFeeData(newProvider);
    expect(fresh.maxFeePerGas).toBe(99_000_000_000n);
    expect(newProvider.getFeeData).toHaveBeenCalledTimes(1);
  });

  test('returns null cleanly when token does not support EIP-2612', async () => {
    (ethers.Contract as unknown as jest.Mock).mockImplementation(() => ({
      name: jest.fn().mockResolvedValue('LegacyToken'),
      DOMAIN_SEPARATOR: jest.fn().mockRejectedValue(new Error('not supported')),
      version: jest.fn().mockRejectedValue(new Error('not supported')),
    }));

    const runner = {} as ethers.ContractRunner;
    expect(await warmErc20PermitPreflight(runner, TOKEN, OWNER, CHAIN_ID)).toBe(false);
    expect(await getCachedEip2612Metadata(runner, TOKEN, CHAIN_ID)).toBeNull();
  });
});
