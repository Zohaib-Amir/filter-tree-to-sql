// Relative date ranges for the in-memory evaluator, computed with Intl only.
// Reading of the docs: "Last week" is Monday-Sunday of the previous calendar week;
// "In the last N days/weeks" is the N*1 or N*7 whole days before today, plus today if includeToday.

const DAY = 86_400_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

/** Local wall-clock time minus UTC, in ms, at the given instant. */
function offset(instant: number, timeZone: string): number {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(instant)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(instant / 1000) * 1000;
}

/** Days since 1970-01-01 of the local calendar date at `instant`. */
const localDay = (instant: number, timeZone: string) => Math.floor((instant + offset(instant, timeZone)) / DAY);

/** The instant when the local clock reads 00:00 on `day`. */
function midnight(day: number, timeZone: string): number {
  const wall = day * DAY;
  return wall - offset(wall - offset(wall, timeZone), timeZone);
}

export type RelativeRange =
  | { op: 'this_week' | 'last_week' }
  | { op: 'in_last'; amount: number; unit: 'day' | 'week'; includeToday?: boolean };

/** Half-open [start, end) range in epoch ms. */
export function relativeRange(r: RelativeRange, now: Date, timeZone: string): [number, number] {
  const today = localDay(now.getTime(), timeZone);
  const monday = today - ((new Date(today * DAY).getUTCDay() + 6) % 7);
  let start: number;
  let end: number;
  if (r.op === 'in_last') [start, end] = [today - r.amount * (r.unit === 'week' ? 7 : 1), r.includeToday ? today + 1 : today];
  else if (r.op === 'this_week') [start, end] = [monday, monday + 7];
  else [start, end] = [monday - 7, monday];
  return [midnight(start, timeZone), midnight(end, timeZone)];
}
