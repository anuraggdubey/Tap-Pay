import { Passkey, type PasskeyGetResult } from 'react-native-passkey';
import { PASSKEY_RP_ID, PASSKEY_RP_NAME } from '../../config/passkey';
import { randomBytes } from '../../utils/bytes';
import { fromBase64Url, toBase64Url, prfSalt } from './crypto';

function extract(result: PasskeyGetResult): {
  credentialId: string;
  prf: Uint8Array;
} {
  const value = result.clientExtensionResults?.prf?.results?.first;
  const prf =
    typeof value === 'string'
      ? fromBase64Url(value)
      : value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : value
      ? Uint8Array.from(value)
      : null;
  if (!prf || prf.length !== 32)
    throw new Error(
      'Your passkey provider does not support encrypted recovery (PRF). Choose a compatible provider; keep your phrase backup.',
    );
  if (!/^[A-Za-z0-9_-]{16,2048}$/.test(result.id))
    throw new Error('Passkey returned an invalid credential');
  return { credentialId: result.id, prf };
}
export async function getRecoveryPasskey(credentialId?: string) {
  const result = extract(
    await Passkey.get({
      challenge: toBase64Url(randomBytes(32)),
      rpId: PASSKEY_RP_ID,
      userVerification: 'required',
      allowCredentials: credentialId
        ? [{ type: 'public-key', id: credentialId }]
        : undefined,
      extensions: { prf: { eval: { first: prfSalt() } } },
    }),
  );
  if (credentialId && result.credentialId !== credentialId) {
    result.prf.fill(0);
    throw new Error('The selected passkey does not match this wallet');
  }
  return result;
}
export async function createRecoveryPasskey(address: string) {
  if (!Passkey.isSupported())
    throw new Error('Passkeys are unavailable on this phone');
  const created = await Passkey.create({
    challenge: toBase64Url(randomBytes(32)),
    rp: { id: PASSKEY_RP_ID, name: PASSKEY_RP_NAME },
    user: {
      id: toBase64Url(randomBytes(32)),
      name: address,
      displayName: `TapPay ${address.slice(0, 8)}`,
    },
    pubKeyCredParams: [
      { type: 'public-key', alg: -7 },
      { type: 'public-key', alg: -257 },
    ],
    authenticatorSelection: {
      residentKey: 'required',
      userVerification: 'required',
    },
    attestation: 'none',
    extensions: { prf: { eval: { first: prfSalt() } } },
  });
  // Always prove this newly created discoverable credential can be retrieved
  // and evaluated before uploading a backup or reporting it as linked.
  try {
    return await getRecoveryPasskey(created.id);
  } catch (error) {
    throw new Error(
      `A passkey was created, but its wallet backup is not ready. Keep your recovery phrase and retry setup. ${
        (error as Error).message
      }`,
    );
  }
}
