'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Save, X } from 'lucide-react';
import type { PecmuFetcher } from '../services/pecmuApi';
import { canEditPecmuWorkflow, createPecmuCareEpisode, outcomeLabels, PecmuApiError, splitPecmuCareEvolution, validatePecmuFile, workflowJson, type WorkflowSnapshot } from '../services/pecmuWorkflowApi';
import PecmuEvolutionForm from './PecmuEvolutionForm';
import { initialCareLocation } from './careLocationFields';
import type { useMedicalCareFields } from './useMedicalCareFields';
import { getWorkflowDraftKey, usePecmuFormDraft } from './usePecmuFormDraft';
import { draftInvoices, sendCareDraftFiles } from './pecmuCareDraft';

export type CareMode = 'nouveau' | 'transfert' | 'readmission';
const titles = {
  nouveau: 'Nouvelle prise en charge',
  transfert: 'Prise en charge après transfert',
  readmission: 'Réadmission après rechute',
};
const admissionTypes = { nouveau: 'STANDARD', transfert: 'TRANSFER', readmission: 'READMISSION' } as const;

type Props = {
  state: WorkflowSnapshot;
  mode: CareMode;
  fetcher: PecmuFetcher;
  fields: ReturnType<typeof useMedicalCareFields>;
  onFinish: (changed: boolean) => void;
};

