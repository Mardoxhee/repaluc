import type { Programme } from '../services/victimProgressionApi';
import { isDecisionJusticeVictim } from '../components/contrat/contractTemplates';

type VictimProgrammeFields = {
  mention?: string;
  status?: string;
  programme?: string;
  categorie?: string;
  variablesSpecifiques?: Record<string, string | null | undefined>;
};
export type VictimDocumentTarget = 'contrat' | 'consentement-mpu';

const normalized = (value: unknown) => typeof value === 'string'
  ? value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase()
  : '';

function programmeCode(value: string): Programme | 'PECMU' | undefined {
  if (value === 'LUC' || value === 'MPU' || value === 'PECMU') return value;
  if (/^MESURES? PROVISOIRES? URGENTES?(?:\s*\(MPU\))?$/.test(value)) return 'MPU';
  if (/^LISTE UNIQUE CONSOLIDEE(?:\s*\(LUC\))?$/.test(value)) return 'LUC';
  if (/^PRISE EN CHARGE MEDICALE (?:D['’]URGENCE|URGENTE)(?:\s*\(PECMU\))?$/.test(value)) return 'PECMU';
}

function victimMention(victim: VictimProgrammeFields, fallback: string) {
  // A scoped list may omit the mention in its response. An explicit mention on the victim takes precedence.
  for (const raw of [victim.mention, victim.variablesSpecifiques?.MENTION ?? victim.variablesSpecifiques?.mention]) {
    const value = normalized(raw);
    if (value && !['NON DEFINI', 'NON DEFINIE', 'NON RENSEIGNE', 'NON RENSEIGNEE', 'NULL', '-'].includes(value)) {
      return programmeCode(value);
    }
  }
  const declared = programmeCode(normalized(victim.programme)) ?? programmeCode(normalized(victim.categorie));
  if (declared) return declared;
  const admission = /^ADMIS(?:E)?\s+(?:A\s+LA\s+|A\s+L['’]|AU\s+)(LUC|MPU|PECMU)$/.exec(normalized(victim.status));
  return programmeCode(admission?.[1] ?? normalized(fallback));
}

export function progressionProgramme(victim: VictimProgrammeFields, fallback = ''): Programme | null {
  const mention = victimMention(victim, fallback);
  return mention === 'MPU' || mention === 'LUC' ? mention : null;
}

export function victimDocumentTarget(victim: VictimProgrammeFields, fallback = ''): VictimDocumentTarget | undefined {
  const mention = victimMention(victim, fallback);
  if (mention === 'MPU') return 'consentement-mpu';
  if (mention === 'LUC' || mention === 'PECMU' || isDecisionJusticeVictim(victim)) return 'contrat';
}
