const mockRpc = jest.fn();
const mockInvoke = jest.fn();
jest.mock('../../src/config/supabase', () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
    from: jest.fn(),
    functions: {invoke: (...args: unknown[]) => mockInvoke(...args)},
  },
}));
const mockLoadPrivateKey = jest.fn();
jest.mock('../../src/services/wallet', () => ({
  loadPrivateKey: (...args: unknown[]) => mockLoadPrivateKey(...args),
}));

import {ethers} from 'ethers';
import {TtlLruCache} from '../../src/utils/ttlLruCache';
import {
  clearRegistryCache,
  registerUsername,
  releaseUsername,
  resolveUsername,
  resolveUsernameDetails,
  reverseResolveAddress,
} from '../../src/services/registry';

const TEST_KEY = '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_ADDRESS = new ethers.Wallet(TEST_KEY).address.toLowerCase();

beforeEach(() => {
  jest.clearAllMocks();
  clearRegistryCache();
});

describe('TtlLruCache', () => {
  it('evicts the least-recently-used key when maxEntries is exceeded', () => {
    const cache = new TtlLruCache<string>(2, 60_000);
    cache.set('a', '1', 60_000, 1000);
    cache.set('b', '2', 60_000, 1000);
    // Touch 'a' so 'b' becomes least-recently-used.
    expect(cache.get('a', 1001)).toEqual({hit: true, value: '1'});
    cache.set('c', '3', 60_000, 1002);

    expect(cache.get('b', 1003)).toEqual({hit: false});
    expect(cache.get('a', 1003)).toEqual({hit: true, value: '1'});
    expect(cache.get('c', 1003)).toEqual({hit: true, value: '3'});
  });

  it('expires entries once TTL elapses', () => {
    const cache = new TtlLruCache<string>(4, 500);
    cache.set('k', 'v', 500, 1000);
    expect(cache.get('k', 1499)).toEqual({hit: true, value: 'v'});
    expect(cache.get('k', 1500)).toEqual({hit: false});
  });

  it('coalesces concurrent in-flight loads for the same key', async () => {
    const cache = new TtlLruCache<string>(4, 60_000);
    const loader = jest.fn(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 15));
      return {value: 'hello', cacheable: true};
    });

    const results = await Promise.all([
      cache.getOrLoad('same', loader),
      cache.getOrLoad('same', loader),
      cache.getOrLoad('same', loader),
    ]);

    expect(results).toEqual(['hello', 'hello', 'hello']);
    expect(loader).toHaveBeenCalledTimes(1);
  });
});

describe('registry TTL LRU + single-flight caching', () => {
  it('serves repeat resolveUsername and reverseResolveAddress calls from cache', async () => {
    mockRpc
      .mockResolvedValueOnce({data: TEST_ADDRESS, error: null})
      .mockResolvedValueOnce({data: 'alice', error: null});

    await expect(resolveUsername('Al1ce')).resolves.toBe(TEST_ADDRESS);
    await expect(resolveUsername('allce')).resolves.toBe(TEST_ADDRESS);
    await expect(reverseResolveAddress(TEST_ADDRESS)).resolves.toBe('alice');
    await expect(reverseResolveAddress(TEST_ADDRESS.toUpperCase())).resolves.toBe('alice');

    expect(mockRpc).toHaveBeenCalledTimes(2);
  });

  it('coalesces concurrent lookups for the same username into one RPC', async () => {
    mockRpc.mockImplementation(
      () =>
        new Promise(resolve => {
          setTimeout(() => resolve({data: TEST_ADDRESS, error: null}), 15);
        }),
    );

    const results = await Promise.all([
      resolveUsername('al1ce'),
      resolveUsername('AL1CE'),
      resolveUsername('allce'),
    ]);

    expect(results).toEqual([TEST_ADDRESS, TEST_ADDRESS, TEST_ADDRESS]);
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  it('does not cache transient RPC errors', async () => {
    mockRpc
      .mockResolvedValueOnce({data: null, error: {message: 'timeout'}})
      .mockResolvedValueOnce({data: TEST_ADDRESS, error: null});

    await expect(resolveUsername('alice')).resolves.toBeNull();
    await expect(resolveUsername('alice')).resolves.toBe(TEST_ADDRESS);
    expect(mockRpc).toHaveBeenCalledTimes(2);
  });

  it('invalidates cached entries on registerUsername and releaseUsername', async () => {
    mockLoadPrivateKey.mockResolvedValue(TEST_KEY);
    // Warm negative cache for 'alice'.
    mockRpc.mockResolvedValueOnce({data: null, error: null});
    await expect(resolveUsername('alice')).resolves.toBeNull();
    expect(mockRpc).toHaveBeenCalledTimes(1);

    // Register 'alice' -> should invalidate cached miss.
    mockInvoke.mockResolvedValueOnce({data: {ok: true}, error: null});
    const reg = await registerUsername('alice');
    expect(reg.error).toBeUndefined();

    // Next lookup must hit Supabase again.
    mockRpc.mockResolvedValueOnce({
      data: [{wallet_address: TEST_ADDRESS, registered_at: '2026-01-01T00:00:00Z'}],
      error: null,
    });
    await expect(resolveUsernameDetails('alice')).resolves.toEqual({
      address: TEST_ADDRESS,
      registeredAt: '2026-01-01T00:00:00Z',
    });
    expect(mockRpc).toHaveBeenCalledTimes(2);

    // Release username -> bypasses reverse cache and invalidates forward/details cache.
    mockRpc.mockResolvedValueOnce({data: 'alice', error: null});
    mockInvoke.mockResolvedValueOnce({data: {ok: true}, error: null});
    const rel = await releaseUsername();
    expect(rel.error).toBeUndefined();

    mockRpc.mockResolvedValueOnce({data: null, error: null});
    await expect(resolveUsername('alice')).resolves.toBeNull();
    expect(mockRpc).toHaveBeenCalledTimes(4);
  });
});
