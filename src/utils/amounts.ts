import Decimal from 'decimal.js';
Decimal.set({ precision: 60, rounding: Decimal.ROUND_CEIL });

export function parseAtomic(input: string, decimals: number): bigint {
  if (
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 18 ||
    !/^(0|[1-9]\d*)(\.\d+)?$/.test(input) ||
    input.length > 80
  ) {
    throw new Error(
      'Enter a decimal amount without signs or scientific notation',
    );
  }
  const [whole, fraction = ''] = input.split('.');
  if (fraction.length > decimals)
    throw new Error(`Maximum ${decimals} decimal places`);
  const amount =
    BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt(fraction.padEnd(decimals, '0') || '0');
  if (amount > 18_446_744_073_709_551_615n)
    throw new Error('Amount exceeds token limit');
  return amount;
}
export function formatAtomic(amount: bigint, decimals: number): string {
  const raw = amount.toString().padStart(decimals + 1, '0');
  return decimals
    ? `${raw.slice(0, -decimals)}.${raw.slice(-decimals)}`.replace(/\.?0+$/, '')
    : raw;
}
export function fiatToAtomic(
  fiat: string,
  price: string,
  decimals: number,
): bigint {
  parseAtomic(fiat, 2);
  if (!new Decimal(price).isFinite() || new Decimal(price).lte(0))
    throw new Error('Price unavailable');
  return parseAtomic(
    new Decimal(fiat).div(price).toFixed(decimals, Decimal.ROUND_CEIL),
    decimals,
  );
}

export function estimateSwapInput(
  usdcAmount: string,
  usdcUsd: string,
  tokenUsd: string,
  decimals: number,
): string {
  if (parseAtomic(usdcAmount, 6) <= 0n)
    throw new Error('Merchant amount must be positive');
  for (const price of [usdcUsd, tokenUsd])
    if (!new Decimal(price).isFinite() || new Decimal(price).lte(0))
      throw new Error('Market price unavailable');
  // Reserve a 0.5% slippage margin; the executable route must independently guarantee the merchant minimum.
  const value = new Decimal(usdcAmount)
    .mul(usdcUsd)
    .div(tokenUsd)
    .div('0.995')
    .toFixed(decimals, Decimal.ROUND_CEIL);
  parseAtomic(value, decimals);
  return value;
}
