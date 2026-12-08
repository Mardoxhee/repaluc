import type { FichePecmu } from '../services/pecmuApi';

const dayMs = 86_400_000;
const months = 3;
const kinshasaCalendar = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Africa/Kinshasa', year: 'numeric', month: '2-digit', day: '2-digit',
});

// The API usually returns an ISO instant. Older calendar dates or unzoned
// timestamps refer to the recorded day and must not depend on the device zone.
function creationDay(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(value.trim());
  if (!match) return null;
  const [, day, clock, zone] = match;
  const calendar = new Date(day);
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== day) return null;
  if (!clock) return day;
  const instant = new Date(`${day}T${clock}${zone || 'Z'}`);
  if (!Number.isFinite(instant.getTime())) return null;
  return zone ? kinshasaCalendar.format(instant) : instant.toISOString().slice(0, 10);
}

/** Three rolling calendar months through today, including days with zero filings. */
export function getPecmuEncodingPeriod(asOf = new Date()) {
  const endDate = kinshasaCalendar.format(asOf);
  // Use UTC dates as day numbers for calendar arithmetic, after choosing the
  // reporting day in Kinshasa. The end is exclusive for whole-day denominators.
  const endExclusive = new Date(Date.parse(endDate) + dayMs);
  const year = endExclusive.getUTCFullYear();
  const month = endExclusive.getUTCMonth() - months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const start = new Date(Date.UTC(year, month, Math.min(endExclusive.getUTCDate(), lastDay)));
  return {
    startDate: start.toISOString().slice(0, 10), endDate,
    days: (endExclusive.getTime() - start.getTime()) / dayMs,
  };
}

export function pecmuRatesFromCounts(count: number, datedCount: number, missingDates: number, asOf = new Date()) {
  const { startDate, endDate, days } = getPecmuEncodingPeriod(asOf);
  return {
    startDate, endDate, count, datedCount, missingDates,
    perDay: count / days, perWeek: count * 7 / days, perMonth: count / months,
  };
}
export type PecmuEncodingRates = ReturnType<typeof pecmuRatesFromCounts>;

export function getPecmuEncodingRates(
  fiches: ReadonlyArray<Pick<FichePecmu, 'id'> & { createdAt?: string | null }>,
  asOf = new Date(),
): PecmuEncodingRates {
  const { startDate, endDate } = getPecmuEncodingPeriod(asOf);
  const dates = new Map<number, string | null>();
  for (const fiche of fiches) {
    if (!dates.get(fiche.id)) dates.set(fiche.id, creationDay(fiche.createdAt));
  }
  let count = 0;
  let missingDates = 0;
  for (const day of dates.values()) {
    if (day === null) missingDates++;
    else if (day >= startDate && day <= endDate) count++;
  }

  return pecmuRatesFromCounts(count, dates.size - missingDates, missingDates, asOf);
}
