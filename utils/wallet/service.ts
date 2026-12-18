import AsyncStorage from '@react-native-async-storage/async-storage';
import { BurnOperations, WEBRGB_READ_METHODS, WEBRGB_WALLET_METHODS, type WebRgbApproval } from '@utexo/rgb-sdk/webrgb';
import type { RgbLibUtexoWallet } from './wallets';
import { RGB_WALLETCONNECT_METHODS, type WalletConnectWalletContext } from '@utexo/webrgb-walletconnect';
import { isDemoWalletNetwork, type DemoWalletNetwork } from '../env';
import { createDemoRgbProvider } from './provider';
import { approvalText } from './approval';
import { backupErrorMessage } from './backup';
import { hasRgbLibVariant, refreshFailureMessage, walletErrorMessage } from './errors';
import { canCancelInvoice, MIN_INVOICE_DURATION_MINUTES } from './invoice';
import { WalletConnection } from './connection';
import { rgbLibProfile, type WalletProfile } from './profiles';
import { createBurnStore } from './storage';
import { assertBurnBalance, formatBurnAmount, payoutChainLabel, prepareLocalBurn, type LocalBurnInput } from './burn';
import type { DemoWalletState, InvoiceKind, WalletAsset } from './types';

const messageOf = (error: unknown) => walletErrorMessage(error);

export class DemoWalletService {
  constructor(readonly profile: WalletProfile) {}

