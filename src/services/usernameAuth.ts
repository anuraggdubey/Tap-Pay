export interface UsernameProof {
  action: 'register' | 'release';
  username: string;
  walletAddress: string;
  cluster: 'devnet' | 'mainnet-beta';
  nonce: string;
  expiresAt: string;
}
export const normalizeUsername = (value: string): string =>
  value.replace(/0/g, 'o').replace(/1/g, 'l').toLowerCase();
export function buildUsernameAuthMessage(p: UsernameProof): string {
  return [
    'TapPay username ownership proof v2',
    'domain: tappay.app',
    `action: ${p.action}`,
    `username: ${p.username}`,
    `wallet: ${p.walletAddress}`,
    `cluster: ${p.cluster}`,
    `nonce: ${p.nonce}`,
    `expires: ${p.expiresAt}`,
  ].join('\n');
}
