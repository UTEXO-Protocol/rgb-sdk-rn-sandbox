import { Tabs } from 'expo-router';
import React, { useSyncExternalStore } from 'react';

import { HapticTab } from '@/components/haptic-tab';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { AppColors } from '@/constants/theme';
import { rgbLibWallet } from '@/utils/wallet';

export default function TabLayout() {
  const rgb = useSyncExternalStore(rgbLibWallet.subscribe, rgbLibWallet.snapshot, rgbLibWallet.snapshot);
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarButton: HapticTab,
        tabBarActiveTintColor: AppColors.primary,
        tabBarInactiveTintColor: AppColors.textTertiary,
        tabBarStyle: {
          backgroundColor: AppColors.bgCard,
          borderTopColor: AppColors.border,
          borderTopWidth: 1,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
          letterSpacing: 0.3,
        },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Docs',
          tabBarIcon: ({ color }) => <IconSymbol size={26} name="book.fill" color={color} />,
        }}
      />
      <Tabs.Screen
        name="rgb-lib"
        options={{
          title: 'RGB Lib',
          tabBarBadge: rgb.prompt ? '!' : undefined,
          tabBarIcon: ({ color }) => <IconSymbol size={26} name="wallet.bifold.fill" color={color} />,
        }}
      />
    </Tabs>
  );
}
