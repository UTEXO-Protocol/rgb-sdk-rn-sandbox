# Wallet integration

The **RGB Lib** tab demonstrates a mobile RGB wallet connected to a dApp through
WalletConnect. It opens a saved wallet, shows balances and transfers, creates
receive invoices, and asks the user to approve connection, invoice, burn and
consignment requests.

## Request flow

```text
dApp → WalletConnect → WebRGB adapter → SDK WebRgbProvider → UTEXOWallet → RgbLibRn
```

1. Open the wallet, scan or paste the dApp's WalletConnect URI, and approve the
   session. A `myapp://rgb-lib?uri=…` deep link uses the same connection flow.
2. The dApp calls `blindReceive`. After approval, the wallet creates an RGB
   invoice and returns it to the dApp for mint or another incoming transfer.
3. The dApp calls `burnAsset`. The wallet shows the asset, amount, recipient and
   fee, then executes the approved burn and saves its result.
4. `getConsignment` returns the proof to the dApp after permission to share it.
   The dApp handles bridge submission; the wallet does not call `/unlock`.

The user can also refresh balances, prepare receive UTXOs, generate and copy an
invoice, and burn BFA assets directly in the tab without a website session.

Receive invoices default to at least **3 hours** (180 minutes). The local form accepts 180–43,200 minutes. WalletConnect requests with an
omitted or shorter positive duration use 3 hours; longer valid durations are
preserved. The approval prompt shows the effective duration. This leaves time
for bridge preparation before its required one-hour mint window. Existing
invoices keep their original expiry; generate a new invoice after updating.

## Burn directly in the wallet

1. Open **RGB Lib → Burn**, or tap **Burn** on a BFA asset in **Assets**.
2. Select the asset, enter a token amount (not base units), or use **Max**.
   Enter the payout chain and recipient address: an EVM chain ID (`1`, `42161`)
   with a `0x…` address, or a Tron chain (`tron:728126428`; Shasta
   `tron:2494104990`, Nile `tron:3448148188`) with a `T…` Base58Check address.
3. Tap **Review burn** and approve the asset, amount, network, recipient and
   Bitcoin fee in the confirmation dialog. The wallet uses the same defaults as
   website burns: 2 sat/vB and at least 3 confirmations. Keep BTC available for fees.
4. The transaction ID and payout details appear in Burn and Activity. This is a
   Bitcoin burn, not confirmation of the payout. Connect the wallet to the
   bridge and choose **Existing burn → From wallet** to retrieve its consignment
   and request the payout. The wallet never submits `/unlock` itself.

Local and website burns share the SDK's `BurnOperations`, native-operation queue
and account-scoped durable journal. Local records use `local:wallet` as their
origin; a website still needs approval to export those proofs. Rejecting the
confirmation does not burn. An unresolved native outcome blocks further burns;
refresh retries persistence without repeating the transaction. Available balance
is checked again after approval, and decimal amounts are converted without rounding.

## Code structure

| File | Responsibility |
| --- | --- |
| `utils/wallet/connection.ts` | WalletKit lifecycle, pairing and sessions through `@utexo/webrgb-walletconnect` |
| `utils/wallet/provider.ts` | Connects the SDK's `WebRgbProvider` to the app's request queue and approval UI |
| `utils/wallet/service.ts` | Wallet actions, prompts and screen state |
| `utils/wallet/storage.ts` | Persists burn records through the SDK's `BurnOperations` store |
| `utils/wallet/rgb-lib-node.ts` | Opens, backs up, restores and deletes the RGB Lib wallet |
| `utils/wallet/backup.ts` | Messages for failed backups and restores |
| `components/wallet-backup.tsx` | Backup tab |
| `utils/wallet/burn.ts` | Local burn input validation, exact amounts and payout details |
| `components/wallet-burn.tsx` | Local burn form and saved transaction details |

WebRGB argument and result types come from `@utexo/webrgb`. The SDK provider is
imported from `@utexo/rgb-sdk/webrgb`; the app does not implement another
WebRGB protocol mapping.

`package.json` installs `@utexo/rgb-sdk@1.0.0-beta.16`
(WebRGB 0.2), `@utexo/rgb-sdk-core@1.0.0-beta.14` and
`@utexo/rgb-sdk-rn@1.0.0-beta.47` (VSS, native bridge version 13) from npm. After an SDK update, run `npm run ios:pod-install` and rebuild the app with `npm run ios` or `npm run android`.

These follow engine contract 2 (rgb-lib 0.3.0-beta.9). The native module
changed from beta.46, so rebuild the app after installing them.

**IFA and BFA from rgb-lib 0.3.0-beta.8.** rgb-lib 0.3.0-beta.9 gives IFA and
BFA new schema ids, and there is no migration. NIA, CFA and UDA are not
affected.

