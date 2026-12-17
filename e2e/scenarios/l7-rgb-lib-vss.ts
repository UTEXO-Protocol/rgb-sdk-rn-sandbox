/**
 * Scenario L7 — RGB_L1 VSS cloud backup survives device loss.
 *
 * A wallet of its own (VSS is off on regtest unless `vssUrl` is set) gets BTC,
 * colorable UTXOs and an NIA asset, then uploads to the fixtures' `VSS_URL`
 * with `backupToVss()`. The wallet is closed and its directory deleted; a new
 * install with the same mnemonic must not be able to replace the backup
 * (`VSS_VERSION_CONFLICT`); another one restores with `restoreFromVss()` after
 * `init()` and must show the same assets and balances, refuse a second restore once connected, refuse to overwrite local
 * data without `overwrite: true`, and work as before: see `after-restore.ts`.
 */
import * as FileSystem from 'expo-file-system/legacy';

import { checkWalletAfterRestore, prepareRestoreCheck } from '../after-restore';
import { assert, assertEq, hostUrl } from '../harness';
import {
  bootRgbLibWallet,
  createColorableUtxos,
  expectCode,
  freshDir,
  fundWallet,
  walletSnapshot,
  type RgbLibBoot,
  type RgbLibScenarioContext,
} from '../rgb-lib-harness';

const ISSUED = 1000n;

