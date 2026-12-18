/**
 * Wallets for the e2e scenarios (L1–L9). They run two fresh RGB_L1 wallets on
 * the regtest stack: `sender` issues and sends, `receiver` receives. Each is
 * the @utexo/rgb-sdk facade over the @utexo/rgb-sdk-rn engine.
 */
import {
  CallbackRgbLibRnKeyProvider,
  RgbLibRn as RgbLibEngine,
  generateKeys,
  type RgbLibRnUnlockParams,
} from '@utexo/rgb-sdk-rn';
import { UTEXOWallet } from '@utexo/rgb-sdk';
import * as FileSystem from 'expo-file-system/legacy';
import { documentDirectory } from 'expo-file-system/legacy';

import { hasRgbLibVariant } from '../utils/wallet/errors';
import { assert, assertEq, hostUrl, waitFor, type E2EFixtures } from './harness';

export type RgbLibRn = UTEXOWallet<RgbLibEngine>;

export interface RgbLibBoot {
  wallet: RgbLibRn;
  mnemonic: string;
  storageDirPath: string;
}

export interface RgbLibScenarioContext {
  fx: E2EFixtures;
  unlockParams: RgbLibRnUnlockParams;
  /** Mutable: scenario L4 replaces the sender with its restored copy. */
  sender: RgbLibBoot;
  receiver: RgbLibBoot;
  /** Values the rgb-lib scenarios hand to each other (assetIds…). */
  state: Record<string, unknown>;
  step<T>(name: string, fn: () => Promise<T>, evidence?: (value: T) => unknown): Promise<T>;
}

// ── bitcoin bridge ───────────────────────────────────────────────────────────

let bridgeEndpoint: string | null = null;

/**
 * Point funding and mining at the fixtures' `BRIDGE_URL` (local-node-bridge.js).
 * Taken from the fixtures rather than the bundle, so the bridge can move off
 * :5000, which macOS AirPlay Receiver occupies.
 */
export function setBridge(fx: E2EFixtures) {
  if (!fx.BRIDGE_URL) throw new Error('e2e fixtures: BRIDGE_URL is missing');
  bridgeEndpoint = `${hostUrl(fx.BRIDGE_URL).replace(/\/$/, '')}/execute`;
}

async function bridgeCommand(args: string): Promise<string> {
  if (!bridgeEndpoint) throw new Error('bridge not configured — call setBridge(fx)');
  const response = await fetch(bridgeEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ args }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`bridge ${args}: HTTP ${response.status} ${text}`);
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // plain-text output
  }
  if (data && typeof data === 'object') {
    const record = data as { error?: unknown; result?: unknown; output?: unknown };
    if (typeof record.error === 'string' && record.error) throw new Error(`bridge ${args}: ${record.error}`);
    if (record.result !== undefined) return String(record.result);
    if (typeof record.output === 'string') return record.output.trim();
  }
  return String(data).trim();
}

export const mine = (blocks: number) => bridgeCommand(`mine ${blocks}`);

/** A bitcoin-cli command whose result is JSON (bridgeCommand flattens it to a string). */
export async function bitcoinCliJson<T>(args: string): Promise<T> {
  if (!bridgeEndpoint) throw new Error('bridge not configured — call setBridge(fx)');
  const response = await fetch(bridgeEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ args }),
  });
  const data = (await response.json()) as { error?: string; result?: T };
  if (!response.ok || data.error) throw new Error(`bridge ${args}: ${data.error ?? response.status}`);
  return data.result as T;
}
export const sendToAddress = (address: string, btc: number) => bridgeCommand(`sendtoaddress ${address} ${btc}`);

/** Fee rate for every regtest transaction, in sat/vB. */
export const FEE_RATE = 2;

/**
 * The fixtures give the indexer as a bare `host:port`. rgb-lib needs the scheme to choose Electrum over Esplora.
 */
export function rgbLibUnlockParams(fx: E2EFixtures): RgbLibRnUnlockParams {
  for (const key of ['INDEXER_URL', 'PROXY_ENDPOINT'] as const) {
    if (!fx[key]) throw new Error(`e2e fixtures: ${key} is missing — re-run scripts/start-regtest.sh`);
  }
  const indexer = /^[a-z]+:\/\//.test(fx.INDEXER_URL) ? fx.INDEXER_URL : `tcp://${fx.INDEXER_URL}`;
  return { indexerUrl: hostUrl(indexer), proxyEndpoint: hostUrl(fx.PROXY_ENDPOINT) };
}

