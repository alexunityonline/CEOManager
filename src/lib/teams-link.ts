// Teams deep link that opens a chat with the message already typed.
// Nothing is sent until Max presses Enter in Teams, so the message goes
// out as him. Safe to import in the browser.

// Teams drops long links, so the message is kept well inside the limit.
export const MAX_NUDGE_CHARS = 1200;

// One email opens a one-to-one chat, several open a group chat.
export function teamsChatLink(emails: string[], message: string): string {
  const users = emails.map(encodeURIComponent).join(",");
  return `https://teams.microsoft.com/l/chat/0/0?users=${users}&message=${encodeURIComponent(message)}`;
}

// Names a briefing records that are not someone to message.
const NOT_PEOPLE = new Set(["unassigned", "unity bot", "deleted member"]);

// The people behind a briefing's name. "A Smith, Unity Bot" is one
// person. Several real names means a group chat.
export function nudgeNames(recipient: string): string[] {
  return recipient
    .split(",")
    .map((n) => n.trim())
    .filter((n) => n && !NOT_PEOPLE.has(n.toLowerCase()));
}

// "12 May", with the year when it is not this year, so a date from last
// February cannot be read as this one.
export function nudgeDate(ymd: string, today: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: ymd.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
    timeZone: "UTC",
  });
}
