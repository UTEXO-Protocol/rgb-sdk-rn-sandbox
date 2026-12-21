import {
  CallbackRgbLibRnKeyProvider,
  generateKeys,
  RgbLibRn,
  restoreBackupFromFile,
  DEFAULT_EVM_MINT_LOCK_BLOCKS,
  type RgbLibRnMintLockBlocks,
  type RgbLibRnUnlockParams,
} from '@utexo/rgb-sdk-rn';
import { UTEXOWallet } from '@utexo/rgb-sdk';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import type { RgbLibUtexoWallet } from './wallets';
import {
  MAINNET_INDEXER_URL,
  MAINNET_PROXY_ENDPOINT,
  PUBLIC_SIGNET_INDEXER_URL,
  PUBLIC_SIGNET_PROXY_ENDPOINT,
  type DemoWalletNetwork,
} from '../env';

// Expo inlines EXPO_PUBLIC_* only on static access, so each variable is named in full.
function rgbLibEnv(network: DemoWalletNetwork) {
  switch (network) {
    case 'utexo':
      return {
        indexerUrl: process.env.EXPO_PUBLIC_RGB_LIB_UTEXO_INDEXER_URL,
        proxyEndpoint: process.env.EXPO_PUBLIC_RGB_LIB_UTEXO_PROXY_ENDPOINT,
        evmJson: process.env.EXPO_PUBLIC_RGB_LIB_UTEXO_EVM_RPC_URLS,
        lockJson: process.env.EXPO_PUBLIC_RGB_LIB_UTEXO_EVM_MINT_LOCK_BLOCKS,
        vssUrl: process.env.EXPO_PUBLIC_RGB_LIB_UTEXO_VSS_URL,
      };
    case 'signet':
      return {
        indexerUrl: process.env.EXPO_PUBLIC_RGB_LIB_SIGNET_INDEXER_URL?.trim() || PUBLIC_SIGNET_INDEXER_URL,
        proxyEndpoint: process.env.EXPO_PUBLIC_RGB_LIB_SIGNET_PROXY_ENDPOINT?.trim() || PUBLIC_SIGNET_PROXY_ENDPOINT,
        evmJson: process.env.EXPO_PUBLIC_RGB_LIB_SIGNET_EVM_RPC_URLS,
        lockJson: process.env.EXPO_PUBLIC_RGB_LIB_SIGNET_EVM_MINT_LOCK_BLOCKS,
        vssUrl: process.env.EXPO_PUBLIC_RGB_LIB_SIGNET_VSS_URL,
      };
    case 'mainnet':
      return {
        indexerUrl: process.env.EXPO_PUBLIC_RGB_LIB_MAINNET_INDEXER_URL?.trim() || MAINNET_INDEXER_URL,
        proxyEndpoint: process.env.EXPO_PUBLIC_RGB_LIB_MAINNET_PROXY_ENDPOINT?.trim() || MAINNET_PROXY_ENDPOINT,
        evmJson: process.env.EXPO_PUBLIC_RGB_LIB_MAINNET_EVM_RPC_URLS,
        lockJson: process.env.EXPO_PUBLIC_RGB_LIB_MAINNET_EVM_MINT_LOCK_BLOCKS,
        vssUrl: process.env.EXPO_PUBLIC_RGB_LIB_MAINNET_VSS_URL,
      };
    case 'regtest':
      return {
        indexerUrl: process.env.EXPO_PUBLIC_RGB_LIB_REGTEST_INDEXER_URL,
        proxyEndpoint: process.env.EXPO_PUBLIC_RGB_LIB_REGTEST_PROXY_ENDPOINT,
        evmJson: process.env.EXPO_PUBLIC_RGB_LIB_REGTEST_EVM_RPC_URLS,
        lockJson: process.env.EXPO_PUBLIC_RGB_LIB_REGTEST_EVM_MINT_LOCK_BLOCKS,
        vssUrl: process.env.EXPO_PUBLIC_RGB_LIB_REGTEST_VSS_URL,
      };
  }
}

