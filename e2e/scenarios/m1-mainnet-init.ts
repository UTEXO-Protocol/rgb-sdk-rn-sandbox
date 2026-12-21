/**
 * Scenario M1 — a mainnet wallet initializes with the demo's own settings.
 *
 * Opt-in (`--only M1`): it needs internet and contacts the mainnet indexer
 * and RGB proxy the demo is configured with (the SDK defaults unless
 * `.env.local` overrides them). It needs no regtest stack and spends nothing.
 *
 * The wallet is a throwaway one: a fresh mnemonic, held only in memory, and a
 * fresh directory, deleted at the end. It never reads or writes the wallet the
 * app saves for mainnet (SecureStore), so a real wallet on the device is safe.
 * The engine gets exactly the parameters the app uses (`rgbLibEngineParams`).
 */
import { CallbackRgbLibRnKeyProvider, RgbLibRn, generateKeys } from '@utexo/rgb-sdk-rn';
import { UTEXOWallet } from '@utexo/rgb-sdk';
import * as FileSystem from 'expo-file-system/legacy';

import { MAINNET_INDEXER_URL, MAINNET_PROXY_ENDPOINT } from '../../utils/env';
import { buildRgbLibConfig, rgbLibEngineParams } from '../../utils/wallet/rgb-lib-node';
import { assert, assertEq, type makeStep } from '../harness';
import { freshDir } from '../rgb-lib-harness';

export async function scenarioM1(step: ReturnType<typeof makeStep>): Promise<void> {
  const config = await step('the demo has a valid mainnet configuration', async () => {
    const built = buildRgbLibConfig('mainnet');
    assertEq(built.network, 'mainnet', 'network');
    return built;
  }, (c) => ({
    // Whether the endpoints are the defaults; .env.local values are not printed.
    defaultIndexer: c.unlockParams.indexerUrl === MAINNET_INDEXER_URL,
    defaultProxy: c.unlockParams.proxyEndpoint === MAINNET_PROXY_ENDPOINT,
    allowRecklessSchemas: c.allowRecklessSchemas,
    vss: !!c.vssUrl,
  }));

  const directory = await freshDir('mainnet_m1');
  const { mnemonic } = await generateKeys('mainnet');
  const wallet = new UTEXOWallet({
    engine: new RgbLibRn(rgbLibEngineParams('mainnet', directory), new CallbackRgbLibRnKeyProvider(async () => mnemonic)),
  });

  try {
    await step('init opens a mainnet wallet', async () => {
      await wallet.init();
      assertEq(wallet.getNetwork(), 'mainnet', 'getNetwork');
      const identity = await wallet.getWalletIdentity();
      assertEq(identity.protocol, 'RGB_L1', 'identity.protocol');
      assertEq(identity.network, 'mainnet', 'identity.network');
      return identity;
    }, (identity) => ({ network: identity.network, protocol: identity.protocol }));

    await step('schemas follow allowRecklessSchemas', async () => {
      const caps = await wallet.getBfaCapabilities();
      // Without allowRecklessSchemas rgb-lib opens a mainnet wallet with NIA, UDA and CFA only.
      assertEq(caps.bfa, config.allowRecklessSchemas, 'getBfaCapabilities().bfa');
      return caps;
    }, (caps) => caps);

    await step('getAddress gives a mainnet taproot address', async () => {
      const address = await wallet.getAddress();
      assert(address.startsWith('bc1p'), `mainnet taproot address expected, got prefix ${address.slice(0, 4)}`);
      return address;
    }, () => ({ prefix: 'bc1p' }));

    await step('goes online: the mainnet indexer and proxy answer', async () => {
      // The first online read connects (goOnline) with the demo's endpoints.
      const balance = await wallet.getBtcBalance();
      for (const [kind, sats] of Object.entries(balance))
        assertEq(sats.settled + sats.future + sats.spendable, 0, `${kind} balance of a new wallet`);
      const groups = await wallet.listAssets();
      const count = Object.values(groups).reduce((n, list) => n + ((list as unknown[] | undefined)?.length ?? 0), 0);
      assertEq(count, 0, 'assets of a new wallet');
      return balance;
    }, (balance) => balance);
  } finally {
    await step('dispose and delete the throwaway wallet', async () => {
      if (!wallet.isDisposed()) await wallet.dispose();
      assert(wallet.isDisposed(), 'isDisposed() is false after dispose()');
      await FileSystem.deleteAsync(`file://${directory}`, { idempotent: true });
    });
  }
}
