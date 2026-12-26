export const RP_ID = 'tappay-seeker.vercel.app';
export interface RecoveryProof {
  nonce: string;
  action: 'put' | 'delete';
  credentialId: string;
  walletAddress: string;
  cluster: string;
  digest: string;
  expiresAt: string;
}
export function recoveryProofMessage(p: RecoveryProof): string {
  return [
    'TapPay Solana encrypted recovery proof v2',
    `domain: ${RP_ID}`,
    `cluster: ${p.cluster}`,
    `action: ${p.action}`,
    `wallet: ${p.walletAddress}`,
    `credential: ${p.credentialId}`,
    `digest: ${p.digest}`,
    `nonce: ${p.nonce}`,
    `expires: ${p.expiresAt}`,
  ].join('\n');
}