- An invoice or an incoming transfer made by a wallet still on beta.8 for an
  IFA or BFA asset cannot be read (`UnknownRgbSchema`). Decoding such an
  invoice fails, and **Refresh** reports such a transfer as a failed batch,
  again on every refresh. The app explains both instead of showing the raw
  error: the other wallet must update. Such a receive can be cancelled only
  after its invoice expires, and not at all once it waits for confirmations, so
  update the wallets that exchange IFA or BFA together.
- A website that calls WebRGB `refresh()` gets `INTERNAL_ERROR` on every call
  while such a transfer is pending (the facade rejects on the first failed
  transfer).
- A burn that fails in rgb-lib without a result stays **Outcome needs review**
  in Activity and blocks further burns; the app has no way to close it. Whether
  a burn of a beta.8 BFA fails this way is not verified.
- IFA or BFA assets this wallet already holds from beta.8 still open and list
  with their balances, but rgb-lib 0.3.0-beta.9 does not support them. Before
  you install this version over a wallet that holds IFA or BFA, send those
  assets to a wallet that stays on beta.8, and finish or fail their pending
  transfers.
- Not verified yet: whether a wallet created on beta.8 can issue or receive
  new IFA or BFA assets after the upgrade. rgb-lib imports the asset schemas
  only into a wallet that knows fewer than five, and a beta.8 wallet already
  knows five.

An IFA or BFA asset may have no ticker (`null` in the SDK); the app shows its
name instead.

The wallet opens without an address reuse setting: the engine uses the one
saved in the wallet or backup, and a new wallet gets `false`. If a wallet is
ever opened with a different setting, the SDK refuses it with
`WALLET_SETTING_MISMATCH` and changes nothing; the app shows the setting, the
saved value and the value it was opened with.

RGB amounts and balances come from the SDK as exact `bigint` values (up to
u64::MAX), and the demo shows them unchanged. Invoice amounts are entered in
base units and passed to the SDK as `bigint`. WebRGB still sends a website
numbers and exact `amountBaseUnits` strings; the SDK provider converts them. In Activity and in WebRGB history, a partial
send or burn shows the amount sent or burned, and each transfer of an inflation
of several amounts shows its own amount. `@utexo/rgb-sdk-rn` up to
`1.0.0-beta.43` showed the change or the total instead. A test in
`__tests__/webrgb-integration.test.mjs` and the e2e scenarios L2–L5, L7 and L9
check the amounts.

## Configuration

