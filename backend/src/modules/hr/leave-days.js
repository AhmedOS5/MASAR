// Working days of a leave: every calendar day from start to end inclusive, minus the weekend.
// The weekend is Friday and Saturday (the usual week in Palestine); change WEEKEND to adapt it.
export const WEEKEND = [5, 6]; // Date#getUTCDay(): 0 = Sunday … 5 = Friday, 6 = Saturday

const DAY = 86_400_000;

export function workingDays(start, end, weekend = WEEKEND) {
  const from = Date.parse(`${start}T00:00:00Z`);
  const to = Date.parse(`${end}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to) || to < from) return 0;
  let days = 0;
  for (let t = from; t <= to; t += DAY) if (!weekend.includes(new Date(t).getUTCDay())) days += 1;
  return days;
}

export const addDays = (isoDate, n) => new Date(Date.parse(`${isoDate}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const todayUtc = () => new Date().toISOString().slice(0, 10);
