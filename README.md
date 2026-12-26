<p align="center"><img src="web/public/tappay-wordmark.svg" alt="TapPay" width="205" /></p>

<h1 align="center">Tap. Review. Pay across chains.</h1>

<p align="center">A multi-chain tap-to-pay crypto app, currently live on Solana.<br />Local prices from CoinGecko. Wallet approval through Solana Mobile. Receipts anyone can verify.</p>

<p align="center">
  <a href="https://tapxpay.vercel.app">
    <img src="https://img.shields.io/badge/Website-tapxpay.vercel.app-0A84FF?style=for-the-badge" alt="Live web app" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge" alt="MIT License" />
  </a>
  <img src="https://img.shields.io/badge/Android-1.0.3-3DDC84?style=for-the-badge&logo=android&logoColor=white" alt="Android 1.0.3" />
  <img src="https://img.shields.io/badge/Live_now-Solana_devnet-9945FF?style=for-the-badge&logo=solana&logoColor=white" alt="Live on Solana devnet" />
</p>

<p align="center">
  <a href="https://tapxpay.vercel.app">Website</a> ·
  <a href="https://tapxpay.vercel.app/download">Download Android APK</a> ·
  <a href="https://youtu.be/c4rsZjnukCQ">Demo video</a> ·
  <a href="https://explorer.solana.com/address/8XC7SEseRBVien2uGqvW8sEGLBW6FW5n3iQdqGTLNfwD?cluster=devnet">Deployed program</a>
</p>

<p align="center"><strong>Multi-chain tap-to-pay · Currently live on Solana · Android 1.0.3 · Solana devnet</strong></p>

## Why TapPay

A merchant thinks in rupees. A customer holds crypto. Neither should have to copy a wallet address, calculate an exchange rate, or guess whether a payment arrived.

TapPay is a multi-chain tap-to-pay crypto app. The live network today is **Solana**: create a request in INR, share it over NFC or QR, review the exact USDC amount, and approve a Solana payment. CoinGecko supplies the conversion; the on-chain program records the receipt. For everyday transfers, send SOL or USDC by @username, address or QR.

**The phone is the payment terminal.** Android HCE presents the request, the other phone reads it over NFC, and Mobile Wallet Adapter opens a wallet for approval. The camera provides a QR fallback. NFC shares the request; the internet carries settlement. Merchants do not need a separate card reader.

The same tap, review, and receipt flow is built to travel across chains. Solana is the network currently live in this repository and Android build.

## Try it in a few minutes

