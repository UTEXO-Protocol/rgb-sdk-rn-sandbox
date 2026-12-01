# E2E suite

These scenarios run the real SDK on a device or simulator against a local
regtest stack. The unit tests use a simulated wallet; this suite checks the
values that the native wallet returns.

Each wallet is `new UTEXOWallet({ engine: new RgbLibRn(...) })`, as in the app.

## Running

```bash
# 1. Start the regtest stack. This writes e2e-fixtures.json, the suite's input.
RGBLN_REPO=/path/to/rgb-lightning-node ./scripts/start-regtest.sh

# 2. Build the app once (again after native changes) and leave Metro running.
npm run ios        # or: npm run android

# 3. Run the suite.
npm run test:e2e -- --platform ios                   # all scenarios, iOS simulator
npm run test:e2e -- --platform ios --only L1,L2      # some of them
npm run test:e2e                                     # Android emulator
```

If several simulators or emulators are running, add `--device <UDID or serial>`.
Exit code: `0` pass, `1` a scenario failed, `2` setup or timeout problem.

## Scenarios

The suite opens two new wallets: `sender` and `receiver`.

| Id | What it proves |
|----|----------------|
| L1 | identity and network, `getBfaCapabilities`, funding, `createUtxos`, `listUnspents`, `sendBtc` moves exactly the amount to the other wallet |
| L2 | NIA issue, `blindReceive` + `decodeRGBInvoice` + `onchainSend`, then a `witnessReceive` send; both settle with exact balances, kinds and `Settled` status. Before and after the witness send, `getReceivedMint` on the real engine answers "no mint" (`undefined` natively, `null` through WebRGB, with no prompt); WebRGB refuses a foreign invoice and serves an invoice without an asset |
| L3 | the BFA send path: payout → burn destination (route `eip155:31337`) → 32-byte hash → `BurnOperations` journal → `burn` → `getConsignment` / `getConsignmentPath`; NIA burn and invalid params are refused |
| L4 | `exportBackupToFile`, wipe the wallet directory, wrong password refused, `restoreBackupFromFile` into an empty directory, same assets and balances, and the restored wallet can send |
| L5 | prepare, approve, submit on `beginEnd` and `psbt`: a declined burn is failed, an approved burn reports the exact fee, a repeated end step returns the same result |
| L6 | WebRGB 0.2 on the real engine: `getInfo` lists the 0.2 methods and `on`/`off`; `createUtxos` rounds a fractional fee rate up; `cancelReceive` (declined, cancelled, nothing left to cancel); `signPsbt` signs a bitcoin-only PSBT that `sendBtcEnd` broadcasts and refuses a PSBT that spends an RGB allocation with `UNSAFE_PSBT` before any prompt; `transferReceived` and `transferSettled` for an incoming send. Then a mainnet wallet opens offline without `allowRecklessSchemas` (IFA refused with `UNSUPPORTED_CAPABILITY`, no burn) and with it (burn available) |

L2–L4 build on L1 (funding, UTXOs) and L2's asset; run them in order. L5 and L6 use
wallets of their own, but they also use the suite's `receiver`, and L6 needs
L1 to fund it.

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
- **VSS:** optional (`VSS=1`), on `:8181`, because Metro uses `:8081`. No scenario
  uses it.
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
