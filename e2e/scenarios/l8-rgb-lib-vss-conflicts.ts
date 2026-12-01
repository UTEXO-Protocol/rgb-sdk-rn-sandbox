/**
 * Scenario L8 — the VSS backup is never replaced by an install that does not
 * know its version, and failures keep the wallet and the backup usable.
 *
 * Two installs of one mnemonic, `phone` and `tablet`, share a cloud backup.
 * Only state local to each install is created while both exist, and no
 * transaction is sent: using one wallet on two devices at once is not safe.
 *
 * Covers: a stale install (also after a restart) and its recovery; two uploads
 * at once; a server that cannot be reached; a lost upload response, alone and
 * followed by another install's upload; a damaged download; and the separate
 * backup of each witness version. The faults come from `vss-faults.ts`; the
 * requests still reach the real server.
 */
import { assert, assertEq, hostUrl } from '../harness';
import {
  assetIds,
  bootRgbLibWallet,
  createColorableUtxos,
  expectCode,
  fundWallet,
  type RgbLibBoot,
  type RgbLibScenarioContext,
} from '../rgb-lib-harness';
import { withDamagedDownload, withLostUploadResponse } from '../vss-faults';

/** Nothing listens on the discard port. */
const DEAD_VSS_URL = 'http://127.0.0.1:9/vss';

