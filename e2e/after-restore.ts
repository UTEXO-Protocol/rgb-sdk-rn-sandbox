/**
 * Checks that a wallet works after a restore, not only that it shows the same
 * balances. L4 (backup file), L7 (VSS) and L9 (both) share them:
 *
 *   before = await prepareRestoreCheck(...)   // before the backup
 *   ...backup, lose the device, restore...
 *   wallet = await checkWalletAfterRestore(...)
 */
import { HEX_32 } from '@utexo/rgb-sdk-core/conformance';

import { assert, assertEq, waitFor } from './harness';
import {
  FEE_RATE,
  bootRgbLibWallet,
  expectInflation,
  expectTransfer,
  fundWallet,
  mine,
  settle,
  settledBalance,
  walletSnapshot,
  type RgbLibBoot,
  type RgbLibRn,
  type RgbLibScenarioContext,
} from './rgb-lib-harness';

const IFA_ISSUED = 1_000n;
const IFA_BURNED = 120n;
const INFLATIONS = [70n, 30n];
const SENT = 100n;
/** The peer pays these back. Each amount is different, so a mix-up shows. */
const OLD_BLIND = 7n;
const OLD_WITNESS = 5n;
const NEW_BLIND = 3n;
const NEW_WITNESS = 2n;
const WITNESS_SATS = 1_000;
const SENT_SATS = 5_000;

type Receive = Awaited<ReturnType<RgbLibRn['blindReceive']>>;

export interface RestoreCheck {
  niaAssetId: string;
  ifaAssetId: string;
  blind: Receive;
  witness: Receive;
}

/** Create exactly `num` more colorable UTXOs, however many the wallet has. */
async function addUtxos(wallet: RgbLibRn, num: number): Promise<number> {
  const colorable = async () => (await wallet.listUnspents()).filter((u) => u.utxo.colorable).length;
  const had = await colorable();
  const created = await wallet.createUtxos({ num, upTo: false, feeRate: FEE_RATE });
  assertEq(created, num, 'created UTXOs');
  await mine(1);
  await waitFor('new colorable UTXOs', async () => (await colorable()) === had + num);
  return created;
}

/** JSON with sorted keys (the native bridge returns object keys in any order); bigint amounts as decimal strings. */
function sortedJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    typeof v === 'bigint'
      ? v.toString()
      : v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)))
        : v);
}

/** Before the backup: issue an IFA asset and create two invoices that nobody has paid yet. */
export async function prepareRestoreCheck(
  step: RgbLibScenarioContext['step'],
  wallet: RgbLibRn,
  niaAssetId: string
): Promise<RestoreCheck> {
  return step('before the backup: an IFA asset and two unpaid invoices', async () => {
    await addUtxos(wallet, 6);
    const ifa = await wallet.issueAssetIfa({
      ticker: 'RSTIFA',
      name: 'Restore check',
      precision: 0,
      amounts: [IFA_ISSUED],
      inflationAmounts: [INFLATIONS.reduce((sum, amount) => sum + amount, 0n)],
      rejectListUrl: null,
    });
    const blind = await wallet.blindReceive({ assetId: niaAssetId, amount: OLD_BLIND });
    const witness = await wallet.witnessReceive({ assetId: niaAssetId, amount: OLD_WITNESS });
    return { niaAssetId, ifaAssetId: ifa.assetId, blind, witness };
  }, (r) => ({ ifaAssetId: r.ifaAssetId, blind: r.blind.recipientId, witness: r.witness.recipientId }));
}

/**
 * Run the wallet operations on the restored `booted` wallet against a new peer, then
 * reopen it and compare its state. Returns the reopened wallet. The caller
 * closes every wallet passed to `onOpen`.
 */
