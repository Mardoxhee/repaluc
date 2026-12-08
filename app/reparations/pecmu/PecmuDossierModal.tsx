'use client';

import { getWorkflowDraftKey, usePecmuFormDraft } from './usePecmuFormDraft';
import PecmuConsentForm from './PecmuConsentForm';
import { getConsentDraftKey } from '../../utils/pecmuConsentDraft';
import PecmuNewCareModal, { type CareMode } from './PecmuNewCareModal';
import { useMedicalCareFields } from './useMedicalCareFields';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, ModalBody } from 'flowbite-react';
import { Eye, Pencil, RefreshCw, Trash2, X } from 'lucide-react';
import Swal from 'sweetalert2';
import { getConnectedAgentFullName, getConnectedAgentFunction } from '../../utils/currentUser';
import type { FichePecmu, PecmuFetcher } from '../services/pecmuApi';
import {
  canEditPecmuWorkflow, certifyPecmuAlert, uploadCertificationNote, getCertificationFileUrl, activeWorkflowTab, consentTypes, loadPecmuWorkflow,
  changedCareFields, savedOrientationOptions, directDocumentUrl, medicalDocumentTypes, outcomeLabels, PecmuApiError, readPecmuCertification, splitPecmuCareEvolution, uploadPecmuFile, validatePecmuFile, workflowJson,
  type FileMetadata, type MedicalCare, type SavedPecmuCertification, type WorkflowSnapshot, type WorkflowTab,
} from '../services/pecmuWorkflowApi';
import PecmuStatusBadge from './PecmuStatusBadge';
import { alertStructureTypes, readAlertSources } from '../services/pecmuAlertSources';
import PecmuFollowUps from './PecmuFollowUps';
import PecmuCareCard from './PecmuCareCard';
import PecmuInvoiceInput from './PecmuInvoiceInput';
import { draftInvoices, sendCareDraftFiles } from './pecmuCareDraft';
import PecmuEvolutionForm from './PecmuEvolutionForm';
import YesNoToggle from './YesNoToggle';
import PecmuDocumentViewer, { type DocumentPreview } from './PecmuDocumentViewer';
import { buttonClass, fieldClass, WorkflowForm } from './WorkflowForm';
import PecmuPsychologicalCare from './PecmuPsychologicalCare';
import PecmuVictimSearch, { masterVictimName, type MasterVictim } from './PecmuVictimSearch';

type Props = {
  ficheId: number;
  initialTab?: 'identity' | 'care' | 'readmission';
  initialCareMode?: CareMode;
  editingFiche: FichePecmu | null;
  renderIdentityEditor: (fiche: FichePecmu, onUpdated?: () => void) => React.ReactNode;
  onEditIdentity: (fiche: FichePecmu) => void;
  fetcher: PecmuFetcher;
  onClose: () => void;
  onChanged: () => void;
};
const tabs: Array<{ id: WorkflowTab; label: string }> = [
  { id: 'identity', label: 'Identification et alerte' }, { id: 'certification', label: 'Certification' },
  { id: 'decision', label: 'Pool médical' }, { id: 'consents', label: 'Consentements' },
  { id: 'care', label: 'Prise en charge médicale' }, { id: 'psychological', label: 'Prise en charge psychologique' }, { id: 'followups', label: 'Suivis et rendez-vous' },
  { id: 'orientations', label: 'Orientations' }, { id: 'history', label: 'Historique' },
  { id: 'readmission', label: 'Réadmission' },
];

const dateLabel = (value?: string) => value ? new Date(value).toLocaleDateString('fr-FR') : '—';
const documentName = (file: FileMetadata, fallback: string) => file.originalName || file.filename || fallback;
const fileType = (file: FileMetadata) => file.type || file.documentType;
const errorHints: Record<string, string> = {
  CERTIFICATION_NOTE_REQUIRED: 'Ajoutez la note dans l’onglet Certification.',
  SIGNED_MEDICAL_CARE_CONSENT_REQUIRED: 'Ajoutez un consentement signé à la prise en charge et téléversez son fichier.',
  TRANSFER_NOTE_REQUIRED: 'Ajoutez la note de transfert sur la prise en charge précédente.',
  MEDICAL_REPORT_REQUIRED: 'Ajoutez le rapport final dans l’onglet Clôture.',
  DEATH_CERTIFICATE_REQUIRED: 'Ajoutez le certificat de décès dans l’onglet Clôture.',
  CLOSURE_FORM_REQUIRED: 'Ajoutez le formulaire de clôture.',
  FINAL_MEDICAL_OUTCOME_REQUIRED: 'Renseignez l’issue et sa date sur la dernière prise en charge.',
  INSUFFICIENT_PERMISSIONS: 'Votre compte n’est pas autorisé à effectuer cette action.',
  RESOURCE_OUT_OF_SCOPE: 'Ce dossier est hors de votre périmètre SSO.',
  CORE_SSO_UNAVAILABLE: 'Le service d’authentification est temporairement indisponible. Réessayez.',
};

