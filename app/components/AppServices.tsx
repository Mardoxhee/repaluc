'use client';

import { usePathname } from 'next/navigation';
import FloatingOrientationButton from './FloatingOrientationButton';
import OfflineIndicator from './OfflineIndicator';
import PWAInstaller from './PWAInstaller';
import SerwistProvider from './SerwistProvider';

export default function AppServices() {
  const pathname = usePathname();
  if (pathname === '/capture-telephone') return null;
  return <><SerwistProvider /><PWAInstaller /><OfflineIndicator /><FloatingOrientationButton /></>;
}
