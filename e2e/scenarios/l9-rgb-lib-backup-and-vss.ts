/**
 * Scenario L9 — password backups and the VSS backup on one wallet.
 *
 * Two password backups are made: `older` with `exportBackupToFile()`, before a
 * newer cloud backup, and `latest` with `exportBackup()` (bytes), when the
 * wallet knows the server's current version. Neither export changes the cloud
 * backup. After the device is lost, a wallet restored from either one must not
 * replace the cloud backup: rgb-lib archives hold the SDK's VSS state, and only
 * a VSS restore may set it. Restoring from VSS brings the newer state back, and
 * a password backup made after that still restores a wallet that works as
 * before: see `after-restore.ts`.
 */
import { Buffer } from 'buffer';
import * as FileSystem from 'expo-file-system/legacy';
import { restoreBackupFromFile } from '@utexo/rgb-sdk-rn';

import { checkWalletAfterRestore, prepareRestoreCheck } from '../after-restore';
import { assert, assertEq, hostUrl } from '../harness';
import {
  assetIds,
  bootRgbLibWallet,
  createColorableUtxos,
  expectCode,
  expectRejects,
  freshDir,
  fundWallet,
  walletSnapshot,
  type RgbLibBoot,
  type RgbLibScenarioContext,
} from '../rgb-lib-harness';

const PASSWORD = 'l9-backup-password';
const ISSUED = 500;

