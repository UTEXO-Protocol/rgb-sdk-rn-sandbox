# E2E suite

These scenarios run the real SDK on a device or simulator against a local
regtest stack. The unit tests use a simulated wallet; this suite checks the
values that the native wallet returns.

Each wallet is `new UTEXOWallet({ engine: new RgbLibRn(...) })`, as in the app.

## Running

```bash
# 1. Start the regtest stack. This writes e2e-fixtures.json, the suite's input.
VSS=1 RGBLN_REPO=/path/to/rgb-lightning-node ./scripts/start-regtest.sh

# 2. Build the app once (again after native changes) and leave Metro running.
npm run ios        # or: npm run android

# 3. Run the suite.
npm run test:e2e -- --platform ios                   # all scenarios, iOS simulator
npm run test:e2e -- --platform ios --only L1,L2      # some of them
npm run test:e2e                                     # Android emulator
npm run test:e2e -- --platform ios --only M1         # mainnet init (internet, no regtest stack)
```

If several simulators or emulators are running, add `--device <UDID or serial>`.
Exit code: `0` pass, `1` a scenario failed, `2` setup or timeout problem.

## Scenarios

The suite opens two new wallets: `sender` and `receiver`.

| Id | What it proves |
|----|----------------|
| L1 | identity and network, `getBfaCapabilities`, funding, `createUtxos`, `listUnspents`, `sendBtc` moves exactly the amount to the other wallet |
| L2 | NIA issue, `blindReceive` + `decodeRGBInvoice` + `onchainSend`, then a `witnessReceive` send; both settle with exact balances, kinds and `Settled` status, and both histories show the sent amount, not the change. Before and after the witness send, `getReceivedMint` on the real engine answers "no mint" (`undefined` natively, `null` through WebRGB, with no prompt); WebRGB refuses a foreign invoice and serves an invoice without an asset |
| L3 | the BFA send path: payout → burn destination (route `eip155:31337`) → 32-byte hash → `BurnOperations` journal → `burn` → `getConsignment` / `getConsignmentPath`; NIA burn and invalid params are refused; the history shows the burned amount, not the change |
| L4 | `exportBackupToFile`, wipe the wallet directory, wrong password refused, `restoreBackupFromFile` into an empty directory, same assets and balances, then the checks after a restore (below) |
| L5 | prepare, approve, submit on `beginEnd` and `psbt`: a declined burn is failed and its end broadcasts nothing (bitcoind has no such transaction), an approved burn reports the exact fee, a repeated end step returns the same result (a repeated `onchainSendEnd` too: rgb-lib 0.3.0-beta.9 refuses it with `CannotEndTransfer` and the SDK finds the send already submitted); an IFA issued without a ticker lists it as `null`, a lower-case ticker is accepted, a 17-character one is `INVALID_PARAMS`; the history shows the amount of the burn, the send and each of the two amounts of one inflation |
| L6 | WebRGB 0.2 on the real engine: `getInfo` lists the 0.2 methods and `on`/`off`; `createUtxos` rounds a fractional fee rate up; `cancelReceive` (declined, cancelled, nothing left to cancel); `signPsbt` signs a bitcoin-only PSBT that `sendBtcEnd` broadcasts and refuses a PSBT that spends an RGB allocation with `UNSAFE_PSBT` before any prompt; `transferReceived` and `transferSettled` for an incoming send. Then a mainnet wallet opens offline without `allowRecklessSchemas` (IFA refused with `UNSUPPORTED_CAPABILITY`, no burn) and with it (burn available) |
| L7 | VSS cloud backup on `VSS_URL`: VSS is off on regtest without `vssUrl` (`INVALID_CONFIG`); `getVssBackupInfo` before and after `backupToVss`, a second upload bumps the version; wipe the wallet, another mnemonic gets `VSS_BACKUP_NOT_FOUND`, a new install that has not restored cannot replace the backup (`VSS_VERSION_CONFLICT`), `restoreFromVss()` after `init()` on a new install brings back the same assets and balances, a restore once connected is `WALLET_INVALID_STATE`, local data is kept without `overwrite: true` and replaced with it, and the restored wallet can upload; then the checks after a restore (below) |
| L8 | VSS conflicts and failures, two installs of one mnemonic. An install that is behind gets `VSS_VERSION_CONFLICT` every time, also after reopening, and changes nothing on the server or on the device; `restoreFromVss({ overwrite: true })` drops its own changes and allows uploads again. Of two uploads at once exactly one is stored. An unreachable server is `VSS_NETWORK` and the backup stays due. An upload whose response was lost is recognized after reopening, unless another install uploaded since (conflict). A damaged download is `INVALID_BACKUP` and leaves the wallet unchanged. segwit-v0 and taproot wallets have separate backups |
| L9 | password backup together with VSS: `exportBackupToFile` and `exportBackup` with VSS on do not change the cloud version; a wrong password and a restore over an existing wallet are refused; a wallet restored from a file, even one made at the server's current version, gets `VSS_VERSION_CONFLICT` and cannot replace the cloud backup; `restoreFromVss({ overwrite: true })` brings back the newer state and allows uploads; a password backup made after that restores the same assets and balances, then the checks after a restore (below) |

