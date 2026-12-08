'use client';

import { useSyncExternalStore } from 'react';
import { getPecmuSupervisorSession } from '../services/pecmuManagementAccess';

function subscribe(notify: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (!event.key || ['usr', 'auth', 'apps', 'token', 'repaluc_auth'].includes(event.key)) notify();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener('pageshow', notify);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('pageshow', notify);
  };
}

function readSession() {
  try { return getPecmuSupervisorSession(window.localStorage); }
  catch { return null; }
}

export function usePecmuSupervisorSession() {
  return useSyncExternalStore<string | null | undefined>(subscribe, readSession, () => undefined);
}
