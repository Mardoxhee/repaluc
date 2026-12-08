'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, Plus, Save, Upload } from 'lucide-react';
import type { PecmuFetcher } from '../services/pecmuApi';
import {
  addPsychologicalHomeVisit, addPsychologicalTherapySession, closePsychologicalCare,
  createPsychologicalCare, getMedicalSupervisorOptions, getPsychologicalCare,
  PecmuApiError, updatePsychologicalCare, updatePsychologicalEntry, uploadPsychologicalReport,
  type PsychologicalCare, type SupervisorOption,
} from '../services/pecmuWorkflowApi';
import { buttonClass, fieldClass } from './WorkflowForm';
import { getWorkflowDraftKey, usePecmuFormDraft } from './usePecmuFormDraft';
import PecmuDocumentViewer, { type DocumentPreview } from './PecmuDocumentViewer';

const today = () => new Date().toISOString().slice(0, 10);
const errorMessages: Record<string, string> = {
  PSYCHOLOGICAL_CARE_ALREADY_EXISTS: 'Une prise en charge psychologique existe déjà.',
  PSYCHOLOGICAL_CARE_NOT_ALLOWED: 'Le statut actuel ne permet pas de commencer la psychologie.',
  PSYCHOLOGICAL_CARE_ALREADY_CLOSED: 'La prise en charge psychologique est déjà clôturée.',
  PSYCHOLOGICAL_REPORT_REQUIRED: 'Le rapport psychologique est obligatoire.',
  PSYCHOLOGICAL_CARE_CLOSURE_REQUIRED: 'Clôturez d’abord la prise en charge psychologique.',
  RESOURCE_OUT_OF_SCOPE: 'Ce dossier ne fait pas partie de votre périmètre.',
  INSUFFICIENT_PERMISSIONS: 'Vous ne possédez pas la permission requise.',
  CORE_SSO_UNAVAILABLE: 'Le service d’authentification est temporairement indisponible. Réessayez.',
};
const messageFor = (error: any) => errorMessages[error?.code] || error?.message || 'Une erreur est survenue.';
const hasReport = (care: PsychologicalCare | null) => Boolean(care && (care.report || care.reportFile || care.reportName || care.reportUploaded === true || care.reportMetadata));

type FormState = { supervisorName: string; supervisorOtherName: string; complaints: string; initialEvaluation: string; diagnosticHypothesis: string; therapiesReceived: string };

