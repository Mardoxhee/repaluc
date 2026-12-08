// The serialized order is also used by drafts saved by earlier versions.
const fields = ['alertValues', 'alertSources', 'selectedViolations', 'customViolation', 'otherViolation',
  'incidentDateMode', 'incidentDate', 'incidentStartDate', 'incidentEndDate'] as const;

export function recoverPecmuEdits(snapshot: Record<string, unknown>, currentBaseline: string) {
  const current = JSON.parse(currentBaseline) as unknown[];
  let previous: unknown[] = [];
  try {
    const parsed = JSON.parse(String(snapshot.serverBaseline));
    if (Array.isArray(parsed)) previous = parsed;
  } catch { /* Older copies may have no server baseline. */ }

  const recovered: Record<string, unknown> = {};
  const conflicts = new Set<string>();
  const priorConflicts = Array.isArray(snapshot.conflictingFields) ? snapshot.conflictingFields : [];
  const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
  const choose = (key: string, base: unknown, local: unknown, server: unknown) => {
    if (local === undefined || same(local, base) || same(local, server)) return server;
    if (priorConflicts.includes(key) || !same(server, base)) conflicts.add(key);
    return local;
  };
  const serverValues = current[0] as Record<string, string>;
  const baseValues = previous[0] as Record<string, string> | undefined;
  const localValues = snapshot.alertValues as Record<string, string> | undefined;
  recovered.alertValues = Object.fromEntries(Object.entries(serverValues).map(([key, value]) => [
    key, choose(key, baseValues?.[key], localValues?.[key], value),
  ]));

  // The date inputs and the violation selectors each represent a single API field.
  const groups = [
    { key: 'alertSources', start: 1, end: 2 },
    { key: 'typeViolation', start: 2, end: 5 },
    { key: 'periodeIncident', start: 5, end: 9 },
  ];
  for (const { key, start, end } of groups) {
    const group = fields.slice(start, end);
    const server = current.slice(start, end);
    const base = previous.slice(start, end);
    const local = group.map((name, index) => snapshot[name] ?? base[index] ?? server[index]);
    const selected = choose(key, base, local, server) as unknown[];
    group.forEach((name, index) => { recovered[name] = selected[index]; });
  }
  return { recovered, conflicts: [...conflicts] };
}