export async function scenarioL9(ctx: RgbLibScenarioContext): Promise<void> {
  const { step } = ctx;
  assert(ctx.fx.VSS_URL, 'L9 needs VSS_URL in e2e-fixtures.json (start the stack with VSS=1)');
  const vssUrl = hostUrl(ctx.fx.VSS_URL!);
  const opened: RgbLibBoot[] = [];
  const boot = async (opts: Parameters<typeof bootRgbLibWallet>[1]) => {
    const booted = await bootRgbLibWallet(ctx.unlockParams, { vssUrl, ...opts });
    opened.push(booted);
    return booted;
  };

  try {
    const original = await step('boot and fund a VSS wallet', async () => {
      const booted = await boot({ label: 'both' });
      await fundWallet(booted.wallet, 0.01);
      await createColorableUtxos(booted.wallet, 4);
      return booted;
    }, (r) => ({ storageDirPath: r.storageDirPath }));
    const { wallet, mnemonic } = original;
    const issue = async (ticker: string) =>
      (await wallet.issueAssetNia({ ticker, name: `L9 ${ticker}`, amounts: [ISSUED], precision: 0 })).assetId;
    const restoreFile = async (label: string, filePath: string) => {
      const dataDir = await freshDir(label);
      await restoreBackupFromFile({ filePath, password: PASSWORD, dataDir });
      return boot({ label, mnemonic, storageDirPath: dataDir, connect: false });
    };

    const backups = await freshDir('both_backups');
    const olderPath = `${backups}/older.rgb-backup`;
    const latestPath = `${backups}/latest.rgb-backup`;
    const first = await issue('FIRST');
    const v1 = await step('cloud backup, then an older password backup', async () => {
      const version = await wallet.backupToVss();
      await wallet.exportBackupToFile({ filePath: olderPath, password: PASSWORD });
      return version;
    }, (version) => ({ version }));

    const second = await issue('SECOND');
    const check = await prepareRestoreCheck(step, wallet, second);
    const all = JSON.stringify([first, second, check.ifaAssetId].sort());
    const v2 = await step('newer cloud backup, then a password backup as bytes', async () => {
      const version = await wallet.backupToVss();
      assertEq(version, v1 + 1, 'a password backup does not stop the next cloud backup');
      const bytes = await wallet.exportBackup({ password: PASSWORD });
      assert(bytes instanceof Uint8Array && bytes.length > 0, 'exportBackup must return bytes');
      await FileSystem.writeAsStringAsync(`file://${latestPath}`, Buffer.from(bytes).toString('base64'), {
        encoding: FileSystem.EncodingType.Base64,
      });
      const info = await wallet.getVssBackupInfo();
      assertEq(info.serverVersion, version, 'a password backup does not change the cloud backup');
      return version;
    }, (version) => ({ version }));

    const before = await step('snapshot, then lose the device', async () => {
      await wallet.refreshWallet();
      const state = await walletSnapshot(wallet);
      await wallet.dispose();
      await FileSystem.deleteAsync(`file://${original.storageDirPath}`, { idempotent: true });
      return state;
    }, (s) => s);
    assertEq(JSON.stringify(before.ids), all, 'assets before the loss');

    await step('a wrong password and a directory in use are refused', async () => {
      const dataDir = await freshDir('both_wrong');
      const wrong = await expectRejects('restore with a wrong password', () =>
        restoreBackupFromFile({ filePath: latestPath, password: `${PASSWORD}!`, dataDir }));
      // The failed restore left the directory usable.
      await restoreBackupFromFile({ filePath: latestPath, password: PASSWORD, dataDir });
      const inUse = await expectRejects('restore over a wallet', () =>
        restoreBackupFromFile({ filePath: olderPath, password: PASSWORD, dataDir }));
      return { wrong, inUse };
    }, (messages) => messages);

    const fromOlder = await step('an older password backup cannot replace the newer cloud backup', async () => {
      const restored = await restoreFile('both_older', olderPath);
      assertEq(JSON.stringify(await assetIds(restored.wallet)), JSON.stringify([first]), 'assets');
      for (let i = 0; i < 2; i++)
        await expectCode('VSS_VERSION_CONFLICT', 'upload of the older state', () => restored.wallet.backupToVss());
      assertEq((await restored.wallet.getVssBackupInfo()).serverVersion, v2, 'serverVersion');
      return restored;
    }, () => ({ serverVersion: v2 }));

    // This archive was made while the wallet knew version v2, which is still
    // on the server: the upload is refused only because the restore forgot it.
    await step('a password backup that knew the current version cannot replace it either', async () => {
      const restored = await restoreFile('both_latest', latestPath);
      assertEq(JSON.stringify(await assetIds(restored.wallet)), all, 'assets');
      await expectCode('VSS_VERSION_CONFLICT', 'upload after a password restore', () => restored.wallet.backupToVss());
      assertEq((await restored.wallet.getVssBackupInfo()).serverVersion, v2, 'serverVersion');
      await restored.wallet.dispose();
    });

    await step('restoreFromVss brings the newer state back and allows uploads', async () => {
      await expectCode('WALLET_INVALID_STATE', 'restore over local data', () => fromOlder.wallet.restoreFromVss());
      await fromOlder.wallet.restoreFromVss({ overwrite: true });
      assertEq(JSON.stringify(await assetIds(fromOlder.wallet)), all, 'assets');
      const version = await fromOlder.wallet.backupToVss();
      assertEq(version, v2 + 1, 'version');
      return version;
    }, (version) => ({ version }));

    const last = await step('a password backup made after a VSS restore works', async () => {
      const filePath = `${backups}/after-vss.rgb-backup`;
      await fromOlder.wallet.exportBackupToFile({ filePath, password: PASSWORD });
      await fromOlder.wallet.dispose();
      const restored = await restoreFile('both_after_vss', filePath);
      await restored.wallet.unlock(ctx.unlockParams);
      await restored.wallet.refreshWallet();
      const after = await walletSnapshot(restored.wallet);
      assertEq(JSON.stringify(after), JSON.stringify(before), 'assets and balances');
      return restored;
    }, (r) => ({ storageDirPath: r.storageDirPath }));

    await checkWalletAfterRestore(ctx, last, check, { vssUrl, onOpen: (booted) => opened.push(booted) });
  } finally {
    for (const { wallet } of opened) if (!wallet.isDisposed()) await wallet.dispose().catch(() => undefined);
  }
}