export function buildRgbLibConfig(network: DemoWalletNetwork) {
  const env = rgbLibEnv(network);
  const indexerUrl = env.indexerUrl?.trim();
  const proxyEndpoint = env.proxyEndpoint?.trim();
  const evmJson = env.evmJson?.trim();
  const prefix = `EXPO_PUBLIC_RGB_LIB_${network.toUpperCase()}`;
  if (!indexerUrl || !proxyEndpoint) {
    throw new Error(`Set ${prefix}_INDEXER_URL and ${prefix}_PROXY_ENDPOINT in .env.local to a compatible rgb-lib deployment, then restart Metro.`);
  }
  if (!/^(tcp|ssl|https?):\/\//.test(indexerUrl)) {
    throw new Error(`${prefix}_INDEXER_URL needs tcp://, ssl://, http:// or https://.`);
  }
  if (!/^(rpcs?|https?):\/\//.test(proxyEndpoint)) {
    throw new Error(`${prefix}_PROXY_ENDPOINT needs rpc://, rpcs://, http:// or https://.`);
  }
  // Optional: without it the SDK uses UTEXO's dev server, and no server on regtest.
  const vssUrl = env.vssUrl?.trim() || undefined;
  if (vssUrl && !/^https?:\/\//.test(vssUrl)) {
    throw new Error(`${prefix}_VSS_URL needs http:// or https://.`);
  }
  let evmRpcUrls: Record<string, string> | undefined;
  if (evmJson) {
    try {
      const parsed: unknown = JSON.parse(evmJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        !Object.entries(parsed).every(([chain, url]) => /^[1-9][0-9]*$/.test(chain) &&
          typeof url === 'string' && /^https?:\/\//.test(url))) throw new Error();
      evmRpcUrls = parsed as Record<string, string>;
    } catch {
      throw new Error(`${prefix}_EVM_RPC_URLS must be a JSON object mapping EVM chain IDs to HTTP(S) RPC URLs.`);
    }
  }
  // Optional: a chain without bounds uses the SDK default (DEFAULT_EVM_MINT_LOCK_BLOCKS).
  const lockJson = env.lockJson?.trim();
  let evmMintLockBlocks: Record<string, RgbLibRnMintLockBlocks> | undefined;
  if (lockJson) {
    const blocks = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
    try {
      const parsed: unknown = JSON.parse(lockJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        !Object.entries(parsed).every(([chain, value]) => {
          const entry = value as Partial<Record<keyof RgbLibRnMintLockBlocks, unknown>> | null;
          return /^[1-9][0-9]*$/.test(chain) && !!entry && typeof entry === 'object' &&
            blocks(entry.min) && blocks(entry.max) && (entry.min as number) <= (entry.max as number);
        })) throw new Error();
      evmMintLockBlocks = parsed as Record<string, RgbLibRnMintLockBlocks>;
    } catch {
      throw new Error(`${prefix}_EVM_MINT_LOCK_BLOCKS must be a JSON object mapping EVM chain IDs to { min, max } block counts with min <= max.`);
    }
    const orphan = Object.keys(evmMintLockBlocks).find((chain) => !evmRpcUrls?.[chain]);
    if (orphan) throw new Error(`${prefix}_EVM_MINT_LOCK_BLOCKS sets chain ${orphan}, which has no entry in ${prefix}_EVM_RPC_URLS.`);
  }
  // rgb-lib refuses a mainnet wallet with IFA or BFA unless this is set; without
  // it a mainnet wallet holds NIA, UDA and CFA only (no burn, no received mint).
  const allowRecklessSchemas = network === 'mainnet' &&
    process.env.EXPO_PUBLIC_RGB_LIB_MAINNET_ALLOW_RECKLESS_SCHEMAS?.trim() === 'true';
  return {
    network,
    allowRecklessSchemas,
    vssUrl,
    unlockParams: { indexerUrl, proxyEndpoint, evmRpcUrls, evmMintLockBlocks } satisfies RgbLibRnUnlockParams,
  };
}

/** Holds the wallet directory and the password backups; deleted as a whole. */
function walletRoot(network: DemoWalletNetwork) {
  if (!FileSystem.documentDirectory) throw new Error('Native storage is unavailable');
  return `${FileSystem.documentDirectory}wallet-connect-v1/RGB_L1/${network}/default`;
}

const nativePath = (uri: string) => uri.replace(/^file:\/\//, '');

const directoryKey = (network: DemoWalletNetwork) => `${credentialsKey(network)}-directory`;

/** `taproot`, or the directory that the last password restore switched to. */
async function storageDirectory(network: DemoWalletNetwork) {
  return `${walletRoot(network)}/${(await AsyncStorage.getItem(directoryKey(network))) ?? 'taproot'}`;
}

function credentialsKey(network: DemoWalletNetwork) {
  return `utexo-demo-wallet-v1-RGB_L1-${network}-default-taproot`;
}

export function describeRgbLibConfiguration(network: DemoWalletNetwork) {
  const { unlockParams, vssUrl } = buildRgbLibConfig(network);
  return [
    'Protocol: RGB_L1 · rgb-lib',
    `Network: ${network}`,
    `Indexer: ${unlockParams.indexerUrl}`,
    `RGB proxy: ${unlockParams.proxyEndpoint}`,
    `EVM chains: ${Object.keys(unlockParams.evmRpcUrls ?? {}).map((id) => {
      const lock = unlockParams.evmMintLockBlocks?.[id] ?? DEFAULT_EVM_MINT_LOCK_BLOCKS;
      return `${id} (mint lock ${lock.min}–${lock.max} blocks${unlockParams.evmMintLockBlocks?.[id] ? '' : ', default'})`;
    }).join(', ') || 'Not configured'}`,
    `Schemas: ${network !== 'mainnet' || buildRgbLibConfig(network).allowRecklessSchemas ? 'all (NIA, UDA, CFA, IFA, BFA)' : 'NIA, UDA, CFA (set EXPO_PUBLIC_RGB_LIB_MAINNET_ALLOW_RECKLESS_SCHEMAS=true for IFA and BFA)'}`,
    'Witness: taproot',
    `Cloud backup (VSS): ${vssUrl ?? (network === 'regtest' ? 'Off (set EXPO_PUBLIC_RGB_LIB_REGTEST_VSS_URL)' : 'UTEXO dev server')}`,
    `Storage: ${nativePath(walletRoot(network))}`,
  ].join('\n');
}

/**
 * A failed native cleanup still owns the directory; retain it until cleanup succeeds.
 * `discard` is a failed restore's directory, deleted once its wallet has closed.
 */
type PendingCleanup = { wallet: RgbLibUtexoWallet; directory?: string; discard?: boolean };
const pendingCleanup = new Map<DemoWalletNetwork, PendingCleanup>();

async function closePendingWallet(network: DemoWalletNetwork) {
  const pending = pendingCleanup.get(network);
  if (pending) {
    await pending.wallet.dispose();
    pendingCleanup.delete(network);
    if (pending.discard && pending.directory) await deleteUnused(pending.directory);
  }
}

/** Nothing opens this directory any more; Delete wallet removes it if this fails. */
async function deleteUnused(directory: string) {
  await FileSystem.deleteAsync(directory, { idempotent: true }).catch(() => undefined);
}

/** The service must close its active/cached handle before deleting saved data. */
export async function deleteSavedRgbLibWallet(network: DemoWalletNetwork) {
  const directory = walletRoot(network);
  const key = credentialsKey(network);
  await closePendingWallet(network);
  // A crash or partial deletion must not reopen incomplete RGB state, or create
  // a wallet with old keys. Keep this marker until both data and keys are gone.
  await SecureStore.setItemAsync(`${key}-deleting`, '1');
  await FileSystem.deleteAsync(directory, { idempotent: true });
  await AsyncStorage.removeItem(directoryKey(network));
  await SecureStore.deleteItemAsync(key);
  await SecureStore.deleteItemAsync(`${key}-deleting`);
}

async function assertNotDeleting(network: DemoWalletNetwork) {
  if (await SecureStore.getItemAsync(`${credentialsKey(network)}-deleting`)) {
    throw new Error('Wallet deletion is incomplete. Retry Delete wallet before opening a new wallet.');
  }
}

/** The facade over a new engine on `directory`; not opened yet. */
/**
 * The engine parameters of a demo wallet on `network` in `directory`. Exported
 * for the e2e suite (M1), which opens a throwaway wallet exactly as the app does.
 */
export function rgbLibEngineParams(network: DemoWalletNetwork, directory: string) {
  const config = buildRgbLibConfig(network);
  // Same storage directory, keys and params as @utexo/rgb-sdk-rn beta.40:
  // wallets created by the earlier demo open unchanged. Address reuse is not
  // passed: the engine adopts the value stored in the wallet or backup (a new
  // wallet gets false). Passing it would refuse a wallet saved with the other
  // value (WALLET_SETTING_MISMATCH).
  return {
    network,
    storageDirPath: nativePath(directory),
    witnessVersion: 'taproot' as const,
    allowRecklessSchemas: config.allowRecklessSchemas,
    ...(config.vssUrl ? { vssUrl: config.vssUrl } : {}),
    // Endpoints given once. rgb-lib connects (goOnline) lazily with them on
    // the first online operation, once per session.
    ...config.unlockParams,
  };
}

function createRgbLibWallet(network: DemoWalletNetwork, directory: string): RgbLibUtexoWallet {
  const engine = new RgbLibRn(
    rgbLibEngineParams(network, directory),
    new CallbackRgbLibRnKeyProvider(async () => {
      const mnemonic = await SecureStore.getItemAsync(credentialsKey(network));
      if (!mnemonic) throw new Error('The saved RGB Lib wallet keys are unavailable.');
      return mnemonic;
    }),
  );
  return new UTEXOWallet({ engine });
}

/** Open a wallet offline for `work` only. A failed close is retried by the next open. */
async function withOfflineWallet(
  network: DemoWalletNetwork,
  directory: string,
  work: (wallet: RgbLibUtexoWallet) => Promise<void> = async () => {},
) {
  await closePendingWallet(network);
  const wallet = createRgbLibWallet(network, directory);
  pendingCleanup.set(network, { wallet, directory });
  try {
    await wallet.init();
    await work(wallet);
  } finally {
    await closePendingWallet(network);
  }
}

/**
 * Replace the local state with the cloud backup of the saved keys. The service
 * must close its wallet first: restoreFromVss() runs only before the wallet
 * connects. On failure the SDK keeps the current state.
 */
export async function restoreRgbLibFromCloud(network: DemoWalletNetwork) {
  await assertNotDeleting(network);
  await withOfflineWallet(network, await storageDirectory(network), (wallet) =>
    wallet.restoreFromVss({ overwrite: true }));
}

const BACKUP_FILE = /^(\d+)\.rgb-backup$/;

/** The newest password backup on this device. */
export async function latestRgbLibBackup(network: DemoWalletNetwork) {
  const directory = `${walletRoot(network)}/backups`;
  if (!(await FileSystem.getInfoAsync(directory)).exists) return null;
  const times = (await FileSystem.readDirectoryAsync(directory))
    .map((name) => Number(BACKUP_FILE.exec(name)?.[1]))
    .filter((time) => time > 0);
  if (!times.length) return null;
  const savedAt = Math.max(...times);
  return { savedAt, uri: `${directory}/${savedAt}.rgb-backup` };
}

/** Write a password backup. It gets its final name only once it is complete. */
export async function saveRgbLibBackup(network: DemoWalletNetwork, wallet: RgbLibUtexoWallet, password: string) {
  const directory = `${walletRoot(network)}/backups`;
  const partial = `${directory}/partial`;
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  await FileSystem.deleteAsync(partial, { idempotent: true });
  await wallet.exportBackupToFile({ filePath: nativePath(partial), password });
  await FileSystem.moveAsync({ from: partial, to: `${directory}/${Date.now()}.rgb-backup` });
}

/**
 * Restore the newest password backup. The service must close its wallet first.
 * restoreBackupFromFile() needs an empty directory, so the backup goes to a new
 * one, and the wallet switches to it only after it opened there with the saved
 * keys. Until then the current wallet stays, also when the app is killed.
 */
export async function restoreRgbLibFromFile(network: DemoWalletNetwork, password: string) {
  await assertNotDeleting(network);
  const backup = await latestRgbLibBackup(network);
  if (!backup) throw new Error('There is no password backup on this device.');
  const previous = await storageDirectory(network);
  const name = `restored-${Date.now()}`;
  const directory = `${walletRoot(network)}/${name}`;
  try {
    await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
    await restoreBackupFromFile({
      filePath: nativePath(backup.uri), password, dataDir: nativePath(directory),
    });
    await withOfflineWallet(network, directory);
  } catch (error) {
    // If the wallet did not close, it still uses the directory: delete it after the close.
    const pending = pendingCleanup.get(network);
    if (pending?.directory === directory) pending.discard = true;
    else await deleteUnused(directory);
    throw error;
  }
  await AsyncStorage.setItem(directoryKey(network), name);
  await deleteUnused(previous);
}

export async function openSavedRgbLibWallet(network: DemoWalletNetwork, stoppedWallet?: RgbLibUtexoWallet) {
  const key = credentialsKey(network);
  await assertNotDeleting(network);
  // Validate the configuration before keys or a directory are created.
  buildRgbLibConfig(network);
  await closePendingWallet(network);
  let wallet = stoppedWallet;
  if (!wallet) {
    if (!(await SecureStore.getItemAsync(key))) {
      const { mnemonic } = await generateKeys(network);
      // Persist before native state is created, including on a failed first open.
      await SecureStore.setItemAsync(key, mnemonic);
    }
    const directory = await storageDirectory(network);
    await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
    wallet = createRgbLibWallet(network, directory);
  }
  try {
    // No explicit connect: the first online read (balances) runs goOnline.
    if (stoppedWallet) await wallet.reinit();
    else await wallet.init();
    const identity = await wallet.getWalletIdentity();
    return {
      wallet,
      address: await wallet.getAddress(),
      account: `rgb:${network}:RGB-L1-${identity.id}`,
    };
  } catch (error) {
    pendingCleanup.set(network, { wallet });
    try {
      await wallet.dispose();
      pendingCleanup.delete(network);
    } catch {
      throw new Error('RGB Lib could not close after opening failed. Retry Open wallet to finish cleanup.');
    }
    throw error;
  }
}
