// Pure Feed state, filtering, unread badge calculation, and advisory formatting helpers.

import type { Finding, FindingItem, Risk } from "../api";

export type FeedEventLevel = "error" | "warning" | "info";
export type FeedEventSource = "Proxy" | "Scanner" | "Replay" | "Traffic" | "System";
export type FeedBadgeSeverity = "none" | "info" | "medium" | "high";

export interface FeedEvent {
  id: string;
  time: string;
  level: FeedEventLevel;
  source: FeedEventSource;
  title: string;
  detail: string;
  historyId?: number;
  jobId?: number;
}

export interface FeedWatermark {
  seenFindingId: number;
  seenEventTime: string;
}

export interface FeedBadgeSummary {
  unreadCount: number;
  unreadIssues: number;
  unreadErrors: number;
  highestSeverity: FeedBadgeSeverity;
}

export type ConfidenceBucket = "certain" | "firm" | "tentative";

export interface FeedIssueFilter {
  risks: ReadonlySet<Risk>;
  confidences: ReadonlySet<ConfidenceBucket>;
  sources: ReadonlySet<string>;
  inScopeOnly: boolean;
  hideClosed: boolean;
  query: string;
  scopePatterns?: readonly string[];
  isInScope?: (url: string) => boolean;
}

export interface FeedEventFilter {
  levels: ReadonlySet<FeedEventLevel>;
  sources: ReadonlySet<FeedEventSource>;
  query: string;
}

export const CLOSED_FINDING_STATES = new Set(["false_positive", "fixed", "accepted_risk"]);
export const FEED_EVENT_CAP = 500;

export function inferEventSource(message: string): FeedEventSource {
  const m = message.toLowerCase();
  if (/\b(proxy|port|intercept|browser|ca|tls|certificate)\b/.test(m)) return "Proxy";
  if (/\b(scan|crawl|job|nuclei|check|finding)\b/.test(m)) return "Scanner";
  if (/\b(replay|repeater|websocket|send)\b/.test(m)) return "Replay";
  if (/\b(traffic|history|har|filter)\b/.test(m)) return "Traffic";
  return "System";
}

export function isIntentionalNoStoreNotice(error: string | null | undefined): boolean {
  if (!error) return false;
  return error.trim().toLowerCase().startsWith("not stored (--no-store)");
}

export function mapHistoryErrorToFeedEvent(row: {
  id: number;
  time?: string | null;
  method: string;
  url: string;
  error?: string | null;
}): FeedEvent | null {
  if (!row.error || isIntentionalNoStoreNotice(row.error)) return null;
  const refused = /scope|refused/i.test(row.error);
  return {
    id: `traffic-err-${row.id}`,
    time: row.time || new Date().toISOString(),
    level: refused ? "warning" : "error",
    source: "Traffic",
    title: `${row.method} ${row.url} — ${row.error.split("\n")[0]}`,
    detail: `Traffic #${row.id}\n${row.method} ${row.url}\n\n${row.error}`,
    historyId: row.id,
  };
}

export function normalizeConfidence(raw: string | null | undefined): ConfidenceBucket {
  const c = (raw ?? "").toLowerCase().trim();
  if (c === "certain" || c === "high" || c === "confirmed" || c === "user_confirmed") return "certain";
  if (c === "tentative" || c === "low") return "tentative";
  return "firm";
}

export function confidenceLabel(raw: string | null | undefined): string {
  const b = normalizeConfidence(raw);
  return b === "certain" ? "Certain" : b === "tentative" ? "Tentative" : "Firm";
}

/** Appends or updates a feed event while preventing duplicates by id or identical rapid repeats. */
export function appendFeedEvent(list: readonly FeedEvent[], event: FeedEvent, cap = FEED_EVENT_CAP): FeedEvent[] {
  if (list.some((e) => e.id === event.id)) return [...list];
  const latest = list[0];
  if (
    latest &&
    latest.level === event.level &&
    latest.source === event.source &&
    latest.title === event.title &&
    latest.detail === event.detail &&
    Math.abs(Date.parse(event.time) - Date.parse(latest.time)) < 2500
  ) {
    return [...list];
  }
  const next = [event, ...list];
  next.sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));
  return next.slice(0, cap);
}

const SEV_RANK: Record<FeedBadgeSeverity, number> = {
  none: 0,
  info: 1,
  medium: 2,
  high: 3,
};

