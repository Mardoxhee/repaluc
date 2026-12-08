'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Download, Loader2, Users } from 'lucide-react';
import { loadPecmuOpsAgents, type PecmuOpsAgent } from '../services/pecmuManagementAccess';
import { loadPecmuManagement, type PecmuManagementReport } from '../services/pecmuManagementApi';
import { PecmuApiError, pecmuRequest } from '../services/pecmuWorkflowApi';
import { getPecmuEncodingPeriod } from './pecmuEncodingRates';
import { getManagementView, type ManagementDimension, type PecmuManagementView } from './pecmuManagementView';
import PecmuManagementResults from './PecmuManagementResults';

const field = 'mt-1 block h-10 w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/25';
const action = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:border-primary hover:text-primary focus-visible:outline-primary disabled:cursor-default disabled:opacity-50';

function errorText(error: unknown) {
  if (error instanceof PecmuApiError) {
    if (error.statusCode === 404 || error.statusCode === 501) return 'Cette fonctionnalité est indisponible sur le serveur.';
    if (error.statusCode === 403) return 'Le serveur refuse l’accès à ces données.';
  }
  if (error instanceof TypeError) return 'La connexion au serveur a échoué.';
  return error instanceof Error ? error.message : 'Le serveur n’a pas pu répondre.';
}

