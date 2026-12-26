# Solana Mobile scaffold provenance

Generated on 11 December 2026 using the official CLI:

```sh
npx --yes solana-mobile@latest create solana-mobile-baseline --template expo-web3js-minimal --skip-install --skip-git --skip-init
```

This directory retains the generated app/package manifests, polyfill entry and upstream license. The complete generated reference workspace is local and ignored.

TapPay was an existing bare React Native payment app. The Seeker port adapts the generated baseline's Solana wallet architecture into its React Native 0.87 Android shell, retaining native NFC reader/HCE transport. MWA is used directly in [wallet.ts](../../src/services/wallet.ts), with encrypted authorization and explicit account checks, rather than shipping the template's Expo Router and sample UI unchanged.

The [track rules](https://superteam.fun/earn/listing/long-tail-seeker-mobile-apps-with-coingecko-data) require starting from an official template. **An adapted reference scaffold does not by itself prove this requirement is satisfied. Confirm acceptance of this approach with the organizer before submission.** This record describes what was done; it does not claim the APK is an unmodified generated Expo project.
