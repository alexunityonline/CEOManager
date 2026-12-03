// Turns "when" phrases into a resurface date, for parking a card in
// Future: "November" is 1 Nov, "mid November" the 15th, "end of November"
// the 30th. A month or day that has already passed this year means next
// year. Safe to import in the browser. Voice capture will reuse it.
import { addDays } from "./uk-time";

const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

// Words that carry no date, e.g. "park this for" or "until".
const FILLER =
  /\b(park|parked|parking|this|it|that|card|for|until|till|til|in|on|to|around|from|after|by|resurface|come back|bring back|back|the|of|please)\b/g;

function ymd(y: number, m: number, d: number): string {
  return new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
}

function parts(today: string): [number, number, number] {
  const [y, m, d] = today.split("-").map(Number);
  return [y, m - 1, d];
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

// Full name or an abbreviation of at least three letters ("sept", "nov").
function nameIndex(names: string[], word: string): number {
  return word.length >= 3 ? names.findIndex((n) => n.startsWith(word)) : -1;
}

function monthIndex(word: string): number {
  return nameIndex(MONTHS, word);
}

function addMonths(today: string, n: number, day: number | "last"): string {
  const [y, m] = parts(today);
  const target = new Date(Date.UTC(y, m + n, 1));
  const ty = target.getUTCFullYear();
  const tm = target.getUTCMonth();
  return ymd(ty, tm, day === "last" ? daysInMonth(ty, tm) : Math.min(day, daysInMonth(ty, tm)));
}

// Earliest date on or after tomorrow for a month and day, rolling to next
// year when this year's has passed. An explicit year is taken as given.
function nextOccurrence(today: string, month: number, day: number | "last", year?: number): string {
  const [y] = parts(today);
  const build = (yy: number) => ymd(yy, month, day === "last" ? daysInMonth(yy, month) : Math.min(day, daysInMonth(yy, month)));
  if (year) return build(year);
  const candidate = build(y);
  return candidate > today ? candidate : build(y + 1);
}

// Returns YYYY-MM-DD, or null when the text holds no date we understand.
// `today` is the UK calendar day, YYYY-MM-DD.
export function parseParkDate(text: string, today: string): string | null {
  const raw = text.toLowerCase().replace(/[,.]/g, " ").replace(/\s+/g, " ").trim();
  if (!raw) return null;

  const iso = raw.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const [, y, m, d] = iso.map(Number);
    const date = ymd(y, m - 1, d);
    return date.slice(5) === `${iso[2]}-${iso[3]}` ? date : null;
  }

  const t = raw.replace(/-/g, " ").replace(FILLER, " ").replace(/\s+/g, " ").trim();

  if (/^tomorrow$/.test(t)) return addDays(today, 1);
  if (/^next week$/.test(t)) {
    const [y, m, d] = parts(today);
    const dow = new Date(Date.UTC(y, m, d)).getUTCDay();
    return addDays(today, ((8 - dow) % 7) || 7); // the coming Monday
  }
  if (/^next month$/.test(t)) return addMonths(today, 1, 1);
  if (/^next year$/.test(t)) return ymd(parts(today)[0] + 1, 0, 1);

  const rel = t.match(/^(a|an|one|two|three|four|six|\d+) (day|week|month)s?$/);
  if (rel) {
    const words: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, six: 6 };
    const n = words[rel[1]] ?? Number(rel[1]);
    if (rel[2] === "day") return addDays(today, n);
    if (rel[2] === "week") return addDays(today, n * 7);
    return addMonths(today, n, parts(today)[2]);
  }

  const weekday = t.match(/^(?:next )?([a-z]+)$/);
  const target = weekday ? nameIndex(WEEKDAYS, weekday[1]) : -1;
  if (target >= 0) {
    const [y, m, d] = parts(today);
    const dow = new Date(Date.UTC(y, m, d)).getUTCDay();
    return addDays(today, ((target - dow + 7) % 7) || 7);
  }

  // "12 nov", "12th november 2027", "nov 12"
  const dayFirst = t.match(/^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)(?: (\d{4}))?$/);
  const monthFirst = t.match(/^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/);
  const dayMonth = dayFirst
    ? { day: Number(dayFirst[1]), month: dayFirst[2], year: dayFirst[3] }
    : monthFirst
      ? { day: Number(monthFirst[2]), month: monthFirst[1], year: monthFirst[3] }
      : null;
  if (dayMonth && monthIndex(dayMonth.month) >= 0 && dayMonth.day >= 1 && dayMonth.day <= 31) {
    return nextOccurrence(today, monthIndex(dayMonth.month), dayMonth.day, dayMonth.year ? Number(dayMonth.year) : undefined);
  }

  // "november", "early nov", "mid november", "end november 2027"
  const month = t.match(/^(?:(early|start|beginning|mid|middle|late|end) )?([a-z]+)(?: (\d{4}))?$/);
  if (month && monthIndex(month[2]) >= 0) {
    const when = month[1];
    const day = when === "mid" || when === "middle" ? 15 : when === "late" || when === "end" ? "last" : 1;
    return nextOccurrence(today, monthIndex(month[2]), day, month[3] ? Number(month[3]) : undefined);
  }

  return null;
}

// "Sun 1 Nov 2026", for confirming a parsed date.
export function formatParkDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