export async function scenarioL7(ctx: RgbLibScenarioContext): Promise<void> {
  const { step } = ctx;
  assert(ctx.fx.VSS_URL, 'L7 needs VSS_URL in e2e-fixtures.json (start the stack with VSS=1)');
  const vssUrl = hostUrl(ctx.fx.VSS_URL!);
  const open: RgbLibBoot[] = [];
  const boot = async (opts: Parameters<typeof bootRgbLibWallet>[1]) => {
    const booted = await bootRgbLibWallet(ctx.unlockParams, opts);
    open.push(booted);
    return booted;
  };

  try {
    await step('VSS is off on regtest without vssUrl', () =>
      expectCode('INVALID_CONFIG', 'backupToVss without vssUrl', () => ctx.receiver.wallet.backupToVss()),
    (code) => ({ code }));

    const original = await step('boot a VSS wallet', () => boot({ label: 'vss', vssUrl }), (r) => ({
      storageDirPath: r.storageDirPath,
      vssUrl,
    }));
    const wallet = original.wallet;

    await step('no backup on the server yet', async () => {
      const info = await wallet.getVssBackupInfo();
      assertEq(info.backupExists, false, 'backupExists');
      assertEq(info.serverVersion ?? null, null, 'serverVersion');
      assertEq(info.lastBackupError ?? null, null, 'lastBackupError');
      return info;
    }, (info) => info);

    await step('fund, colorable UTXOs and NIA issue', async () => {
      await fundWallet(wallet, 0.01);
      await createColorableUtxos(wallet, 3);
      const asset = await wallet.issueAssetNia({ ticker: 'L7VSS', name: 'L7 VSS Asset', amounts: [ISSUED], precision: 0 });
      ctx.state.vssAssetId = asset.assetId;
      return asset.assetId;
    }, (assetId) => ({ assetId }));
    const assetId = ctx.state.vssAssetId as string;
    const check = await prepareRestoreCheck(step, wallet, assetId);

    const first = await step('backupToVss', () => wallet.backupToVss(), (version) => ({ version }));
    assert(Number.isInteger(first) && first >= 1, `backupToVss must return the server version, got ${first}`);

    await step('getVssBackupInfo after the upload', async () => {
      const info = await wallet.getVssBackupInfo();
      assertEq(info.backupExists, true, 'backupExists');
      assertEq(info.serverVersion, first, 'serverVersion');
      assertEq(info.backupRequired, false, 'backupRequired');
      assertEq(info.lastBackupError ?? null, null, 'lastBackupError');
      return info;
    }, (info) => info);

    const second = await step('a second backupToVss bumps the version', () => wallet.backupToVss(), (version) => ({ version }));
    assertEq(second, first + 1, 'second version');

    const before = await step('snapshot before device loss', async () => {
      await wallet.refreshWallet();
      return walletSnapshot(wallet);
    }, (s) => s);
    assertEq(before.balances[assetId], ISSUED, 'issued balance');

    await step('lose the device', async () => {
      await wallet.dispose();
      await FileSystem.deleteAsync(`file://${original.storageDirPath}`, { idempotent: true });
      return { deleted: original.storageDirPath };
    }, (r) => r);

    await step('another mnemonic has no backup', async () => {
      const stranger = await boot({ label: 'vss_stranger', vssUrl, connect: false });
      const code = await expectCode('VSS_BACKUP_NOT_FOUND', 'restore of a wallet with no backup', () => stranger.wallet.restoreFromVss());
      await stranger.wallet.dispose();
      return code;
    }, (code) => ({ code }));

    await step('a new install without a restore cannot replace the backup', async () => {
      const fresh = await boot({ label: 'vss_unrestored', mnemonic: original.mnemonic, vssUrl, connect: false });
      for (let i = 0; i < 2; i++)
        await expectCode('VSS_VERSION_CONFLICT', 'backupToVss without a restore', () => fresh.wallet.backupToVss());
      const info = await fresh.wallet.getVssBackupInfo();
      assertEq(info.serverVersion, second, 'serverVersion');
      assertEq(info.backupRequired, true, 'backupRequired');
      await fresh.wallet.dispose();
      return info;
    }, (info) => info);

    const restoredDir = await freshDir('vss_restored');
    const restored = await step('restoreFromVss on a new install', async () => {
      const booted = await boot({ label: 'vss_restored', mnemonic: original.mnemonic, storageDirPath: restoredDir, vssUrl, connect: false });
      await booted.wallet.restoreFromVss();
      await booted.wallet.unlock(ctx.unlockParams);
      return booted;
    }, (r) => ({ storageDirPath: r.storageDirPath }));

    await step('restoreFromVss after connecting is refused', () =>
      expectCode('WALLET_INVALID_STATE', 'restore on a connected wallet', () => restored.wallet.restoreFromVss({ overwrite: true })),
    (code) => ({ code }));

    await step('restored state matches', async () => {
      await restored.wallet.refreshWallet();
      const after = await walletSnapshot(restored.wallet);
      assertEq(JSON.stringify(after.ids), JSON.stringify(before.ids), 'asset ids');
      for (const id of before.ids) assertEq(after.balances[id], before.balances[id], `settled balance of ${id}`);
      assertEq(after.btc, before.btc, 'BTC balance (vanilla + colored, settled)');
      const info = await restored.wallet.getVssBackupInfo();
      assertEq(info.serverVersion, second, 'serverVersion after restore');
      return after;
    }, (s) => s);

    const reopened = await step('local data is not overwritten without overwrite', async () => {
      await restored.wallet.dispose();
      const booted = await boot({ label: 'vss_reopened', mnemonic: original.mnemonic, storageDirPath: restoredDir, vssUrl, connect: false });
      await expectCode('WALLET_INVALID_STATE', 'restore over local data', () => booted.wallet.restoreFromVss());
      return booted;
    }, () => ({ code: 'WALLET_INVALID_STATE' }));

    await step('restoreFromVss({ overwrite: true }) replaces it', async () => {
      await reopened.wallet.restoreFromVss({ overwrite: true });
      await reopened.wallet.unlock(ctx.unlockParams);
      await reopened.wallet.refreshWallet();
      const after = await walletSnapshot(reopened.wallet);
      assertEq(JSON.stringify(after.ids), JSON.stringify(before.ids), 'asset ids');
      assertEq(after.balances[assetId], before.balances[assetId], 'settled balance');
      return after;
    }, (s) => s);

    await step('the restored wallet may replace the backup', async () => {
      const version = await reopened.wallet.backupToVss();
      assertEq(version, second + 1, 'version after restore');
      return version;
    }, (version) => ({ version }));

    await checkWalletAfterRestore(ctx, reopened, check, { vssUrl, onOpen: (booted) => open.push(booted) });
  } finally {
    for (const booted of open) if (!booted.wallet.isDisposed()) await booted.wallet.dispose().catch(() => undefined);
  }
}
