import { useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';


import { AppColors } from '@/constants/theme';

// ─── Data ────────────────────────────────────────────────────────────────────

type Item = {
  name: string;
  sig: string;   // compact TypeScript signature: "(params) → ReturnType"
  desc: string;
};

type Section = {
  title: string;
  items: Item[];
};

const SDK_SECTIONS: Section[] = [
  {
    title: '@utexo/rgb-sdk · wallet',
    items: [
      { name: 'new UTEXOWallet()', sig: '({ engine }) → UTEXOWallet<RgbLibRn>', desc: 'The facade over an engine the app creates. It owns the engine session: call every method below on it.' },
      { name: 'init()', sig: '() → Promise<void>', desc: 'Open the local wallet. The first online call connects it with the configured endpoints.' },
      { name: 'unlock()', sig: '(params?) → Promise<void>', desc: 'Connect to the indexer and the RGB proxy now.' },
      { name: 'reinit()', sig: '(params?) → Promise<void>', desc: 'Open the wallet again after shutdown().' },
      { name: 'dispose()', sig: '() → Promise<void>', desc: 'Close the wallet for good. Alias of destroy().' },
      { name: 'getWalletIdentity()', sig: '() → Promise<WalletIdentity>', desc: 'Stable wallet ID, used for the WalletConnect account.' },
    ],
  },
  {
    title: '@utexo/rgb-sdk · bitcoin and assets',
    items: [
      { name: 'getAddress()', sig: '() → Promise<string>', desc: 'Bitcoin address of the wallet.' },
      { name: 'getBtcBalance()', sig: '() → Promise<BtcBalance>', desc: 'Vanilla and colored balance: settled, future, spendable.' },
      { name: 'createUtxos()', sig: '({ num, feeRate }) → Promise<number>', desc: 'Create UTXOs that can hold RGB assets.' },
      { name: 'listUnspents()', sig: '() → Promise<WalletUnspent[]>', desc: 'UTXOs with their RGB allocations.' },
      { name: 'listAssets()', sig: '() → Promise<ListAssets>', desc: 'RGB assets by schema.' },
      { name: 'getAssetBalance()', sig: '(assetId) → Promise<AssetBalance>', desc: 'Settled, future and spendable balance of one asset.' },
      { name: 'issueAssetNia()', sig: '(params) → Promise<AssetNIA>', desc: 'Issue a non-inflatable asset.' },
      { name: 'blindReceive()', sig: '(params) → Promise<InvoiceReceiveData>', desc: 'Invoice that receives on an existing UTXO.' },
      { name: 'witnessReceive()', sig: '(params) → Promise<InvoiceReceiveData>', desc: 'Invoice that receives on a new output of the sender transaction.' },
      { name: 'onchainSend()', sig: '(params) → Promise<OnchainSendResponse>', desc: 'Pay an RGB invoice.' },
      { name: 'listTransfers()', sig: '(assetId?) → Promise<WalletTransfer[]>', desc: 'Transfers of one asset. Without an asset ID, all transfers, but without their asset IDs.' },
      { name: 'failTransfers()', sig: '(params) → Promise<boolean>', desc: 'Fail pending transfers, for example to cancel an invoice.' },
      { name: 'refresh()', sig: '(params?) → Promise<RefreshTransfersResult>', desc: 'Update pending transfers and return what changed.' },
    ],
  },
  {
    title: '@utexo/rgb-sdk · backup',
    items: [
      { name: 'exportBackupToFile()', sig: '({ filePath, password }) → Promise<WalletBackupResponse>', desc: 'Write a password backup to a file.' },
      { name: 'backupToVss()', sig: '() → Promise<number>', desc: 'Upload the wallet state. Returns the server version. Fails with VSS_VERSION_CONFLICT when the server has a version this wallet does not know.' },
      { name: 'restoreFromVss()', sig: '(options?) → Promise', desc: 'Replace the local state with the cloud backup. Call it after init(), before the wallet connects.' },
      { name: 'getVssBackupInfo()', sig: '() → Promise<VssBackupInfo>', desc: 'Check the cloud backup.' },
    ],
  },
  {
    title: '@utexo/rgb-sdk/webrgb',
    items: [
      { name: 'WebRGB provider', sig: 'docs/wallet-integration.md', desc: 'Wallet side of WebRGB: connection requests, burns and received mints. The demo connects it to sites over WalletConnect.' },
    ],
  },
  {
    title: '@utexo/rgb-sdk-rn · engine',
    items: [
      { name: 'new RgbLibRn()', sig: '(params: RgbLibRnParams, keys) → RgbLibRn', desc: 'RGB_L1 engine over rgb-lib. Pass it to the facade and do not open or close it yourself.' },
      { name: 'CallbackRgbLibRnKeyProvider', sig: '(readMnemonic) → key provider', desc: 'Reads the mnemonic when the engine needs it. The demo keeps it in SecureStore.' },
      { name: 'generateKeys()', sig: '(network) → Promise<GeneratedKeys>', desc: 'Create a new mnemonic and its keys.' },
      { name: 'restoreBackupFromFile()', sig: '({ filePath, password, dataDir }) → Promise<WalletRestoreResponse>', desc: 'Restore a password backup into a new, empty directory. It runs before a wallet exists, so it is a function of the engine package, not a facade method.' },
    ],
  },
];

// ─── Sub-components ───────────────────────────────────────────────────────────

function VersionBadge({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <View style={styles.badge}>
      <View style={styles.badgeLabel}>
        <Text style={styles.badgeLabelText}>{label}</Text>
      </View>
      <View style={[styles.badgeValue, accent && styles.badgeValueAccent]}>
        <Text style={styles.badgeValueText} numberOfLines={1}>{value}</Text>
      </View>
    </View>
  );
}

function SectionCard({ title, items }: { title: string; items: Item[] }) {
  const [open, setOpen] = useState(false);

  return (
    <View style={styles.section}>
      <TouchableOpacity
        style={styles.sectionHeader}
        onPress={() => setOpen(v => !v)}
        activeOpacity={0.75}>
        <View style={styles.sectionHeaderLeft}>
          <View style={styles.sectionAccent} />
          <Text style={styles.sectionTitle}>{title}</Text>
        </View>
        <View style={styles.sectionHeaderRight}>
          <View style={styles.countBadge}>
            <Text style={styles.countText}>{items.length}</Text>
          </View>
          <Text style={[styles.chevron, open && styles.chevronOpen]}>›</Text>
        </View>
      </TouchableOpacity>

      {open && (
        <View style={styles.sectionBody}>
          {items.map((item, idx) => (
            <View key={item.name} style={[styles.methodRow, idx < items.length - 1 && styles.methodRowBorder]}>
              <View style={styles.methodDot} />
              <View style={styles.methodInfo}>
                <Text style={styles.methodName}>{item.name}</Text>
                <Text style={styles.methodSig}>{item.sig}</Text>
                <Text style={styles.methodDesc}>{item.desc}</Text>
              </View>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function DocsScreen() {
  const totalMethods = SDK_SECTIONS.reduce((sum, s) => sum + s.items.length, 0);

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}>

        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerTop}>
            <Text style={styles.logoText}>UTEXO</Text>
            <View style={styles.headerBadge}>
              <Text style={styles.headerBadgeText}>SDK Reference</Text>
            </View>
          </View>
          <Text style={styles.headerSubtitle}>
            API reference for the methods used in this demo.
          </Text>

          {/* Version badges */}
          <View style={styles.badgeRow}>
            <VersionBadge label="facade" value="@utexo/rgb-sdk" accent />
            <VersionBadge label="engine" value="@utexo/rgb-sdk-rn" />
          </View>

          {/* Stats bar */}
          <View style={styles.statsBar}>
            <View style={styles.statItem}>
              <Text style={styles.statValue}>{SDK_SECTIONS.length}</Text>
              <Text style={styles.statLabel}>sections</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statItem}>
              <Text style={styles.statValue}>{totalMethods}</Text>
              <Text style={styles.statLabel}>methods</Text>
            </View>
          </View>
        </View>

        {/* Hint */}
        <Text style={styles.hint}>Tap a section to expand its API</Text>

        {/* Sections */}
        {SDK_SECTIONS.map(section => (
          <SectionCard key={section.title} title={section.title} items={section.items} />
        ))}

        <View style={styles.footer}>
          <Text style={styles.footerText}>
            Open the RGB Lib tab to use these methods in a wallet.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', web: 'monospace' });

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: AppColors.bgBase,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: 40,
  },

  // Header
  header: {
    paddingTop: 24,
    paddingBottom: 20,
    gap: 12,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  logoText: {
    fontSize: 26,
    fontWeight: '800',
    color: AppColors.textPrimary,
    letterSpacing: 2,
  },
  headerBadge: {
    backgroundColor: AppColors.primaryBg,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: AppColors.borderAccent,
  },
  headerBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: AppColors.primary,
    letterSpacing: 0.5,
  },
  headerSubtitle: {
    fontSize: 14,
    color: AppColors.textSecondary,
    lineHeight: 20,
  },

  // Version badges
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  badge: {
    flexDirection: 'row',
    borderRadius: 6,
    overflow: 'hidden',
  },
  badgeLabel: {
    backgroundColor: '#374151',
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  badgeLabelText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#D1D5DB',
    fontFamily: MONO,
  },
  badgeValue: {
    backgroundColor: '#1E3A5F',
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  badgeValueAccent: {
    backgroundColor: AppColors.primaryBg,
  },
  badgeValueText: {
    fontSize: 11,
    fontWeight: '600',
    color: AppColors.primary,
    fontFamily: MONO,
  },

  // Stats bar
  statsBar: {
    flexDirection: 'row',
    backgroundColor: AppColors.bgCard,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: AppColors.border,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  statItem: {
    alignItems: 'center',
    gap: 2,
  },
  statValue: {
    fontSize: 20,
    fontWeight: '700',
    color: AppColors.textAccent,
  },
  statLabel: {
    fontSize: 11,
    color: AppColors.textTertiary,
    letterSpacing: 0.3,
  },
  statDivider: {
    width: 1,
    height: 28,
    backgroundColor: AppColors.border,
  },

  // Hint
  hint: {
    fontSize: 12,
    color: AppColors.textTertiary,
    marginBottom: 10,
    letterSpacing: 0.2,
  },

  // Section card
  section: {
    backgroundColor: AppColors.bgCard,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: AppColors.border,
    marginBottom: 10,
    overflow: 'hidden',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  sectionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  sectionAccent: {
    width: 3,
    height: 18,
    borderRadius: 2,
    backgroundColor: AppColors.primary,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: AppColors.textPrimary,
    letterSpacing: 0.1,
  },
  sectionHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  countBadge: {
    backgroundColor: AppColors.primaryBg,
    borderRadius: 10,
    paddingHorizontal: 7,
    paddingVertical: 2,
    minWidth: 24,
    alignItems: 'center',
  },
  countText: {
    fontSize: 11,
    fontWeight: '700',
    color: AppColors.primary,
  },
  chevron: {
    fontSize: 20,
    color: AppColors.textTertiary,
    transform: [{ rotate: '0deg' }],
    lineHeight: 22,
  },
  chevronOpen: {
    transform: [{ rotate: '90deg' }],
    color: AppColors.primary,
  },

  // Section body
  sectionBody: {
    borderTopWidth: 1,
    borderTopColor: AppColors.borderSubtle,
  },
  methodRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
  },
  methodRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: AppColors.borderSubtle,
  },
  methodDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: AppColors.primary,
    marginTop: 7,
  },
  methodInfo: {
    flex: 1,
    gap: 2,
  },
  methodName: {
    fontSize: 13,
    fontWeight: '700',
    color: AppColors.textPrimary,
    fontFamily: MONO,
  },
  methodSig: {
    fontSize: 11,
    color: AppColors.textTertiary,
    fontFamily: MONO,
    lineHeight: 16,
  },
  methodDesc: {
    fontSize: 12,
    color: AppColors.textSecondary,
    lineHeight: 17,
    marginTop: 1,
  },

  // Footer
  footer: {
    marginTop: 24,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: AppColors.border,
  },
  footerText: {
    fontSize: 13,
    color: AppColors.textTertiary,
    textAlign: 'center',
    lineHeight: 19,
  },
});
