# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Expo + Expo Router demo of an on-chain RGB wallet (RGB_L1). It uses the `@utexo/rgb-sdk` facade over the `@utexo/rgb-sdk-rn` engine. There is no Lightning (RLN) code. Do not add `@utexo/rgb-sdk-rn@1.0.0-beta.40` back for it: it registers the same `RgbLib` TurboModule and ships `RGBLib`, so it clashes with the engine.

`package.json` pins `@utexo/rgb-sdk@1.0.0-beta.16`, `@utexo/rgb-sdk-core@1.0.0-beta.14` and `@utexo/rgb-sdk-rn@1.0.0-beta.47` (engine contract 2, rgb-lib 0.3.0-beta.9, native bridge version 14). IFA and BFA tickers can be `null`. IFA and BFA from rgb-lib 0.3.0-beta.8 have other schema ids and no migration: their invoices and incoming transfers fail with `UnknownRgbSchema` (decode throws, refresh reports a failed batch; `utils/wallet/errors.ts` explains both), see `docs/wallet-integration.md`. VSS cloud backup needs `@utexo/rgb-sdk-rn` 1.0.0-beta.44 or newer; the tests check it.

Docs: `README.md`, `docs/wallet-integration.md` (the wallet, backups, burns, WebRGB) and `e2e/README.md`.

## Commands

```bash
# The nested strategy avoids duplicate react/react-native instances
npm install --install-strategy=nested

# Generate ios/ and android/ (after a fresh install or dependency changes)
npm run prebuild

npm run ios                  # or: npm run android
npm run ios:pod-install      # after an SDK update, then rebuild the app
npm run clean                # removes native builds, Metro and Expo caches

npm run test:walletconnect   # unit tests
npx tsc --noEmit
npm run lint

# Regtest stack and e2e
VSS=1 RGBLN_REPO=/path/to/rgb-lightning-node ./scripts/start-regtest.sh
npm run test:e2e -- --platform ios
npm run test:e2e -- --platform ios --only M1   # mainnet wallet init (internet, opt-in)
```

`start-regtest.sh` keeps running containers and deletes no data. Never run `./regtest.sh start` of rgb-lightning-node on a stack to keep: it deletes the chain and its data.

## Rules

- Create every wallet as `new UTEXOWallet({ engine: new RgbLibRn(params, keys) })` and call only the facade. Do not open, connect or close the engine directly.
- Import from `@utexo/rgb-sdk-rn` only what is needed before a wallet exists (`RgbLibRn`, `CallbackRgbLibRnKeyProvider`, `generateKeys`, `restoreBackupFromFile`), and constants and types. WebRGB comes from `@utexo/rgb-sdk/webrgb`.
- Never change the storage names in `utils/wallet/profiles.ts` and `utils/wallet/rgb-lib-node.ts` (SecureStore keys, directories, network key, WalletConnect prefix) or the account and burn journal names. Existing wallets would not be found. A test in `__tests__/walletconnect-runtime.test.mjs` pins them.
- Only one wallet may own a directory. A wallet that failed to close must be closed before another one opens.
- VSS: upload only when the user asks, and never retry a `VSS_VERSION_CONFLICT`. `restoreFromVss()` runs after `init()` and before the wallet connects.
- Never log or show the mnemonic.
- Expo inlines `EXPO_PUBLIC_*` only when the full name is in the code, so `process.env[name]` does not work. Put local values in `.env.local`.

## Architecture

| Path | Role |
| --- | --- |
| `app/(tabs)/` | `index.tsx` (Docs) and `rgb-lib.tsx` (the wallet) |
| `app/e2e.tsx`, `e2e/` | e2e suite (L1–L9, opt-in M1 on mainnet), opened by deep link |
| `components/wallet-*.tsx` | wallet UI |
| `utils/wallet/service.ts` | wallet actions, approvals and screen state; operations run one at a time |
| `utils/wallet/rgb-lib-node.ts` | settings; opens, backs up, restores and deletes the wallet |
| `utils/wallet/profiles.ts` | storage names, wallet operations and burn payout routes |
| `utils/wallet/provider.ts`, `connection.ts` | WebRGB provider and WalletConnect |
| `utils/env.ts` | networks and default endpoints |

`metro.config.js` turns package exports off. It resolves `@utexo/*` subpaths as Node does, and React and React Native to the app's copies.

`plugins/withExcludeX86SimulatorArch.js` removes x86_64 from iOS simulator builds: the native libraries support only arm64 there.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
