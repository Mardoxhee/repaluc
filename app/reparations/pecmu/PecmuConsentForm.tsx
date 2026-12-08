'use client';

import { useEffect, useRef, useState } from 'react';
import { clearConsentDraft, getConsentDraftKey, readConsentDraft, saveConsentDraft, type ConsentDraft } from '../../utils/pecmuConsentDraft';
import type { PecmuFetcher } from '../services/pecmuApi';
import { changedConsentFields, consentTypes, uploadPecmuFile, validatePecmuFile, workflowJson, type WorkflowConsent } from '../services/pecmuWorkflowApi';
import { buttonClass, fieldClass, WorkflowForm, type WorkflowField } from './WorkflowForm';

type Props = {
  ficheId: number;
  draftKey: string;
  consent?: WorkflowConsent;
  attachmentOnly?: boolean;
  busy: boolean;
  fetcher: PecmuFetcher;
  mutate: (operation: () => Promise<unknown>, keepTab?: boolean) => Promise<boolean>;
  onCorrected?: () => void;
};

const emptyDraft = (): ConsentDraft => ({ values: {}, file: null });
const availableTypes = Object.fromEntries(Object.entries(consentTypes).filter(([key]) => key !== 'PSYCHOLOGICAL_ACT'));

export default function PecmuConsentForm({ ficheId, draftKey, consent, attachmentOnly = false, busy, fetcher, mutate, onCorrected }: Props) {
  const current = useRef<ConsentDraft>(emptyDraft());
  const [draft, setDraft] = useState<ConsentDraft | null>(null);
  const [warning, setWarning] = useState('');
  const [reset, setReset] = useState(0);
  const initial = consent ?? { consentType: 'MEDICAL_CARE', consentDate: new Date().toISOString().slice(0, 10) };

  useEffect(() => {
    let active = true;
    const restore = async () => {
      let saved: ConsentDraft | null = null;
      try {
        if (draftKey) saved = await readConsentDraft(draftKey);
        else throw new Error();
      } catch {
        if (active) setWarning('Le brouillon local est indisponible. Gardez ce formulaire ouvert jusqu’à l’enregistrement.');
      }
      if (active) {
        current.current = saved ?? emptyDraft();
        setDraft(current.current);
      }
    };
    void restore();
    return () => { active = false; };
  }, [draftKey]);

  function update(values: Record<string, any>, extra: { file?: File | null; createdConsentId?: number | null } = {}) {
    const previous = current.current;
    // The default creation date must also survive a return on another day.
    const patch = !consent && !Object.keys(previous.values).length ? { ...initial, ...values } : values;
    current.current = { ...previous, ...extra, values: { ...previous.values, ...patch } };
    setDraft(current.current);
    if (draftKey) return saveConsentDraft(draftKey, { values: patch, ...extra }).catch(() => {
      setWarning('La saisie n’a pas pu être sauvegardée sur cet appareil. Gardez le formulaire ouvert jusqu’à l’enregistrement.');
    });
  }

  async function clear() {
    if (draftKey) await clearConsentDraft(draftKey);
    current.current = emptyDraft();
    setDraft(current.current);
    setReset(previous => previous + 1);
    setWarning('');
  }

  async function submit(values: Record<string, any>) {
    const success = await mutate(async () => {
      if (consent && !attachmentOnly) {
        const changes = changedConsentFields(consent, values);
        if (Object.keys(changes).length) await workflowJson(fetcher, `/acte-consentement-pecmu/${consent.id}`, changes, 'PUT');
      } else {
        const file = current.current.file;
        if (!file) throw new Error('Sélectionnez le document signé ou le formulaire de refus.');
        validatePecmuFile(file);
        let id = consent?.id ?? current.current.createdConsentId;
        if (id === undefined) {
          const response = await workflowJson(fetcher, '/acte-consentement-pecmu', {
            ...values, fichePecmuId: ficheId, consentStatus: values.consentType === 'REFUSAL' ? 'REFUSED' : 'SIGNED',
          });
          const returnedId = Number(response?.id ?? response?.data?.id);
          id = Number.isSafeInteger(returnedId) && returnedId > 0 ? returnedId : null;
          await update({}, { createdConsentId: id });
        }
        if (id === null) throw new Error('Le serveur a accepté le consentement sans retourner son numéro. Retrouvez-le dans la liste du dossier pour y déposer le fichier.');
        try {
          await uploadPecmuFile(fetcher, `/acte-consentement-pecmu/${id}/file`, file);
        } catch (error) {
          throw new Error(`Le consentement n° ${id} est créé. Le fichier reste à déposer. ${error instanceof Error ? error.message : ''}`);
        }
        if (attachmentOnly) {
          const creationKey = getConsentDraftKey(ficheId);
          if (creationKey && (await readConsentDraft(creationKey))?.createdConsentId === id) await clearConsentDraft(creationKey);
        }
      }
      await clear();
    }, Boolean(consent));
    if (success && consent) onCorrected?.();
    return success;
  }

  if (!draft) return <p role="status" className="text-sm text-slate-600">Chargement du formulaire…</p>;
  if (attachmentOnly && consent) return <form key={reset} onSubmit={event => { event.preventDefault(); void submit({}); }}>
    <fieldset disabled={busy} className="flex flex-wrap items-end gap-3 border border-slate-200 bg-slate-50 p-3">
      <label className="min-w-0 flex-1 text-sm font-medium">{consent.consentType === 'REFUSAL' ? 'Déposer le document de refus' : 'Déposer le document signé'}
        <input type="file" required={!draft.file} accept=".pdf,.png,.jpg,.jpeg" className={fieldClass}
          onChange={event => { const file = event.target.files?.[0]; if (file) void update({}, { file }); }} />
      </label>
      <button disabled={!draft.file} className={buttonClass}>Déposer le fichier</button>
      {draft.file && <p className="w-full break-all text-sm text-slate-600">Pièce sélectionnée · {draft.file.name}</p>}
      {warning && <p role="alert" className="w-full text-sm text-red-700">{warning}</p>}
    </fieldset>
  </form>;
  const pendingFile = draft.createdConsentId !== undefined;
  const options = consent ? { ...availableTypes, [consent.consentType]: consentTypes[consent.consentType] || consent.consentType } : availableTypes;
  const fields: WorkflowField[] = [
    { key: 'consentType', label: 'Type de consentement', type: 'select', options, required: true },
    { key: 'consentDate', label: 'Date du consentement', type: 'date', required: true },
    { key: 'agent', label: 'Nom du médecin du pool qui a fait signer l’acte', required: true },
    { key: 'notes', label: 'Notes', type: 'textarea' },
  ];
  return <>
    {warning && <p role="alert" className="text-sm text-red-700">{warning}</p>}
    {draft.createdConsentId === null
      ? <p className="text-sm text-slate-700">Le serveur a accepté l’acte sans retourner son numéro. Retrouvez-le dans les consentements du dossier pour déposer sa pièce.</p>
      : <WorkflowForm key={`${reset}-${pendingFile}`} initial={initial} restoredValues={draft.values} onFieldsChange={patch => { void update(patch); }}
          allowClearing={Boolean(consent)} fields={pendingFile ? [] : fields} busy={busy} onSubmit={submit}
          submitLabel={consent ? 'Enregistrer la correction' : pendingFile ? 'Déposer le fichier sur le consentement existant' : 'Créer le consentement et déposer son fichier'}>
          {values => !consent && <>
            {pendingFile && <p className="text-sm text-slate-700 md:col-span-2">Le consentement n° {draft.createdConsentId} est enregistré. Il reste à déposer le document.</p>}
            <div className="md:col-span-2">
              <label className="block text-sm font-medium">{(values.consentType ?? draft.values.consentType) === 'REFUSAL' ? 'Document de refus' : 'Document signé'} *
                <input type="file" accept=".pdf,.png,.jpg,.jpeg" required={!draft.file} className={fieldClass}
                  onChange={event => { const file = event.target.files?.[0]; if (file) void update({}, { file }); }} />
              </label>
              {draft.file && <p className="mt-1 break-all text-sm text-slate-600">Pièce sélectionnée · {draft.file.name}</p>}
            </div>
          </>}
        </WorkflowForm>}
    {draft.createdConsentId === null && <button type="button" className="text-sm font-semibold text-primary" disabled={busy}
      onClick={() => { void clear().catch(() => setWarning('Impossible d’effacer le brouillon de cet appareil.')); }}>Effacer ce brouillon local</button>}
  </>;
}