Set `EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID` in `.env.local` and restart Metro.
The tab has a selector for **Utexo signet**, **Public signet**, **Local regtest**
and **Mainnet**, and remembers the selected network on this device. The default
is Utexo signet (`utexo`). Selecting a network before opening the wallet only
updates local preferences. [Endpoints](#endpoints) lists the settings.

Switching an open wallet disconnects RGB WalletConnect sessions, shuts down the
old wallet, and opens the selected network. Switching is unavailable while
an operation or approval is active. Keys, native directories and burn journals
remain separate, using their existing storage keys/paths. Switching back reuses
the saved wallet and restarts its SDK instance. A failed connection leaves the
selected network visible with an error and an Open wallet retry button.

The website must request the same network. For the bridge frontend set
`VITE_UTEXO_WALLET_NETWORK=utexo` for Utexo signet, or `regtest` for the local
stack; restart Vite after changing its environment and reconnect the website.

WebRGB and its WalletConnect adapter use the published npm packages
`@utexo/webrgb@0.2.0` and `@utexo/webrgb-walletconnect@0.2.0`.
Install with `npm install --install-strategy=nested`;
on macOS the SDK downloads the iOS bindings during installation, and Android
resolves its bindings through Gradle. Follow the native build instructions in
the main README after installing.

## Wallet and storage

The tab creates `new UTEXOWallet({ engine: new RgbLibRn(params, keys) })`: the
facade is from `@utexo/rgb-sdk` and the engine from `@utexo/rgb-sdk-rn`.
It provides balances, asset and pending-transfer history, receive invoices,
receive UTXO preparation, refresh and WalletConnect. Each network has its own keys
and a `wallet-connect-v1/RGB_L1/<network>/default` folder (the wallet is in `taproot`,
or in `restored-<time>` after a password restore). These names, the network
preference, the WalletConnect storage prefix and the burn journal keys must not
change, or the app will not find existing wallets and their data. An approval
badge indicates a pending request while another tab is open; the confirmation
dialog appears on the RGB Lib tab.

Earlier versions also had a Lightning wallet (RLN). Its keys and files stay on
devices that used it, but this app does not read or delete them.

The UI is `components/wallet-screen.tsx`. `utils/wallet/profiles.ts` has the
storage names, the wallet operations and the burn payout routes.
`utils/wallet/rgb-lib-node.ts` persists the mnemonic before native initialization
and reads it through `CallbackRgbLibRnKeyProvider`. RGB Lib account identifiers
use the `RGB-L1-` prefix (CAIP account characters do not allow underscores).
Failed native cleanup retains the handle and must succeed before another open.

### Backup

The **Backup** tab needs `@utexo/rgb-sdk-rn@1.0.0-beta.44` or
newer (native bridge version 10). There are two independent backups:

- **Cloud (VSS)** has no password: its keys come from the recovery phrase.
  Nothing is uploaded automatically. An upload replaces only the version this
  wallet uploaded or restored; otherwise it fails with `VSS_VERSION_CONFLICT`,
  and the demo explains it and never retries. **Restore from cloud** closes the
  wallet, calls `restoreFromVss({ overwrite: true })` after `init()` and before
  connecting, then opens the wallet. **Check cloud backup** downloads the whole
  backup. "No changes since the last backup" counts password backups too, so it
  does not mean the cloud is up to date.
- **Password** uses `wallet.exportBackupToFile`, and `restoreBackupFromFile`
  from `@utexo/rgb-sdk-rn` for the newest file. The restore runs before a wallet
  exists, so it is not a facade method. Files are in `default/backups`. A restore goes into a new
  `restored-<time>` directory and is opened there offline with the saved keys.
  Only then does the demo switch to that directory and delete the old one, so a
  wrong password or a failed restore keeps the current wallet. A wallet restored
  from a file cannot replace an existing cloud backup until it restores from
  the cloud.

Each restore asks for confirmation, disconnects websites and drops changes made
after that backup. **Delete wallet** also deletes the password backups and keys,
but not the cloud backup. The demo cannot show or import a recovery phrase or
move a backup file off the device, so it cannot restore a wallet on another
phone. The e2e scenarios L4 and L7–L9 cover restores into new installs with the
same mnemonic (`e2e/README.md`).

The server comes from `EXPO_PUBLIC_RGB_LIB_<UTEXO|SIGNET|MAINNET|REGTEST>_VSS_URL`,
or the SDK default for the network: UTEXO's dev server
(`https://dev.vss-server.mint.utexo.com/vss`), on mainnet too, until there is a
production one. Do not keep the only backup there. Regtest has no default, so
cloud backup is off there without this setting. The wallet parameters show the server in use.

### Endpoints

Configure a deployment compatible with the pinned rgb-lib release. Utexo signet
and regtest need explicit endpoints; public signet and mainnet have defaults:

```dotenv
EXPO_PUBLIC_RGB_LIB_UTEXO_INDEXER_URL=https://dev.esplora-01.mint.utexo.com
EXPO_PUBLIC_RGB_LIB_UTEXO_PROXY_ENDPOINT=rpcs://dev.rgb-proxy.utexo.com/json-rpc
# BFA mint validation needs the source EVM chain's RPC:
EXPO_PUBLIC_RGB_LIB_UTEXO_EVM_RPC_URLS={"42161":"https://arb1.arbitrum.io/rpc"}
# Optional mint lock window (EVM blocks) per chain; the SDK default is
# DEFAULT_EVM_MINT_LOCK_BLOCKS, {"min":1200,"max":28800}:
# EXPO_PUBLIC_RGB_LIB_UTEXO_EVM_MINT_LOCK_BLOCKS={"42161":{"min":1200,"max":28800}}

# Alternatively, configure the Local regtest selection:
EXPO_PUBLIC_RGB_LIB_REGTEST_INDEXER_URL=tcp://your-regtest-host:50001
EXPO_PUBLIC_RGB_LIB_REGTEST_PROXY_ENDPOINT=rpc://your-compatible-proxy:3000/json-rpc
# Cloud backup on regtest:
# EXPO_PUBLIC_RGB_LIB_REGTEST_VSS_URL=http://your-regtest-host:8181/vss
# EXPO_PUBLIC_RGB_LIB_REGTEST_EVM_RPC_URLS={"31337":"http://your-regtest-evm:8545"}

# Mainnet: rgb-lib opens IFA and BFA only with this flag; without it the wallet
# has NIA, UDA and CFA, and burn and getReceivedMint are refused:
# EXPO_PUBLIC_RGB_LIB_MAINNET_ALLOW_RECKLESS_SCHEMAS=true
```

For this local setup, **Utexo signet** uses the indexer and dev proxy above,
configured separately in `.env.local`. On 2026-10-21 the indexer responded
successfully, and the dev proxy's `server.info` reported `protocol_version: "1.0"`
and server version `0.3.0`. This matches the protocol required by the pinned
rgb-lib revision. This check confirms the protocol version; a funded transfer
has not been verified. Regtest and EVM URLs above are placeholders.

For a BFA mint from Arbitrum, RGB Lib needs the explicit `42161` entry above.
Without it, the native log reports `Cannot resolve mint events: no EVM RPC URL
configured for chain ID 42161, will retry`; the transfer remains pending and
the asset is not added. After changing this configuration, reload the app and
reopen RGB Lib before refreshing the existing transfer. Refresh reports pending
transfers and surfaces per-batch failures returned by the SDK.
Fund the wallet through its configured Bitcoin network. Missing configuration appears on the tab with the
specific environment variable names. Restart Metro after setting them. The website must support `RGB_L1` on the same network; the deep
link is `myapp://rgb-lib?uri=…`. WebRGB advertises the SDK's on-chain methods.
RGB Lib supports local burns and WebRGB `burnAsset` / `getConsignment` when
native burn and proof export are available. A website sends one
`burnDestination: { version: 1, chainId, address, dstEid }` with a native address;
a missing or other `version` is refused before the prompt. The SDK
accepts only an exact chain and endpoint pair from the payout routes in
`utils/wallet/profiles.ts` (Arbitrum, Ethereum, Polygon, Plasma and Tron on utexo;
local EVM 31337 on regtest), checks the address before the prompt, and commits the
destination hash as the native `burn_reason`. The routes are not advertised in
`getInfo()`, and a request with the old `burnRecipient` is refused: there is no
address-only fallback. The local burn form takes the chain and address and uses that
chain's configured endpoint. The burn journal keeps the destination for recovery and
checks every record against the WebRGB commitment: a record in an earlier format is
not read, and burns stop until it is removed. An existing
local burn can be shared through the bridge's Existing burn → From wallet flow;
proof sharing requires approval. Message signing remains unavailable for RGB Lib.
The optional WebRGB methods
`createUtxos`, `getBtcBalance`, `refresh`, `getAssetMetadata`, `cancelReceive` and
`signPsbt` run through the same queue; `createUtxos`, `cancelReceive` and `signPsbt`
ask for confirmation (`utils/wallet/approval.ts`), and `getInfo()` lists only what
the engine serves. `transferReceived` and `transferSettled` reach the website as
WalletConnect events. After updating, fully reload the demo and reconnect the
WalletConnect session so it negotiates the new methods and events.

WebRGB `getReceivedMint({ invoice })` is served when the installed SDK and engine
have it. A bridge site polls it with an invoice from `witnessReceive` or
`blindReceive` to check a prepared BFA mint before the EVM lock is paid. The wallet
shows no prompt: the SDK accepts only an invoice this wallet created, refreshes
incoming transfers, and returns the checked mint terms, `null` while pending, or
an error for a failed receive or an expired invoice. The invoice may omit the
asset, so a wallet can receive the first mint of an asset: RGB Lib reads `assetId`
from the checked consignment, and the site must compare it with the selected asset
before paying. The call runs through the
same operation queue as the other WalletConnect methods. Both receive methods use
the demo's minimum invoice window (`MIN_INVOICE_DURATION_SECONDS`). Sessions
approved before this method existed keep working but get `rgb_getReceivedMint`
only after reconnecting.

Install the dependencies and rebuild (Expo Go cannot load native bindings):

```sh
# From this demo:
npm install --install-strategy=nested
npm run ios:pod-install
npm run ios
# Or npm run android
```

Android resolves rgb-lib (`com.utexo:rgb-lib-bfa-android`) from Maven Central.
On iOS, the SDK builds `ios/RgbLibBindings` from the pinned rgb-lib-swift
release during its `postinstall`; in the linked SDK checkout run
`npm run bindings:rgb-lib` once. `app.json` (`expo-build-properties`) sets
iOS 16.0, which RGB_L1 needs. Run `npx expo prebuild` after changing these
options; `ios/` and `android/` are generated.
Rebuild the SDK after editing its TypeScript and rebuild the app after native
changes.

## Recovery and checks

Wallet keys, native data and burn records survive app restarts. Refresh retries
saving a known burn result without repeating the burn. If the app exits before
the native result is saved, the operation stays pending until its proof can be
verified; the current native build cannot do that reconciliation automatically.

```sh
npm run test:walletconnect
npx tsc --noEmit
```

These tests cover wallet lifecycle, request handling and persistence, including
the real adapter and SDK provider with a simulated wallet backend. Native calls
are disabled in Node tests; live relay and device testing are separate.


The final iOS app must embed both `RGBLib.framework` and `rgb_libFFI.framework`.
The SDK podspec must not use `exclude_files = "ios/RgbLibBindings/**/*"`:
CocoaPods applies that exclusion to vendored frameworks too and silently builds
the unavailable-backend fallback. The local fix limits source/header globs to
files directly under `ios/` instead.

The SDK's native iOS smoke test checks an isolated simulator. It does not
validate a live deployment or a funded RGB transfer.
