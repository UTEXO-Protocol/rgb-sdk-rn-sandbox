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

/** Whether rgb-lib's variant name, somewhere in the cause chain, is `variant`. */
function hasRgbLibVariant(error: unknown, variant: string): boolean {
  const code = `RGB_LIB_${variant}`;
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current && typeof current === 'object'; depth += 1) {
    const value = current as { code?: unknown; rejection?: { code?: unknown } | null; cause?: unknown };
    if (value.code === code || value.rejection?.code === code) return true;
    current = value.cause;
  }
  return false;
}

/**
 * The wallet holds an IFA or BFA asset from rgb-lib 0.3.0-beta.8. rgb-lib
 * 0.3.0-beta.9 gives IFA and BFA new schema ids and cannot read the old ones
 * (UnknownRgbSchema); there is no migration.
 */
export function unknownRgbSchemaMessage(error: unknown): string | undefined {
  if (!hasRgbLibVariant(error, 'UnknownRgbSchema')) return undefined;
  return 'This wallet has an IFA or BFA asset from an older version (rgb-lib 0.3.0-beta.8) ' +
    'that this version cannot read. There is no migration. NIA, CFA and UDA assets are not affected. ' +
    'To keep the asset, open this wallet in an app that still uses rgb-lib 0.3.0-beta.8 and send it to a wallet that stays on that version.';
}

/** The text to show for a failed wallet operation. */
export function walletErrorMessage(error: unknown, fallback = 'Wallet operation failed'): string {
  return walletSettingMismatchMessage(error) ?? unknownRgbSchemaMessage(error) ??
    (error instanceof Error ? error.message : fallback);
}
