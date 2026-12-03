# rgb-sdk-rn Demo

An Expo app with an on-chain RGB wallet (RGB_L1). It uses the
[`@utexo/rgb-sdk`](https://www.npmjs.com/package/@utexo/rgb-sdk) facade over the
[`@utexo/rgb-sdk-rn`](https://www.npmjs.com/package/@utexo/rgb-sdk-rn) engine.
There is no Lightning in this demo.

| Tab | What it shows |
| --- | --- |
| **Docs** | The SDK methods that the demo uses |
| **RGB Lib** | Balances, invoices, transfers, burns, backups, and websites connected through WalletConnect |

See [Wallet integration](docs/wallet-integration.md) for how the wallet works
and [e2e/README.md](e2e/README.md) for the tests on a device.

## Using the facade

The app creates the engine and passes it to the facade. After that it calls only
the facade, which owns the engine's session:

```ts
import { UTEXOWallet } from '@utexo/rgb-sdk';
import { CallbackRgbLibRnKeyProvider, RgbLibRn } from '@utexo/rgb-sdk-rn';

const wallet = new UTEXOWallet({
  engine: new RgbLibRn(
    { network: 'utexo', storageDirPath, witnessVersion: 'taproot', indexerUrl, proxyEndpoint },
    new CallbackRgbLibRnKeyProvider(readMnemonic),
  ),
});
await wallet.init();
const balance = await wallet.getBtcBalance(); // the first online call connects
await wallet.dispose();
```

The demo creates wallets in two places: `createRgbLibWallet` in
`utils/wallet/rgb-lib-node.ts` and `bootRgbLibWallet` in `e2e/rgb-lib-harness.ts`.

Some imports still come from the engine package, because they are used before a
wallet exists: `RgbLibRn`, `CallbackRgbLibRnKeyProvider`, `generateKeys` and
`restoreBackupFromFile`. A password backup is restored into a new, empty
directory, and the wallet is created on that directory afterwards. A cloud (VSS)
backup is restored with `wallet.restoreFromVss()`, after `init()` and before the
wallet connects. WebRGB comes from `@utexo/rgb-sdk/webrgb`.

## Install and run

```bash
npm install --install-strategy=nested
npm run prebuild
npm run ios        # or: npm run android
```

Expo Go cannot load the native module. After an SDK update, run
`npm run ios:pod-install` and build the app again.

Cloud backup (the **Backup** tab and scenarios L7–L9) needs
`@utexo/rgb-sdk-rn@1.0.0-beta.44` or newer (native bridge version 10);
`package.json` installs beta.45.

## Configuration

Copy the settings you need from [`.env.example`](.env.example) to `.env.local`,
add `EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID` to connect websites, and restart
Metro. `.env.local` is not committed. Utexo signet and regtest need an indexer
and an RGB proxy with protocol 1.0. Public signet and mainnet have defaults.

## Local regtest

```bash
VSS=1 RGBLN_REPO=/path/to/rgb-lightning-node ./scripts/start-regtest.sh
```

The script starts bitcoind, electrs, an RGB proxy, a bridge for funding and
mining, and, with `VSS=1`, a VSS server. It writes `e2e-fixtures.json` for the
e2e tests. It uses the rgb-lightning-node repository only for its docker compose
files and starts no Lightning node. It keeps what already runs and deletes no data.

| Service | Address | Change it with |
| --- | --- | --- |
| bitcoind | `127.0.0.1:18443` | |
| electrs | `127.0.0.1:50001` | |
| RGB proxy | `127.0.0.1:3003` | `PROXY_PORT` |
| Bridge | `127.0.0.1:5050` | `BRIDGE_PORT` |
| VSS server | `127.0.0.1:8181` | `VSS_PORT` |

For the RGB Lib tab, use these addresses in `.env.local`:

```dotenv
EXPO_PUBLIC_RGB_LIB_REGTEST_INDEXER_URL=tcp://127.0.0.1:50001
EXPO_PUBLIC_RGB_LIB_REGTEST_PROXY_ENDPOINT=rpc://127.0.0.1:3003/json-rpc
EXPO_PUBLIC_RGB_LIB_REGTEST_VSS_URL=http://127.0.0.1:8181/vss
```

Use `10.0.2.2` instead of `127.0.0.1` on an Android emulator. A physical phone
needs services it can reach at the computer's LAN address; the script's proxy
and bridge listen only on `127.0.0.1`.

## Checks

```bash
npm run test:walletconnect
npx tsc --noEmit
npm run lint
npm run test:e2e -- --platform ios    # needs the regtest stack with VSS=1 and the app
```