export async function scenarioL8(ctx: RgbLibScenarioContext): Promise<void> {
  const { step } = ctx;
  assert(ctx.fx.VSS_URL, 'L8 needs VSS_URL in e2e-fixtures.json (start the stack with VSS=1)');
  const vssUrl = hostUrl(ctx.fx.VSS_URL!);
  const opened: RgbLibBoot[] = [];
  const boot = async (opts: Parameters<typeof bootRgbLibWallet>[1]) => {
    const booted = await bootRgbLibWallet(ctx.unlockParams, { vssUrl, ...opts });
    opened.push(booted);
    return booted;
  };
  /** Close the install and open it again from the same directory, offline. */
  const restart = async (install: RgbLibBoot, opts: { vssUrl?: string } = {}) => {
    await install.wallet.dispose();
    return boot({
      label: 'restart', mnemonic: install.mnemonic, storageDirPath: install.storageDirPath, connect: false, ...opts,
    });
  };
  const connect = (install: RgbLibBoot) => install.wallet.unlock(ctx.unlockParams);
  const issue = async (install: RgbLibBoot, ticker: string) =>
    (await install.wallet.issueAssetNia({ ticker, name: `L8 ${ticker}`, amounts: [100], precision: 0 })).assetId;
  const serverVersion = async (install: RgbLibBoot) => (await install.wallet.getVssBackupInfo()).serverVersion;
  const sorted = (...ids: string[]) => JSON.stringify([...ids].sort());

  try {
    let phone = await step('boot and fund the phone', async () => {
      const booted = await boot({ label: 'vss_phone' });
      await fundWallet(booted.wallet, 0.01);
      await createColorableUtxos(booted.wallet, 5);
      return booted;
    }, (r) => ({ storageDirPath: r.storageDirPath }));
    const mnemonic = phone.mnemonic;
    const shared = await issue(phone, 'SHARED');
    let version = await step('phone uploads', () => phone.wallet.backupToVss(), (v) => ({ version: v }));

    // ── a stale install ──────────────────────────────────────────────────────

    let tablet = await step('tablet restores, changes and uploads', async () => {
      const booted = await boot({ label: 'vss_tablet', mnemonic, connect: false });
      await booted.wallet.restoreFromVss();
      await connect(booted);
      return booted;
    }, (r) => ({ storageDirPath: r.storageDirPath }));
    const fromTablet = await issue(tablet, 'TABLET');
    assertEq(await tablet.wallet.backupToVss(), version + 1, 'tablet version');
    version += 1;

    const onlyOnPhone = await issue(phone, 'PHONE');
    await step('the stale phone conflicts and keeps working', async () => {
      for (let i = 0; i < 2; i++)
        await expectCode('VSS_VERSION_CONFLICT', 'upload from the stale phone', () => phone.wallet.backupToVss());
      const info = await phone.wallet.getVssBackupInfo();
      assertEq(info.serverVersion, version, 'serverVersion');
      assertEq(info.backupRequired, true, 'backupRequired');
      assert(!!info.lastBackupError, 'lastBackupError must be set');
      assertEq(JSON.stringify(await assetIds(phone.wallet)), sorted(shared, onlyOnPhone), 'phone assets');
      return info;
    }, (info) => info);

    phone = await step('the conflict survives a restart', async () => {
      const restarted = await restart(phone);
      await expectCode('VSS_VERSION_CONFLICT', 'upload after a restart', () => restarted.wallet.backupToVss());
      const info = await restarted.wallet.getVssBackupInfo();
      assertEq(info.serverVersion, version, 'serverVersion');
      assertEq(info.backupRequired, true, 'backupRequired');
      return restarted;
    }, () => ({ serverVersion: version }));

    await step('the phone takes the server copy and may upload again', async () => {
      await phone.wallet.restoreFromVss({ overwrite: true });
      assertEq(JSON.stringify(await assetIds(phone.wallet)), sorted(shared, fromTablet), 'restored assets');
      assertEq(await phone.wallet.backupToVss(), version + 1, 'version');
      version += 1;
      return version;
    }, (v) => ({ version: v }));

    await step('now the tablet is stale', async () => {
      await expectCode('VSS_VERSION_CONFLICT', 'upload from the stale tablet', () => tablet.wallet.backupToVss());
      assertEq(await serverVersion(tablet), version, 'serverVersion');
      tablet = await restart(tablet);
      await tablet.wallet.restoreFromVss({ overwrite: true });
    });

    // ── two uploads at once ──────────────────────────────────────────────────

    const race = await step('of two uploads at once, one is stored', async () => {
      const results = await Promise.allSettled([phone.wallet.backupToVss(), tablet.wallet.backupToVss()]);
      const won = results.filter((r): r is PromiseFulfilledResult<number> => r.status === 'fulfilled');
      const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      assertEq(won.length, 1, 'stored uploads');
      assertEq(won[0].value, version + 1, 'stored version');
      assertEq(String((lost[0].reason as { code?: unknown }).code), 'VSS_VERSION_CONFLICT', 'code of the other');
      version += 1;
      assertEq(await serverVersion(phone), version, 'serverVersion');
      return results[0].status === 'fulfilled' ? 'phone' : 'tablet';
    }, (winner) => ({ winner, version }));
    let current = race === 'phone' ? phone : tablet;
    let other = race === 'phone' ? tablet : phone;

    // ── a server that cannot be reached ──────────────────────────────────────

    const before = JSON.stringify(await assetIds(current.wallet));
    // The unreachable URL is another backup target, so this also checks that
    // the version known for the real one is kept.
    current = await step('an unreachable server changes nothing', async () => {
      const offline = await restart(current, { vssUrl: DEAD_VSS_URL });
      await expectCode('VSS_NETWORK', 'upload', () => offline.wallet.backupToVss());
      await expectCode('VSS_NETWORK', 'restore', () => offline.wallet.restoreFromVss({ overwrite: true }));
      await expectCode('VSS_NETWORK', 'info', () => offline.wallet.getVssBackupInfo());
      assertEq(JSON.stringify(await assetIds(offline.wallet)), before, 'assets');
      return offline;
    });

    current = await step('the backup is still due after a restart, and uploads', async () => {
      const online = await restart(current);
      assertEq((await online.wallet.getVssBackupInfo()).backupRequired, true, 'backupRequired');
      assertEq(await online.wallet.backupToVss(), version + 1, 'version');
      version += 1;
      assertEq((await online.wallet.getVssBackupInfo()).backupRequired, false, 'backupRequired after the upload');
      return online;
    }, () => ({ version }));

    // ── a lost response ──────────────────────────────────────────────────────

    current = await step('a stored upload with a lost response is recognized after a restart', async () => {
      const { hits } = await withLostUploadResponse(() =>
        expectCode('VSS_NETWORK', 'upload with a lost response', () => current.wallet.backupToVss()));
      assertEq(hits, 1, 'uploads whose response was lost');
      version += 1;
      const restarted = await restart(current);
      const info = await restarted.wallet.getVssBackupInfo();
      assertEq(info.serverVersion, version, 'the server stored the upload');
      assertEq(info.backupRequired, true, 'backupRequired');
      assertEq(await restarted.wallet.backupToVss(), version + 1, 'version');
      version += 1;
      return restarted;
    }, () => ({ version }));

    await step('a lost response does not let it replace a later upload', async () => {
      const { hits } = await withLostUploadResponse(() =>
        expectCode('VSS_NETWORK', 'upload with a lost response', () => current.wallet.backupToVss()));
      assertEq(hits, 1, 'uploads whose response was lost');
      version += 1;
      other = await restart(other);
      await other.wallet.restoreFromVss({ overwrite: true });
      assertEq(await other.wallet.backupToVss(), version + 1, 'version from the other install');
      version += 1;
      for (let i = 0; i < 2; i++)
        await expectCode('VSS_VERSION_CONFLICT', 'upload over the other install', () => current.wallet.backupToVss());
      assertEq(await serverVersion(current), version, 'serverVersion');
      return version;
    }, (v) => ({ version: v }));

    // ── a damaged download ───────────────────────────────────────────────────

    await step('a damaged download keeps the wallet', async () => {
      current = await restart(current);
      const { hits } = await withDamagedDownload(() =>
        expectCode('INVALID_BACKUP', 'restore of a damaged download', () =>
          current.wallet.restoreFromVss({ overwrite: true })));
      assertEq(hits, 1, 'damaged downloads');
      assertEq(JSON.stringify(await assetIds(current.wallet)), before, 'assets');
      // It did not learn the server's version from the failed restore either.
      await expectCode('VSS_VERSION_CONFLICT', 'upload after the failed restore', () => current.wallet.backupToVss());
      await current.wallet.restoreFromVss({ overwrite: true });
      assertEq(await current.wallet.backupToVss(), version + 1, 'version after a good restore');
      version += 1;
      return version;
    }, (v) => ({ version: v }));

    // ── another witness version ──────────────────────────────────────────────

    await step('another witness version has its own backup', async () => {
      const segwit = await boot({ label: 'vss_segwit', mnemonic, witnessVersion: 'segwit-v0', connect: false });
      assertEq((await segwit.wallet.getVssBackupInfo()).backupExists, false, 'backupExists');
      await expectCode('VSS_BACKUP_NOT_FOUND', 'restore', () => segwit.wallet.restoreFromVss());
      assertEq(await segwit.wallet.backupToVss(), 1, 'segwit version');
      assertEq(await serverVersion(current), version, 'the taproot backup is unchanged');
      return { segwit: 1, taproot: version };
    }, (r) => r);
  } finally {
    for (const { wallet } of opened) if (!wallet.isDisposed()) await wallet.dispose().catch(() => undefined);
  }
}