export default function PecmuPsychologicalCare({ ficheId, fetcher, onChanged, canEdit }: {
  ficheId: number; fetcher: PecmuFetcher; onChanged: () => void; canEdit: boolean;
}) {
  const [care, setCare] = useState<PsychologicalCare | null>(null);
  const [supervisors, setSupervisors] = useState<SupervisorOption[]>([]);
  const [otherOption, setOtherOption] = useState<SupervisorOption & { requiresSpecification?: boolean }>({ value: 'OTHER', label: 'Autre à préciser', requiresSpecification: true });
  const [supervisorLookupFailed, setSupervisorLookupFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [visitId, setVisitId] = useState<number | null>(null);
  const submitting = useRef(false);
  const [reload, setReload] = useState(0);
  const [reportPreview, setReportPreview] = useState<DocumentPreview | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(''); setNotFound(false);
    try {
      const fresh = await getPsychologicalCare(fetcher, ficheId);
      setCare(fresh);
    } catch (e: any) {
      const code = e instanceof PecmuApiError ? e.code : e?.code;
      const statusCode = e instanceof PecmuApiError ? e.statusCode : e?.statusCode;
      if (statusCode === 404 && code === 'PSYCHOLOGICAL_CARE_NOT_FOUND') { setCare(null); setNotFound(true); }
      else { setError(messageFor(e)); setCare(null); }
    } finally { setLoading(false); }
  }, [fetcher, ficheId, reload]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!canEdit) return;
    let active = true;
    void getMedicalSupervisorOptions(fetcher).then(result => {
      if (!active) return;
      setSupervisors(result.data); setOtherOption(result.other); setSupervisorLookupFailed(false);
    }).catch(() => { if (active) { setSupervisorLookupFailed(true); setSupervisors([]); } });
    return () => { active = false; };
  }, [fetcher, canEdit]);

  const closed = care?.isClosed === true || care?.status === 'CLOSED';
  const createAllowed = canEdit && !loading && !care;
  const updateAllowed = canEdit && !loading && Boolean(care);
  const sessions = Array.isArray(care?.therapySessions) ? care.therapySessions : Array.isArray((care as any)?.sessions) ? (care as any).sessions : [];
  const visits = Array.isArray(care?.homeVisits) ? care.homeVisits : Array.isArray((care as any)?.visits) ? (care as any).visits : [];

  const key = (scope: string) => canEdit && (care || (notFound && scope === 'care'))
    ? getWorkflowDraftKey(ficheId, `psychological:${care?.id ?? 'new'}:${scope}`) : '';
  const careDraft = usePecmuFormDraft(key('care'));
  const sessionDraft = usePecmuFormDraft(key(`session:${sessionId ?? 'new'}`));
  const visitDraft = usePecmuFormDraft(key(`visit:${visitId ?? 'new'}`));
  const evaluationDraft = usePecmuFormDraft(key('evaluation'));
  const reportDraft = usePecmuFormDraft(key('report'));
  const closureDraft = usePecmuFormDraft(key('closure'));
  const mainForms = care ? [careDraft, evaluationDraft, reportDraft, closureDraft] : [careDraft];
  const pendingDrafts = canEdit && mainForms.some(draft => !draft.ready);
  const activeForms = care ? [...mainForms, sessionDraft, visitDraft] : mainForms;
  const warning = canEdit && (care || notFound) && activeForms.find(draft => draft.warning)?.warning;
  const form: FormState = {
    supervisorName: care?.supervisorName ?? '', supervisorOtherName: '', complaints: care?.complaints ?? '',
    initialEvaluation: care?.initialEvaluation ?? '', diagnosticHypothesis: care?.diagnosticHypothesis ?? '',
    therapiesReceived: care?.therapiesReceived ?? '', ...(canEdit ? careDraft.values : {}),
  };
  const savedSession = sessionId === null ? null : sessions.find((item: { id?: number }) => Number(item.id) === sessionId);
  const savedVisit = visitId === null ? null : visits.find((item: { id?: number }) => Number(item.id) === visitId);
  const session = {
    date: savedSession?.date?.slice(0, 10) ?? (sessionId === null ? today() : ''), therapy: savedSession?.therapy ?? '', notes: savedSession?.notes ?? '',
    ...sessionDraft.values,
  };
  const visit = {
    date: savedVisit?.date?.slice(0, 10) ?? (visitId === null ? today() : ''), observations: savedVisit?.observations ?? '',
    ...visitDraft.values,
  };
  const postTherapyEvaluation = String(evaluationDraft.values.postTherapyEvaluation ?? care?.postTherapyEvaluation ?? '');
  const closureDate = String(closureDraft.values.closureDate ?? care?.closureDate?.slice(0, 10) ?? today());
  const closureNotes = String(closureDraft.values.closureNotes ?? care?.closureNotes ?? '');
  const reportFile = Array.isArray(reportDraft.files.report) ? null : reportDraft.files.report;
  const run = async (operation: () => Promise<unknown>, ...completed: Array<{ clear: () => Promise<void> }>) => {
    if (submitting.current || !canEdit) return false;
    submitting.current = true;
    setBusy(true); setError('');
    try {
      await operation();
      await Promise.all(completed.map(draft => draft.clear()));
      setReload(value => value + 1);
      onChanged();
      return true;
    }
    catch (e: any) { setError(messageFor(e)); return false; }
    finally { submitting.current = false; setBusy(false); }
  };
  const supervisorName = (values: FormState) => values.supervisorName === otherOption.value ? values.supervisorOtherName.trim() : values.supervisorName.trim();
  const saveCare = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = supervisorName(form);
    if (!name && (!care || care.supervisorName || form.supervisorName === otherOption.value)) { setError('Choisissez ou saisissez le nom du superviseur.'); return; }
    const payload = { supervisorName: name, complaints: form.complaints, initialEvaluation: form.initialEvaluation, diagnosticHypothesis: form.diagnosticHypothesis, therapiesReceived: form.therapiesReceived };
    if (care) {
      const corrections = Object.fromEntries(Object.entries(payload).filter(([key, value]) => value !== (care[key] ?? '')));
      if (Object.keys(corrections).length) await run(() => updatePsychologicalCare(fetcher, care.id, corrections), careDraft);
      else await careDraft.clear();
    }
    else if (createAllowed) await run(() => createPsychologicalCare(fetcher, { fichePecmuId: ficheId, ...payload }), careDraft);
  };
  const openReport = async () => {
    const report: any = care?.report;
    const url = typeof report === 'string' ? report : report?.url || report?.src || report?.file || report?.path || care?.reportFile;
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) { setError('L’URL directe du rapport psychologique est indisponible.'); return; }
    setError('');
    setReportPreview({ url, name: String(reportLabel || 'Rapport psychologique'), mimeType: typeof report === 'object' ? report?.mimeType : undefined });
  };
  const downloadUrl = typeof care?.report === 'object' && care.report ? care.report.downloadUrl : undefined;
  const reportLabel = typeof care?.report === 'object' && care.report ? care.report.originalName || care.report.filename : care?.reportName || care?.reportFile;

  return <section className="space-y-5">
    {error && <div role="alert" className="border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
    {warning && <p role="alert" className="text-sm text-red-700">{warning}</p>}
    {loading || pendingDrafts ? <p role="status" className="text-sm text-slate-500">Chargement du dossier psychologique…</p> : null}
    {!loading && !pendingDrafts && notFound && <section className="space-y-3 rounded border border-slate-200 bg-white p-5">
      <h3 className="text-lg font-semibold">Aucune prise en charge psychologique</h3><p className="text-sm text-slate-600">Ce dossier est éligible à un suivi psychologique distinct du suivi médical.</p>
      {createAllowed ? <form onSubmit={saveCare} className="space-y-4">
        <SupervisorSelect form={form} update={(key, value) => { void careDraft.patch({ [key]: value }); }} supervisors={supervisors} otherOption={otherOption} freeEntry={supervisorLookupFailed} disabled={busy} />
        <button disabled={busy} className={`${buttonClass} inline-flex items-center gap-2`}><Plus size={16} />{busy ? 'Ouverture…' : 'Commencer la prise en charge psychologique'}</button>
      </form> : null}
    </section>}
    {!loading && !pendingDrafts && care && <>
      <form onSubmit={saveCare} className="space-y-4 rounded border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-semibold">Dossier psychologique #{care.id}</h3><p className="text-sm text-slate-500">Statut : {closed ? 'Clôturé' : care.status || 'En cours'}</p></div><p className="rounded bg-primary/5 px-3 py-2 text-sm font-semibold text-primary">Séances réalisées : {care.therapyCount ?? sessions.length}</p></div>
        {canEdit ? <SupervisorSelect form={form} update={(key, value) => { void careDraft.patch({ [key]: value }); }} supervisors={supervisors} otherOption={otherOption} freeEntry={supervisorLookupFailed} disabled={busy} required={Boolean(care.supervisorName)} /> : <div className="text-sm"><span className="text-slate-500">Superviseur</span><p>{care.supervisorName || '—'}</p></div>}
        <div className="grid gap-4 md:grid-cols-2">
          <TextArea label="Plaintes psychologiques" value={form.complaints} onChange={complaints => { void careDraft.patch({ complaints }); }} disabled={!updateAllowed || busy} />
          <TextArea label="Évaluation initiale" value={form.initialEvaluation} onChange={initialEvaluation => { void careDraft.patch({ initialEvaluation }); }} disabled={!updateAllowed || busy} />
          <TextArea label="Hypothèse diagnostique" value={form.diagnosticHypothesis} onChange={diagnosticHypothesis => { void careDraft.patch({ diagnosticHypothesis }); }} disabled={!updateAllowed || busy} />
          <TextArea label="Thérapies reçues" value={form.therapiesReceived} onChange={therapiesReceived => { void careDraft.patch({ therapiesReceived }); }} disabled={!updateAllowed || busy} />
        </div>
        {updateAllowed && <button disabled={busy} className={`${buttonClass} inline-flex items-center gap-2`}><Save size={16} />Enregistrer le dossier psychologique</button>}
      </form>

      <section className="space-y-4 rounded border border-slate-200 bg-white p-5">
        <h3 className="text-lg font-semibold">Séances de thérapie</h3>
        {sessions.length ? <ol className="space-y-3">{sessions.map((item: any, index: number) => <li key={item.id ?? index} className="border-l-2 border-primary/30 pl-4"><p className="font-medium">{item.therapy || 'Séance'}</p><p className="text-xs text-slate-500">{item.date || 'Date non renseignée'}{item.agent ? ` · ${item.agent}` : ''}</p>{item.notes && <p className="whitespace-pre-wrap text-sm">{item.notes}</p>}
          {updateAllowed && (Number(item.id) > 0 ? <button type="button" disabled={busy} className="mt-2 text-sm font-semibold text-primary" onClick={() => {
            setSessionId(Number(item.id));
          }}>Modifier la séance</button> : <p className="text-xs text-slate-500">Identifiant de séance manquant dans la réponse du serveur.</p>)}
        </li>)}</ol> : <p className="text-sm text-slate-500">Aucune séance enregistrée.</p>}
        {updateAllowed && sessionDraft.ready && <form onSubmit={event => { event.preventDefault(); void run(() => sessionId === null
            ? addPsychologicalTherapySession(fetcher, care.id, session)
            : updatePsychologicalEntry(fetcher, care.id, 'therapy-sessions', sessionId, session), sessionDraft).then(ok => { if (ok) setSessionId(null); }); }} className="grid gap-3 border-t border-slate-100 pt-4 md:grid-cols-3">
          <label className="text-sm">Date<input required type="date" className={fieldClass} disabled={busy} value={session.date} onChange={e => { void sessionDraft.patch({ date: e.target.value }); }} /></label>
          <label className="text-sm">Thérapie<input required className={fieldClass} disabled={busy} value={session.therapy} onChange={e => { void sessionDraft.patch({ ...(sessionId === null ? { date: session.date } : {}), therapy: e.target.value }); }} /></label>
          <label className="text-sm md:col-span-3">Notes<textarea className={fieldClass} disabled={busy} value={session.notes} onChange={e => { void sessionDraft.patch({ ...(sessionId === null ? { date: session.date } : {}), notes: e.target.value }); }} /></label>
          <button disabled={busy} className={`${buttonClass} inline-flex items-center gap-2 md:col-span-3`}>{sessionId === null ? <><Plus size={16} />Ajouter une séance</> : <><Save size={16} />Enregistrer la correction de la séance</>}</button>
          {sessionId !== null && <button type="button" disabled={busy} onClick={() => { void sessionDraft.clear().then(() => setSessionId(null)).catch(e => setError(messageFor(e))); }} className="text-sm font-semibold text-slate-600">Annuler la correction</button>}
        </form>}
      </section>

      <section className="space-y-3 rounded border border-slate-200 bg-white p-5">
        <h3 className="text-lg font-semibold">Évaluation post-thérapie</h3>
        {updateAllowed ? <form className="space-y-3" onSubmit={event => {
          event.preventDefault();
          void run(() => updatePsychologicalCare(fetcher, care.id, { postTherapyEvaluation: postTherapyEvaluation.trim() }), evaluationDraft);
        }}>
          <TextArea label="Observations après les thérapies" value={postTherapyEvaluation} onChange={value => { void evaluationDraft.patch({ postTherapyEvaluation: value }); }} disabled={busy} />
          <button disabled={busy} className={buttonClass}>Enregistrer l’évaluation</button>
        </form> : <p className="whitespace-pre-wrap text-sm">{care.postTherapyEvaluation || 'Aucune évaluation enregistrée.'}</p>}
      </section>

      <section className="space-y-4 rounded border border-slate-200 bg-white p-5">
        <h3 className="text-lg font-semibold">Visites à domicile</h3>
        {visits.length ? <ul className="space-y-3">{visits.map((item: any, index: number) => <li key={item.id ?? index} className="border-t border-slate-100 pt-3"><p className="font-medium">{item.date || 'Date non renseignée'}{item.agent ? ` · ${item.agent}` : ''}</p><p className="whitespace-pre-wrap text-sm text-slate-600">{item.observations}</p>
          {updateAllowed && (Number(item.id) > 0 ? <button type="button" disabled={busy} className="mt-2 text-sm font-semibold text-primary" onClick={() => {
            setVisitId(Number(item.id));
          }}>Modifier la visite</button> : <p className="text-xs text-slate-500">Identifiant de visite manquant dans la réponse du serveur.</p>)}
        </li>)}</ul> : <p className="text-sm text-slate-500">Aucune visite enregistrée.</p>}
        {updateAllowed && visitDraft.ready && <form onSubmit={event => { event.preventDefault(); void run(() => visitId === null
            ? addPsychologicalHomeVisit(fetcher, care.id, visit)
            : updatePsychologicalEntry(fetcher, care.id, 'home-visits', visitId, visit), visitDraft).then(ok => { if (ok) setVisitId(null); }); }} className="grid gap-3 border-t border-slate-100 pt-4 md:grid-cols-2">
          <label className="text-sm">Date<input required type="date" className={fieldClass} disabled={busy} value={visit.date} onChange={e => { void visitDraft.patch({ date: e.target.value }); }} /></label>
          <label className="text-sm md:col-span-2">Observations<textarea required className={fieldClass} disabled={busy} value={visit.observations} onChange={e => { void visitDraft.patch({ ...(visitId === null ? { date: visit.date } : {}), observations: e.target.value }); }} /></label>
          <button disabled={busy} className={`${buttonClass} inline-flex items-center gap-2 md:col-span-2`}>{visitId === null ? <><Plus size={16} />Ajouter une visite</> : <><Save size={16} />Enregistrer la correction de la visite</>}</button>
          {visitId !== null && <button type="button" disabled={busy} onClick={() => { void visitDraft.clear().then(() => setVisitId(null)).catch(e => setError(messageFor(e))); }} className="text-sm font-semibold text-slate-600">Annuler la correction</button>}
        </form>}
      </section>

      <section className="space-y-3 rounded border border-slate-200 bg-white p-5">
        <h3 className="text-lg font-semibold">Rapport psychologique</h3>
        {hasReport(care) ? <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-slate-100 p-3"><span className="break-all text-sm">{String(reportLabel || 'Rapport psychologique enregistré')}</span><button type="button" onClick={openReport} className="inline-flex items-center gap-2 text-sm font-semibold text-primary"><ExternalLink size={16} />Visualiser le rapport</button></div> : <p className="text-sm text-slate-500">Aucun rapport déposé.</p>}
        {downloadUrl && /^https?:\/\//i.test(downloadUrl) && <a href={downloadUrl} download={reportLabel || true} className="inline-flex items-center gap-2 text-sm font-semibold text-primary"><Download size={16} />Télécharger le rapport</a>}
        {updateAllowed && <form onSubmit={event => { event.preventDefault(); if (reportFile) void run(() => uploadPsychologicalReport(fetcher, care.id, reportFile), reportDraft); }} className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 text-sm">Fichier PDF, PNG ou JPEG<input required={!reportFile} disabled={busy} type="file" accept=".pdf,.png,.jpg,.jpeg" className={fieldClass} onChange={event => { const file = event.target.files?.[0]; if (file) void reportDraft.setFile('report', file); }} /></label>
          {reportFile && <p className="break-all text-sm text-slate-600">Pièce sélectionnée · {reportFile.name}</p>}
          <button disabled={busy || !reportFile} className={`${buttonClass} inline-flex items-center gap-2`}><Upload size={16} />Téléverser le rapport</button>
        </form>}
      </section>

      {closed && <section className="rounded border border-slate-200 bg-white p-5"><h3 className="font-semibold">Prise en charge clôturée</h3><p className="mt-2 text-sm">{care.postTherapyEvaluation || postTherapyEvaluation || 'Évaluation post-thérapie non renseignée'}</p><p className="text-sm text-slate-600">Clôturée le {care.closureDate || '—'}{care.closureNotes ? ` · ${care.closureNotes}` : ''}</p></section>}
      {updateAllowed && <section className="space-y-4 rounded border border-slate-200 bg-white p-5">
        <h3 className="text-lg font-semibold">Clôture psychologique</h3>
        <p className="text-sm text-slate-600">Enregistrez les informations de clôture. Le backend validera les pièces obligatoires.</p>
        <label className="block text-sm">Date de clôture<input type="date" className={fieldClass} disabled={busy} value={closureDate} onChange={event => { void closureDraft.patch({ closureDate: event.target.value }); }} /></label>
        <label className="block text-sm">Notes de clôture<textarea className={fieldClass} disabled={busy} value={closureNotes} onChange={event => { void closureDraft.patch({ ...(care.closureDate ? {} : { closureDate }), closureNotes: event.target.value }); }} /></label>
        <button type="button" disabled={busy} onClick={() => void run(() => closed
          ? updatePsychologicalCare(fetcher, care.id, { closureDate, closureNotes })
          : closePsychologicalCare(fetcher, care.id, { postTherapyEvaluation, closureDate, closureNotes }), closureDraft, ...(closed ? [] : [evaluationDraft]))} className={buttonClass}>{closed ? 'Enregistrer la correction de clôture' : 'Clôturer le suivi psychologique'}</button>
      </section>}
    </>}
    {reportPreview && <PecmuDocumentViewer document={reportPreview} onClose={() => setReportPreview(null)} />}
  </section>;
}

function SupervisorSelect({ form, update, supervisors, otherOption, freeEntry, disabled, required = true }: {
  form: FormState; update: (key: keyof FormState, value: string) => void; supervisors: SupervisorOption[];
  otherOption: SupervisorOption & { requiresSpecification?: boolean }; freeEntry: boolean; disabled: boolean; required?: boolean;
}) {
  return <div className="grid gap-3 md:grid-cols-2">
    {freeEntry ? <label className="text-sm font-medium">Superviseur<input required={required} disabled={disabled} className={fieldClass} value={form.supervisorName} onChange={event => update('supervisorName', event.target.value)} placeholder="Nom du superviseur" /></label> : <label className="text-sm font-medium">Superviseur<select required={required} disabled={disabled} className={fieldClass} value={form.supervisorName} onChange={event => update('supervisorName', event.target.value)}><option value="">Sélectionner</option>{form.supervisorName && form.supervisorName !== otherOption.value && !supervisors.some(option => option.value === form.supervisorName) && <option value={form.supervisorName}>{form.supervisorName}</option>}{supervisors.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}<option value={otherOption.value}>{otherOption.label}</option></select></label>}
    {!freeEntry && form.supervisorName === otherOption.value && <label className="text-sm font-medium">Nom du superviseur<input required disabled={disabled} className={fieldClass} value={form.supervisorOtherName} onChange={event => update('supervisorOtherName', event.target.value)} /></label>}
    {freeEntry && <p className="self-end text-xs text-amber-700">La liste des superviseurs est indisponible ; la saisie libre reste possible.</p>}
  </div>;
}

function TextArea({ label, value, onChange, disabled }: { label: string; value: string; onChange: (value: string) => void; disabled: boolean }) {
  return <label className="block text-sm font-medium">{label}<textarea disabled={disabled} className={`${fieldClass} min-h-24`} value={value} onChange={event => onChange(event.target.value)} /></label>;
}
