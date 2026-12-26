import { Buffer } from 'buffer';
import { toBigIntLE, toBigIntBE, toBufferLE, toBufferBE } from 'bigint-buffer';

it('preserves unsigned Solana integer precision using the reviewed pure-JS buffer replacement', () => {
  for (const width of [8, 16, 32]) {
    for (const value of [0n, 1n, (1n << BigInt(width * 8)) - 1n]) {
      expect(toBigIntLE(toBufferLE(value, width))).toBe(value);
      expect(toBigIntBE(toBufferBE(value, width))).toBe(value);
    }
  }
  expect(toBigIntLE(Buffer.from([1, 2]))).toBe(513n);
  expect(toBigIntBE(Buffer.from([1, 2]))).toBe(258n);
});
it('rejects invalid widths and values instead of using unsafe native buffer conversions', () => {
  for (const width of [-1, 1.5, Number.MAX_SAFE_INTEGER])
    expect(() => toBufferLE(1n, width)).toThrow();
  expect(() => toBufferLE(-1n, 8)).toThrow();
  expect(() => toBufferLE(256n, 1)).toThrow();
  expect(() => toBigIntLE(null as any)).toThrow();
});