/** A new, empty directory under the app documents (absolute path, no scheme). */
export async function freshDir(label: string): Promise<string> {
  const uri = `${documentDirectory ?? ''}rgblib_e2e_${label}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  await FileSystem.makeDirectoryAsync(uri, { intermediates: true });
  return uri.replace('file://', '');
}

/**
 * Open an RGB_L1 wallet and connect it. A fresh mnemonic and directory unless
 * given: a restore passes the restored `storageDirPath` and the original
 * mnemonic. `vssUrl` turns VSS on (regtest has it off by default);
 * `connect: false` stops after `init()`, where `restoreFromVss()` is allowed.
 */
export async function bootRgbLibWallet(
  unlockParams: RgbLibRnUnlockParams,
  opts: {
    label: string;
    mnemonic?: string;
    storageDirPath?: string;
    vssUrl?: string;
    connect?: boolean;
    witnessVersion?: 'taproot' | 'segwit-v0';
  }
): Promise<RgbLibBoot> {
  const mnemonic = opts.mnemonic ?? (await generateKeys('regtest')).mnemonic;
  const storageDirPath = opts.storageDirPath ?? (await freshDir(opts.label));
  const wallet = new UTEXOWallet({
    engine: new RgbLibEngine(
      {
        network: 'regtest',
        storageDirPath,
        witnessVersion: opts.witnessVersion ?? 'taproot',
        ...(opts.vssUrl ? { vssUrl: opts.vssUrl } : {}),
      },
      new CallbackRgbLibRnKeyProvider(async () => mnemonic),
    ),
  });
  try {
    await wallet.init();
    if (opts.connect !== false) await wallet.unlock(unlockParams);
  } catch (error) {
    await wallet.dispose().catch(() => undefined);
    throw error;
  }
  return { wallet, mnemonic, storageDirPath };
}

/** Fund with `btc`, confirm, and wait until rgb-lib sees it as settled. */
export async function fundWallet(wallet: RgbLibRn, btc: number): Promise<string> {
  const address = await wallet.getAddress();
  const txid = await sendToAddress(address, btc);
  await mine(1);
  await waitFor('funding to settle', async () => {
    const balance = await wallet.getBtcBalance();
    return balance.vanilla.settled > 0;
  });
  return txid;
}

/** Create colorable UTXOs and wait for them to confirm. */
export async function createColorableUtxos(wallet: RgbLibRn, num: number): Promise<number> {
  const created = await wallet.createUtxos({ num, feeRate: FEE_RATE });
  await mine(1);
  await waitFor('colorable UTXOs', async () => {
    const unspents = await wallet.listUnspents();
    return unspents.filter((u) => u.utxo.colorable).length >= Math.min(num, created);
  });
  return created;
}

/**
 * Drive an RGB transfer to completion. Each round refreshes both wallets (the
 * receiver validates and ACKs, the sender broadcasts after the ACK) and then
 * mines a block, until `done` holds.
 */
export async function settle(
  label: string,
  wallets: RgbLibRn[],
  done: () => Promise<boolean>
): Promise<void> {
  await waitFor(
    label,
    async () => {
      for (const wallet of wallets) await wallet.refreshWallet();
      return done();
    },
    { attempts: 40, delayMs: 1500, onAttempt: async () => { await mine(1); } }
  );
}

/** Settled balance; 0n while the wallet has not seen the asset yet (rgb-lib: AssetNotFound). */
export async function settledBalance(wallet: RgbLibRn, assetId: string): Promise<bigint> {
  try {
    const balance = await wallet.getAssetBalance(assetId);
    return balance.settled ?? 0n;
  } catch (error) {
    if (hasRgbLibVariant(error, 'AssetNotFound')) return 0n;
    throw error;
  }
}

/**
 * `wallet` must list exactly one transfer with this txid or recipient, Settled,
 * with `amount` as its own amount. For an outgoing transfer that is what was
 * sent or burned, never the change.
 */
export async function expectTransfer(
  wallet: RgbLibRn,
  assetId: string,
  by: { txid: string } | { recipientId: string },
  kind: string,
  amount: bigint
) {
  const found = (await wallet.listTransfers(assetId)).filter((t) =>
    'txid' in by ? t.txid === by.txid : t.recipientId === by.recipientId);
  assertEq(found.length, 1, `${kind} transfers for ${JSON.stringify(by)}`);
  const [transfer] = found;
  assertEq(transfer.kind, kind, 'transfer kind');
  assertEq(transfer.status, 'Settled', `${kind} status`);
  assertEq(transfer.amount, amount, `${kind} amount`);
  return { kind, status: transfer.status, amount: transfer.amount };
}

/** An inflation has one transfer per amount, each with its own amount. */
export async function expectInflation(wallet: RgbLibRn, assetId: string, txid: string, amounts: bigint[]) {
  const rows = (await wallet.listTransfers(assetId)).filter((t) => t.txid === txid);
  for (const row of rows) {
    assertEq(row.kind, 'Inflation', 'inflation transfer kind');
    assertEq(typeof row.amount, 'bigint', 'inflation amount type');
  }
  const sorted = (values: (bigint | undefined)[]) =>
    values.map((v) => String(v)).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)).join(',');
  assertEq(sorted(rows.map((t) => t.amount)), sorted(amounts), 'inflation amounts');
}

/** Every asset with its settled balance, and the settled BTC. */
export async function walletSnapshot(wallet: RgbLibRn) {
  const ids = await assetIds(wallet);
  const balances: Record<string, bigint> = {};
  for (const id of ids) balances[id] = await settledBalance(wallet, id);
  const btc = await wallet.getBtcBalance();
  return { ids, balances, btc: btc.vanilla.settled + btc.colored.settled };
}

/** Sorted ids of the assets in the wallet; a local read. */
export async function assetIds(wallet: RgbLibRn): Promise<string[]> {
  const assets = await wallet.listAssets();
  return [...assets.nia, ...assets.ifa, ...assets.cfa, ...assets.uda, ...assets.bfa]
    .map((a) => a.assetId)
    .sort();
}

/** `fn` must reject with the engine error `code`, which is returned as evidence. */
export async function expectCode(code: string, what: string, fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (error) {
    assertEq(String((error as { code?: unknown }).code), code, `code of: ${what}`);
    return code;
  }
  assert(false, `${what} should have been rejected with ${code}`);
  return '';
}

/** `fn` must reject; returns the error message for evidence. */
export async function expectRejects(what: string, fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  assert(false, `${what} should have been rejected`);
  return '';
}