function LoadError({ title, message, retry }: { title: string; message: string; retry: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
    <div><p className="font-semibold">{title}</p><p>{message}</p></div>
    <button type="button" className="rounded px-2 py-1 font-semibold underline focus-visible:outline-current" aria-label={`Réessayer · ${title}`} onClick={retry}>Réessayer</button>
  </div>;
}

function ExportButton({ view, disabled }: { view: PecmuManagementView | null; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const locked = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  async function download() {
    if (!view || disabled || locked.current) return;
    locked.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const { downloadManagementWorkbook } = await import('./pecmuManagementExport');
      if (mounted.current) downloadManagementWorkbook(view);
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return <div className="shrink-0">
    <button type="button" className={action} disabled={!view || busy || disabled} onClick={download}>
      {busy ? <Loader2 size={16} aria-hidden="true" className="animate-spin" /> : <Download size={16} aria-hidden="true" />}
      Exporter en Excel
    </button>
    {failed && <p role="alert" className="mt-1 text-xs text-red-700">Export impossible. Réessayez.</p>}
  </div>;
}

type Result<T> = { data: T } | { error: string };

export default function PecmuManagementPanel() {
  const [period, setPeriod] = useState(() => {
    const { startDate, endDate } = getPecmuEncodingPeriod();
    return { from: startDate, to: endDate };
  });
  const [draft, setDraft] = useState(period);
  const [agentId, setAgentId] = useState('');
  const [dimension, setDimension] = useState<ManagementDimension>('province');
  const [directoryAttempt, setDirectoryAttempt] = useState(0);
  const [reportAttempt, setReportAttempt] = useState(0);
  const [directoryState, setDirectoryState] = useState<Result<PecmuOpsAgent[]> & { attempt: number; accessDenied?: boolean }>();
  const [reportState, setReportState] = useState<Result<PecmuManagementReport> & { key: string }>();
  const key = JSON.stringify([period.from, period.to, agentId, reportAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    loadPecmuOpsAgents(pecmuRequest, controller.signal).then(data => {
      if (!controller.signal.aborted) setDirectoryState({ attempt: directoryAttempt, data });
    }).catch(error => {
      if (!controller.signal.aborted) setDirectoryState({
        attempt: directoryAttempt, error: errorText(error),
        accessDenied: error instanceof PecmuApiError && (error.statusCode === 401 || error.statusCode === 403),
      });
    });
    return () => controller.abort();
  }, [directoryAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    loadPecmuManagement(pecmuRequest, { ...period, agentId: agentId || undefined }, controller.signal).then(data => {
      if (!controller.signal.aborted) setReportState({ key, data });
    }).catch(error => {
      if (!controller.signal.aborted) setReportState({ key, error: errorText(error) });
    });
    return () => controller.abort();
  }, [period, agentId, key]);

  const directoryResult = directoryState?.attempt === directoryAttempt ? directoryState : undefined;
  const reportResult = reportState?.key === key ? reportState : undefined;
  const directory = directoryResult && 'data' in directoryResult ? directoryResult.data : undefined;
  const reportAvailable = directoryResult !== undefined && !directoryResult.accessDenied;
  const report = reportAvailable && reportResult && 'data' in reportResult ? reportResult.data : undefined;
  const view = useMemo(() => report ? getManagementView(report, directory ?? [], agentId, dimension) : null,
    [report, directory, agentId, dimension]);
  const options = new Map(directory?.map(agent => [agent.id, agent.label]));
  for (const row of report?.byAgent ?? []) {
    if (!options.has(row.agentId)) options.set(row.agentId, `Agent n°${row.agentId}`);
  }
  if (agentId && !options.has(agentId)) options.set(agentId, `Agent n°${agentId}`);
  const invalidPeriod = !draft.from || !draft.to || draft.from > draft.to;
  const pendingDates = draft.from !== period.from || draft.to !== period.to;
  function applyPeriod(event: FormEvent) {
    event.preventDefault();
    if (pendingDates && !invalidPeriod && !directoryResult?.accessDenied) setPeriod(draft);
  }
  function retryDirectory() {
    if (directoryResult?.accessDenied) setReportAttempt(attempt => attempt + 1);
    setDirectoryAttempt(attempt => attempt + 1);
  }
  return <section aria-label="Suivi des agents OPS" className="min-w-0 space-y-5 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-secondary/10 p-2 text-secondary"><Users size={20} aria-hidden="true" /></div>
        <div><h2 className="text-xl font-bold tracking-tight text-slate-950">Suivi des agents OPS</h2>
          <p className="mt-0.5 text-sm text-slate-600">Dossiers créés sur la période, selon leur situation actuelle.</p>
        </div>
      </div>
      <ExportButton key={key + dimension} view={view} disabled={pendingDates || directory === undefined} />
    </div>
    <form onSubmit={applyPeriod} className="grid gap-3 border-y border-slate-200 py-4 sm:grid-cols-2 lg:grid-cols-[minmax(10rem,2fr)_minmax(9rem,1fr)_minmax(9rem,1fr)_auto] lg:items-end">
      <label className="min-w-0 text-sm font-semibold text-slate-700">Agent OPS
        <select className={field} value={agentId} disabled={directoryResult?.accessDenied} onChange={event => setAgentId(event.target.value)}>
          <option value="">Tous les agents</option>
          {Array.from(options, ([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <label className="min-w-0 text-sm font-semibold text-slate-700">Du
        <input className={field} type="date" required value={draft.from} max={draft.to || undefined} onChange={event => setDraft({ ...draft, from: event.target.value })} />
      </label>
      <label className="min-w-0 text-sm font-semibold text-slate-700">Au
        <input className={field} type="date" required value={draft.to} min={draft.from || undefined} onChange={event => setDraft({ ...draft, to: event.target.value })} />
      </label>
      <button type="submit" disabled={!pendingDates || invalidPeriod || directoryResult?.accessDenied} className={action}>Appliquer la période</button>
      {invalidPeriod && <p role="status" className="text-sm text-red-700 sm:col-span-full">Choisissez une date de fin égale ou postérieure à la date de début.</p>}
      {pendingDates && !invalidPeriod && <p role="status" className="text-sm text-slate-600 sm:col-span-full">Appliquez la période pour mettre les résultats à jour.</p>}
    </form>
    {!directoryResult && <p role="status" className="text-sm text-slate-600">Chargement des agents OPS…</p>}
    {directoryResult && 'error' in directoryResult && <LoadError title="Annuaire OPS indisponible" message={directoryResult.error} retry={retryDirectory} />}
    {directory?.length === 0 && <p className="text-sm text-slate-600">Aucun agent actif avec le rôle OPS dans l’annuaire.</p>}
    {!directoryResult?.accessDenied && !reportResult && <p role="status" className="flex items-center gap-2 py-3 text-sm text-slate-600"><Loader2 size={16} className="animate-spin text-primary" aria-hidden="true" />Chargement des statistiques…</p>}
    {reportAvailable && reportResult && 'error' in reportResult && <LoadError title="Statistiques indisponibles" message={reportResult.error} retry={() => setReportAttempt(attempt => attempt + 1)} />}
    {view && <PecmuManagementResults view={view} onAgent={setAgentId} onDimension={setDimension} />}
  </section>;
}
