export type BriefingId = "morning" | "seo_manager" | "paid_marketing_manager" | "slt_update";

export type Severity = "urgent" | "high" | "medium" | "low" | "info";

// One actionable line from a briefing. Becomes a signal and an Inbox card.
export type BriefingItem = {
  // Stable identity of the underlying item, so a repeat is recognised.
  key: string;
  // Fingerprint of the item's current state, e.g. due date and status.
  // A completed or archived card comes back only when this changes.
  state: string;
  kind: string;
  severity: Exclude<Severity, "info">;
  title: string;
  body: string;
  teamMember: string | null;
  client: string | null;
  url: string | null;
  // Adds the "urgent" label to the card.
  urgent: boolean;
  payload: Record<string, unknown>;
};

export type BriefingResult<Overview> = {
  briefing: BriefingId;
  runDate: string;
  overview: Overview;
  items: BriefingItem[];
  // True when every step failed, so there is nothing worth delivering.
  failed: boolean;
};

export const BRIEFING_NAMES: Record<BriefingId, string> = {
  morning: "Morning",
  seo_manager: "SEO Manager",
  paid_marketing_manager: "Paid Marketing Manager",
  slt_update: "SLT brief",
};
