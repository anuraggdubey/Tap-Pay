# Session updates — 11 December 2026

This records the changes requested in the full application-flow review. The user
approved native Solana wallet creation/import and encrypted passkey recovery,
with `tappay-seeker.vercel.app` as the stable domain. The app remains devnet-only.
Implementation, automated checks and native acceptance are tracked separately in
`checklist.md` (local only). Resume using `takeover.md` (local only).

## Wallet creation, import and login

Onboarding now offers Create Wallet, Import Wallet, Recover with Passkey and
optional external Mobile Wallet Adapter. A device wallet already present offers
Unlock Wallet. Creation generates 24 English BIP39 words and requires a backup
acknowledgment and exact-address confirmation. Import accepts a valid English
phrase, optional BIP39 passphrase and hardened Solana path, or a 64-byte base58/JSON
Solana secret key. The Phantom account-1 path is `m/44'/501'/0'/0'`; another account
may need a different path. Always compare the preview address with the other wallet.

A phrase from another wallet can derive its Solana account when the same derivation
and passphrase are used. An Ethereum raw private key cannot restore the same
Ethereum account on Solana; the app rejects that input rather than silently creating
an unrelated account. Supported formats are validated before storage.

Keys stay in authenticated native Keychain/Android Keystore storage. Public metadata
contains only account information and the protected-storage reference. Embedded
wallets start locked; native fingerprint, supported face unlock or device screen
lock unlocks login and approves signing. The app never receives biometric templates.
Logout preserves the protected wallet and encrypted history. Explicit removal
requires authentication; importing a different account cannot silently overwrite it.
Same-account recovery stages a new protected entry before retiring an old entry.
Signing rechecks the session and payment deadline after authentication.

Files: `localWalletKeys.ts`, `localWalletStore.ts`, `wallet.ts`,
`WalletAccessSheet.tsx`, `WalletSetupScreen.tsx`, `AppNavigator.tsx`.

## Passkey backup and recovery

Wallet Recovery settings now reports actual encrypted-backup status. Setup first
authenticates access to the local wallet, creates a discoverable passkey with
required user verification, and retrieves it to prove that PRF works. A 32-byte PRF
output derives an AES-256-GCM key through HKDF-SHA256. Authenticated context binds
the exact wallet address, cluster, credential and stable domain. Only ciphertext,
nonce and public metadata reach Supabase. No wallet secret or PRF output is uploaded.
Setup reads back and decrypts the stored backup before marking it linked.

Recover with Passkey retrieves the same credential from the user's provider,
downloads ciphertext, decrypts it and checks that the secret derives the expected
wallet. That account can then be opened without typing its phrase. After reinstall
or a device change, the provider must still supply the same synced passkey and PRF.
A provider without PRF fails closed. Fingerprint enrollment by itself does not
recover a wallet on a different phone. Keep a phrase backup and provider access.

The service authenticates upload/deletion using expiring single-use Ed25519 wallet
proofs. Database tables deny direct anonymous/authenticated access. Opaque credential
IDs locate encrypted backups; rate limits and challenge cleanup apply. Removing
the linked backup leaves local keys and payment history intact. External MWA wallets
continue to handle their own recovery outside TapPay.

Removal applies to the backup linked on this installation. It does not remove the
credential from the provider's password manager or revoke separate backups created
on other installations; those need their own removal. Keep provider access protected.

Files: `src/services/passkeyRecovery/`, `src/config/passkey.ts`,
`PasskeyRecoveryScreen.tsx`, `supabase/functions/passkey-recovery/`, timestamped
recovery migration and `supabase/tests/recovery.sql`. Hosted migration/function are
deployed to the existing TapPay-Seeker project. Real native provider acceptance
is still pending; successful crypto/service tests do not prove it.

## Settings and usernames

Account settings check handle availability against exact database lookup and
perform a wallet-signed atomic claim. A lookup says currently available; a competing
claim or release cooldown can still reject registration. Search ignores stale
responses after input/mode/account changes. Reverse lookup displays a registered
name only when it resolves to the exact wallet.

Wallet Recovery settings links to Android biometric enrollment and distinguishes
device unlock from encrypted passkey backup. Account Information reveals the
phrase/key only after authentication, then hides it automatically and when the app
backgrounds. Logout text explains that this account's keys/history remain. Navigation
resets when the exact account changes, avoiding another account's stale screen data.
The original screen styles and artwork are preserved.

## History and external deposits

History remains encrypted and scoped to the exact wallet and network across
logout/login. It now combines verified TapPay program receipts with ordinary
successful SOL and SPL/Token-2022 activity. The indexer discovers both token-program
accounts and queries their signatures as well as wallet signatures, because a token
deposit may only mention its token account. It retains previously discovered closed
accounts, catches up new activity and progressively backfills older pages. A missing
transaction or failed write does not advance the affected cursor.