  describeConfiguration(network: DemoWalletNetwork) {
    return this.profile.describe(network);
  }
  private state: DemoWalletState = {
    ready: false,
    busy: false,
    address: '',
    network: 'utexo',
    networkLoaded: false,
    initializationDetails: null,
    sessions: [],
    prompt: null,
    error: '',
    message: '',
    invoice: null,
    btcBalance: null,
    assets: [],
    transfers: [],
    updatedAt: null,
    refreshing: false,
    activeRequest: '',
    lastRequest: null,
    burnAvailable: false,
    burns: [],
    cloudBackup: null,
    backupSavedAt: null,
  };
  private listeners = new Set<() => void>();
  private wallet?: RgbLibUtexoWallet;
  private pendingCleanup?: RgbLibUtexoWallet;
  private wallets = new Map<DemoWalletNetwork, RgbLibUtexoWallet>();
  private networkPromise?: Promise<void>;
  private changingNetwork = false;
  private pairing = false;
  private generation = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private account = '';
  private readonly burnStore = createBurnStore(
    () => this.account,
    (burns) => this.set({ burns }),
  );
  private operations?: BurnOperations;
  readonly connection = new WalletConnection({
    profile: () => this.profile.connection,
    network: () => this.state.network,
    account: () => this.account,
    methods: () => this.supportedMethods(),
    enqueue: (action) => this.enqueue(action),
    confirm: (...args) => this.changingNetwork ? Promise.resolve(false) : this.confirm(...args),
    provider: (context) => this.provider(context),
    set: (patch) => this.set(patch),
  });
  private supportedMethods(): readonly string[] {
    // Engines (and SDK releases) without invoice-scoped mint validation omit it.
    const mint =
      typeof (this.wallet as { getReceivedMint?: unknown } | undefined)?.getReceivedMint === 'function'
        ? ['getReceivedMint']
        : [];
    // on/off are WalletConnect events, not RPC methods (see connection.ts).
    const relayed = new Set<string>(RGB_WALLETCONNECT_METHODS);
    return [
      ...WEBRGB_READ_METHODS,
      ...WEBRGB_WALLET_METHODS,
      ...(this.state.burnAvailable ? ['burnAsset', 'getConsignment'] : []),
      ...mint,
    ].filter((method) => relayed.has(method));
  }

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(patch: Partial<DemoWalletState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  clearError() {
    this.set({ error: '' });
  }

  private confirm(
    title: string,
    origin: string,
    details: string,
    expiresAt = Date.now() + 240_000,
    signal?: AbortSignal,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      let finished = false;
      const finish = (value: boolean) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', aborted);
        this.set({ prompt: null });
        resolve(value && Date.now() < expiresAt);
      };
      const aborted = () => finish(false);
      const timer = setTimeout(() => finish(false), Math.max(0, expiresAt - Date.now()));
      this.set({
        prompt: { title, origin, details, expiresAt, resolve: finish },
      });
      signal?.addEventListener('abort', aborted, { once: true });
      if (signal?.aborted) finish(false);
    });
  }

  /** Loading a preference does not open a node or contact any network. */
  initialize() {
    this.networkPromise ??= AsyncStorage.getItem(this.profile.networkKey)
      .then((saved) => {
        this.set({ network: isDemoWalletNetwork(saved) ? saved : 'utexo' });
      })
      .catch((error) => {
        this.set({ error: `Could not load the saved network: ${messageOf(error)}` });
      })
      .finally(() => this.set({ networkLoaded: true }));
    return this.networkPromise;
  }

  async selectNetwork(network: DemoWalletNetwork) {
    if (!isDemoWalletNetwork(network)) throw new Error('Unsupported wallet network');
    if (this.state.busy || this.state.prompt || this.state.activeRequest || this.pairing) return;
    this.set({ busy: true, error: '' });
    try {
      await this.initialize();
      if (network === this.state.network || this.state.prompt || this.state.activeRequest || this.pairing) return;
      // Validate configuration before closing the current wallet.
      this.profile.describe(network);
      const reopen = this.state.ready;
      this.changingNetwork = true;
      this.generation++;
      this.set({ message: 'Switching network…' });
      // Revoke providers before draining queued requests, including pending proposals.
      await this.connection.reset();
      await this.queue;
      await this.operations?.retryPersistence();
      await this.wallet?.shutdown();
      this.wallet = undefined;
      this.operations = undefined;
      this.account = '';
      this.set({
        network, ready: false, address: '', sessions: [], invoice: null,
        initializationDetails: null,
        btcBalance: null, assets: [], transfers: [], burns: [], updatedAt: null,
        burnAvailable: false, activeRequest: '', lastRequest: null, refreshing: false,
        cloudBackup: null, backupSavedAt: null,
        message: 'Network selected. Open the wallet to connect.',
      });
      await AsyncStorage.setItem(this.profile.networkKey, network);
      if (reopen) await this.open();
    } catch (error) {
      this.set({ error: messageOf(error), message: '' });
    } finally {
      this.changingNetwork = false;
      this.set({ busy: false });
    }
  }

  /** Delete only the profile/network that the user confirmed in the UI. */
  async deleteWallet(network: DemoWalletNetwork) {
    if (this.state.busy || this.state.prompt || this.state.activeRequest || this.pairing) return;
    this.set({ busy: true, error: '' });
    try {
      await this.initialize();
      if (network !== this.state.network) throw new Error('Network changed. Confirm Delete wallet again.');
      this.set({ message: 'Deleting wallet…' });
      await this.closeWallet(network, 'Wallet deleted. Connect again after opening a new wallet.');
      await this.profile.deleteSaved(network);
      this.set({ message: 'Wallet deleted. Open wallet will create a new wallet.' });
    } catch (error) {
      this.set({ error: `Could not delete wallet: ${messageOf(error)}`, message: '' });
    } finally {
      this.changingNetwork = false;
      this.set({ busy: false });
    }
  }

  /**
   * Revoke websites, drain queued work, then close this network's wallet so its
   * saved data can be deleted or replaced. The caller resets `changingNetwork`.
   */
  private async closeWallet(network: DemoWalletNetwork, disconnectReason: string) {
    this.changingNetwork = true;
    this.generation++;
    await this.connection.reset(disconnectReason);
    await this.queue;
    await this.operations?.retryPersistence();
    // After this point even a failed close must leave the UI offline.
    this.set({ ready: false });
    if (this.pendingCleanup) {
      await this.pendingCleanup.dispose();
      this.pendingCleanup = undefined;
    }
    const wallet = this.wallet ?? this.wallets.get(network);
    this.wallet = undefined;
    this.wallets.delete(network);
    this.operations = undefined;
    this.account = '';
    this.set({
      address: '', sessions: [], invoice: null, initializationDetails: null,
      btcBalance: null, assets: [], transfers: [], burns: [], updatedAt: null,
      burnAvailable: false, activeRequest: '', lastRequest: null, refreshing: false,
      cloudBackup: null, backupSavedAt: null,
    });
    if (wallet) {
      // Retain ownership on failure; Open/Delete can retry closing safely.
      this.pendingCleanup = wallet;
      await wallet.dispose();
      this.pendingCleanup = undefined;
    }
  }

  private backupAction(label: string, action: (wallet: RgbLibUtexoWallet) => Promise<void>) {
    return this.localAction(label, async (wallet) => {
      try {
        await action(wallet);
      } catch (error) {
        throw new Error(backupErrorMessage(error));
      }
    });
  }

  /** Downloads the stored backup to read its version, so it runs only on request. */
  async checkCloudBackup() {
    return this.backupAction('Check cloud backup', async (wallet) => {
      const cloudBackup = await wallet.getVssBackupInfo();
      this.set({ cloudBackup, message: cloudBackup.backupExists
        ? `The cloud has backup version ${cloudBackup.serverVersion}.`
        : 'There is no cloud backup for this wallet.' });
    });
  }

  async backupToCloud() {
    return this.backupAction('Back up to cloud', async (wallet) => {
      const serverVersion = await wallet.backupToVss();
      this.set({
        cloudBackup: { backupExists: true, serverVersion, backupRequired: false, lastBackupError: null },
        message: `Cloud backup saved as version ${serverVersion}.`,
      });
    });
  }

  async savePasswordBackup(password: string) {
    return this.backupAction('Save password backup', async (wallet) => {
      const network = this.state.network;
      if (!password) throw new Error('Enter a backup password.');
      await this.profile.backup.save(network, wallet, password);
      const latest = await this.profile.backup.latest(network);
      this.set({ backupSavedAt: latest?.savedAt ?? null, message: 'Password backup saved on this device.' });
    });
  }

  /** Replace the local state that the user confirmed in the UI, then open the wallet again. */
  async restoreBackup(network: DemoWalletNetwork, source: { from: 'cloud' } | { from: 'file'; password: string }) {
    const { backup } = this.profile;
    if (!this.state.ready || this.state.busy || this.state.prompt || this.state.activeRequest || this.pairing) return;
    this.set({ busy: true, error: '' });
    try {
      if (network !== this.state.network) throw new Error('Network changed. Confirm the restore again.');
      if (source.from === 'file' && !source.password) throw new Error('Enter the backup password.');
      this.set({ message: 'Restoring wallet…' });
      await this.closeWallet(network, 'Wallet restored. Connect again.');
      let failure = '';
      try {
        if (source.from === 'cloud') await backup.restoreFromCloud(network);
        else await backup.restoreFromFile(network, source.password);
      } catch (error) {
        failure = `Could not restore: ${backupErrorMessage(error)}`;
      }
      // After a failed restore this opens the wallet that was there before.
      await this.open();
      if (failure)
        this.set({ error: [failure, this.state.error].filter(Boolean).join('\n'), message: '' });
      else if (this.state.ready)
        this.set({ message: source.from === 'cloud'
          ? 'Wallet restored from the cloud backup.'
          : 'Wallet restored from the password backup. If the cloud has a backup, this wallet cannot replace it until you restore from cloud.' });
    } catch (error) {
      this.set({ error: messageOf(error), message: '' });
    } finally {
      this.changingNetwork = false;
      this.set({ busy: false });
    }
  }

  async start() {
    if (this.state.ready || this.state.busy) return;
    this.set({ busy: true, error: '' });
    try {
      await this.initialize();
      await this.open();
    } finally {
      this.set({ busy: false });
    }
  }

  private async open() {
    this.set({ message: 'Opening wallet…' });
    console.info('[Wallet] Opening saved wallet');
    let wallet: RgbLibUtexoWallet | undefined;
    const network = this.state.network;
    try {
      if (this.pendingCleanup) {
        await this.pendingCleanup.dispose();
        this.pendingCleanup = undefined;
      }
      this.set({ initializationDetails: this.profile.describe(network) });
      const stoppedWallet = this.wallets.get(network);
      this.wallets.delete(network);
      const opened = await this.profile.open(network, stoppedWallet);
      wallet = opened.wallet;
      this.account = opened.account;
      this.operations = new BurnOperations(wallet, this.burnStore);
      await this.operations?.retryPersistence();
      const capabilities = await wallet.getBfaCapabilities();
      const burns = await this.burnStore.readAll();
      // Informational: a failure here must not keep the wallet closed.
      const savedBackup = await this.profile.backup.latest(network).catch(() => null);
      this.wallet = wallet;
      this.wallets.set(network, wallet);
      this.set({
        ready: true,
        address: opened.address,
        // A burn commits a routed destination: without routes there is none to burn to.
        burnAvailable:
          this.profile.burnEnabled(network) && capabilities.burn && capabilities.consignment
          && !!this.profile.burnDestinationRoutes(network).length,
        burns,
        backupSavedAt: savedBackup?.savedAt ?? null,
        message: 'Wallet ready. Fund the address, then prepare receive UTXOs.',
      });
      await this.readWalletData().catch((error) => {
        this.set({ error: `Wallet opened; balances could not load: ${messageOf(error)}` });
      });
      console.info('[Wallet] Wallet ready');
      const projectId = process.env.EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim();
      if (projectId) await this.connection.getClient();
    } catch (error) {
      if (!this.state.ready) {
        if (wallet) {
          try { await wallet.dispose(); }
          catch {
            this.pendingCleanup = wallet;
            error = new Error(`${messageOf(error)} Wallet cleanup failed; retry Open wallet before continuing.`);
          }
        }
        this.wallets.delete(network);
        this.wallet = undefined;
        this.operations = undefined;
        this.account = '';
      }
      this.set({ error: messageOf(error), message: '' });
    }
  }

  /** Publish a consistent snapshot only after all native reads succeed. */
  private async readWalletData() {
    const wallet = this.wallet!;
    // Publish one consistent snapshot after sequential native reads.
    const btcBalance = await wallet.getBtcBalance();
    const groups = await wallet.listAssets();
    // Each schema has its own list type; read only the fields they share.
    // IFA and BFA may have no ticker (null since rgb-lib 0.3.0-beta.9); CFA has none.
    type ListedAsset = Pick<WalletAsset, 'assetId' | 'name' | 'precision' | 'balance'> & { ticker?: string | null };
    const assets: WalletAsset[] = Object.entries(groups).flatMap(([schema, group]) =>
      ((group ?? []) as ListedAsset[]).map((asset) => ({
        assetId: asset.assetId,
        name: asset.name,
        ticker: asset.ticker ?? undefined,
        schema: schema.toUpperCase(),
        precision: asset.precision,
        balance: asset.balance,
      })),
    );
    const transfers: DemoWalletState['transfers'] = [];
    for (const asset of assets) {
      transfers.push(
        ...(await wallet.listTransfers(asset.assetId)).map((transfer) => ({
          ...transfer,
          assetId: asset.assetId,
        })),
      );
    }
    // The SDK omits asset IDs from unfiltered history; preserve the labels above
    // and add unknown-asset receives that would otherwise disappear on restart.
    const known = new Set(transfers.map((transfer) => transfer.idx));
    transfers.push(...(await wallet.listTransfers())
      .filter((transfer) => !known.has(transfer.idx))
      .map((transfer) => ({ ...transfer, assetId: '' })));
    const burns = await this.burnStore.readAll();
    this.set({
      btcBalance,
      assets,
      burns,
      transfers: [...transfers].sort((a, b) => b.createdAt - a.createdAt || b.idx - a.idx),
      updatedAt: Date.now(),
    });
  }

  /** Local actions use the same queue as dApp requests, so native work cannot overlap. */
  private async localAction<T>(label: string, action: (wallet: RgbLibUtexoWallet) => Promise<T>) {
    if (
      !this.wallet ||
      !this.state.ready ||
      this.state.busy ||
      this.state.prompt ||
      this.state.activeRequest
    )
      return;
    this.set({ busy: true, error: '', message: `${label}…` });
    const operation = this.queue.then(async () => {
      console.info(`[Wallet] ${label}: started`);
      const result = await action(this.wallet!);
      console.info(`[Wallet] ${label}: completed`);
      return result;
    });
    this.queue = operation.catch(() => undefined);
    try {
      return await operation;
    } catch (error) {
      console.warn(`[Wallet] ${label}: failed (see Wallet screen)`);
      this.set({ error: messageOf(error), message: '' });
    } finally {
      this.set({ busy: false, refreshing: false });
    }
  }

  async refresh() {
    return this.localAction('Refresh wallet', async (wallet) => {
      this.set({ refreshing: true });
      await this.operations?.retryPersistence();
      const result = await wallet.refresh();
      await this.readWalletData();
      const failures = Object.entries(result.transfers).flatMap(([batchId, transfer]) =>
        transfer.failure ? [refreshFailureMessage(batchId, transfer.failure)] : [],
      );
      if (failures.length) {
        console.warn(`[Wallet] Refresh incomplete: ${failures.length} transfer batch(es) failed.`);
        this.set({ error: failures.join('\n'), message: 'Balances loaded, but some transfers could not refresh.' });
        return;
      }
      const pending = this.state.transfers.filter((transfer) =>
        ['Initiated', 'WaitingCounterparty', 'WaitingSafeHeight', 'WaitingBroadcast', 'WaitingConfirmations'].includes(transfer.status),
      ).length;
      this.set({ message: pending
        ? `Balances updated. ${pending} transfer${pending === 1 ? '' : 's'} still pending; check Activity for status.`
        : 'Balances and transfers updated.',
      });
    });
  }

  async generateInvoice(input: { amount: string; assetId?: string; durationMinutes: string; kind?: InvoiceKind }) {
    const kind = input.kind ?? 'blind';
    return this.localAction(kind === 'witness' ? 'Create witness receive invoice' : 'Create receive invoice', async (wallet) => {
      // A witness invoice receives on a new output of the sender's transaction
      // instead of a blinded UTXO of this wallet.
      const amountText = input.amount.trim();
      if (amountText && (!/^[1-9][0-9]*$/.test(amountText) || amountText.length > 20 || BigInt(amountText) > 18446744073709551615n))
        throw new Error('Enter a positive whole amount in base units, or leave it empty.');
      const amount = amountText ? BigInt(amountText) : undefined;
      const minutes = Number(input.durationMinutes);
      if (
        !/^[1-9][0-9]*$/.test(input.durationMinutes) ||
        !Number.isSafeInteger(minutes) ||
        minutes < MIN_INVOICE_DURATION_MINUTES ||
        minutes > 43200
      )
        throw new Error(`Invoice expiry must be between ${MIN_INVOICE_DURATION_MINUTES} and 43,200 minutes.`);
      const assetId = input.assetId || undefined;
      const asset = this.state.assets.find((item) => item.assetId === assetId);
      if (assetId && !asset)
        throw new Error('Select an asset in this wallet, or choose Any / new asset.');
      // The current BFA build rejects Fungible(amount) with a BFA schema in receive.
      // Never silently drop the user's requested asset or amount.
      if (asset?.schema === 'BFA' && amount !== undefined)
        throw new Error(
          'This BFA build requires an open amount. Leave amount empty, or select Any / new asset to request a fixed amount.',
        );
      const request = { assetId, amount, durationSeconds: minutes * 60, minConfirmations: 3 };
      const result = kind === 'witness'
        ? await wallet.witnessReceive(request)
        : await wallet.blindReceive(request);
      // Keep the generated invoice even if the subsequent balance read fails.
      this.set({
        invoice: { ...result, assetId, amount, kind, source: 'Created on this device' },
        message: 'Invoice ready. Copy or share it with the sender.',
      });
      await this.readWalletData().catch((error) => {
        this.set({ error: `Invoice created; balances could not refresh: ${messageOf(error)}` });
      });
    });
  }

  async cancelInvoice(transferIdx: number) {
    return this.localAction('Cancel receive invoice', async (wallet) => {
      const selected = this.state.transfers.find((transfer) => transfer.idx === transferIdx);
      if (!selected || !canCancelInvoice(selected))
        throw new Error('Only a receive invoice still waiting for a counterparty can be cancelled.');
      const batchTransferIdx = selected.batchTransferIdx!;
      const generation = this.generation;
      const assertCurrent = () => {
        if (this.wallet !== wallet || generation !== this.generation || !this.state.ready || this.changingNetwork)
          throw new Error('Wallet changed. Review the invoice again.');
      };
      const readTarget = async () => {
        const transfers = await wallet.listTransfers();
        assertCurrent();
        const target = transfers.find((transfer) =>
          transfer.idx === transferIdx && transfer.batchTransferIdx === batchTransferIdx);
        if (!target) throw new Error('Invoice no longer found. Refresh Activity.');
        // Keep the actual status visible even if a later balance read fails.
        this.set({ transfers: this.state.transfers.map((transfer) =>
          transfer.idx === transferIdx ? { ...target, assetId: transfer.assetId } : transfer) });
        return { target, transfers };
      };
      const assertCancellable = async () => {
        const { target, transfers } = await readTarget();
        if (!canCancelInvoice(target))
          throw new Error(`Invoice cannot be cancelled: current status is ${target.status}.`);
        // failTransfers targets a batch, not an individual transfer.
        if (transfers.filter((transfer) => transfer.batchTransferIdx === batchTransferIdx).length !== 1)
          throw new Error('This invoice shares a batch with other transfers and cannot be cancelled individually.');
      };
      await assertCancellable();
      const approved = await this.confirm('Cancel receive invoice?', 'On this device', [
        `Invoice #${transferIdx}`,
        `Network: ${this.state.network}`,
        `Asset: ${selected.assetId || 'Any / new asset'}`,
        'This marks the receive invoice as Failed and releases its reservation. The invoice can no longer be used to receive tokens.',
      ].join('\n'));
      if (!approved) {
        this.set({ message: 'Invoice kept active.' });
        return;
      }
      assertCurrent();
      await assertCancellable();
      let failure = '';
      try {
        await wallet.failTransfers({ batchTransferIdx, noAssetOnly: !selected.assetId, skipSync: false });
      } catch (error) {
        // Native can advance the transfer before refusing cancellation.
        failure = messageOf(error);
      }
      // A true return value can also mean the receive advanced during refresh.
      // Confirm Failed from native history before reporting cancellation.
      const { target } = await readTarget().catch((error) => {
        throw new Error(`Could not verify cancellation. Refresh Activity: ${messageOf(error)}`);
      });
      const cancelled = target.status === 'Failed';
      if (cancelled) {
        const invoice = this.state.invoice;
        if (invoice && (invoice.batchTransferIdx === batchTransferIdx ||
          invoice.invoice === target.invoiceString ||
          (!!invoice.recipientId && invoice.recipientId === target.recipientId)))
          this.set({ invoice: null });
      }
      this.set({
        message: cancelled
          ? `Invoice #${transferIdx} cancelled (Failed). Receive reservation released.`
          : `Invoice #${transferIdx} was not cancelled. Current status: ${target.status}.`,
        error: cancelled ? '' : failure,
      });
      await this.readWalletData().catch((error) => {
        this.set({ error: `${cancelled ? 'Invoice cancelled' : 'Invoice status checked'}; balances could not refresh: ${messageOf(error)}` });
      });
    });
  }

  async prepareReceive(mode: 'ensure' | 'additional' = 'ensure') {
    return this.localAction('Prepare RGB UTXOs', async (wallet) => {
      const generation = this.generation;
      if (mode === 'additional') {
        const approved = await this.confirm('Create additional RGB UTXOs?', 'On this device', [
          `Network: ${this.state.network}`,
          'Create up to 4 new UTXOs of 1,000 sats each, even if existing outputs still have allocation slots.',
          'This moves BTC within your wallet and pays a Bitcoin network fee at 2 sat/vB.',
        ].join('\n'));
        if (!approved) {
          this.set({ message: 'UTXO creation cancelled.' });
          return;
        }
        if (this.wallet !== wallet || generation !== this.generation || !this.state.ready || this.changingNetwork)
          throw new Error('Wallet changed. Review UTXO creation again.');
      }
      let created: number;
      try {
        created = await wallet.createUtxos({ upTo: mode === 'ensure', num: 4, size: 1000, feeRate: 2 });
      } catch (error) {
        // The code is on the cause (both bridges); only the iOS message names it.
        const allocated = hasRgbLibVariant(error, 'AllocationsAlreadyAvailable') || messageOf(error) === 'AllocationsAlreadyAvailable';
        if (mode !== 'ensure' || !allocated) throw error;
        // A count of outputs with allocation slots does not ensure enough empty
        // outputs or BTC for a burn. Never silently retry with an extra transaction.
        this.set({ message: 'At least 4 UTXOs already have allocation slots. A burn may still need additional empty outputs or BTC for fees. Use Create 4 additional UTXOs in Tools.' });
        await this.readWalletData().catch((readError) => {
          this.set({ error: `Could not refresh balances: ${messageOf(readError)}` });
        });
        return;
      }
      this.set({ message: `${created} RGB UTXO${created === 1 ? '' : 's'} created. Wait for confirmation, then refresh the wallet.` });
      await this.readWalletData().catch((error) => {
        this.set({ error: `UTXOs created; balances could not refresh: ${messageOf(error)}` });
      });
    });
  }

  async burnAsset(input: LocalBurnInput) {
    // Copy form data before joining the shared native-operation queue.
    const form = { ...input };
    return this.localAction('Burn tokens', async (wallet) => {
      if (!this.state.burnAvailable || !this.operations)
        throw new Error('Burn is unavailable with this native build or network configuration.');
      const generation = this.generation;
      const operations = this.operations;
      const asset = this.state.assets.find((item) => item.assetId === form.assetId);
      const { params, metadata } = prepareLocalBurn(form, asset, this.state.network, this.profile.burnDestinationRoutes(this.state.network));
      const assertCurrent = () => {
        if (this.wallet !== wallet || generation !== this.generation || !this.state.ready || this.changingNetwork)
          throw new Error('Wallet changed. Review the burn again.');
      };
      await operations.retryPersistence();
      if ((await operations.records()).some((record) => record.state === 'pending'))
        throw new Error('A previous burn has an unresolved outcome. Inspect Activity before another burn.');
      const capabilities = await wallet.getBfaCapabilities();
      if (!capabilities.burn || !capabilities.consignment)
        throw new Error('Native burn and proof export are unavailable.');
      assertBurnBalance(params.amount, (await wallet.getAssetBalance(params.assetId)).spendable);
      assertCurrent();
      const approved = await this.confirm('Burn tokens?', 'On this device', [
        `Asset: ${asset!.ticker || asset!.name}`,
        `Asset ID: ${params.assetId}`,
        `Amount: ${formatBurnAmount(params.amount, asset!.precision)} (${params.amount} base units)`,
        `RGB network: ${metadata.network}`,
        `Payout network: ${payoutChainLabel(metadata.burnDestination.chainId)} (${metadata.burnDestination.chainId})`,
        `Payout address: ${metadata.burnDestination.address}`,
        `Payout endpoint: ${metadata.burnDestination.dstEid || 'direct'}`,
        `BTC fee rate: ${params.feeRate} sat/vB`,
        `Confirmations: ${params.minConfirmations}`,
        'This permanently burns tokens. The proof stays in your wallet. Submit it on the bridge website to request the payout.',
      ].join('\n'));
      if (!approved) {
        this.set({ message: 'Burn cancelled.' });
        return;
      }
      assertCurrent();
      // Recheck after approval; a displayed balance is not a reservation.
      assertBurnBalance(params.amount, (await wallet.getAssetBalance(params.assetId)).spendable);
      const record = await operations.execute(params, metadata, assertCurrent);
      this.set({ message: 'Burn broadcast. The proof is saved in your wallet; request the payout on the bridge website.' });
      await this.readWalletData().catch((error) => {
        this.set({ error: `Burn broadcast; balances could not refresh: ${messageOf(error)}` });
      });
      return record;
    });
  }

  private enqueue<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action);
    this.queue = result.catch(() => undefined);
    return result;
  }

  async pair(input: string) {
    if (!this.state.ready) throw new Error('Open your wallet first.');
    if (this.state.busy || this.state.prompt || this.state.activeRequest || this.pairing)
      throw new Error('Wait for the current wallet operation to finish.');
    this.pairing = true;
    try {
      return await this.connection.pair(input);
    } finally {
      this.pairing = false;
    }
  }
  async disconnect(topic: string) {
    return this.connection.disconnect(topic);
  }

  private provider(context: WalletConnectWalletContext) {
    if (!this.wallet || !this.state.ready || this.changingNetwork)
      throw new Error('Wallet is not ready');
    if (context.network !== this.state.network) throw new Error('Website network does not match the wallet.');
    const generation = this.generation;
    return createDemoRgbProvider(this.wallet, {
      context,
      burn: { operations: this.operations!, destinationRoutes: this.profile.burnDestinationRoutes(this.state.network) },
      burnEnabled: this.state.burnAvailable,
      confirm: (request: WebRgbApproval) => {
        const other = approvalText(request, this.state.network);
        if (other)
          return this.confirm(other.title, request.origin, other.details, Date.now() + 240_000, context.requestSignal);
        const isBurn = request.method === 'burnAsset';
        const isProof = request.method === 'getConsignment';
        // The SDK has already checked this destination against the profile's routes.
        const destination = request.params.burnDestination as
          | { version: 1; chainId: string; address: string; dstEid: number }
          | undefined;
        const details = isBurn
          ? `Asset: ${request.params.assetId}\nAmount: ${request.params.amount} base units\nRGB network: ${this.state.network}\nPayout network: ${destination && payoutChainLabel(destination.chainId)} (${destination?.chainId})\nPayout address: ${destination?.address}\nPayout endpoint: ${destination?.dstEid || 'direct'}\nBTC fee rate: ${request.params.feeRate} sat/vB\nConfirmations: ${request.params.minConfirmations}\nThis permanently burns tokens and allows this website to receive the burn proof.`
          : isProof
            ? `Share the burn proof and its asset history with this website?\nAsset: ${request.params.assetId}\nTransaction: ${request.params.txid}`
            : `Asset: ${request.params.assetId ?? 'Any asset (including a new asset)'}\nAmount: ${request.params.amount ?? 'Any amount'} base units\nNetwork: ${this.state.network}\nConfirmations: ${request.params.minConfirmations}\nExpires in: ${request.params.durationSeconds} seconds`;
        return this.confirm(
          isBurn ? 'Burn tokens?' : isProof ? 'Share burn proof?' : 'Create RGB receive invoice?',
          request.origin,
          details,
          Date.now() + 240_000,
          context.requestSignal,
        );
      },
      run: (method, args, action) =>
        this.enqueue(async () => {
          if (generation !== this.generation || this.changingNetwork || !this.state.ready)
            throw new Error('Wallet network changed. Reconnect the website.');
          const wireMethod = `rgb_${method}`;
          const noteworthy = ['blindReceive', 'witnessReceive', 'burnAsset', 'getConsignment', 'createUtxos', 'cancelReceive', 'signPsbt'].includes(method);
          this.set({ activeRequest: wireMethod });
          try {
            context.assertAuthorized();
            if (noteworthy) console.info(`[Wallet] ${method}: awaiting approval/execution`);
            const result = await action();
            if (method === 'blindReceive' || method === 'witnessReceive') {
              const invoice = result as { invoice: string; expirationTimestamp?: number };
              const receive = args[0] as { assetId?: string; amount?: number } | undefined;
              this.set({
                invoice: { ...invoice, ...receive, source: `Sent to ${context.origin}` },
                message: 'Invoice created for Mint UI.',
              });
            }
            if (noteworthy) {
              this.set({ lastRequest: { method: wireMethod, status: 'completed' } });
              console.info(`[Wallet] ${method}: completed; returning result`);
            }
            if (['blindReceive', 'witnessReceive', 'burnAsset', 'getTransferStatus', 'getReceivedMint', 'createUtxos', 'cancelReceive', 'refresh'].includes(method)) {
              await this.readWalletData().catch((error) => {
                this.set({
                  error: `Operation completed; balances could not refresh: ${messageOf(error)}`,
                });
              });
            }
            return result;
          } catch (error) {
            this.set({
              lastRequest: { method: wireMethod, status: 'failed', error: messageOf(error) },
            });
            console.warn(`[Wallet] ${method}: failed (see Wallet screen)`);
            throw error;
          } finally {
            this.set({ activeRequest: '' });
          }
        }),
    });
  }
}

// Fast Refresh can evaluate this module again without resetting Hermes.
// Preserve the wallet, Core and listeners together until a full app reload.
const runtime = globalThis as typeof globalThis & {
  __utexoDemoRgbLibWallet?: DemoWalletService;
};
export const rgbLibWallet = (runtime.__utexoDemoRgbLibWallet ??= new DemoWalletService(rgbLibProfile));