export default function PecmuNewCareModal({ state, mode: requestedMode, fetcher, fields, onFinish }: Props) {
  const ficheId = state.fiche.id;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formId = useId();
  const titleId = useId();
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  // New care and care after transfer share an entry button. Its suggested mode
  // may already have changed when resuming an episode with pending uploads.
  const draft = usePecmuFormDraft(getWorkflowDraftKey(ficheId, requestedMode === 'readmission' ? 'readmission-create' : 'care-create'));
  const mode: CareMode = draft.values.admissionMode ?? requestedMode;
  const missingId = draft.values.createdCareId === null;
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const canEdit = canEditPecmuWorkflow(state);
  const { careFormFields, carePartners, loadingPartners, loadingSupervisors, normalizeSupervisorValues, supervisorInitial } = fields;
  const previous = 'previousCareId' in draft.values ? state.medicalCare.find(item => item.id === draft.values.previousCareId) : state.medicalCare.at(-1);
  const transfer = mode === 'transfert' ? previous : undefined;
  const location = initialCareLocation(state.fiche.province, carePartners, transfer);
  const loadingForm = !draft.ready || loadingSupervisors || Boolean(loadingPartners && transfer?.transferStructureName && !location.careStructureName);
  const unavailable = draft.values.requestId ? '' : mode === 'readmission' && !previous ? 'Enregistrez une première prise en charge avant une réadmission.'
    : mode === 'transfert' && (!previous || previous.outcome !== 'TRANSFERRED' && state.currentStatus !== 'TRANSFERRED') ? 'Le dernier épisode ne comporte pas de transfert.' : '';

  const initial = {
    ...supervisorInitial(previous?.supervisorName),
    ...location,
    ...(transfer ? {
      careMode: transfer.careMode, complaints: transfer.complaints, diagnosis: transfer.diagnosis, treatmentReceived: transfer.treatmentReceived,
    } : {}),
  };
  function recordFormChange(patch: Record<string, any>) {
    return draft.patch(draft.values.admissionMode ? patch : {
      ...initial, admissionMode: mode, previousCareId: previous?.id ?? null, ...patch,
    });
  }

  async function save(values: Record<string, any>, documents: Record<string, File>, closeCase: boolean) {
    if (lock.current || !canEdit || missingId) return false;
    lock.current = true;
    setBusy(true);
    setError('');
    let id: number | undefined = draft.values.createdCareId;
    try {
      [...Object.values(documents), ...draftInvoices(draft).map(([, file]) => file)].forEach(validatePecmuFile);
      const { care, evolution } = splitPecmuCareEvolution(values, state.supportsOutcomeDetail);
      const careValues = normalizeSupervisorValues(care);
      const submittedCare = JSON.stringify(careValues);
      let lastSaved = draft.values.submittedCare;
      if (!id) {
        const requestId = draft.values.requestId || crypto.randomUUID();
        const previousCareId = draft.values.previousCareId ?? previous?.id;
        // Replay the original payload with its original key if the response was
        // lost, then apply any changes entered since that attempt to the same ID.
        const requestCare = draft.values.requestCare ?? careValues;
        await recordFormChange({ requestId, requestCare });
        const response = await createPecmuCareEpisode(fetcher, {
          ...requestCare, fichePecmuId: ficheId, admissionType: admissionTypes[mode],
          ...(mode !== 'nouveau' && previousCareId ? { previousCareId } : {}),
        }, requestId).catch(async error => {
          // An explicit field validation error rejected the payload. Allow the
          // corrected fields to be used for the next creation attempt.
          if (error instanceof PecmuApiError && [400, 422].includes(error.statusCode)) {
            await draft.patch({ requestId: null, requestCare: null });
          }
          throw error;
        });
        const returnedId = response?.data?.id ?? response?.id;
        if (!Number.isSafeInteger(returnedId) || returnedId < 1) {
          await draft.patch({ createdCareId: null });
          throw new Error('Le serveur a accepté la création sans retourner le numéro de la prise en charge. Revenez au dossier pour retrouver cet épisode.');
        }
        id = returnedId as number;
        lastSaved = JSON.stringify(requestCare);
        await draft.patch({ createdCareId: id, submittedCare: lastSaved });
      }
      if (submittedCare !== lastSaved) {
        await workflowJson(fetcher, `/acte-medical-pecmu/${id}`, careValues, 'PUT');
        await draft.patch({ submittedCare });
      }
      const submittedEvolution = JSON.stringify(evolution);
      if (values.outcome && submittedEvolution !== draft.values.submittedEvolution) {
        await workflowJson(fetcher, `/acte-medical-pecmu/${id}`, evolution, 'PUT');
        await draft.patch({ submittedEvolution, submittedOutcome: values.outcome, submittedOutcomeDate: values.outcomeDate });
      }
      await sendCareDraftFiles(fetcher, ficheId, id, draft, documents);
      if (closeCase && !draft.values.closureCompleted) {
        const today = new Date();
        const closureDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        await workflowJson(fetcher, `/fiche-pecmu/${ficheId}/close`, { reason: outcomeLabels[values.outcome as keyof typeof outcomeLabels], closureDate });
        await draft.patch({ closureCompleted: true });
      }
      await draft.clear();
      onFinish(true);
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Enregistrement impossible.';
      setError(id ? `La prise en charge #${id} existe. ${message} Vous pouvez reprendre sur cet épisode.` : message);
      setBusy(false);
      lock.current = false;
      return false;
    }
  }

  const close = () => {
    if (!lock.current) onFinish(Boolean(draft.values.createdCareId) || missingId);
  };

  function keepFocus(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== 'Tab') return;
    const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled, select:enabled, textarea:enabled');
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return <dialog ref={dialogRef} aria-labelledby={titleId} onKeyDown={keepFocus} onCancel={event => { event.preventDefault(); close(); }}
    className="fixed inset-0 m-auto max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-4xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl open:flex backdrop:bg-slate-950/45 sm:max-h-[calc(100dvh-3rem)] sm:w-[calc(100%-3rem)]">
    <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 border-l-4 border-l-primary px-4 py-3 sm:px-6 sm:py-4">
      <div className="min-w-0">
        <h2 id={titleId} className="text-xl font-bold text-slate-950">{titles[mode]}</h2>
        <p className="mt-1 break-words text-sm text-slate-600">Dossier PECMU #{ficheId}{state.fiche.victimName && ` · ${state.fiche.victimName}`}</p>
      </div>
      <button type="button" disabled={busy} onClick={close} aria-label="Fermer la prise en charge"
        className="shrink-0 rounded-md p-2 text-slate-500 hover:bg-slate-100 focus-visible:outline-primary disabled:opacity-50"><X size={20} /></button>
    </header>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
      {previous && mode !== 'nouveau' && <p className="mb-4 text-sm text-slate-600">Prise en charge précédente #{previous.sequenceNumber}{previous.careStructureName && ` · ${previous.careStructureName}`}</p>}
      {error && <p role="alert" tabIndex={-1} ref={errorRef} className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loadingForm ? <p role="status">Chargement du formulaire…</p> : unavailable ? <p>{unavailable}</p> :
        <PecmuEvolutionForm modalFormId={formId} care={{ id: 0, fichePecmuId: ficheId, sequenceNumber: (previous?.sequenceNumber || 0) + 1 }}
          draft={draft} initial={initial} onDraftChange={recordFormChange}
          supportsOutcomeDetail={state.supportsOutcomeDetail} hasClosureForm={false} busy={busy || missingId} careFields={careFormFields} carePartners={carePartners}
          onSave={save} />}
      {missingId && <div className="mt-3 space-y-2 text-sm">
        <p>La création a été acceptée sans numéro d’épisode. Retrouvez l’acte dans le dossier avant d’effacer cette saisie.</p>
        <button type="button" className="font-medium text-primary underline" onClick={() => { void draft.clear().then(() => onFinish(true)).catch(() => setError('Le brouillon reste sur cet appareil.')); }}>Effacer ce brouillon local</button>
      </div>}
    </div>
    <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:px-6">
      <button type="button" disabled={busy} onClick={close}
        className="rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50">{draft.values.createdCareId || missingId || unavailable ? 'Fermer' : 'Annuler'}</button>
      {!unavailable && <button type="submit" form={formId} disabled={busy || missingId || loadingForm}
        className="inline-flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary/90 disabled:opacity-50">
        <Save size={16} aria-hidden="true" />{busy ? 'Enregistrement…' : 'Enregistrer la prise en charge'}
      </button>}
    </footer>
  </dialog>;
}