SOL transfer instructions and actual token net-balance changes determine direction
and amount. Deposits show Received; outgoing transfers show Sent. Rent creation,
failed transactions and self transfers are not presented as ordinary deposits.
Unknown tokens show their real mint and a generic symbol, never a fabricated USDC
label. Known counterparties resolve to owner wallets; unknown token accounts,
mint authorities and multiple counterparties are labeled accurately.

Duplicate chain/program rows match transaction, exact numeric amount, asset,
direction and counterparty. Current usernames are labeled current, because reverse
lookup cannot establish historical handle ownership. Imported chain activity cannot
settle a TapPay program request. History supports forced pull-to-refresh/backfill and
keeps cached rows visible if sync fails.
Rate-limit failures display a plain retry message instead of raw RPC JSON. A native
logout test also exposed stale Settings navigation after the session was cleared;
resetting the entire navigation container fixed it, verified without restarting.

Coverage is progressive, bounded RPC transfer indexing. Pruned/unavailable RPC
data, unsupported instructions and token accounts closed before discovery can limit
recovery. This is not a full archival indexer or evidence of mainnet acceptance.

Files: `history.ts`, `walletActivity.ts`, `walletActivityParser.ts`,
`historyNames.ts`, `onchainHistory.ts`, `txReconcile.ts`, history/home screens.

## Payments and receipts

NFC, QR, username and address payments still use the deployed Anchor payment
program, explicit amount/recipient/fee review, simulation and verified settlement.
Embedded wallets authenticate and sign locally; optional MWA still requests external
wallet approval. Newly sent transactions include the selected method in their memo,
so recovered receipts can retain it. Older receipts with no method remain unknown.

Receipt UI now follows the viewing wallet's direction and shows both parties,
available usernames, full wallet addresses and transaction hash, request reference,
payment method, token mint when applicable and the correct network Explorer link.
Fresh confirmation triggers the check animation, sound/haptics and optional offline
English speech respecting sound preferences. Opening an old confirmed receipt does
not announce a new payment. Speech availability or failure does not change settlement.
Receiver receipts/history are discovered from verified chain settlement independently
of whether the sender's app is running.

Files: payment types/services and send/receive screens,
`TransactionStatusScreen.tsx`, `paymentPresentation.ts`, `sounds.ts`, native
`PaymentFeedbackModule.kt`. Physical two-phone NFC still needs real hardware.

## Domain, signing, deployment and verification

A new protected RSA-4096 release identity is stored only in ignored local storage
using current-user Windows DPAPI and owner/SYSTEM ACLs. The signing script aligns,
signs and verifies the APK without printing passwords. A portable owner-controlled
backup remains unconfirmed. GitHub reviewer protection was unsupported on the private
repository plan; no signing secrets were placed in an unprotected CI environment.

Domain-only PR #7 passed all checks, merged, and published the public certificate
association. The production `/.well-known/assetlinks.json` returned HTTP 200 and JSON
without a redirect. Keep the stable Vercel domain and signing identity. Certificate
fingerprint and commands: [release signing](README.md#release-builds).

Final automated checks: 17 compiled Anchor, 28 protocol and 55 Jest tests,
TypeScript, Clippy/IDL, chain/secrets and production Android JS bundle pass.
All 41 Edge Function tests, recovery SQL checks, 42 Android JVM tests, signed
release compilation and ESLint (zero errors; existing warnings remain) pass.
A live HTTPS synthetic-PRF test verified signed upload, tamper/replay rejection,
encrypted readback and deletion. All 12 original screen styling definitions match.

Native emulator checks passed: wallet creation and native fingerprint protection;
taken/available handle lookup and signed username claim; ordinary 0.03 SOL and 1.25
fixture-SPL deposits as Received; a 0.001 SOL username program payment; matching
sender and receiver receipts with correct direction/usernames/method; logout and
fingerprint login retaining history; Solana JSON-key import; full uninstall/reinstall
and phrase import restoring the same username and three history rows. The delivery
APK then executed a fingerprint-approved 0.0001 SOL address program payment,
showing the recipient's registered username while retaining Wallet address method.
Both program receipts and actual transfers were independently rechecked against RPC.

Delivery APK: `.scratchpad/tappay-devnet-wallet.apk`; SHA-256
`bcacbf488f24a25f8ee7459414fcc9d181fe0d726beb864d363935071cf20cbb`.
Exact source/ELF hashes, transaction signatures and intermediate APK provenance:
`onchain/deployments/wallet-flow-acceptance.json`. No unchanged program redeployment.
An isolated emulator phrase appeared once in a tool response during inspection;
that acceptance wallet is public devnet test data and must never hold production funds.

Android passkey creation opened the provider sheet, which offered creation on another
device. Setup stayed Not set up; native PRF creation/recovery did not pass. The service
and crypto checks do not substitute for it. Audible speech was not verified on the
no-audio emulator. Earlier MWA evidence applies only to its recorded APK.

Physical NFC/production-wallet tests, real native provider recovery, portable
signing-key backup and independent security review remain distinct open gates.
