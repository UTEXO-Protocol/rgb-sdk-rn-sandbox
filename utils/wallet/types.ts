import type { VssBackupInfo, WalletTransfer } from '@utexo/rgb-sdk-core';
import type { BurnOperationRecord } from '@utexo/rgb-sdk/webrgb';
import type { RgbLibUtexoWallet } from './wallets';
import type { DemoWalletNetwork } from '../env';
import type { WalletConnectSession } from '@utexo/webrgb-walletconnect';

export type InvoiceKind = 'blind' | 'witness';

export type WalletPrompt = {
  title: string;
  origin: string;
  details: string;
  expiresAt: number;
  resolve: (approved: boolean) => void;
};
export type DemoWalletState = {
  ready: boolean;
  busy: boolean;
  address: string;
  network: DemoWalletNetwork;
  networkLoaded: boolean;
  initializationDetails: string | null;
  sessions: WalletConnectSession[];
  prompt: WalletPrompt | null;
  error: string;
  message: string;
  invoice: {
    invoice: string;
    assetId?: string;
    /** Base units: bigint from this device, a number from a WebRGB request. */
    amount?: number | bigint;
    expirationTimestamp?: number | null;
    batchTransferIdx?: number;
    recipientId?: string;
    /** Blind (default) or witness receive. */
    kind?: InvoiceKind;
    source: string;
  } | null;
  btcBalance: Awaited<ReturnType<RgbLibUtexoWallet['getBtcBalance']>> | null;
  assets: WalletAsset[];
  transfers: (WalletTransfer & { assetId: string })[];
  updatedAt: number | null;
  refreshing: boolean;
  activeRequest: string;
  lastRequest: { method: string; status: 'completed' | 'failed'; error?: string } | null;
  burnAvailable: boolean;
  burns: BurnOperationRecord[];
  /** The last cloud backup check or upload of this session. */
  cloudBackup: VssBackupInfo | null;
  /** When the newest password backup on this device was saved. */
  backupSavedAt: number | null;
};

export type WalletAsset = {
  assetId: string;
  name: string;
  /** Absent when the asset has none: CFA, and IFA or BFA issued without one. */
  ticker?: string;
  schema: string;
  precision: number;
  /** RGB amounts in base units (u64). */
  balance: { spendable: bigint; settled: bigint; future: bigint };
};