export default function PecmuDossierModal({ ficheId, initialTab, initialCareMode, editingFiche, renderIdentityEditor, onEditIdentity, fetcher, onClose, onChanged }: Props) {
  const [state, setState] = useState<WorkflowSnapshot | null>(null);
  const [tab, setTab] = useState<WorkflowTab>(initialTab ?? 'certification');
  const [workflowUnavailable, setWorkflowUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncFailed, setSyncFailed] = useState(false);
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [version, setVersion] = useState(0);
  const [preview, setPreview] = useState<DocumentPreview | null>(null);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<number | null>(null);
  const [editingEpisodeId, setEditingEpisodeId] = useState<number | null>(null);
  const careTrigger = useRef<HTMLButtonElement>(null);
  const [careMode, setCareMode] = useState<CareMode | null>(initialCareMode ?? null);
  const [recordedCertification, setRecordedCertification] = useState<SavedPecmuCertification>();
  const certificationInput = useRef<HTMLInputElement>(null);
  const [recordedDecision, setRecordedDecision] = useState<{ ficheId: number; values: Record<string, any> } | null>(null);
  const [editingConsent, setEditingConsent] = useState<number | null>(null);
  const mutationLock = useRef(false);
  const entryTab = useRef(initialTab);
  const statusRef = useRef<string | null>(null);
  const base = `/fiche-pecmu/${ficheId}`;
  const creationDraftKey = getConsentDraftKey(ficheId);
  const canEdit = canEditPecmuWorkflow(state);
  const load = useCallback(async (keepTab = false) => {
    setWorkflowUnavailable(false);
    const fresh = await loadPecmuWorkflow(fetcher, ficheId).catch(error => {
      setWorkflowUnavailable(error instanceof PecmuApiError && [404, 405].includes(error.statusCode));
      if (error instanceof PecmuApiError && [401, 403].includes(error.statusCode)) {
        setState(null);
        setPreview(null);
      }
      throw error;
    });
    setState(fresh); setSyncFailed(false);
    if (statusRef.current !== fresh.currentStatus) {
      const currentTab = activeWorkflowTab(fresh.currentStatus);
      if (!keepTab) setTab(entryTab.current ?? (currentTab === 'closure' ? 'care' : currentTab));
      entryTab.current = undefined;
      statusRef.current = fresh.currentStatus;
    }
    return fresh;
  }, [fetcher, ficheId]);
  useEffect(() => {
    void load().catch(e => { setError(e.message); setSyncFailed(true); }).finally(() => setLoading(false));
  }, [load]);
  const closed = state?.currentStatus === 'CLOSED';
  const hasStageDraft = canEdit && (['identity', 'certification', 'decision', 'orientations'].includes(tab) || (tab === 'care' && closed));
  const stageKey = hasStageDraft ? getWorkflowDraftKey(ficheId, tab === 'care' ? 'closure' : tab) : '';
  const stageDraft = usePecmuFormDraft(stageKey);
  const linkedVictim: MasterVictim | null = stageDraft.values.linkedVictim ?? null;
  const certificationFile = Array.isArray(stageDraft.files.note) ? undefined : stageDraft.files.note;
  const closure = state?.closure ?? state?.fiche.closure ?? {
    reason: state?.fiche.closureReason, closureDate: state?.fiche.closureDate, notes: state?.fiche.closureNotes,
  };
  const fiche = state?.fiche;
  const decision = state?.medicalDecision ?? fiche?.medicalDecision;
  const savedLocally = recordedDecision?.ficheId === ficheId ? recordedDecision.values : undefined;
  const eligible = decision?.eligible ?? fiche?.eligible ?? (fiche?.pecmuDecision
    ? ['ELIGIBLE', 'Éligible', 'Cas éligible'].includes(fiche.pecmuDecision)
    : savedLocally?.eligible);
  const hasMedicalDecision = typeof eligible === 'boolean';
  const decisionValues = {
    pecmuDecision: eligible ? 'Éligible' : 'Non éligible',
    medicalDecisionComment: decision?.comment ?? fiche?.medicalDecisionComment ?? savedLocally?.comment,
    decisionMakerName: decision?.decisionMakerName ?? fiche?.decisionMakerName ?? savedLocally?.decisionMakerName,
    decisionDate: decision?.decisionDate ?? fiche?.decisionDate ?? savedLocally?.decisionDate,
  };
  const decisionFormValues = {
    eligible: eligible ?? false,
    comment: decisionValues.medicalDecisionComment || '',
    decisionMakerName: decisionValues.decisionMakerName || getConnectedAgentFullName() || '',
    decisionDate: decisionValues.decisionDate || new Date().toLocaleDateString('en-CA'),
  };
  const certificationDocument = state?.fiche.documents?.find(file => fileType(file) === 'CERTIFICATION_NOTE');
  const savedCertification = readPecmuCertification(state, recordedCertification);
  const savedCertificationFile = savedCertification.reference;
  const certifyAlert = (canEdit ? stageDraft.values.certified : undefined) ?? savedCertification.certified ?? false;
  const latest = state?.medicalCare.at(-1);
  const readmissions = state?.medicalCare.filter(care => care.admissionType === 'READMISSION') || [];
  const episodes = tab === 'readmission' ? readmissions : state?.medicalCare || [];
  const episode = episodes.find(care => care.id === selectedEpisodeId) ?? episodes.at(-1);
  const editableCare = canEdit && episode && (tab === 'care' || tab === 'readmission');
  const editedCareDraft = usePecmuFormDraft(editableCare && editingEpisodeId === episode.id ? getWorkflowDraftKey(ficheId, `care-edit-${episode.id}`) : '');
  const evolutionDraft = usePecmuFormDraft(editableCare ? getWorkflowDraftKey(ficheId, `care-evolution-${episode.id}`) : '');
  const recordedOrientations = savedOrientationOptions(state?.fiche.orientations);
  const selectedOrientations: string[] = stageDraft.values.orientations ?? [...recordedOrientations.keys()];
  const orientationNotes: string = stageDraft.values.notes ?? fiche?.orientationNotes ?? '';
  const orientationOptions = { ...Object.fromEntries(recordedOrientations), ...orientationLabels };
  const careInputs = useMedicalCareFields(fetcher, canEdit);
  const { careFormFields, carePartners, normalizeSupervisorValues, supervisorInitial, loadingSupervisors } = careInputs;
  const finishCare = async (changed: boolean) => {
    setCareMode(null);
    if (!changed) {
      requestAnimationFrame(() => careTrigger.current?.focus({ preventScroll: true }));
      return;
    }
    setBusy(true);
    setError('');
    setErrorCode('');
    try {
      await load(true);
      setVersion(value => value + 1);
    } catch {
      setSyncFailed(true);
      setError('La prise en charge a été enregistrée. Actualisez le parcours pour recharger le dossier.');
    } finally {
      setBusy(false);
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) careTrigger.current?.focus({ preventScroll: true });
      });
      onChanged();
    }
  };
  const isTransferred = state?.currentStatus === 'TRANSFERRED';
  const mutate = async (operation: () => Promise<unknown>, keepTab = false): Promise<boolean> => {
    if (!canEdit || mutationLock.current) return false;
    mutationLock.current = true; setBusy(true); setError(''); setErrorCode('');
    let succeeded = false;
    try {
      await operation(); succeeded = true;
      await load(keepTab); setVersion(value => value + 1); onChanged();
      return true;
    } catch (e: any) {
      setErrorCode(e?.code || '');
      let message = `${e.message || 'Enregistrement impossible.'}${errorHints[e.code] ? ` ${errorHints[e.code]}` : ''}`;
      if (succeeded) { setSyncFailed(true); message = 'L’opération a été enregistrée, mais le dossier n’a pas pu être rechargé. Actualisez le parcours avant de continuer.'; }
      else {
        // Also refresh after partially completed multi-request operations (consent + file).
        try { await load(true); } catch { setSyncFailed(true); }
      }
      setError(message); return false;
    } finally { mutationLock.current = false; setBusy(false); }
  };
  const json = (path: string, values: unknown, method = 'POST') => mutate(() => workflowJson(fetcher, path, values, method), method === 'PUT' || method === 'PATCH');
  const confirm = async (title: string) => (await Swal.fire({ title, icon: 'warning', showCancelButton: true, confirmButtonText: 'Confirmer', cancelButtonText: 'Annuler', confirmButtonColor: '#007fba' })).isConfirmed;
  const remove = async (path: string) => { if (await confirm('Supprimer cet élément ?')) await mutate(() => fetcher(path, { method: 'DELETE' })); };
  const previewButton = (document: DocumentPreview) => <button type="button" onClick={() => setPreview(document)} className="inline-flex shrink-0 items-center gap-2 rounded-md border border-primary/30 px-3 py-2 text-sm font-semibold text-primary hover:bg-primary/5"><Eye size={17} />Visualiser</button>;
  const docButton = (file: any, name: string, mimeType?: string) => {
    const url = directDocumentUrl(file);
    return url ? previewButton({ url, name, mimeType }) : <span className="text-xs text-slate-500">URL du document indisponible</span>;
  };
  const ficheDocument = (type: 'CERTIFICATION_NOTE' | 'CLOSURE_FORM', label: string) => {
    if (type === 'CERTIFICATION_NOTE') {
      if (!savedCertificationFile) return <p className="text-sm text-slate-500">Aucune note de certification disponible.</p>;
      const matchingDocument = certificationDocument?.filename === savedCertificationFile || directDocumentUrl(certificationDocument) === savedCertificationFile;
      const name = matchingDocument && certificationDocument ? documentName(certificationDocument, label) : savedCertificationFile.split('?')[0].split('/').pop() || label;
      return <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 py-3">
        <div><p className="text-sm font-medium">{label}</p><p className="break-all text-xs text-slate-500">{name}</p></div>
        {previewButton({ name, mimeType: matchingDocument ? certificationDocument?.mimeType : undefined, resolveUrl: () => getCertificationFileUrl(fetcher, savedCertificationFile) })}
      </div>;
    }
    const metadata = state?.fiche.documents?.find(file => fileType(file) === type);
    return <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 py-3"><span className="text-sm font-medium">{metadata ? documentName(metadata, label) : label}</span>{docButton(metadata, metadata ? documentName(metadata, label) : `${label}.pdf`, metadata?.mimeType)}</div>;
  };
  const upload = (path: string, label: string) => <Upload key={`${path}-${version}`} draftKey={getWorkflowDraftKey(ficheId, `upload:${path}`)}
    label={label} busy={busy} invoice={path.endsWith('/INVOICE')} onUpload={(file, clear, requestKey) => mutate(async () => {
      await uploadPecmuFile(fetcher, path, file, requestKey);
      await clear();
    })} />;
  const docRows = (care: MedicalCare) => <>
    {(care.documents || []).filter(file => (fileType(file) !== 'TRANSFER_NOTE' || care.outcome === 'TRANSFERRED') && (fileType(file) !== 'DEATH_CERTIFICATE' || care.outcome === 'DECEASED')).map((file, index) => <div key={file.id ?? index} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 py-3"><span className="text-sm">{fileType(file) === 'INVOICE' && <strong>Facture · </strong>}{documentName(file, medicalDocumentTypes[fileType(file) as keyof typeof medicalDocumentTypes] || 'Document médical')}</span>{docButton(file, documentName(file, 'Document médical.pdf'), file.mimeType)}</div>)}
    {(care.examens || []).map((file, index) => <div key={file.id ?? index} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 py-3"><span className="text-sm">{documentName(file, 'Examen')}</span>{docButton(file, documentName(file, 'Examen.pdf'), file.mimeType)}</div>)}
  </>;

  return <>
    <Modal show onClose={onClose} size="7xl" className="!z-[100] !h-dvh !bg-slate-950/60" aria-label={editingFiche ? 'Modifier la fiche PECMU' : 'Dossier PECMU'}><ModalBody className="!p-0">
      <div className="bg-white text-slate-900">
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 p-5"><div><p className="text-xs font-semibold uppercase tracking-wide text-primary">Dossier PECMU #{ficheId}</p><h2 className="mt-1 text-2xl font-bold">{state?.fiche.victimName || (workflowUnavailable && editingFiche?.victimName) || 'Dossier PECMU'}</h2>{state && <div className="mt-2"><PecmuStatusBadge fiche={state.fiche} currentStatus={state.currentStatus} /></div>}</div><div className="flex gap-2"><button disabled={busy || loading} type="button" aria-label="Actualiser le parcours" onClick={async () => { setLoading(true); setError(''); try { await load(); } catch (e: any) { setError(e.message); setSyncFailed(true); } finally { setLoading(false); } }} className="p-2 text-primary"><RefreshCw size={20} /></button><button onClick={onClose} aria-label="Fermer" className="p-2"><X /></button></div></header>
        <nav aria-label="Étapes du dossier" className="flex overflow-x-auto border-b border-slate-200">{tabs.map(item => <button key={item.id} type="button" onClick={() => setTab(item.id)} aria-current={tab === item.id ? 'step' : undefined} className={`shrink-0 border-b-2 px-4 py-3 text-sm font-semibold transition-colors ${tab === item.id ? 'border-primary text-primary' : 'border-transparent text-slate-700 hover:border-slate-300 hover:text-slate-900'}`}>{item.label}</button>)}</nav>
        <main className="max-h-[70vh] space-y-5 overflow-y-auto bg-slate-50 p-4 md:p-6">
          {error && <div role="alert" className="border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}{errorCode === 'PSYCHOLOGICAL_CARE_CLOSURE_REQUIRED' && <button type="button" className="ml-2 font-semibold underline" onClick={() => setTab('psychological')}>Ouvrir la prise en charge psychologique</button>}{syncFailed && <p className="mt-2">Utilisez « Actualiser le parcours » pour réessayer.</p>}</div>}
          {hasStageDraft && stageDraft.warning && <p role="alert" className="text-sm text-red-700">{stageDraft.warning}</p>}
          {loading && <p role="status">Chargement du parcours…</p>}
          {!loading && !state && workflowUnavailable && editingFiche && tab === 'identity' && renderIdentityEditor(editingFiche)}
          {!loading && state && <>
            {!canEdit && <p role="status" className="text-sm font-semibold text-slate-600">Dossier en lecture seule</p>}
            {tab === 'identity' && <>
              {(!editingFiche || !canEdit) && <MedicalAlertSheet fiche={state.fiche} />}
              {canEdit && !editingFiche && <button type="button" className={buttonClass} onClick={() => onEditIdentity(state.fiche)}>Modifier la fiche F2</button>}
              {canEdit && stageDraft.ready && !state.fiche.victimeId && !state.fiche.victimId && <Panel title="Rattacher à une victime">
                <PecmuVictimSearch fetcher={fetcher} selected={linkedVictim} disabled={busy} onSelect={victim => { void stageDraft.patch({ linkedVictim: victim }); }} />
                {linkedVictim && <div className="space-y-3 rounded border border-amber-200 bg-amber-50 p-4 text-sm"><p className="font-semibold text-amber-900">Attention : l’identité de la fiche sera resynchronisée depuis « {masterVictimName(linkedVictim)} ». Ce rattachement ne pourra plus être remplacé.</p><button type="button" disabled={busy} className={buttonClass} onClick={async () => {
                  if (!await confirm(`Rattacher définitivement cette fiche à ${masterVictimName(linkedVictim)} ?`)) return;
                  await mutate(async () => {
                    await workflowJson(fetcher, base, { victimeId: linkedVictim.id }, 'PUT');
                    await stageDraft.clear();
                  });
                }}>Confirmer le rattachement</button></div>}
              </Panel>}
              {state.fiche.victimeId || state.fiche.victimId ? <p className="rounded border border-primary/20 bg-primary/5 p-3 text-sm text-slate-700">L’identité est liée à la victime maître et affichée en lecture seule. Toute correction doit se faire dans la fiche principale de la victime.</p> : null}
              {canEdit && editingFiche && renderIdentityEditor({ ...editingFiche, ...state.fiche }, () => {
                void load(true).catch(e => { setError(e.message); setSyncFailed(true); });
              })}
            </>}
            {tab === 'certification' && (!canEdit || stageDraft.ready) && <Panel title="Certification de l’alerte">
              {canEdit ? <fieldset disabled={busy}>
                <YesNoToggle label="Certifier l’alerte" checked={certifyAlert} onChange={certified => { void stageDraft.patch({ certified }); }} />
              </fieldset> : <p className="text-sm">{savedCertification.certified === true ? 'Alerte certifiée' : savedCertification.certified === false ? 'Alerte non certifiée' : 'Aucune certification enregistrée.'}</p>}
              {certifyAlert && <>
                {savedCertificationFile && ficheDocument('CERTIFICATION_NOTE', 'Note de certification enregistrée')}
                {canEdit && <label className="block text-sm font-medium">{savedCertificationFile ? 'Remplacer la note de certification' : 'Ajouter la note de certification'}
                  <input ref={certificationInput} disabled={busy} type="file" accept=".pdf,.png,.jpg,.jpeg" className={fieldClass} onChange={event => {
                    const file = event.target.files?.[0];
                    if (file) { void stageDraft.setFile('note', file); void stageDraft.patch({ uploadedReference: null }); }
                  }} />
                  {certificationFile && <span className="mt-2 block text-xs text-slate-500">{certificationFile.name} sera envoyé sur MinIO à l’enregistrement.</span>}
                </label>}
              </>}
              {canEdit && <button type="button" disabled={busy} className={buttonClass} onClick={async () => {
                if (!certifyAlert && !await confirm('Rejeter la certification de cette alerte ?')) return;
                await mutate(async () => {
                  let reference = stageDraft.values.uploadedReference || savedCertificationFile;
                  if (certifyAlert && certificationFile && !stageDraft.values.uploadedReference) {
                    reference = await uploadCertificationNote(fetcher, certificationFile);
                    await stageDraft.patch({ uploadedReference: reference });
                  }
                  await certifyPecmuAlert(fetcher, ficheId, certifyAlert, reference);
                  setRecordedCertification({ certified: certifyAlert, reference: certifyAlert ? reference : undefined });
                  await stageDraft.clear();
                  if (certificationInput.current) certificationInput.current.value = '';
                }, savedCertification.certified !== null);
              }}>{busy ? 'Enregistrement…' : savedCertification.certified === null ? 'Enregistrer la certification' : 'Mettre à jour la certification'}</button>}
            </Panel>}
            {tab === 'decision' && (!canEdit || stageDraft.ready) && <Panel title="Décision du pool médical">
              {ficheDocument('CERTIFICATION_NOTE', 'Consulter la note de certification')}
              {hasMedicalDecision && <Details values={{ ...decisionValues, decisionDate: dateLabel(decisionValues.decisionDate) }} fields={[[ 'pecmuDecision', 'Décision enregistrée'], ['medicalDecisionComment', 'Motivation'], ['decisionMakerName', 'Médecin du pool'], ['decisionDate', 'Date de décision']]} />}
              {canEdit ? <WorkflowForm key={version} busy={busy} initial={decisionFormValues} restoredValues={stageDraft.values}
                onFieldsChange={patch => { void stageDraft.patch(!hasMedicalDecision && !Object.keys(stageDraft.values).length ? { ...decisionFormValues, ...patch } : patch); }} submitLabel={hasMedicalDecision ? 'Mettre à jour la décision' : 'Enregistrer la décision'} fields={[
                { key: 'decisionMakerName', label: 'Médecin du pool', required: true },
                { key: 'decisionDate', label: 'Date de décision', type: 'date', required: true },
                { key: 'eligible', label: 'Dossier éligible', type: 'boolean' }, { key: 'comment', label: 'Motivation de la décision', type: 'textarea', required: true },
              ]} onSubmit={async values => {
                if (!values.eligible && !await confirm('Déclarer ce dossier non éligible ?')) return false;
                const decisionMakerFunction = values.decisionMakerName === getConnectedAgentFullName() ? getConnectedAgentFunction() : null;
                const payload = { ...values, ...(decisionMakerFunction ? { decisionMakerFunction } : {}) };
                return mutate(async () => {
                  await workflowJson(fetcher, `${base}/medical-decision`, payload);
                  setRecordedDecision({ ficheId, values: payload });
                  await stageDraft.clear();
                }, hasMedicalDecision);
              }} /> : !hasMedicalDecision && <Empty text="Aucune décision enregistrée." />}
            </Panel>}
            {tab === 'consents' && <>
              {canEdit && <Panel title="Ajouter un consentement"><p className="mb-4 text-sm text-slate-600">Chaque consentement est créé comme une entrée distincte avec son propre fichier.</p>
                <PecmuConsentForm key={`${creationDraftKey}-${version}`} draftKey={creationDraftKey}
                  ficheId={ficheId} busy={busy} fetcher={fetcher} mutate={mutate} />
              </Panel>}
              <Panel title="Consentements du dossier">{state.consents.length === 0 && <Empty text="Aucun consentement enregistré." />}{state.consents.filter(c => c.isActive !== false).map(consent => {
                const editKey = getConsentDraftKey(ficheId, consent.id);
                const fileKey = editKey ? `${editKey}:attachment` : '';
                return <article key={consent.id} className="space-y-3 border-b border-slate-200 py-4">
                <div className="flex flex-wrap items-center justify-between gap-3"><div><h4 className="font-semibold">{consentTypes[consent.consentType] || 'Consentement'}</h4><p className="text-sm text-slate-500">{consent.agent?.trim() ? `Nom enregistré : ${consent.agent.trim()}` : 'Médecin du pool non renseigné'} · {dateLabel(consent.consentDate)} · {consent.consentStatus === 'SIGNED' ? 'Signé' : 'Refusé'}</p><p className="text-sm">{consent.notes}</p><p className="break-all text-xs text-slate-500">{documentName(consent, 'Fichier non déposé')}</p></div>{docButton(consent, documentName(consent, 'Consentement.pdf'), consent.mimeType)}</div>
                {canEdit && <PecmuConsentForm key={`${fileKey}-${version}`} draftKey={fileKey} attachmentOnly
                  ficheId={ficheId} consent={consent} busy={busy} fetcher={fetcher} mutate={mutate} />}
                {canEdit && <div className="flex items-center gap-1 text-sm"><button disabled={busy} type="button" title="Modifier" aria-label="Modifier" className="rounded-md p-2 text-primary hover:bg-primary/10 disabled:opacity-40" onClick={() => setEditingConsent(editingConsent === consent.id ? null : consent.id)}><Pencil size={18} aria-hidden="true" /></button><button disabled={busy} type="button" title="Supprimer" aria-label="Supprimer" className="rounded-md p-2 text-red-600 hover:bg-red-50 disabled:opacity-40" onClick={() => remove(`/acte-consentement-pecmu/${consent.id}`)}><Trash2 size={18} aria-hidden="true" /></button></div>}
                {canEdit && editingConsent === consent.id && <PecmuConsentForm key={`${editKey}-${version}`}
                  draftKey={editKey} ficheId={ficheId} consent={consent} busy={busy} fetcher={fetcher}
                  mutate={mutate} onCorrected={() => setEditingConsent(null)} />}
              </article>; })}</Panel>
            </>}
            {(tab === 'care' || tab === 'readmission') && <>
              <section aria-label={tab === 'care' ? 'Prises en charge' : 'Réadmissions'} className="w-full space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold text-slate-900">{tab === 'care' ? 'Prises en charge' : 'Réadmissions après rechute'}</h2>
                  {canEdit && (tab === 'care' || latest) && <button type="button" ref={careTrigger} aria-haspopup="dialog" disabled={busy} className={buttonClass} onClick={() => setCareMode(tab === 'readmission' ? 'readmission' : isTransferred ? 'transfert' : 'nouveau')}>
                    {tab === 'readmission' ? 'Enregistrer une réadmission' : 'Ouvrir une prise en charge'}
                  </button>}
                </div>
                {tab === 'care' && !latest && <Empty text="Aucune prise en charge enregistrée." />}
                {tab === 'readmission' && !readmissions.length && <Empty text={latest ? 'Aucune réadmission enregistrée.' : 'Une première prise en charge est nécessaire pour enregistrer une réadmission.'} />}
                {episodes.map(care => <PecmuCareCard key={care.id} care={care}>
                  {Boolean(care.documents?.length || care.examens?.length) && <section className="space-y-3 border-t border-slate-100 pt-4"><h4 className="text-sm font-semibold text-primary">Documents et examens</h4>{docRows(care)}</section>}
                  {canEdit && upload(`/acte-medical-pecmu/${care.id}/documents/INVOICE`, 'Joindre une facture à cette prise en charge')}
                </PecmuCareCard>)}
              </section>
            </>}
            {(tab === 'care' || tab === 'readmission') && <>
              {canEdit && episodes.length > 1 && <label className="block text-sm font-medium">Prise en charge à modifier
                <select className={fieldClass} value={episode?.id ?? ''} disabled={busy} onChange={event => {
                  const id = Number(event.target.value);
                  setSelectedEpisodeId(id); setEditingEpisodeId(id);
                }}>{episodes.map(item => <option key={item.id} value={item.id}>N° {item.sequenceNumber ?? item.id}{item.careStructureName ? ` · ${item.careStructureName}` : ''}</option>)}</select>
              </label>}
              {canEdit && !loadingSupervisors && episode && <Panel title={episode.id === latest?.id ? "Soins en cours" : `Soins de la prise en charge n°${episode.sequenceNumber}`}>
                <button type="button" className={buttonClass} onClick={() => setEditingEpisodeId(value => value === episode.id ? null : episode.id)}>{editingEpisodeId === episode.id ? 'Masquer le formulaire' : 'Mettre à jour les soins'}</button>
                {editingEpisodeId === episode.id && !editedCareDraft.ready && <p role="status">Chargement du formulaire…</p>}
                {editingEpisodeId === episode.id && editedCareDraft.ready && <WorkflowForm allowClearing key={`edit-${episode.id}-${version}`} fields={careFormFields}
                  initial={{ ...episode, ...supervisorInitial(episode.supervisorName) }} restoredValues={editedCareDraft.values} onFieldsChange={editedCareDraft.patch} busy={busy} submitLabel="Enregistrer les soins" onSubmit={values => mutate(async () => {
                  for (const [, file] of draftInvoices(editedCareDraft)) validatePecmuFile(file);
                  const normalized = normalizeSupervisorValues(values, !episode.supervisorName);
                  const changed = changedCareFields(episode, normalized);
                  if (Object.keys(changed).length) await workflowJson(fetcher, `/acte-medical-pecmu/${episode.id}`, changed, 'PUT');
                  await sendCareDraftFiles(fetcher, ficheId, episode.id, editedCareDraft);
                  await editedCareDraft.clear();
                  setEditingEpisodeId(null);
                })}><PecmuInvoiceInput draft={editedCareDraft} />{editedCareDraft.warning && <p role="alert" className="text-sm text-amber-700 md:col-span-2">{editedCareDraft.warning}</p>}</WorkflowForm>}
              </Panel>}
              {canEdit && episode && <Panel title="Examens et documents médicaux"><MedicalUpload key={episode.id} draftKey={getWorkflowDraftKey(ficheId, `medical-documents:${episode.id}`)} busy={busy}
                onUpload={(type, file, clear, requestKey) => mutate(async () => {
                  const path = type === 'EXAM' ? `/acte-medical-pecmu/${episode.id}/exams` : `/acte-medical-pecmu/${episode.id}/documents/${type}`;
                  await uploadPecmuFile(fetcher, path, file, requestKey);
                  await clear();
                })} /></Panel>}
              {canEdit && !loadingSupervisors && episode && <Panel title="Évolution">
                <PecmuEvolutionForm key={`${episode.id}-${version}`} care={episode} draft={evolutionDraft} allowClosure={!closed && episode.id === latest?.id} supportsOutcomeDetail={state.supportsOutcomeDetail} initial={{ ...episode, ...supervisorInitial(episode.supervisorName) }} careFields={careFormFields} carePartners={carePartners} hasClosureForm={Boolean(state.fiche.documents?.some(file => fileType(file) === 'CLOSURE_FORM'))} busy={busy} onSave={(values, files, closeCase) => mutate(async () => {
                  for (const [, file] of draftInvoices(evolutionDraft)) validatePecmuFile(file);
                  for (const file of Object.values(files)) validatePecmuFile(file);
                  const { care, evolution } = splitPecmuCareEvolution(values, state.supportsOutcomeDetail);
                  const normalized = { ...normalizeSupervisorValues(care, !episode.supervisorName), ...evolution };
                  const changes = changedCareFields(episode, normalized);
                  if (Object.keys(changes).length) await workflowJson(fetcher, `/acte-medical-pecmu/${episode.id}`, changes, 'PUT');
                  await sendCareDraftFiles(fetcher, ficheId, episode.id, evolutionDraft, files);
                  if (closeCase && !closed && episode.id === latest?.id) {
                    const today = new Date();
                    const closureDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
                    await workflowJson(fetcher, `${base}/close`, { reason: outcomeLabels[values.outcome as keyof typeof outcomeLabels], closureDate });
                  }
                  await evolutionDraft.clear();
                })} />
              </Panel>}
              {tab === 'care' && closed && <Panel title="Dossier clôturé">
                {ficheDocument('CLOSURE_FORM', 'Formulaire de clôture')}
                {canEdit ? <>
                  {upload(`${base}/documents/CLOSURE_FORM`, 'Remplacer le formulaire de clôture')}
                  {stageDraft.ready && <WorkflowForm key={`closure-${ficheId}-${version}`} allowClearing fields={[
                    { key: 'closureDate', type: 'date', label: 'Date de clôture' },
                    { key: 'reason', label: 'Motif de clôture' },
                    { key: 'notes', type: 'textarea', label: 'Notes de clôture' },
                  ]} initial={closure} restoredValues={stageDraft.values} onFieldsChange={patch => { void stageDraft.patch(patch); }} busy={busy} submitLabel="Enregistrer la correction de clôture" onSubmit={async values => {
                    const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) =>
                      value !== (key === 'closureDate' ? closure.closureDate?.slice(0, 10) : closure[key])));
                    return mutate(async () => {
                      if (Object.keys(changes).length) await workflowJson(fetcher, `${base}/close`, changes, 'PATCH');
                      await stageDraft.clear();
                    }, true);
                  }} />}
                </> : <Details values={closure} fields={[[ 'closureDate', 'Date de clôture' ], [ 'reason', 'Motif de clôture' ], [ 'notes', 'Notes de clôture' ]]} />}
              </Panel>}
              {tab === 'care' && canEdit && episode?.id === latest?.id && latest && !latest.outcome && <button disabled={busy} className="text-sm text-red-600" onClick={() => remove(`/acte-medical-pecmu/${latest.id}`)}>Supprimer la dernière prise en charge sans issue</button>}
            </>}
            {tab === 'psychological' && <PecmuPsychologicalCare ficheId={ficheId} fetcher={fetcher} onChanged={onChanged} canEdit={canEdit} />}
            {tab === 'followups' && <PecmuFollowUps ficheId={ficheId} fetcher={fetcher} version={version} busy={busy}
              canRead={true}
              canUpdate={canEdit}
              canDelete={canEdit}
              save={json} remove={remove} />}
            {tab === 'orientations' && <div className="space-y-6">
              <>
                <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <header className="border-b border-slate-100 bg-slate-50 px-5 py-4"><h3 className="text-lg font-semibold">Orientations enregistrées</h3><p className="mt-1 text-sm text-slate-500">Situation actuelle du dossier après la PECMU.</p></header>
                  <div className="space-y-5 p-5">
                    {recordedOrientations.size > 0 ? <ul className="flex flex-wrap gap-2">{[...recordedOrientations.keys()].map(code => <li key={code} className="rounded-md border border-primary/15 bg-primary/5 px-3 py-2 text-sm font-medium text-primary">{orientationOptions[code]}</li>)}</ul> : <p className="text-sm text-slate-500">Aucune orientation enregistrée.</p>}
                    {state.fiche.orientationNotes && <div className="border-t border-slate-100 pt-4"><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Notes enregistrées</p><p className="whitespace-pre-wrap text-sm text-slate-700">{state.fiche.orientationNotes}</p></div>}
                  </div>
                </section>
                {canEdit && stageDraft.ready && <section className="rounded-lg border border-primary/20 bg-white p-5">
                  <h3 className="text-lg font-semibold">Modifier les orientations</h3><p className="mb-5 mt-1 text-sm text-slate-500">Sélectionnez les accompagnements à prévoir, puis enregistrez vos modifications.</p>
                  <form onSubmit={async event => {
                    event.preventDefault();
                    await mutate(async () => {
                      await workflowJson(fetcher, `${base}/orientations`, { orientations: selectedOrientations, notes: orientationNotes });
                      await stageDraft.clear();
                    }, true);
                  }}><fieldset disabled={busy} className="space-y-5">
                    <div className="grid gap-3 md:grid-cols-3">{Object.entries(orientationOptions).map(([value, label]) => <label key={value} className={`flex cursor-pointer items-start gap-3 rounded-md border p-4 text-sm transition-colors ${selectedOrientations.includes(value) ? 'border-primary bg-primary/5 text-primary' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}><input type="checkbox" className="mt-0.5 accent-primary" checked={selectedOrientations.includes(value)} onChange={event => { void stageDraft.patch({ orientations: event.target.checked ? [...selectedOrientations, value] : selectedOrientations.filter(item => item !== value) }); }} /><span className="font-medium">{label}</span></label>)}</div>
                    <label className="block text-sm font-medium">Notes<textarea className={`${fieldClass} min-h-24`} value={orientationNotes} onChange={event => { void stageDraft.patch({ notes: event.target.value }); }} /></label>
                    <div className="flex justify-end border-t border-slate-100 pt-4"><button className={buttonClass}>{busy ? 'Enregistrement…' : 'Enregistrer les modifications'}</button></div>
                  </fieldset></form>
                </section>}
              </>
            </div>}
            {tab === 'history' && <Panel title="Historique du dossier">{state.history?.length ? <ol className="space-y-3">{state.history.map((entry, index) => <li key={entry.id ?? index} className="border-l-2 border-primary/30 pl-4 text-sm">{entry.action ? <p className="font-medium">{entry.action}</p> : entry.status && <PecmuStatusBadge fiche={{ status: entry.status }} />}<p className="text-slate-500">{dateLabel(entry.createdAt)}</p><p>{entry.comment}</p></li>)}</ol> : <><p className="mb-4 text-sm text-slate-500">L’API ne fournit pas d’historique détaillé pour ce dossier. Les prises en charge sont consultables dans leur onglet.</p><Details values={state.fiche} fields={[[ 'createdAt', 'Création du dossier'], ['updatedAt', 'Dernière mise à jour']]} /></>}</Panel>}
          </>}
        </main>
      </div>
      {careMode && state && canEdit && <PecmuNewCareModal mode={careMode} state={state} fields={careInputs} fetcher={fetcher} onFinish={finishCare} />}
    </ModalBody></Modal>
    {preview && <PecmuDocumentViewer document={preview} onClose={() => setPreview(null)} />}
  </>;
}

const orientationLabels: Record<string, string> = { PSYCHOLOGICAL_SUPPORT: 'Accompagnement psychologique', ECONOMIC_POOL: 'Pool économique', COMPENSATION: 'Indemnisation' };
function Panel({ title, children }: { title: string; children: React.ReactNode }) { return <section className="space-y-4 border border-slate-200 bg-white p-5"><h3 className="text-lg font-semibold">{title}</h3>{children}</section>; }
function Empty({ text }: { text: string }) { return <p className="py-4 text-sm text-slate-500">{text}</p>; }
const medicalSheetValue = (value: any, key?: string) => {
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Oui' : 'Non';
  if (Array.isArray(value)) return value.map(item => typeof item === 'string' ? orientationLabels[item] || item : item?.label || item?.type || '—').join(', ') || '—';
  if (typeof value === 'object') return '—';
  if (key === 'sex') {
    const sex = String(value).trim().toUpperCase();
    if (['M', 'MALE', 'MASCULIN'].includes(sex)) return 'Masculin';
    if (['F', 'FEMALE', 'FÉMININ', 'FEMININ'].includes(sex)) return 'Féminin';
  }
  return String(value);
};
function MedicalAlertSheet({ fiche }: { fiche: Record<string, any> }) {
  const values = { ...fiche, sex: medicalSheetValue(fiche.sex, 'sex') };
  const sources = readAlertSources(fiche);
  const sections: Array<{ title: string; fields: Array<[string, string]> }> = [
    { title: 'Identification de la victime', fields: [
      ['victimName', 'Nom de la victime'], ['victimeId', 'Identifiant de la victime maître'], ['lucNumber', 'Numéro LUC'], ['age', 'Âge'], ['sex', 'Sexe'], ['province', 'Province'], ['locality', 'Localité'], ['victimAddress', 'Adresse'], ['victimPhone', 'Téléphone'], ['emergencyContactName', 'Contact d’urgence'], ['emergencyContactRelationship', 'Lien de parenté'],
    ] },
    { title: 'Structure de provenance', fields: [
      ['careStructureName', 'Établissement'], ['healthZone', 'Zone de santé'], ['healthArea', 'Aire de santé'], ['careStructureAddress', 'Adresse de la structure'], ['doctorOrNurseContact', 'Contact médical'],
    ] },
    { title: 'Situation médicale', fields: [
      ['violationType', 'Violation(s) signalée(s)'], ['incidentDetails', 'Détails de l’incident'], ['incidentPeriod', 'Période / dates'], ['affectedBodyParts', 'Parties du corps atteintes'], ['medicalStatus', 'Statut médical'], ['vitalPrognosis', 'Pronostic vital'], ['otherComplaints', 'Autres plaintes'],
    ] },
    { title: 'Signes cliniques', fields: [
      ['highFever', 'Forte fièvre'], ['comaOrLossOfConsciousness', 'Coma / perte de connaissance'], ['convulsions', 'Convulsions'], ['extremeFatigue', 'Fatigue intense'], ['hypertension', 'Hypertension'], ['hyperglycemia', 'Hyperglycémie'], ['bleeding', 'Saignement'], ['wounds', 'Plaies'], ['breathingDifficulty', 'Difficulté à respirer'], ['severeDiarrhea', 'Diarrhée sévère'], ['vomiting', 'Vomissement'],
    ] },
  ];
  return <Panel title="Fiche d’alerte"><div className="divide-y divide-slate-200">
    {sections.map(section => <section key={section.title} className="py-3 first:pt-0 last:pb-0">
      <h4 className="border-b border-slate-100 pb-2 text-sm font-semibold text-slate-800">{section.title}</h4>
      <Details values={values} fields={section.fields} />
    </section>)}
    <section className="space-y-3 py-3">
      <h4 className="border-b border-slate-100 pb-2 text-sm font-semibold text-slate-800">Sources de l’alerte</h4>
      {!sources.length && <p className="text-sm text-slate-500">Aucune source renseignée.</p>}
      {sources.map((source, index) => <div key={index}>
        <h5 className="text-sm font-medium">Source {index + 1}</h5>
        <Details values={{ ...source, structureType: alertStructureTypes[source.structureType || ''] || source.structureType }}
          fields={[['structureType', 'Type de source'], ['structureName', 'Structure'],
            ...(source.otherStructureType ? [['otherStructureType', 'Précision'] as [string, string]] : []),
            ['contactName', 'Personne de contact'], ['phone', 'Téléphone'], ['relationship', 'Lien avec la victime'], ['address', 'Adresse']]} />
      </div>)}
    </section>
  </div></Panel>;
}
function Details({ values, fields }: { values: Record<string, any>; fields: Array<[string, string]> }) {
  return <dl className="grid gap-3 py-3 text-sm md:grid-cols-2">{fields.map(([key, label]) => <div key={key}><dt className="text-slate-500">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words font-medium">{typeof values[key] === 'boolean' ? values[key] ? 'Oui' : 'Non' : Array.isArray(values[key]) ? values[key].map((value: any) => typeof value === 'string' ? orientationLabels[value] || value : value.label || value.type || '—').join(', ') : typeof values[key] === 'object' ? '—' : values[key] ?? '—'}</dd></div>)}</dl>;
}
type FinishUpload = (file: File, clear: () => Promise<void>, requestKey?: string) => Promise<boolean>;

function Upload({ draftKey, label, busy, invoice = false, onUpload }: { draftKey: string; label: string; busy: boolean; invoice?: boolean; onUpload: FinishUpload }) {
  const draft = usePecmuFormDraft(draftKey);
  const file = Array.isArray(draft.files.document) ? undefined : draft.files.document;
  const input = useRef<HTMLInputElement>(null);
  if (!draft.ready) return <p role="status" className="text-sm text-slate-600">Chargement du formulaire…</p>;
  return <form onSubmit={async event => {
    event.preventDefault();
    if (!file) return;
    const requestKey = invoice ? draft.values.requestKey || crypto.randomUUID() : undefined;
    if (invoice && !draft.values.requestKey) await draft.patch({ requestKey });
    if (await onUpload(file, draft.clear, requestKey) && input.current) input.current.value = '';
  }}>
    <fieldset disabled={busy} className="flex flex-wrap items-end gap-3 border border-slate-200 bg-slate-50 p-3">
      <label className="min-w-0 flex-1 text-sm font-medium">{label}
        <input ref={input} required={!file} type="file" accept=".pdf,.png,.jpg,.jpeg" className={fieldClass} onChange={event => {
          const selected = event.target.files?.[0];
          if (selected) {
            void draft.setFile('document', selected);
            if (invoice) void draft.patch({ requestKey: crypto.randomUUID() });
          }
        }} />
      </label>
      <button disabled={!file} className={buttonClass}>Déposer le fichier</button>
      {file && <p className="w-full break-all text-sm text-slate-600">Pièce sélectionnée · {file.name}</p>}
      {draft.warning && <p role="alert" className="w-full text-sm text-red-700">{draft.warning}</p>}
    </fieldset>
  </form>;
}

function MedicalUpload({ draftKey, busy, onUpload }: { draftKey: string; busy: boolean; onUpload: (type: string, ...args: Parameters<FinishUpload>) => Promise<boolean> }) {
  const draft = usePecmuFormDraft(draftKey);
  const type: string = draft.values.type || 'MEDICAL_REPORT';
  if (!draft.ready) return <p role="status" className="text-sm text-slate-600">Chargement du formulaire…</p>;
  return <div className="space-y-3">
    <label className="block text-sm">Type de pièce<select disabled={busy} className={fieldClass} value={type} onChange={event => { void draft.patch({ type: event.target.value }); }}>
      {Object.entries({ EXAM: 'Examen médical', ...medicalDocumentTypes }).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    {draft.warning && <p role="alert" className="text-sm text-red-700">{draft.warning}</p>}
    <Upload key={type} draftKey={draftKey ? `${draftKey}:${type}` : ''} label="Fichier PDF, PNG ou JPEG" busy={busy} invoice={type === 'INVOICE'}
      onUpload={(file, clear, requestKey) => onUpload(type, file, async () => { await clear(); await draft.clear(); }, requestKey)} />
  </div>;
}
