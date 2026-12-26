# TapPay Anchor payment program (devnet only)

The app is restricted to Solana devnet. Mainnet and Jupiter execution are outside the current scope.

Program: `8XC7SEseRBVien2uGqvW8sEGLBW6FW5n3iQdqGTLNfwD`
[Devnet Explorer](https://explorer.solana.com/address/8XC7SEseRBVien2uGqvW8sEGLBW6FW5n3iQdqGTLNfwD?cluster=devnet)

Source is in `onchain/programs/tappay_payments/`; the generated interface is `onchain/idl/tappay_payments.json`. Deployment evidence and real payment/replay checks are in `onchain/deployments/`.

## Rules enforced on chain

- `pay_sol(amount, expires_at)` transfers native SOL directly from the signing payer to a different System Program wallet.
- `pay_token(amount, expires_at)` invokes the classic SPL Token Program with `transfer_checked`. The source must belong to the signing payer and match the mint. The destination must be the recipient's canonical ATA for that mint; it is created atomically if needed.
- Amounts are positive `u64` atomic units. Token decimals come from the on-chain mint, never from NFC metadata.
- Execution must occur before `expires_at`, with at most five minutes remaining. The app normally creates two-minute requests and bounds a payment review to 30 seconds.
- Each payment initializes the permanent PDA `['payment', payer, reference]`. Reusing that payer/reference fails, including across assets and recipients. Another payer cannot consume this namespace.
- References must be distinct, readonly and nonsigning. Program IDs, transfer accounts, mint and receipt cannot be aliases.
- Receipts contain version, asset kind, payer, recipient, reference, mint, exact amount, expiry, execution timestamp and bump. There are no receipt update, close, reset, withdrawal or custody instructions.
- Receipt creation and payment execute in the same transaction. Failures roll back state, transfers and account creation; ordinary failed-transaction fees can still be charged.

The permanent receipt uses rent, paid by the payer and included in the original confirmation sheet's account-rent estimate. This rent cannot be reclaimed through the payment program because closing receipts would permit replay. Funds otherwise go directly between user wallets; there is no TapPay treasury or escrow.

## App integration

Address, username, NFC, QR and INR-to-USDC payment intents all enter the same program builder. The app checks the deployed program, simulates the complete transaction, displays exact amount plus fee/rent, and requests approval through the protected local wallet or Mobile Wallet Adapter. Split SPL balances can be consolidated between the payer's own accounts in the same atomic transaction before settlement.

A new NFC/QR request includes the canonical program ID. A direct transfer cannot satisfy a program-bound request. The verifier requires a correctly owned/decoded program receipt **and** the matching successful CPI transfer and actual recipient credit. An RPC success, memo, reference or program account alone is insufficient.

History remains encrypted locally. The app can also recover this program's verified on-chain payments after a fresh installation by querying payer/recipient receipt fields and verifying their successful transactions. Recovery is throttled and bounded to 100 previously unseen receipts per pass and five signature pages per receipt. The app also indexes supported ordinary SOL/SPL/Token-2022 transfers separately. Neither path is a full archival wallet index; RPC availability and local metadata can limit recovered history.

Username registration/release remains a separate wallet-signed Supabase identity service with single-use expiring Ed25519 challenges. The payment program acts on the actual address shown and approved in the wallet; it does not maintain an on-chain username registry.

## Security boundary

Replay protection is per payer/reference, not a global merchant invoice lock. An external caller can choose their own payment terms; a receiver accepts only a transfer matching its own request. This program does not implement merchant-signed invoices, escrow, fees, refunds or arbitrary Token-2022 extensions.

The program is upgradeable on devnet. Its public upgrade authority is recorded in [the deployment record](../onchain/deployments/devnet.json); the authority keypair remains in ignored local storage. An independent review and an explicit authority/immutability decision are required before any production deployment. Tests are not an external security audit.

## Build and verify

Pinned tooling: Anchor 1.2.2, Agave 4.0.2 / cargo-build-sbf 4.0.0, platform tools v1.53 and SBPF v3. The installed Windows toolchain requires the explicit platform-tools flag; Anchor's newer default platform-tools download does not support that Windows path.

```sh
npm run program:build
npm run program:test
npm run program:verify
npm run program:deploy:devnet          # check only
npm run program:deploy:devnet -- --deploy
```

The verification command builds the program, runs compiled-program and client/IDL tests, checks TypeScript/secrets/chain removal, runs Clippy, and builds the production Android JavaScript bundle. Deployment refuses another genesis hash, wrong keypair, insufficient test funds, changed sources or a changed artifact. It downloads the deployed executable and compares the tested ELF plus zero padding.

The deployment and payer keypairs are intentionally absent from git. Do not substitute a mainnet wallet. No deployment credentials are available to the CI program-test job.

On Windows, Anchor 1.2.2's IDL wrapper attempts to spawn `npx` directly and can report `program not found`. Use the same pinned metadata CLI explicitly through PowerShell:

```sh
npx --yes --package=@solana-program/program-metadata@0.5.1 -- program-metadata --rpc https://api.devnet.solana.com --keypair .secrets/devnet-payer.json write idl 8XC7SEseRBVien2uGqvW8sEGLBW6FW5n3iQdqGTLNfwD onchain/idl/tappay_payments.json
```

Canonical IDL metadata account: `44UrtjrareV8zcHHXyJdLFbjqcWZCQEBVKwPaD5RVksE`.
