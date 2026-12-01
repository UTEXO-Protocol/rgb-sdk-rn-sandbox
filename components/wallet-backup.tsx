import { useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';
import { AppColors as C } from '@/constants/theme';
import { type DemoWalletService, type DemoWalletState } from '@/utils/wallet';
import { WalletButton } from './wallet-button';

export function WalletBackup({ state, wallet, disabled }: {
  state: DemoWalletState; wallet: DemoWalletService; disabled: boolean;
}) {
  const [password, setPassword] = useState('');
  const cloud = state.cloudBackup;

  const confirmRestore = (source: Parameters<DemoWalletService['restoreBackup']>[1]) => {
    const network = state.network;
    Alert.alert(
      source.from === 'cloud' ? 'Restore from cloud?' : 'Restore password backup?',
      'This replaces the RGB data on this device. Changes made after that backup are lost, including assets received since. Connected websites are disconnected. If the restore fails, the current wallet stays.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Restore', style: 'destructive', onPress: () => { void wallet.restoreBackup(network, source); } },
      ],
    );
  };

  return <View style={styles.group}>
    <Text style={styles.heading}>Cloud backup (VSS)</Text>
    <Text style={styles.text}>Encrypted with keys from your recovery phrase; no password. Nothing is uploaded automatically: back up after each change.</Text>
    {cloud && <View style={styles.group}>
      <Text style={styles.label}>{cloud.backupExists ? `Server version: ${cloud.serverVersion}` : 'No backup on the server'}</Text>
      <Text style={styles.text}>{cloud.backupRequired
        ? 'This device has changes since its last backup.'
        : 'No changes since the last backup. A password backup counts too, so this does not mean the cloud is up to date.'}</Text>
      {!!cloud.lastBackupError && <Text selectable style={styles.error}>Last upload failed: {cloud.lastBackupError}</Text>}
    </View>}
    <WalletButton title="Back up to cloud" disabled={disabled} onPress={() => { void wallet.backupToCloud(); }} />
    <WalletButton title="Check cloud backup" disabled={disabled} onPress={() => { void wallet.checkCloudBackup(); }} />
    <Text style={styles.hint}>Checking downloads the whole backup.</Text>
    <WalletButton title="Restore from cloud" destructive disabled={disabled}
      onPress={() => confirmRestore({ from: 'cloud' })} />

    <View style={styles.section}>
      <Text style={styles.heading}>Password backup</Text>
      <Text style={styles.text}>{state.backupSavedAt
        ? `Last saved on this device: ${new Date(state.backupSavedAt).toLocaleString()}`
        : 'No password backup on this device.'}</Text>
      <TextInput accessibilityLabel="Backup password" value={password} onChangeText={setPassword}
        placeholder="Backup password" placeholderTextColor={C.textTertiary} secureTextEntry
        autoCapitalize="none" autoCorrect={false} autoComplete="off" textContentType="oneTimeCode"
        editable={!disabled} style={styles.input} />
      <WalletButton title="Save password backup" disabled={disabled || !password}
        onPress={() => { void wallet.savePasswordBackup(password); }} />
      <WalletButton title="Restore password backup" destructive disabled={disabled || !password || !state.backupSavedAt}
        onPress={() => confirmRestore({ from: 'file', password })} />
      <Text style={styles.hint}>The demo keeps this file in its own storage. Delete wallet and uninstalling the app remove it. The password cannot be recovered.</Text>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  group: { gap: 12 },
  section: { gap: 12, borderTopWidth: 1, borderColor: C.border, paddingTop: 14 },
  heading: { color: C.textPrimary, fontSize: 18, fontWeight: '600' },
  text: { color: C.textSecondary, fontSize: 14, lineHeight: 21 },
  label: { color: C.textPrimary, fontSize: 14, fontWeight: '500' },
  hint: { color: C.textSecondary, fontSize: 12, lineHeight: 18 },
  error: { color: C.error, fontSize: 14, lineHeight: 21 },
  input: { color: C.textPrimary, backgroundColor: C.bgInput, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: C.border, minHeight: 46 },
});