L8 uses the real server. `vss-faults.ts` breaks only one HTTP response (drops
the response to a stored upload, or flips a byte in a download), and each test
checks that this happened exactly once.

**Checks after a restore** (`after-restore.ts`, in L4, L7 and L9). Before the
backup, the wallet issues an IFA asset and creates a blind and a witness invoice.
After the restore it works with a new, funded wallet (the peer):

- it sends NIA to the peer;
- the peer pays both old invoices, then a new witness and a new blind one. The
  new witness invoice must not reuse the recipient of the old one;
- it burns a part of the IFA and reads the consignment, then inflates it with two
  amounts at once;
- it creates UTXOs, issues a new asset and sends BTC.

Each transfer must settle with the right balances and its own amount in the
history (on both sides of a payment). At the end the wallet is closed and opened
again, and must have the same balances and transfers.

The peer is not the suite's `receiver`: L6 leaves an unpaid blind invoice there,
and rgb-lib does not spend a UTXO that waits for a blind receive. Change that
lands on such a UTXO cannot be spent until the invoice is paid, fails or expires.

L2–L4 build on L1 (funding, UTXOs) and L2's asset; run them in order. L5–L9 use
wallets of their own, but L5 and L6 also use the suite's `receiver`, and L6 needs
L1 to fund it.

L7–L9 need `VSS_URL` in the fixtures (start the stack with `VSS=1`) and
`@utexo/rgb-sdk-rn@1.0.0-beta.44` or newer (native bridge version 10). To run them alone:

```bash
npm run test:e2e -- --platform ios --only L7,L8,L9
```

## Mainnet (M1)

M1 checks that a mainnet wallet initializes with the demo's own settings
(`buildRgbLibConfig('mainnet')`, `rgbLibEngineParams`): the configuration is
valid, `init()` opens a `mainnet` wallet, the schemas follow
`allowRecklessSchemas`, `getAddress` gives a `bc1p` address, and the first online
read connects (goOnline) to the mainnet indexer and RGB proxy and finds a new
wallet empty. It spends nothing.

It runs only when `--only` names it, never in the default run: it needs internet
and contacts the mainnet servers the demo is configured with (the SDK defaults
unless `.env.local` overrides them). It needs no regtest stack, and no fixtures
when it runs alone. The wallet is a throwaway one (a fresh mnemonic in memory, a
fresh directory deleted at the end); the wallet the app saves for mainnet is
never read or changed.

L3 burns an IFA asset, not a BFA one. A BFA asset is minted by the bridge from
an EVM deposit, which the local stack does not run. rgb-lib burns IFA and BFA
through the same code (`SCHEMAS_SUPPORTING_BURN`), so everything after the
asset type is the same path. A BFA mint (receive from EVM) is not covered:
L2 calls `getReceivedMint` only for an NIA receive, which has no mint.

## The regtest stack

`scripts/start-regtest.sh` uses the docker compose files of an
rgb-lightning-node checkout for bitcoind, electrs and VSS. No Lightning node is
needed. It keeps containers that already run and deletes no data.

- **RGB proxy:** rgb-lib needs protocol 1.0 (`rgb-proxy-server` 0.4.0). The
  compose file has 0.3.0 (protocol 0.2), with which every `blindReceive` fails
  with `NoValidTransportEndpoint`. The script runs 0.4.0 on `:3003`.
- **Bridge:** funding and mining go through `local-node-bridge.js` on `:5050`.
  On macOS, AirPlay Receiver often uses `:5000`.
- **VSS:** it runs on `:8181`, because Metro uses `:8081`. The suite uses only
  the server from the fixtures, never the public one.
- **Indexer:** the fixtures have `127.0.0.1:50001`. The suite adds `tcp://`,
  because rgb-lib needs the scheme.

Do not run `./regtest.sh start` in the rgb-lightning-node repository on a stack
you want to keep: it deletes the chain and its data.

## How it works

The wallet needs a native module, so the suite runs inside the demo app, and the
host script starts it and reports the result:

| Piece | Role |
|---|---|
| `app/e2e.tsx` | screen that runs the suite, outside the tabs, opened by deep link |
| `e2e/run.ts` | opens the wallets, runs the scenarios in order, then closes the wallets |
| `e2e/rgb-lib-harness.ts` | wallets, funding, mining and transfer helpers |
| `e2e/after-restore.ts` | the checks after a restore |
| `e2e/harness.ts` | fixtures, assertions, `waitFor`, `makeStep` |
| `e2e/scenarios/*` | the scenarios |
| `e2e/marker.ts` | one JSON marker per step, sent to the host |
| `scripts/run-e2e-android.mjs` | receives the markers, opens the deep link, sets the exit code (Android and iOS) |

Markers are sent over HTTP (port 8099, `--port` to change it), not logcat:
under the New Architecture, `console.log` does not reach logcat.

Fixtures are sent in the deep link, not in `EXPO_PUBLIC_*`, which is built into
the bundle. On Android, the app replaces `127.0.0.1` with `10.0.2.2` (`hostUrl`).

A failed scenario does not stop the run, but later ones may need its results.
The run also fails if a wallet does not close at the end.
