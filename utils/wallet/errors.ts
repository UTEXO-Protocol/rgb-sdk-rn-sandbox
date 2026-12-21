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

/**
 * Whether `value` names the rgb-lib error `variant`: `RGB_LIB_<Variant>` from
 * rgb-sdk-rn (both bridges), or the bare variant name.
 */
function isRgbLibVariant(value: unknown, variant: string): boolean {
  return value === variant || value === `RGB_LIB_${variant}`;
}

/**
 * Whether rgb-lib's error `variant` is in the cause chain. rgb-sdk-rn keeps the
 * native code on the cause (`code`, or `rejection.code` for a plain rejection);
 * no SDK exports a check for it yet. Check the code, not the message: the iOS
 * bridge puts the variant name in the message, the Android one does not.
 */
export function hasRgbLibVariant(error: unknown, variant: string): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current && typeof current === 'object'; depth += 1) {
    const value = current as { code?: unknown; rejection?: { code?: unknown } | null; cause?: unknown };
    if (isRgbLibVariant(value.code, variant) || isRgbLibVariant(value.rejection?.code, variant)) return true;
    current = value.cause;
  }
  return false;
}

/**
 * rgb-lib 0.3.0-beta.9 gives IFA and BFA new schema ids and cannot read the
 * ones of 0.3.0-beta.8 (UnknownRgbSchema). It reads them from an invoice or a
 * transfer a counterparty made: a wallet still on beta.8 created it.
 */
const UNKNOWN_RGB_SCHEMA_TEXT =
  'uses an IFA or BFA asset from an older wallet version (rgb-lib 0.3.0-beta.8), which this version cannot read. ' +
  'The other wallet must update to rgb-lib 0.3.0-beta.9. NIA, CFA and UDA are not affected.';

/** The text for an operation that rejected with UnknownRgbSchema (for example decoding an invoice). */
export function unknownRgbSchemaMessage(error: unknown): string | undefined {
  if (!hasRgbLibVariant(error, 'UnknownRgbSchema')) return undefined;
  return `This invoice or transfer ${UNKNOWN_RGB_SCHEMA_TEXT}`;
}

/** One line for a transfer batch that `refresh` could not update; rgb-lib reports these per batch. */
export function refreshFailureMessage(batchId: string, failure: { name: string; message: string }): string {
  if (isRgbLibVariant(failure.name, 'UnknownRgbSchema'))
    // rgb-lib rolls such a transfer back, so every refresh reports it again. It
    // can be failed only once its invoice has expired, and not at all once it
    // waits for confirmations.
    return `Batch ${batchId}: this transfer ${UNKNOWN_RGB_SCHEMA_TEXT} ` +
      'Every refresh reports it again. While it still waits for the sender, you can cancel the invoice once it has expired.';
  return `Batch ${batchId}: ${failure.name}: ${failure.message}`;
}

/** The text to show for a failed wallet operation. */
export function walletErrorMessage(error: unknown, fallback = 'Wallet operation failed'): string {
  return walletSettingMismatchMessage(error) ?? unknownRgbSchemaMessage(error) ??
    (error instanceof Error ? error.message : fallback);
}
