import { ChartNoAxesColumn } from 'lucide-react';
import type { PecmuEncodingRates } from './pecmuEncodingRates';

const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const metrics = [
  { key: 'perDay', label: 'Par jour' },
  { key: 'perWeek', label: 'Par semaine' },
  { key: 'perMonth', label: 'Par mois' },
] as const;

type Props = { rates: PecmuEncodingRates | null; loading: boolean; indeterminate: boolean };

export default function PecmuEncodingSummary({ rates, loading, indeterminate }: Props) {
  const canShowValues = rates && !indeterminate && (rates.datedCount > 0 || rates.missingDates === 0);
  return (
    <section aria-label="Moyennes d’encodage" aria-busy={loading} className="grid gap-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4 sm:p-5 xl:grid-cols-[minmax(14rem,1fr)_1.35fr] xl:items-center">
      <div className="flex items-start gap-3">
        <span className="rounded-md bg-secondary/10 p-2 text-secondary" aria-hidden="true"><ChartNoAxesColumn size={19} /></span>
        <div>
          <h3 className="font-semibold text-slate-900">Moyennes d’encodage</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            {rates ? <>Du {date.format(new Date(rates.startDate))} au {date.format(new Date(rates.endDate))}</>
              : loading ? 'Chargement de l’activité…' : 'Données d’encodage indisponibles.'}
          </p>
          {canShowValues && <p className="text-xs leading-relaxed text-slate-600">{number.format(rates.count)} fiche{rates.count > 1 ? 's' : ''} encodée{rates.count > 1 ? 's' : ''} sur la période</p>}
        </div>
      </div>
      <dl className="grid grid-cols-3 divide-x divide-slate-200">
        {metrics.map(metric => <div key={metric.key} className="min-w-0 pl-3 first:pl-0 sm:pl-5">
          <dt className="text-xs font-medium text-slate-600">{metric.label}</dt>
          <dd className="mt-1 text-xl font-bold tabular-nums tracking-tight text-slate-900 sm:text-2xl">
            {canShowValues ? number.format(rates[metric.key]) : '—'}
          </dd>
        </div>)}
      </dl>
      {rates && rates.missingDates > 0 && <p className="text-xs text-amber-800 xl:col-span-2">
        {rates.missingDates === 1 ? 'Une fiche sans date de création valide est exclue' : `${rates.missingDates} fiches sans date de création valide sont exclues`} du calcul.
      </p>}
    </section>
  );
}
