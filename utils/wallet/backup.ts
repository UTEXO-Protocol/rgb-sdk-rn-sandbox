import { walletSettingMismatchMessage } from './errors';

/** What to show for a failed backup or restore. Only the code decides; nothing is retried. */
export function backupErrorMessage(error: unknown): string {
  const mismatch = walletSettingMismatchMessage(error);
  if (mismatch) return mismatch;
  const { code, cause } = (error ?? {}) as { code?: unknown; cause?: { code?: unknown } };
  // rgb-lib's own error name is only on the cause; the SDK code is NATIVE_ERROR.
  if (cause?.code === 'RGB_LIB_WrongPassword') return 'Wrong backup password.';
  switch (code) {
    case 'VSS_VERSION_CONFLICT':
      return 'Cloud backup not replaced: the server has a version this device did not upload or restore. ' +
        'New changes on this device are not backed up to the cloud, and retrying will not help. ' +
        'Restore from cloud takes the server copy and discards changes that exist only on this device.';
    case 'VSS_BACKUP_NOT_FOUND':
      return 'There is no cloud backup for this wallet.';
    case 'VSS_NETWORK':
      return 'The cloud backup server did not respond. Try again later.';
    case 'VSS_AUTH':
      return 'The cloud backup server refused this wallet.';
    case 'INVALID_BACKUP':
      return 'The cloud backup could not be opened by this wallet.';
    default:
      return error instanceof Error ? error.message : 'Backup failed';
  }
}
