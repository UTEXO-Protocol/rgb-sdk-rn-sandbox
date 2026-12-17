import { findWalletSettingMismatch } from '@utexo/rgb-sdk-core';

/**
 * The wallet on this device was saved with another setting than the one it was
 * opened with (WALLET_SETTING_MISMATCH). The demo passes no address-reuse
 * setting, so the stored one is adopted; this explains it if it ever happens.
 */
export function walletSettingMismatchMessage(error: unknown): string | undefined {
  const mismatch = findWalletSettingMismatch(error);
  if (!mismatch) return undefined;
  return `Wallet setting mismatch: the saved wallet has ${mismatch.setting} = ${mismatch.expected}, ` +
    `but it was opened with ${mismatch.provided}. Nothing was changed. ` +
    'Open it with the saved setting, or restore it into a new wallet.';
}

/** The text to show for a failed wallet operation. */
export function walletErrorMessage(error: unknown, fallback = 'Wallet operation failed'): string {
  return walletSettingMismatchMessage(error) ?? (error instanceof Error ? error.message : fallback);
}
