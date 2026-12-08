import {
  getManagementRates, groupManagementActivity, type PecmuManagementReport,
} from '../services/pecmuManagementApi';
import type { PecmuOpsAgent } from '../services/pecmuManagementAccess';

export const managementDimensions = { province: 'Province', year: 'Année', month: 'Mois' } as const;
export type ManagementDimension = keyof typeof managementDimensions;
const monthFormat = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function getManagementView(report: PecmuManagementReport, directory: PecmuOpsAgent[], agentId: string, dimension: ManagementDimension) {
  const names = new Map(directory.map(agent => [agent.id, agent.label]));
  const nameFor = (id: string) => names.get(id) ?? `Agent n°${id}`;
  const withRates = (counts: PecmuManagementReport['totals']) => ({
    ...counts, ...getManagementRates(counts.encoded, report.from, report.to),
  });
  const agents = report.byAgent.map(row => ({ ...withRates(row), id: row.agentId, name: nameFor(row.agentId) }))
    .sort((a, b) => b.encoded - a.encoded || a.name.localeCompare(b.name, 'fr'));
  const reported = new Set(agents.map(agent => agent.id));
  const unreportedAgents = directory.filter(agent => (!agentId || agent.id === agentId) && !reported.has(agent.id));
  const groups = groupManagementActivity(report.groups, dimension).map(row => ({
    ...row, label: dimension === 'month' ? monthFormat.format(new Date(`${row.label}-01T00:00:00Z`)) : row.label,
  }));
  return {
    report, dimension, agents, unreportedAgents, groups, agentId, selection: agentId ? nameFor(agentId) : 'Tous les agents',
    totals: withRates(report.totals), otherAuthors: withRates(report.otherAuthors),
    includeOtherAuthors: !agentId && report.otherAuthors.encoded > 0,
  };
}

export type PecmuManagementView = ReturnType<typeof getManagementView>;
