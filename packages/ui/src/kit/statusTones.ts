// ONE source of truth for status colour. Client-safe (no React, no DOM): a server component, a client component and a plain helper can all import it.
//
// Grouped by MEANING, not by module: "pending" is yellow-orange whether it is a leave request, a regularisation or an onboarding item.
// A status word that means something else in one place goes through a `scope` (below) or an explicit `tone` on the badge, never through a private map.
//
//   success  done, approved, healthy, in good order
//   warning  waiting for someone, or worth a look
//   error    rejected, failed, a real problem
//   info     in progress, scheduled, for information
//   neutral  draft, closed, inactive, ended: nothing to do
//   active   the BRAND tone (the yellow wash). Only for "new / current / selected", never for a result. The name stays "active" because
//            `StatusTone` is already used by ~40 files; read it as "brand".
//
// Colour is never the only carrier: `StatusBadge` always prints the words (and a dot). Colour values live only in theme/tokens.css.

export type StatusTone = "neutral" | "info" | "active" | "success" | "warning" | "error";

export const STATUS_TONES: readonly StatusTone[] = ["success", "warning", "error", "info", "neutral", "active"];

/** What a person should read from each tone: the legend of the gallery and of docs/ui-principles.md. */
export const STATUS_TONE_MEANING: Readonly<Record<StatusTone, { name: string; meaning: string }>> = {
  success: { name: "Success", meaning: "Done, approved, working as it should" },
  warning: { name: "Warning", meaning: "Waiting for someone, or worth a look" },
  error: { name: "Error", meaning: "Rejected, failed, or a real problem" },
  info: { name: "Info", meaning: "In progress, scheduled, for your information" },
  neutral: { name: "Neutral", meaning: "Draft, closed, inactive: nothing to do" },
  active: { name: "Brand", meaning: "New, current or selected (never a result)" },
};

/**
 * The vocabulary. Keys are normalised (lower case, words joined by `_`): `normaliseStatus("On hold")` and `"on_hold"` are the same key.
 * An unknown value is neutral, so a new status can never show up red or green by accident.
 */
const GROUPS: Readonly<Record<StatusTone, readonly string[]>> = {
  success: [
    "approved", "active", "present", "hired", "completed", "complete", "paid", "accepted", "verified", "confirmed", "published", "live", "granted",
    "returned", "applied", "done", "acknowledged", "working", "connected", "streaming", "filled", "booked", "extracted", "ready", "resolved",
    "cleared", "enabled", "packed", "collected", "dispatched", "passed", "invoiced", "in_stock", "open", "used", "delivered", "ok", "healthy", "success",
  ],
  warning: [
    "pending", "waiting", "awaiting", "awaiting_approval", "submitted", "requested", "on_hold", "under_review", "changes_requested", "disputed",
    "idle", "incomplete", "late", "half_day", "in_repair", "unseen", "stale", "outdated", "due_soon", "unpaid", "attention", "cancellation_requested",
    "missed_clock_out", "overridden", "warning", "partial", "reprint",
  ],
  error: [
    "rejected", "failed", "terminated", "absent", "overdue", "blacklisted", "absconded", "declined", "refused", "no_show", "lost", "damaged",
    "quarantined", "blocked", "no_frames", "connection_lost", "denied", "error",
  ],
  info: [
    "on_leave", "scheduled", "in_progress", "in_process", "interviewing", "holiday", "assigned", "in_notice", "clearance", "sent", "invited",
    "on_break", "manual_time", "entered", "in_area", "washing", "cleaning", "moving", "events_only", "processing", "queued", "proposed", "customised", "customized", "info",
  ],
  neutral: [
    "draft", "inactive", "closed", "archived", "cancelled", "canceled", "withdrawn", "superseded", "waived", "skipped", "retired", "deleted", "lifted",
    "revoked", "expired", "ended", "offline", "weekly_off", "unmarked", "not_sent", "anonymized", "empty", "default", "disabled", "read", "parked",
    "staff", "seen", "exited", "quiet", "none", "unknown",
  ],
  active: ["new", "current", "selected", "unread"],
};

/** Where the same word means something else. Only the differences from the general vocabulary are listed. */
export type StatusScope = "stage" | "flag";

const SCOPED: Readonly<Record<StatusScope, Readonly<Record<string, StatusTone>>>> = {
  // A recruitment pipeline stage: "applied" is the START of a process (elsewhere, a change request that was "applied" is finished), "offer" waits for the candidate.
  stage: { applied: "info", offer: "warning" },
  // A person flag or an application's flag: "active" and "open" are the PROBLEM being in force, which is the opposite of an active employee.
  flag: { active: "warning", open: "warning", under_review: "info", acknowledged: "info", overridden: "warning" },
};

/** Words that the plain "capitalise the first letter" rule gets wrong, and the two where ONE plain word is used everywhere ("Waiting", not "Pending"; "Sent", not "Submitted"). */
const LABELS: Readonly<Record<string, string>> = {
  pending: "Waiting",
  submitted: "Sent",
  no_show: "No-show",
  canceled: "Cancelled",
  customized: "Customised",
  ok: "OK",
};

const TONE_BY_KEY: ReadonlyMap<string, StatusTone> = new Map(STATUS_TONES.flatMap((tone) => GROUPS[tone].map((key): [string, StatusTone] => [key, tone])));

/** Every status word of a tone, in the order the legend shows them. */
export function statusesOfTone(tone: StatusTone): readonly string[] {
  return GROUPS[tone];
}

/** `"On hold"`, `"on-hold"` and `"ON_HOLD"` all become `"on_hold"`. */
export function normaliseStatus(status: string): string {
  return status.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

/** `"half_day"` becomes `"Half day"`: a sentence-case label made from the status word. */
function humanise(key: string): string {
  const words = key.replace(/_+/g, " ").trim();
  return words.length === 0 ? "" : words.charAt(0).toUpperCase() + words.slice(1);
}

export interface StatusLook {
  tone: StatusTone;
  /** Short sentence-case words for the badge ("Half day"). A module that has a better wording passes its own text as the badge's children. */
  label: string;
  /** False when the word is not in the vocabulary (it falls back to neutral): useful for the gallery, never needed to render. */
  known: boolean;
}

/** The tone and the short label of a status word. `scope` only when the word means something else in that place (see `StatusScope`). */
export function resolveStatus(status: string, scope?: StatusScope): StatusLook {
  const key = normaliseStatus(status);
  const scoped = scope ? SCOPED[scope][key] : undefined;
  const general = TONE_BY_KEY.get(key);
  return { tone: scoped ?? general ?? "neutral", label: LABELS[key] ?? humanise(key), known: scoped !== undefined || general !== undefined };
}

/** Just the tone, for a screen that colours something other than a badge (a dot, a row edge, a chart mark). */
export function toneForStatus(status: string, scope?: StatusScope): StatusTone {
  return resolveStatus(status, scope).tone;
}

/** Just the short label. */
export function labelForStatus(status: string, scope?: StatusScope): string {
  return resolveStatus(status, scope).label;
}
