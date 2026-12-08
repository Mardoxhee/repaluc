import { Archive, ArrowUpRight, Files, Send } from 'lucide-react';
import { managementDimensions, type ManagementDimension, type PecmuManagementView } from './pecmuManagementView';

const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const summaryFields = [
  { key: 'encoded', label: 'Dossiers encodés', Icon: Files, color: 'text-secondary' },
  { key: 'submitted', label: 'Dossiers soumis', Icon: Send, color: 'text-primary' },
  { key: 'closed', label: 'Dossiers clôturés', Icon: Archive, color: 'text-slate-600' },
] as const;
const countColumns = [['encoded', 'Encodés'], ['submitted', 'Soumis'], ['closed', 'Clôturés']] as const;
const columns = [
  ...countColumns,
  ['perDay', 'Par jour'], ['perWeek', 'Par semaine'], ['perMonth', 'Par mois'],
] as const;
const headerCell = 'px-3 py-2.5 text-right text-xs font-semibold whitespace-nowrap text-slate-600';
const numberCell = 'px-3 py-2.5 text-right text-sm tabular-nums text-slate-800';

type Props = {
  view: PecmuManagementView;
  onAgent: (id: string) => void;
  onDimension: (dimension: ManagementDimension) => void;
};

export default function PecmuManagementResults({ view, onAgent, onDimension }: Props) {
  const { report, totals, dimension } = view;
  const outcomes = [
    ['Décès', report.outcomes.deceased],
    ['Perdus de vue', report.outcomes.lostToFollowUp],
    ['Stabilisés ou guéris', report.outcomes.stabilizedOrCured],
    ['Dont guérisons confirmées', report.outcomes.cured],
    ['Dont issues favorables sans précision', report.outcomes.unspecifiedFavorable],
  ] as const;
  return <div className="space-y-6">
    <section aria-label="Totaux des dossiers">
      <h3 className="mb-2 text-sm font-semibold text-slate-700">{view.agentId ? view.selection : 'Totaux généraux'}</h3>
      <dl className="grid grid-cols-1 rounded-lg border border-slate-200 bg-slate-50/80 sm:grid-cols-3 sm:divide-x sm:divide-slate-200">
        {summaryFields.map(({ key, label, Icon, color }) => <div key={key} className="flex items-center justify-between gap-3 px-4 py-3 max-sm:border-b max-sm:border-slate-200 last:border-0 sm:block">
          <dt className="flex items-center gap-2 text-sm text-slate-700"><Icon size={16} aria-hidden="true" className={color} />{label}</dt>
          <dd className="text-2xl font-bold tabular-nums tracking-tight text-slate-950 sm:mt-1.5 sm:text-3xl">{number.format(totals[key])}</dd>
        </div>)}
      </dl>
    </section>

    <section aria-label="Activité par agent">
      <h3 className="mb-3 font-bold text-slate-900">Activité par agent</h3>
      <div className="overflow-x-auto rounded-md border border-slate-200" role="region" aria-label="Tableau d’activité des agents" tabIndex={0}>
        <table className="w-full text-left">
          <thead className="bg-slate-50">
            <tr className="border-b border-slate-200">
              <th scope="col" rowSpan={2} className="min-w-40 px-3 text-sm font-semibold text-slate-700">Agent</th>
              <th scope="colgroup" colSpan={3} className="px-3 py-2 text-center text-xs font-semibold text-slate-700">Dossiers</th>
              <th scope="colgroup" colSpan={3} className="border-l border-slate-200 bg-secondary/5 px-3 py-2 text-center text-xs font-semibold text-secondary">Moyennes d’encodage</th>
            </tr>
            <tr>{columns.map(([key, label]) => <th key={key} scope="col" className={`${headerCell} ${key === 'perDay' ? 'border-l border-slate-200' : ''}`}>{label}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {view.agents.map(row => <tr key={row.id} className="hover:bg-slate-50/60">
              <th scope="row" className="px-3 py-2.5 text-sm font-medium">
                {view.agentId ? row.name : <button type="button" onClick={() => onAgent(row.id)} aria-label={`Voir l’activité de ${row.name}`}
                  className="inline-flex items-center gap-1 text-left font-semibold text-primary hover:underline focus-visible:outline-primary">
                  {row.name}<ArrowUpRight aria-hidden="true" size={14} className="shrink-0" />
                </button>}
              </th>
              {columns.map(([key]) => <td key={key} className={`${numberCell} ${key === 'perDay' ? 'border-l border-slate-100' : ''}`}>{number.format(row[key])}</td>)}
            </tr>)}
            {view.unreportedAgents.map(agent => <tr key={agent.id}>
              <th scope="row" className="px-3 py-2 text-sm font-medium">{agent.label}</th>
              <td colSpan={6} className="px-3 py-2 text-right text-sm text-slate-500">Statistiques indisponibles</td>
            </tr>)}
            {view.includeOtherAuthors && <tr>
              <th scope="row" className="px-3 py-2 text-sm font-medium text-slate-600">Autres auteurs ou non attribués</th>
              {columns.map(([key]) => <td key={key} className={numberCell}>{number.format(view.otherAuthors[key])}</td>)}
            </tr>}
            {!view.agents.length && !view.includeOtherAuthors && !view.unreportedAgents.length && <tr><td colSpan={7} className="p-4 text-sm text-slate-600">Aucune activité d’agent dans cette sélection.</td></tr>}
          </tbody>
          <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold">
            <tr><th scope="row" className="px-3 py-2.5 text-sm">{view.agentId ? 'Total de l’agent' : 'Total général'}</th>
              {columns.map(([key]) => <td key={key} className={`${numberCell} ${key === 'perDay' ? 'border-l border-slate-200' : ''}`}>{number.format(totals[key])}</td>)}
            </tr>
          </tfoot>
        </table>
      </div>
    </section>

    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(16rem,1fr)]">
      <section aria-label="Répartition des dossiers" className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-slate-900">Répartition des dossiers</h3>
          <div role="group" aria-label="Regrouper les dossiers par" className="inline-flex gap-0.5 rounded-md border border-slate-200 bg-slate-50 p-0.5">
            {(Object.keys(managementDimensions) as ManagementDimension[]).map(key => <button type="button" aria-pressed={dimension === key}
              onClick={() => onDimension(key)} key={key} className={`rounded px-2.5 py-1.5 text-xs font-semibold focus-visible:outline-primary ${dimension === key ? 'bg-white text-primary shadow-sm ring-1 ring-slate-200' : 'text-slate-600 hover:text-slate-950'}`}>
              {managementDimensions[key]}
            </button>)}
          </div>
        </div>
        <div className="overflow-x-auto rounded-md border border-slate-200" role="region" aria-label="Tableau de répartition" tabIndex={0}>
          <table className="w-full text-left">
            <thead className="bg-slate-50"><tr>
              <th scope="col" className="px-3 py-2.5 text-xs font-semibold text-slate-600">{managementDimensions[dimension]}</th>
              {countColumns.map(([key, label]) => <th key={key} scope="col" className={headerCell}>{label}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {view.groups.map(group => <tr key={group.label}>
                <th scope="row" className="px-3 py-2.5 text-sm font-medium text-slate-800">{group.label}</th>
                {countColumns.map(([key]) => <td key={key} className={numberCell}>{number.format(group[key])}</td>)}
              </tr>)}
              {!view.groups.length && <tr><td colSpan={4} className="p-4 text-sm text-slate-600">Aucun dossier pour cette période.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      <section aria-label="Évolution médicale" className="min-w-0 border-t border-slate-200 pt-4 xl:border-l xl:border-t-0 xl:pl-5 xl:pt-0">
        <h3 className="font-bold text-slate-900">Évolution médicale</h3>
        <p className="mt-1 text-xs text-slate-600">Dernière issue connue de chaque dossier.</p>
        <dl className="mt-3 divide-y divide-slate-100">
          {outcomes.map(([label, value]) => <div key={label} className="flex items-baseline justify-between gap-2 py-1.5">
            <dt className="text-sm text-slate-700">{label}</dt>
            <dd className="text-sm font-semibold tabular-nums text-slate-900">{value === null ? 'Non distinguées' : number.format(value)}</dd>
          </div>)}
        </dl>
        <div className="mt-3 border-t border-slate-200 pt-3">
          <h4 className="text-sm font-semibold text-slate-900">{report.topDiagnoses.length > 1 ? 'Diagnostics les plus fréquents · ex æquo' : 'Diagnostic le plus fréquent'}</h4>
          {report.topDiagnoses.length ? <ul className="mt-1 space-y-1">{report.topDiagnoses.map(item => <li key={item.label} className="flex items-baseline justify-between gap-2 text-sm">
            <span className="min-w-0 break-words text-secondary">{item.label}</span>
            <span className="shrink-0 tabular-nums text-slate-600">{number.format(item.cases)} dossier{item.cases > 1 ? 's' : ''}</span>
          </li>)}</ul> : <p className="mt-1 text-sm text-slate-600">Aucun diagnostic renseigné.</p>}
        </div>
      </section>
    </div>
  </div>;
}