**[Live web app](https://tapxpay.vercel.app)** · **[Download page](https://tapxpay.vercel.app/download)** · **[TapPay.apk](https://tapxpay.vercel.app/download/TapPay.apk)** · **[GitHub release](https://github.com/anuraggdubey/TapPay-Seeker/releases/tag/v1.0.3)**

The signed APK installs as **TapPay**, with the TapPay T launcher icon. The download filename is **TapPay.apk**. Android's browser or file manager controls the icon shown for a downloaded file; the app name and logo appear in the installer and launcher.

1. Install on a Seeker, Android phone or emulator running **Android 7.0+**. Allow your browser to install the APK when prompted.
2. For the wallet flow, install an Android MWA wallet, select **Import Wallet → Import External Wallet**, and approve the connection. The official [Fake Wallet](https://github.com/solana-mobile/mobile-wallet-adapter/tree/main/android/fakewallet) is useful on an emulator. Connect externally before creating a local wallet; saved local wallets use their own unlock flow.
3. Fund the connected address with **devnet SOL** for payment and fees using the [Solana faucet](https://faucet.solana.com/). Start with a small SOL transfer; USDC requests additionally need Circle devnet USDC.
4. Use a second wallet as the recipient. Share its personal payment QR or a timed request, or send by address / registered @username. For NFC, use two compatible Android phones with NFC enabled.
5. Review the recipient, network, amount and fee. Approve in the connected wallet, then open the receipt's transaction in Solana Explorer.
6. Reopen History after restarting the app to inspect the saved receipt. For a stable Fake Wallet identity across connections, use its Generate seed option; ephemeral accounts change addresses.

You can also create or import a protected wallet inside TapPay. Biometric/device-lock approval, multiple saved wallets, personal QRs and encrypted recovery backups are available. The external MWA path above demonstrates connect-and-sign.

**Build details:** `com.tappay` · version `1.0.3` (`4`) · 56.9 MB · Solana devnet. The website build verifies the APK's size and SHA-256 before publishing it. [Machine-readable release details](web/public/download/release.json).

```text
SHA-256 (TapPay.apk)
1760fdc09277807ed1c0a6908c41e31e493259778421a119d85d15afba90adb7
```

## Screenshots

Wallet balances, account identity, payment review and payment receipt.

| Wallet & balances | Account & identity | Payment review | Payment receipt |
| :---: | :---: | :---: | :---: |
| <a href="docs/screenshots/tappay-home.png"><img src="docs/screenshots/tappay-home.png" alt="TapPay wallet balances and recent transactions" width="185" /></a> | <a href="docs/screenshots/tappay-account.png"><img src="docs/screenshots/tappay-account.png" alt="TapPay account identity and recovery options" width="185" /></a> | <a href="docs/screenshots/tappay-payment-review.png"><img src="docs/screenshots/tappay-payment-review.png" alt="USDC payment review with recipient and fee" width="185" /></a> | <a href="docs/screenshots/tappay-receipt.png"><img src="docs/screenshots/tappay-receipt.png" alt="USDC payment receipt and Explorer link" width="185" /></a> |

## What you can do

| Capability | Implementation |
| --- | --- |
| Tap or scan a request | Native Android NFC reader/HCE and CameraX + bundled ML Kit QR scanner |
| Pay in familiar units | INR requests convert to a reviewed USDC amount using fresh CoinGecko data |
| Choose a wallet | External MWA wallet, or create/import a protected Solana wallet; save multiple accounts |
| Find the recipient | @username, Solana address, personal QR or expiring payment request |
| Approve deliberately | Recipient, amount, network and fees shown before signing |
| Verify settlement | Anchor program receipt, verified transfer/credited amount and Explorer link |
| Return to your activity | Encrypted account/cluster history and progressive recovery from on-chain activity |
| Recover your wallet | Recovery phrase/private key and credential-bound encrypted passkey backups |

**Current scope:** TapPay is multi-chain by design and currently live on Solana. This build supports SOL and Circle devnet USDC. Mainnet checkout and arbitrary-token-to-USDC swaps are deferred. Token-market checks and guarded Jupiter routing exist in the gateway; they are not a claim that the devnet APK can pay with any token.

## How CoinGecko API is used

CoinGecko data drives the payment amount. An INR request cannot proceed on a stale quote: TapPay calculates the USDC amount using the server's price snapshot, rounds to token precision, and shows that amount before approval.

| API | Role | Source |
| --- | --- | --- |
| `/simple/price` for `solana,usd-coin`, in `inr,usd` | SOL/USDC prices, INR conversion, update timestamps and 24-hour changes | [Hosted gateway](supabase/functions/market-gateway/handler.ts), [client freshness checks](src/services/prices.ts) |
| `/onchain/simple/networks/solana/token_price/{mint}` | Market price for token-funding eligibility checks | [Gateway token checks](supabase/functions/market-gateway/handler.ts) |
| `/onchain/networks/solana/tokens/{mint}/info` | Mint/freeze authority and token metadata | Same gateway; supports guarded funding routes |
| `/onchain/networks/solana/tokens/{mint}/pools` | Pool reserve checks before token funding | Same gateway; supports guarded funding routes |

The hosted Supabase gateway caches upstream results for 25 seconds, coalesces in-flight requests and preserves source timestamps. Checkout rejects prices marked stale or older than 120 seconds. INR request/payment screens show CoinGecko attribution; token-funding screens also credit GeckoTerminal.

**No CoinGecko API key belongs in the APK.** The app calls the HTTPS gateway. `COINGECKO_API_KEY` and plan-specific headers remain server-side. [Supabase server example](supabase/.env.example) · [optional Rust gateway](backend/README.md) · [CoinGecko attribution guide](https://brand.coingecko.com/resources/attribution-guide).

## How Solana Mobile is used

- **Mobile Wallet Adapter:** [wallet.ts](src/services/wallet.ts) uses `transact`, authorization, account checks and wallet signing. A wallet/account change requires a fresh connection and review.
- **Native payment transport:** Android reader mode and HCE exchange Solana Pay requests. A lifecycle-bound CameraX scanner handles QR. Neither transport approves a payment.
- **Solana settlement:** SOL and classic SPL transfers run through the TapPay Anchor program on devnet, with payer/reference receipts and expiry/replay protection.
- **Device authentication:** Local wallets use protected storage and biometric/device-lock approval. External wallet keys remain managed by the external wallet.
- **Android identity:** The current release certificate is associated with `tappay-seeker.vercel.app` through [Digital Asset Links](web/public/.well-known/assetlinks.json). The live web app for this repository is [https://tapxpay.vercel.app](https://tapxpay.vercel.app).

The native shell adapts an official Solana Mobile CLI template into TapPay's existing bare React Native app. [Scaffold command, retained template files and scope](docs/solana-mobile-template/PROVENANCE.md). It is not an unchanged Expo template. SKR, Genesis Token and direct Seed Vault integrations are not claimed.

## Deployed contracts & on-chain proof

**Network: Solana devnet.** Open any link below without running the project. Explorer must remain on devnet.

| Deployment | Address / evidence |
| --- | --- |
| TapPay Anchor program | [`8XC7SEseRBVien2uGqvW8sEGLBW6FW5n3iQdqGTLNfwD`](https://explorer.solana.com/address/8XC7SEseRBVien2uGqvW8sEGLBW6FW5n3iQdqGTLNfwD?cluster=devnet) |
| Program data | [`3dEdUyP1VNgCFMzoTUQN2Z3fpVU6KWHKxbR5Pk2nuy9M`](https://explorer.solana.com/address/3dEdUyP1VNgCFMzoTUQN2Z3fpVU6KWHKxbR5Pk2nuy9M?cluster=devnet) |
| Upgrade authority | [`5o4yk2Sw6Pazu2NvHFXPzPFw8cX1PWSFmyonmswrzGUo`](https://explorer.solana.com/address/5o4yk2Sw6Pazu2NvHFXPzPFw8cX1PWSFmyonmswrzGUo?cluster=devnet) — upgradeable devnet deployment |
| Published IDL account | [`44UrtjrareV8zcHHXyJdLFbjqcWZCQEBVKwPaD5RVksE`](https://explorer.solana.com/address/44UrtjrareV8zcHHXyJdLFbjqcWZCQEBVKwPaD5RVksE?cluster=devnet) |
| Circle devnet USDC mint | [`4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`](https://explorer.solana.com/address/4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU?cluster=devnet) |
| Deployment transaction | [View deployment](https://explorer.solana.com/tx/2mCXZm9A3iq4e11uhczTd5UFSpxd78gnypDKp87RXnr6PBc2D7gVqS11GG6UVS9M8EFLktGJHbJ64FHc2kPysQ9?cluster=devnet) |
| Recorded native MWA payment | [0.001 SOL payment](https://explorer.solana.com/tx/3cB4WBjXcAGazUS4ZpnugkScz7dwuTyrLSBRnNELXDqAWZjetWtGdQh3ZHLwjnbinpzEvKjbXq2h2aKumpJb2Syn?cluster=devnet) |
| Permanent payment receipt | [`Cq7KA6WcdTNmMYwYbYXuhmM4wMQXDdicMbbJpoP9eR4f`](https://explorer.solana.com/address/Cq7KA6WcdTNmMYwYbYXuhmM4wMQXDdicMbbJpoP9eR4f?cluster=devnet) |
| Same-wallet history recovery payment | [Recorded second native payment](https://explorer.solana.com/tx/3MwcZDCCq4mX3hrVp6XT31TmgXPBHytJGGN6uu3BpDmkj46LbQWhDxMPuhh9bfZCHGHpkewZxNYSqbP3tAoptHiH?cluster=devnet) |

[Program source](onchain/programs/) · [Canonical IDL](onchain/idl/) · [Deployment record](onchain/deployments/devnet.json) · [Payment/replay verification records](onchain/deployments/live-checks.json)

The deployment record reports matching deployed ELF bytes and canonical on-chain IDL. Payment records include payer, recipient, reference, receipt account, fee and replay-rejection results. These are dated devnet evidence, not an independent security audit or a guarantee that public RPCs retain all historical data. The recorded generic SPL test uses a separate test mint; it is not evidence of Circle USDC settlement.

## Architecture

```mermaid
flowchart TD
  Merchant[Merchant Android phone] -->|NFC HCE or QR request| Customer[Customer Android phone]
  Customer --> Review[Review recipient, amount and fee]
  Customer -->|HTTPS pricing request| Gateway[Supabase market gateway]
  Gateway -->|Server-side API key| CG[CoinGecko API]
  Gateway -->|Fresh price and attribution| Review
  Review -->|Explicit approval| Wallet[MWA wallet or protected local wallet]
  Wallet -->|Signed transaction| Solana[Solana devnet / TapPay Anchor program]
  Solana --> Receipt[Verified transfer and permanent receipt]
  Receipt --> History[Encrypted history and Explorer link]
  Customer -->|Wallet-signed identity / encrypted backup| Identity[Supabase identity and recovery functions]
```

Funds move directly between wallets. The program records settlement without holding an escrow balance. A reference alone is never treated as proof of payment: verification checks the successful transfer, recipient and exact credited amount.

## What was built during the Solana port

TapPay began as an earlier multi-chain payment app. **This repository now carries the Solana Seeker port and CoinGecko payment-pricing integration**, while keeping the TapPay tap-to-pay product and both commit histories.

The imported Solana baseline is [`b743789`](https://github.com/anuraggdubey/TapPay-Seeker/commit/b743789). From 11 December onward, the Solana work records replacement of the previous chain stack, MWA authorization/signing, the Anchor payment program and devnet deployment, server-side CoinGecko pricing and freshness checks, Solana ownership proofs, encrypted history/recovery, protected local wallets, Android identity association and the native QR scanner.

The original app's visual/transport foundation predates this port. See the [Tap-Pay commit history](https://github.com/anuraggdubey/Tap-Pay/commits/main/) for the combined timeline, and the [retained scaffold provenance](docs/solana-mobile-template/PROVENANCE.md) for the template adaptation.

## Run locally

Requires **Node 24+, npm, JDK 17, Android SDK 36 and NDK 27.1.12297006**. Rust is needed only for the optional standalone gateway or on-chain tools.

```sh
git clone https://github.com/anuraggdubey/Tap-Pay.git
cd Tap-Pay
npm ci
cp .env.example .env
# Set the public client values described below, then:
npm start
# In another terminal:
npm run android
```

On Windows PowerShell, use `Copy-Item .env.example .env`.

| Root `.env` setting | Value |
| --- | --- |
| `SOLANA_CLUSTER` | `devnet`; this APK rejects other clusters |
| `SOLANA_RPC_URL` | Devnet RPC, e.g. `https://api.devnet.solana.com` |
| `PRICE_PROXY_URL` | HTTPS gateway, e.g. `https://<project-ref>.supabase.co/functions/v1/market-gateway` |
| `TAPPAY_APP_URL` | `https://tappay-seeker.vercel.app`; preserve this domain for the current release passkeys |
| `TAPPAY_SUPABASE_URL` | Your project's Supabase URL |
| `TAPPAY_SUPABASE_ANON_KEY` | Public legacy anon JWT accepted by the hosted functions |

Client settings are embedded in the APK. Keep CoinGecko, Jupiter, service-role keys and signing secrets exclusively on the server / protected build environment. Restart Metro with `npm start -- --reset-cache` after changing client configuration.

**Backend:** use your own Supabase project, apply the [migrations](supabase/migrations/), configure server-only values from [supabase/.env.example](supabase/.env.example), and deploy `market-gateway`, `register-username` and `passkey-recovery`. For a standalone pricing server, follow [backend/README.md](backend/README.md) and [backend/.env.example](backend/.env.example). Local debug Android can reach port 8080 through `adb reverse tcp:8080 tcp:8080`; release pricing requires HTTPS.

**Website:**

```sh
npm ci --prefix web
cp web/.env.example web/.env
npm run web:dev
npm run web:build
```

The live site is [https://tapxpay.vercel.app](https://tapxpay.vercel.app). The website's Supabase/Turnstile values are for optional waitlist functionality; the static APK download does not require sign-in. Production builds fetch the pinned signed GitHub release and verify its checksum before copying it to `/download/TapPay.apk`. APK binaries stay out of Git. To update the download, publish the new signed release, then update [release.json](web/public/download/release.json).

## Verification & release status

```sh
npm run typecheck
npm test
npm run test:protocol
npm run lint
npm run check:chain
npm run check:secrets
npm run web:build
```

For program builds/tests, see the `program:*` scripts in [package.json](package.json). CI also runs backend checks, Supabase function/database tests and Android builds.

Recorded native devnet checks include MWA-signed SOL payment, INR request generation, receipt persistence and same-wallet history recovery. The 1.0.3 scanner has focused native JVM tests. The maintainer confirmed device testing complete on 13 December 2026. Keep recovery phrases: a visible system passkey is not proof that its matching encrypted wallet backup was uploaded. Device-only backups do not survive uninstall.

This is a Solana devnet build of a multi-chain tap-to-pay app. Mainnet checkout, independent security review and dApp Store publication remain future release work. See the [payment program and verification details](docs/ANCHOR_PROGRAM.md) and [RPC/privacy boundaries](docs/RPC_AND_PRIVACY.md).

<details>
<summary>Build a signed Android release</summary>

Set `TAPPAY_KEYSTORE_FILE`, `TAPPAY_KEYSTORE_PASSWORD`, `TAPPAY_KEY_ALIAS` and `TAPPAY_KEY_PASSWORD` in a protected environment before building. Release signing never falls back to the debug key. Preserve the signing identity and the domain's Android association for updates and passkeys.

```sh
cd android
./gradlew assembleRelease
# Or compile unsigned output for separate signing:
./gradlew assembleRelease -PtappayUnsignedRelease
```

Unsigned output is not installable until signed. Windows maintainers with the existing protected local identity can use [sign-android-release.ps1](scripts/sign-android-release.ps1). Release builds enable Android `FLAG_SECURE`.

</details>

## Repository map

| Path | Purpose |
| --- | --- |
| `src/`, `android/`, `ios/` | React Native app and native platform projects; this build targets Android |
| `onchain/` | Anchor program, canonical IDL and deployment records |
| `supabase/` | Hosted gateway, wallet-signed identity, encrypted recovery, migrations and tests |
| `backend/` | Optional Rust/Axum market gateway |
| `web/` | Website, APK download page and interactive product previews |
| `tests/`, `scripts/` | App/protocol tests, deployment and verification tooling |
| `docs/` | Payment program, RPC/privacy notes, screenshots and retained template provenance/license |

Built by [Anurag Dubey](https://github.com/anuraggdubey) · [On X](https://x.com/anuraggdubeyy)

Market data provided by [CoinGecko](https://www.coingecko.com/en/api), with on-chain token data from [GeckoTerminal](https://www.geckoterminal.com/). Upstream template notices are retained in [docs/solana-mobile-template](docs/solana-mobile-template/).

## License

This project is licensed under the [MIT License](LICENSE). Copyright (c) 2026 Anurag Dubey.