export async function checkWalletAfterRestore(
  ctx: RgbLibScenarioContext,
  booted: RgbLibBoot,
  before: RestoreCheck,
  opts: { vssUrl?: string; onOpen: (booted: RgbLibBoot) => void }
): Promise<RgbLibBoot> {
  const { step } = ctx;
  const { wallet } = booted;
  const { niaAssetId, ifaAssetId } = before;
  const start = await settledBalance(wallet, niaAssetId);

  // Not ctx.receiver: earlier scenarios leave unpaid blind invoices in it, and
  // rgb-lib does not spend a UTXO that still waits for one, so change that lands
  // there cannot be paid back.
  const peer = await step('after the restore: boot and fund a peer', async () => {
    const opened = await bootRgbLibWallet(ctx.unlockParams, { label: 'restore_peer' });
    opts.onOpen(opened);
    await fundWallet(opened.wallet, 0.01);
    await addUtxos(opened.wallet, 8);
    return opened.wallet;
  });

  await step('after the restore: send', async () => {
    const { invoice, recipientId } = await peer.blindReceive({ amount: SENT });
    const { txid } = await wallet.onchainSend({ invoice, assetId: niaAssetId });
    assert(HEX_32.test(txid), 'send txid must be 64 hex chars');
    await settle('send after the restore', [peer, wallet], async () =>
      (await settledBalance(peer, niaAssetId)) === SENT &&
      (await settledBalance(wallet, niaAssetId)) === start - SENT);
    await expectTransfer(wallet, niaAssetId, { txid }, 'Send', SENT);
    await expectTransfer(peer, niaAssetId, { recipientId }, 'ReceiveBlind', SENT);
    return { txid };
  }, (r) => r);

  let received = 0n;
  const payBack = async (to: Receive, kind: 'ReceiveBlind' | 'ReceiveWitness', amount: bigint) => {
    const { txid } = await peer.onchainSend({
      invoice: to.invoice,
      assetId: niaAssetId,
      ...(kind === 'ReceiveWitness' ? { witnessData: { amountSat: WITNESS_SATS } } : {}),
    });
    received += amount;
    await settle(`${kind} of ${amount}`, [wallet, peer], async () =>
      (await settledBalance(wallet, niaAssetId)) === start - SENT + received &&
      (await settledBalance(peer, niaAssetId)) === SENT - received);
    await expectTransfer(wallet, niaAssetId, { recipientId: to.recipientId }, kind, amount);
    await expectTransfer(peer, niaAssetId, { txid }, 'Send', amount);
    return { txid, recipientId: to.recipientId };
  };

  await step('after the restore: a blind invoice from before the backup is paid', () =>
    payBack(before.blind, 'ReceiveBlind', OLD_BLIND), (r) => r);
  // Created before the old one is paid: a restored wallet must not give out its address again.
  const witness = await step('after the restore: a new witness invoice has its own address', async () => {
    const created = await wallet.witnessReceive({ assetId: niaAssetId, amount: NEW_WITNESS });
    assert(created.recipientId !== before.witness.recipientId, 'a new witness invoice must not reuse a recipient');
    return created;
  }, (r) => ({ recipientId: r.recipientId }));
  await step('after the restore: a witness invoice from before the backup is paid', () =>
    payBack(before.witness, 'ReceiveWitness', OLD_WITNESS), (r) => r);
  await step('after the restore: new witness and blind invoices are paid', async () => [
    await payBack(witness, 'ReceiveWitness', NEW_WITNESS),
    await payBack(await wallet.blindReceive({ assetId: niaAssetId, amount: NEW_BLIND }), 'ReceiveBlind', NEW_BLIND),
  ], (r) => r);

  await step('after the restore: burn', async () => {
    const { txid } = await wallet.burn({
      assetId: ifaAssetId,
      amount: String(IFA_BURNED),
      burnRecipient: 'cd'.repeat(32),
      feeRate: FEE_RATE,
      minConfirmations: 1,
    });
    await settle('burn after the restore', [wallet], async () =>
      (await settledBalance(wallet, ifaAssetId)) === IFA_ISSUED - IFA_BURNED);
    await expectTransfer(wallet, ifaAssetId, { txid }, 'Burn', IFA_BURNED);
    const consignment = await wallet.getConsignment(ifaAssetId, txid);
    assert(consignment.length > 0, 'burn consignment must be non-empty');
    return { txid };
  }, (r) => r);

  await step('after the restore: an inflation with two amounts', async () => {
    const { txid } = await wallet.inflate({ assetId: ifaAssetId, inflationAmounts: INFLATIONS, feeRate: FEE_RATE });
    const inflated = INFLATIONS.reduce((sum, amount) => sum + amount, 0n);
    await settle('inflation after the restore', [wallet], async () =>
      (await settledBalance(wallet, ifaAssetId)) === IFA_ISSUED - IFA_BURNED + inflated);
    await expectInflation(wallet, ifaAssetId, txid, INFLATIONS);
    return { txid };
  }, (r) => r);

  await step('after the restore: new UTXOs, an issue and sendBtc', async () => {
    const created = await addUtxos(wallet, 2);
    const { assetId } = await wallet.issueAssetNia({ ticker: 'RSTNEW', name: 'Issued after', amounts: [42], precision: 0 });
    assertEq(await settledBalance(wallet, assetId), 42n, 'balance of the new asset');
    const target = (await peer.getBtcBalance()).vanilla.settled + SENT_SATS;
    const txid = await wallet.sendBtc({ address: await peer.getAddress(), amount: SENT_SATS, feeRate: FEE_RATE });
    await mine(1);
    await waitFor('the peer to get the BTC', async () =>
      (await peer.getBtcBalance()).vanilla.settled === target);
    return { created, assetId, txid };
  }, (r) => r);

  return step('after the restore: the state is the same after reopening', async () => {
    const state = async (from: RgbLibRn) => {
      await from.refreshWallet();
      return sortedJson([
        await walletSnapshot(from),
        await from.listTransfers(niaAssetId),
        await from.listTransfers(ifaAssetId),
      ]);
    };
    const expected = await state(wallet);
    await wallet.dispose();
    const reopened = await bootRgbLibWallet(ctx.unlockParams, {
      label: 'after_restore',
      mnemonic: booted.mnemonic,
      storageDirPath: booted.storageDirPath,
      vssUrl: opts.vssUrl,
    });
    opts.onOpen(reopened);
    assertEq(await state(reopened.wallet), expected, 'balances and transfers');
    return reopened;
  }, (r) => ({ storageDirPath: r.storageDirPath }));
}
