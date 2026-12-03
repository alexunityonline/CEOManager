// Regular group messages Max sends to his teams: which ones exist, the day
// each falls due, and their wording. Fixed rules and fixed text, no model.
// Safe to import in the browser.
//
// Working days are Monday to Friday, less the bank holidays for England
// and Wales, worked out by rule. One-off holidays (a coronation, a
// jubilee) are not known here.

import { addDays } from "@/lib/uk-time";

// monday.com team names. Recipients are whoever is on the team there.
export const MESSAGE_TEAMS = ["SEO Team", "Paid Team"] as const;
export type MessageTeam = (typeof MESSAGE_TEAMS)[number];

export type MessageKind = "reporting_day" | "content_ideation";

export type DueMessage = {
  kind: MessageKind;
  team: MessageTeam;
  // The month it belongs to, YYYY-MM. One send per kind, team and month.
  period: string;
  title: string;
  // Why it is due today, e.g. "First working day of the month".
  reason: string;
  body: string;
};

function weekday(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

const ymdOf = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);

// Easter Sunday, by the anonymous Gregorian algorithm.
function easter(y: number): string {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return ymdOf(y, month, ((h + l - 7 * m + 114) % 31) + 1);
}

// The first Monday on or after a date, or the last Monday of a month.
function mondayFrom(ymd: string): string {
  return addDays(ymd, (8 - weekday(ymd)) % 7);
}
function lastMonday(y: number, m: number): string {
  const end = ymdOf(y, m + 1, 0);
  return addDays(end, -((weekday(end) + 6) % 7));
}

// Bank holidays for England and Wales in a year. A holiday on a weekend
// moves to the next working day.
export function bankHolidays(y: number): Set<string> {
  const newYear = ymdOf(y, 1, 1);
  const christmas = ymdOf(y, 12, 25);
  // Christmas Day and Boxing Day share one weekend rule: Saturday and
  // Sunday move to Monday and Tuesday, a Sunday Boxing Day to Monday,
  // and a Sunday Christmas to Tuesday (Boxing Day keeps the Monday).
  const xmasDay = weekday(christmas);
  const xmas =
    xmasDay === 6
      ? [addDays(christmas, 2), addDays(christmas, 3)]
      : xmasDay === 0
        ? [addDays(christmas, 1), addDays(christmas, 2)]
        : xmasDay === 5
          ? [christmas, addDays(christmas, 3)]
          : [christmas, addDays(christmas, 1)];
  return new Set([
    weekday(newYear) === 6 || weekday(newYear) === 0 ? mondayFrom(newYear) : newYear,
    addDays(easter(y), -2),
    addDays(easter(y), 1),
    mondayFrom(ymdOf(y, 5, 1)),
    lastMonday(y, 5),
    lastMonday(y, 8),
    ...xmas,
  ]);
}

const isWorkingDay = (ymd: string) =>
  weekday(ymd) !== 0 && weekday(ymd) !== 6 && !bankHolidays(Number(ymd.slice(0, 4))).has(ymd);

function monthName(ymd: string, offset = 0): string {
  const [y, m] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toLocaleString("en-GB", { month: "long", timeZone: "UTC" });
}

// "Fri 18 Dec"
function dayLabel(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

export function firstWorkingDay(ymd: string): string {
  let day = `${ymd.slice(0, 7)}-01`;
  while (!isWorkingDay(day)) day = addDays(day, 1);
  return day;
}

export function lastWorkingDay(ymd: string): string {
  const [y, m] = ymd.split("-").map(Number);
  let day = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  while (!isWorkingDay(day)) day = addDays(day, -1);
  return day;
}

// Five working days before the last working day of the month.
export function ideationDay(ymd: string): string {
  let day = lastWorkingDay(ymd);
  for (let n = 0; n < 5; ) {
    day = addDays(day, -1);
    if (isWorkingDay(day)) n++;
  }
  return day;
}

// The group messages that fall due on `today` (a UK date), before
// checking whether they have already been sent.
//
// - Reporting day shows on the first working day only. The message says
//   "today", so it is wrong on any other day.
// - Content ideation shows from its day until the month ends, so a day
//   off does not lose it.
export function messagesDueOn(today: string): DueMessage[] {
  const period = today.slice(0, 7);
  const due: DueMessage[] = [];

  if (today === firstWorkingDay(today)) {
    const opening = today.endsWith("-01") ? "it's the 1st" : "it's the first working day of the month";
    for (const team of MESSAGE_TEAMS) {
      due.push({
        kind: "reporting_day",
        team,
        period,
        title: "Reporting day",
        reason: "First working day of the month",
        body: `Morning all, ${opening}, so today is fully focused on reporting and nothing else. Please make sure the opportunities identified section is filled out on every report before it goes. Shout early if anything is going to stop you getting them all out today. Thanks`,
      });
    }
  }

  const ideation = ideationDay(today);
  if (today >= ideation) {
    const deadline = lastWorkingDay(today);
    const next = monthName(today, 1);
    due.push({
      kind: "content_ideation",
      team: "SEO Team",
      period,
      title: `${next} content ideation`,
      reason: today === ideation ? "A week before month-end" : `Due since ${dayLabel(ideation)}`,
      body: `Hi all, we're a week out from month-end, so ${next} content ideation needs to be in and signed off for every client by ${dayLabel(deadline)}. Please get your ideas over for sign-off in the next couple of days so there is time for changes, and let me know today if any client is going to be tight. Thanks`,
    });
  }

  return due;
}

// The next group message after today's, for "nothing due" copy.
export function nextMessage(today: string): { title: string; date: string } | null {
  const current = new Set(messagesDueOn(today).map((m) => `${m.kind}|${m.period}`));
  for (let n = 1; n <= 62; n++) {
    const date = addDays(today, n);
    const next = messagesDueOn(date).find((m) => !current.has(`${m.kind}|${m.period}`));
    if (next) return { title: next.title, date };
  }
  return null;
}
