'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { clearFormDraft, readFormDraft, saveFormDraft, type DraftFile, type WorkflowFormDraft } from '../../utils/pecmuFormDraftStorage';

export { getWorkflowDraftKey } from '../../utils/pecmuFormDraftStorage';

type State = Pick<WorkflowFormDraft, 'values' | 'files'> & { key: string; ready: boolean; warning: string };
const initial = (key: string): State => ({ key, ready: false, values: {}, files: {}, warning: '' });
const readWarning = 'Le brouillon local est indisponible. Gardez ce formulaire ouvert jusqu’à l’enregistrement.';
const writeWarning = 'La saisie n’a pas pu être sauvegardée sur cet appareil. Gardez ce formulaire ouvert jusqu’à l’enregistrement.';

export function usePecmuFormDraft(key: string) {
  const [state, setState] = useState(() => initial(key));
  const revision = useRef(0);
  useEffect(() => {
    let active = true;
    const load = async () => {
      let draft: WorkflowFormDraft | null = null;
      let warning = '';
      try {
        if (key) draft = await readFormDraft(key);
        else warning = readWarning;
      } catch { warning = readWarning; }
      if (active) setState({ key, ready: true, values: draft?.values ?? {}, files: draft?.files ?? {}, warning });
    };
    void load();
    return () => { active = false; };
  }, [key]);

  const warn = useCallback((warning: string) => {
    setState(previous => previous.key === key ? { ...previous, warning } : previous);
  }, [key]);

  const patch = useCallback(async (values: Record<string, any>) => {
    revision.current++;
    setState(previous => previous.key === key ? { ...previous, values: { ...previous.values, ...values } } : previous);
    if (key) {
      try { await saveFormDraft(key, { values }); } catch { warn(writeWarning); }
    }
  }, [key, warn]);

  const setFile = useCallback(async (slot: string, file: DraftFile | null) => {
    revision.current++;
    setState(previous => {
      if (previous.key !== key) return previous;
      const files = { ...previous.files };
      if (file === null) delete files[slot];
      else files[slot] = file;
      return { ...previous, files };
    });
    if (key) {
      try { await saveFormDraft(key, { files: { [slot]: file } }); } catch { warn(writeWarning); }
    }
  }, [key, warn]);

  const clear = useCallback(async () => {
    const before = revision.current;
    try {
      if (key) await clearFormDraft(key);
    } catch (error) {
      warn('Impossible d’effacer le brouillon de cet appareil.');
      throw error;
    }
    if (revision.current === before) {
      setState(previous => previous.key === key ? { ...initial(key), ready: true, warning: key ? '' : readWarning } : previous);
    }
  }, [key, warn]);

  // Hide the previous record during the render before the new effect starts.
  const current = state.key === key ? state : initial(key);
  return { ready: current.ready, values: current.values, files: current.files, warning: current.warning, patch, setFile, clear };
}
