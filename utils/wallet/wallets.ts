import type { UTEXOWallet } from '@utexo/rgb-sdk';
import type { RgbLibRn } from '@utexo/rgb-sdk-rn';

/** The @utexo/rgb-sdk facade over the @utexo/rgb-sdk-rn engine. */
export type RgbLibUtexoWallet = UTEXOWallet<RgbLibRn>;
