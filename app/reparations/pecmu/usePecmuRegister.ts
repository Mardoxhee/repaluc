'use client';

import { useCallback, useEffect, useState } from 'react';
import { getVictimsFromCache, isOnline } from '../../utils/victimsCache';
import { getPecmuAccountIdentifiers, listReadablePecmuFiches } from '../services/pecmuListFilters';
import { loadPecmuRegister } from '../services/pecmuRegisterApi';
import { PecmuApiError, pecmuRequest } from '../services/pecmuWorkflowApi';
import type { FichePecmu } from '../services/pecmuApi';

type Query = Parameters<typeof loadPecmuRegister>[1];
type Source =
  | { kind: 'server'; page: Awaited<ReturnType<typeof loadPecmuRegister>> }
  | { kind: 'first' | 'index'; fiches: FichePecmu[] }
  | { kind: 'offline'; victims: Exclude<Awaited<ReturnType<typeof getVictimsFromCache>>, null>['data'] }
  | { kind: 'error'; message: string };

export function usePecmuRegister(query: Query, enabled = true) {
  const [revision, setRevision] = useState(0);
  const [legacy, setLegacy] = useState(false);
  const [identifiers, setIdentifiers] = useState<string[]>([]);
  const [result, setResult] = useState<{ query: Query | null; revision: number; source: Source }>();
  const serverQuery = legacy ? null : query;
  const reload = useCallback(() => {
    setLegacy(false);
    setRevision(value => value + 1);
  }, []);

  useEffect(() => {
    const refreshSession = (event: StorageEvent) => {
      if (!event.key || ['usr', 'repaluc_auth', 'token'].includes(event.key)) reload();
    };
    window.addEventListener('online', reload);
    window.addEventListener('offline', reload);
    window.addEventListener('storage', refreshSession);
    return () => {
      window.removeEventListener('online', reload);
      window.removeEventListener('offline', reload);
      window.removeEventListener('storage', refreshSession);
    };
  }, [reload]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    const publish = (source: Source) => {
      if (!signal.aborted) setResult({ query: serverQuery, revision, source });
    };
    const offline = async (message: string) => {
      const cache = await getVictimsFromCache('all-victims-cache');
      if (cache && Array.isArray(cache.data)) publish({ kind: 'offline', victims: cache.data });
      else publish({ kind: 'error', message });
    };
    async function load() {
      try {
        setIdentifiers(getPecmuAccountIdentifiers(window.localStorage));
        if (!isOnline()) {
          await offline('Hors connexion. Aucun registre disponible sur cet appareil.');
        } else if (serverQuery) {
          const page = await loadPecmuRegister(pecmuRequest, serverQuery, signal);
          publish({ kind: 'server', page });
        } else {
          const fiches = await listReadablePecmuFiches(pecmuRequest, signal, first => publish({ kind: 'first', fiches: first }));
          publish({ kind: 'index', fiches });
        }
      } catch (error) {
        if (signal.aborted) return;
        if (serverQuery && error instanceof PecmuApiError && [404, 405].includes(error.statusCode)) {
          setLegacy(true);
          return;
        }
        const message = error instanceof Error ? error.message : 'Impossible de charger le registre PECMU.';
        if (error instanceof TypeError || (error instanceof PecmuApiError && error.statusCode >= 500)) {
          await offline(message);
        } else publish({ kind: 'error', message });
      }
    }
    const timer = window.setTimeout(() => void load(), serverQuery?.search ? 200 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [enabled, serverQuery, revision]);

  const source = enabled && result?.query === serverQuery && result.revision === revision ? result.source : undefined;
  return { source, identifiers, reload, revision };
}
