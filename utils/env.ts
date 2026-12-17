export const DEMO_WALLET_NETWORKS = [
  { id: 'utexo', label: 'Utexo signet', short: 'Utexo', hint: 'signet' },
  { id: 'signet', label: 'Public signet', short: 'Signet', hint: 'public' },
  { id: 'regtest', label: 'Local regtest', short: 'Regtest', hint: 'local' },
  { id: 'mainnet', label: 'Mainnet', short: 'Mainnet', hint: 'real BTC' },
] as const;
export type DemoWalletNetwork = (typeof DEMO_WALLET_NETWORKS)[number]['id'];
export const isDemoWalletNetwork = (value: unknown): value is DemoWalletNetwork =>
  value === 'utexo' || value === 'signet' || value === 'regtest' || value === 'mainnet';

/** Public signet endpoints, the same as the SDK defaults; the proxy implements protocol 1.0. */
export const PUBLIC_SIGNET_INDEXER_URL = 'ssl://stage.electrs-signet.mint.utexo.com:60602';
export const PUBLIC_SIGNET_PROXY_ENDPOINT = 'rpcs://sandbox.rgb-proxy.utexo.com/json-rpc';

/** Mainnet endpoints, the same as the SDK defaults. */
export const MAINNET_INDEXER_URL = 'ssl://electrum.iriswallet.com:50003';
export const MAINNET_PROXY_ENDPOINT = 'rpcs://rgb-proxy.utexo.com/json-rpc';
