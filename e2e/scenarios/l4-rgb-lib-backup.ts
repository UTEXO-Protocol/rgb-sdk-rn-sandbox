/**
 * Scenario L4 — RGB_L1 backup survives device loss.
 *
 * The sender, holding BTC and the L2/L3 assets, writes an encrypted backup.
 * The wallet is then closed and its directory deleted (the "lost device").
 * `restoreBackupFromFile` rebuilds it into a new, empty directory, and the
 * restored wallet must show the same assets and balances and work as before:
 * see `after-restore.ts`. A wrong password must be refused.
 *
 * Replaces `ctx.sender` with the restored wallet; teardown disposes it.
 */
import * as FileSystem from 'expo-file-system/legacy';
import { restoreBackupFromFile } from '@utexo/rgb-sdk-rn';

import { checkWalletAfterRestore, prepareRestoreCheck } from '../after-restore';
import { assert, assertEq } from '../harness';
import {
  bootRgbLibWallet,
  expectRejects,
  freshDir,
  walletSnapshot,
  type RgbLibBoot,
  type RgbLibScenarioContext,
} from '../rgb-lib-harness';

const PASSWORD = 'e2e-backup-password';

export async function scenarioL4(ctx: RgbLibScenarioContext): Promise<void> {
  const { step } = ctx;
  const original = ctx.sender;
  const niaAssetId = ctx.state.niaAssetId as string | undefined;
  assert(niaAssetId, 'L4 needs the asset of L2 (run L1 and L2 first)');
  const check = await prepareRestoreCheck(step, original.wallet, niaAssetId);

  const before = await step('snapshot before backup', async () => {
    await original.wallet.refreshWallet();
    return walletSnapshot(original.wallet);
  }, (s) => s);

  const backupDir = await freshDir('backup');
  const backupFilePath = `${backupDir}/wallet.rgb-backup`;
  await step('exportBackupToFile', () =>
    original.wallet.exportBackupToFile({ filePath: backupFilePath, password: PASSWORD }),
  (r) => r);
  const info = await FileSystem.getInfoAsync(`file://${backupFilePath}`);
  assert(info.exists && (info.size ?? 0) > 0, 'the backup file must exist and be non-empty');

  await step('lose the device', async () => {
    await original.wallet.dispose();
    assert(original.wallet.isDisposed(), 'the original wallet must be disposed');
    await FileSystem.deleteAsync(`file://${original.storageDirPath}`, { idempotent: true });
    return { deleted: original.storageDirPath };
  }, (r) => r);

  await step('restore with a wrong password is refused', async () => {
    const dataDir = await freshDir('restore_bad');
    return expectRejects('restore with a wrong password', () =>
      restoreBackupFromFile({ filePath: backupFilePath, password: 'not-the-password', dataDir })
    );
  }, (message) => ({ message }));

  const dataDir = await freshDir('restored');
  await step('restoreBackupFromFile', () => restoreBackupFromFile({ filePath: backupFilePath, password: PASSWORD, dataDir }), (r) => r);

  const restored = await step('open restored wallet', () =>
    bootRgbLibWallet(ctx.unlockParams, { label: 'restored', mnemonic: original.mnemonic, storageDirPath: dataDir }),
  (r) => ({ storageDirPath: r.storageDirPath }));
  ctx.sender = restored;

  await step('restored state matches', async () => {
    await restored.wallet.refreshWallet();
    const after = await walletSnapshot(restored.wallet);
    assertEq(JSON.stringify(after.ids), JSON.stringify(before.ids), 'asset ids');
    for (const id of before.ids) assertEq(after.balances[id], before.balances[id], `settled balance of ${id}`);
    assertEq(after.btc, before.btc, 'BTC balance (vanilla + colored, settled)');
    return after;
  }, (s) => s);

  const opened: RgbLibBoot[] = [];
  try {
    ctx.sender = await checkWalletAfterRestore(ctx, restored, check, { onOpen: (booted) => opened.push(booted) });
  } finally {
    for (const { wallet } of opened) if (wallet !== ctx.sender.wallet) await wallet.dispose().catch(() => undefined);
  }
}