function promoteSeverity(cur: FeedBadgeSeverity, next: FeedBadgeSeverity): FeedBadgeSeverity {
  return SEV_RANK[next] > SEV_RANK[cur] ? next : cur;
}

function riskToBadgeSeverity(risk: Risk): FeedBadgeSeverity {
  if (risk === "critical" || risk === "high") return "high";
  if (risk === "medium") return "medium";
  return "info";
}

/** Computes unseen issue + error counts and highest unseen severity for the top-bar Feed pill. */
export function computeFeedBadge(
  findings: readonly FindingItem[],
  events: readonly FeedEvent[],
  watermark: FeedWatermark,
): FeedBadgeSummary {
  let unreadIssues = 0;
  let unreadErrors = 0;
  let highest: FeedBadgeSeverity = "none";

  for (const f of findings) {
    if (CLOSED_FINDING_STATES.has(f.state)) continue;
    if (f.id > watermark.seenFindingId) {
      unreadIssues += 1;
      highest = promoteSeverity(highest, riskToBadgeSeverity(f.risk));
    }
  }

  for (const ev of events) {
    if (ev.level === "info") continue;
    if (!watermark.seenEventTime || ev.time > watermark.seenEventTime) {
      unreadErrors += 1;
      highest = promoteSeverity(highest, ev.level === "error" ? "high" : "medium");
    }
  }

  return {
    unreadCount: unreadIssues + unreadErrors,
    unreadIssues,
    unreadErrors,
    highestSeverity: highest,
  };
}

function hostMatchesScope(host: string, patterns: readonly string[]): boolean {
  if (!patterns.length) return true;
  const h = host.toLowerCase().replace(/:\d+$/, "");
  for (const raw of patterns) {
    const p = raw.toLowerCase().trim().replace(/^https?:\/\//, "").split("/")[0].replace(/:\d+$/, "");
    if (!p) continue;
    if (p === "*" || p === h) return true;
    if (p.startsWith("*.")) {
      const base = p.slice(2);
      if (h === base || h.endsWith(`.${base}`)) return true;
    } else if (h.endsWith(`.${p}`)) {
      return true;
    }
  }
  return false;
}

export function filterFeedIssues(items: readonly FindingItem[], filter: FeedIssueFilter): FindingItem[] {
  const words = filter.query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return items.filter((f) => {
    if (filter.hideClosed && CLOSED_FINDING_STATES.has(f.state)) return false;
    if (filter.risks.size > 0 && !filter.risks.has(f.risk)) return false;
    if (filter.confidences.size > 0 && !filter.confidences.has(normalizeConfidence(f.confidence))) return false;
    if (filter.sources.size > 0 && !filter.sources.has(f.source)) return false;
    if (filter.inScopeOnly) {
      if (filter.isInScope) {
        if (!filter.isInScope(f.url || `https://${f.host}`)) return false;
      } else if (filter.scopePatterns && filter.scopePatterns.length > 0) {
        if (!hostMatchesScope(f.host, filter.scopePatterns)) return false;
      }
    }
    if (words.length > 0) {
      const hay = [f.name, f.host, f.url, f.param, f.evidence, f.source, f.state, `#${f.id}`].join(" ").toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

export function filterFeedEvents(events: readonly FeedEvent[], filter: FeedEventFilter): FeedEvent[] {
  const words = filter.query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return events.filter((e) => {
    if (filter.levels.size > 0 && !filter.levels.has(e.level)) return false;
    if (filter.sources.size > 0 && !filter.sources.has(e.source)) return false;
    if (words.length > 0) {
      const hay = [e.title, e.detail, e.source, e.level].join(" ").toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

export function formatAdvisoryCopy(f: Finding): string {
  const lines = [
    `${f.name} (#${f.id})`,
    `Severity: ${f.risk.toUpperCase()}`,
    `Confidence: ${confidenceLabel(f.confidence)}`,
    `Source: ${f.source}`,
    `URL: ${f.url}`,
  ];
  if (f.param) lines.push(`Parameter: ${f.param}`);
  if (f.evidence) lines.push("", "Evidence:", f.evidence);
  if (f.description) lines.push("", "Detail:", f.description);
  if (f.solution) lines.push("", "Remediation:", f.solution);
  return lines.join("\n");
}

export function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    day: "2-digit",
    month: "short",
    hour12: false,
  });
}
