import { Pressable, StyleSheet, Text } from 'react-native';
import { AppColors as C } from '@/constants/theme';

export function WalletButton({ title, onPress, disabled = false, destructive = false }: {
  title: string; onPress: () => void; disabled?: boolean; destructive?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }}
    disabled={disabled} onPress={onPress} style={[styles.button, destructive && styles.destructiveButton, disabled && styles.disabled]}>
    <Text style={[styles.buttonText, destructive && styles.error]}>{title}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  button: { backgroundColor: C.primaryBg, borderColor: C.primary, borderWidth: 1, padding: 13, borderRadius: 8, alignItems: 'center' },
  buttonText: { color: C.textPrimary, fontWeight: '600', fontSize: 14 },
  destructiveButton: { backgroundColor: 'transparent', borderColor: C.error },
  disabled: { opacity: 0.4 },
  error: { color: C.error, lineHeight: 21 },
});
