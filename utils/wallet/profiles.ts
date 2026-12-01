import type { BurnDestinationRoute } from '@utexo/rgb-sdk/webrgb';
import type { RgbLibUtexoWallet } from './wallets';
import type { DemoWalletNetwork } from '../env';
import type { ConnectionProfile } from './connection';
import {
  deleteSavedRgbLibWallet, describeRgbLibConfiguration, latestRgbLibBackup, openSavedRgbLibWallet,
  restoreRgbLibFromCloud, restoreRgbLibFromFile, saveRgbLibBackup,
} from './rgb-lib-node';

export interface WalletProfile {
  networkKey: string;
  connection: ConnectionProfile;
  describe(network: DemoWalletNetwork): string;
  open(network: DemoWalletNetwork, stopped?: RgbLibUtexoWallet): Promise<{
    wallet: RgbLibUtexoWallet; address: string; account: string;
  }>;
  /** Remove this profile's persisted data after its SDK handles have closed. */
  deleteSaved(network: DemoWalletNetwork): Promise<void>;
  /** The restores need every SDK handle of the profile closed. */
  backup: {
    latest(network: DemoWalletNetwork): Promise<{ savedAt: number } | null>;
    save(network: DemoWalletNetwork, wallet: RgbLibUtexoWallet, password: string): Promise<void>;
    restoreFromCloud(network: DemoWalletNetwork): Promise<void>;
    restoreFromFile(network: DemoWalletNetwork, password: string): Promise<void>;
  };
  burnEnabled(network: DemoWalletNetwork): boolean;
  burnDestinationRoutes(network: DemoWalletNetwork): readonly BurnDestinationRoute[];
}

export const rgbLibProfile: WalletProfile = {
  networkKey: 'utexo-demo-wallet-network-v1-RGB_L1',
  connection: {
    storagePrefix: 'utexo-demo-wallet-webrgb-v2-RGB_L1',
    name: 'UTEXO Demo RGB Lib',
    redirect: 'myapp://rgb-lib',
  },
  describe: describeRgbLibConfiguration,
  open: openSavedRgbLibWallet,
  deleteSaved: deleteSavedRgbLibWallet,
  backup: {
    latest: latestRgbLibBackup,
    save: saveRgbLibBackup,
    restoreFromCloud: restoreRgbLibFromCloud,
    restoreFromFile: restoreRgbLibFromFile,
  },
  // The demo bridge routes cover utexo and regtest only.
  burnEnabled: (network) => network === 'utexo' || network === 'regtest',
  // Deployment routes shared with utexo-bridge-fe; never supplied by the dApp.
  burnDestinationRoutes: (network) => network === 'regtest'
    ? [{ chainId: 'eip155:31337', dstEid: 0 }]
    : [
        { chainId: 'eip155:42161', dstEid: 0 },
        { chainId: 'eip155:1', dstEid: 30101 },
        { chainId: 'eip155:137', dstEid: 30109 },
        { chainId: 'eip155:9745', dstEid: 30383 },
        { chainId: 'tron:728126428', dstEid: 30420 },
      ],
};
