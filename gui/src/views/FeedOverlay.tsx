// Full-screen Burp-style Feed overlay: All Issues triage view + live Event Log (errors & events).

import { useEffect, useMemo, useRef, useState } from "react";
import {
  bodyText,
  historyRequest,
  isBinary,
  MAX_BODY,
  pathOf,
  rawResponse,
  run,
  type Finding,
  type FindingEvent,
  type FindingItem,
  type HistoryEntry,
  type Risk,
} from "../api";
import { originOf, useApp } from "../store";
import {
  buildSaveItemContent,
  defaultItemFilename,
  dispatchFocusSiteMap,
  downloadTextFile,
  openResponseInBrowser,
  openUrlInBrowser,
  runPassiveScan,
  updateHostScope,
} from "../ui/contextTools";
import { copyAsCurl } from "../ui/CurlDialog";
import { DataTable, type Column } from "../ui/DataTable";
import { HttpView } from "../ui/HttpView";
import { buildMessageContextMenu } from "../ui/httpContextMenu.ts";
import { Icon } from "../ui/Icons";
import { ScopeQuickToggle } from "../ui/ScopeToggle";
import { Split } from "../ui/Split";
import { PocDialog } from "./PocDialog";
import type { PocKind, PocSource } from "./poc.ts";
import { eventText, trailLine, type Trail } from "./findingsFilter.ts";
import {
  confidenceLabel,
  filterFeedEvents,
  filterFeedIssues,
  formatAdvisoryCopy,
  formatShortTime,
  type ConfidenceBucket,
  type FeedEvent,
  type FeedEventLevel,
  type FeedEventSource,
} from "./feedEvents.ts";

const ALL_RISKS: Risk[] = ["critical", "high", "medium", "low", "info"];
const RISK_LABELS: Record<Risk, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
  info: "Info",
};
const ALL_CONFIDENCES: { id: ConfidenceBucket; label: string }[] = [
  { id: "certain", label: "Certain" },
  { id: "firm", label: "Firm" },
  { id: "tentative", label: "Tentative" },
];
const ALL_ISSUE_SOURCES: { id: string; label: string }[] = [
  { id: "passive", label: "Passive" },
  { id: "active", label: "Active" },
  { id: "authz", label: "Access" },
  { id: "manual", label: "Manual" },
];
const ALL_EVENT_LEVELS: { id: FeedEventLevel; label: string }[] = [
  { id: "error", label: "Error" },
  { id: "warning", label: "Warning" },
  { id: "info", label: "Info" },
];
const ALL_EVENT_SOURCES: FeedEventSource[] = ["Proxy", "Scanner", "Replay", "Traffic", "System"];

type DetailTab = "advisory" | "request" | "response" | "path";

function toggleInSet<T>(set: ReadonlySet<T>, value: T): Set<T> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

function severityGlyph(risk: Risk): string {
  if (risk === "critical" || risk === "high") return "!";
  if (risk === "medium") return "!";
  if (risk === "low") return "?";
  return "i";
}

function sourceLabel(src: string): string {
  if (src === "passive") return "Passive";
  if (src === "active") return "Active";
  if (src === "authz") return "Access";
  if (src === "manual") return "Manual";
  return src || "Scan";
}

export function FeedOverlay({
  findings,
  findingTimes,
  scopePatterns,
  unreadCount,
  unreadIssues,
  unreadErrors,
  onMarkAllRead,
  onClose,
}: {
  findings: FindingItem[];
  findingTimes: ReadonlyMap<number, string>;
  scopePatterns: string[];
  unreadCount: number;
  unreadIssues: number;
  unreadErrors: number;
  onMarkAllRead: () => void;
  onClose: () => void;
}) {
  const app = useApp();
  const activeTab = app.feedTab;
  const setActiveTab = app.setFeedTab;

  // Close on Escape so users can dismiss immediately from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // --- All Issues filter state ---
  const [risks, setRisks] = useState<Set<Risk>>(() => new Set(ALL_RISKS));
  const [confidences, setConfidences] = useState<Set<ConfidenceBucket>>(() => new Set());
  const [sources, setSources] = useState<Set<string>>(() => new Set());
  const [inScopeOnly, setInScopeOnly] = useState(false);
  const [hideClosed, setHideClosed] = useState(true);
  const [issueQuery, setIssueQuery] = useState("");
  const [selectedIssueId, setSelectedIssueId] = useState<number | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>("advisory");

  const [detail, setDetail] = useState<Finding | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [entry, setEntry] = useState<HistoryEntry | null>(null);
  const [timeline, setTimeline] = useState<FindingEvent[]>([]);
  const [trail, setTrail] = useState<Trail | null>(null);
  const [poc, setPoc] = useState<{ kind: PocKind; source: PocSource } | null>(null);
  const openIssueRef = useRef<number | null>(null);

  const filteredIssues = useMemo(
    () =>
      filterFeedIssues(findings, {
        risks,
        confidences,
        sources,
        inScopeOnly,
        hideClosed,
        query: issueQuery,
        scopePatterns,
        isInScope: app.isUrlInScope,
      }),
    [findings, risks, confidences, sources, inScopeOnly, hideClosed, issueQuery, scopePatterns, app.isUrlInScope],
  );

  // Auto-select the first visible issue if nothing is selected or the current selection disappears.
  useEffect(() => {
    if (selectedIssueId != null && filteredIssues.some((f) => f.id === selectedIssueId)) return;
    setSelectedIssueId(filteredIssues[0]?.id ?? null);
  }, [filteredIssues, selectedIssueId]);

  useEffect(() => {
    openIssueRef.current = selectedIssueId;
    if (selectedIssueId == null) {
      setDetail(null);
      setEntry(null);
      setTimeline([]);
      setTrail(null);
      setDetailLoading(false);
      return;
    }
    let live = true;
    setDetailLoading(true);
    setEntry(null);
    setTimeline([]);
    setTrail(null);

    run<{ events: FindingEvent[] }>(["findings", "timeline", String(selectedIssueId)]).then(
      (t) => live && setTimeline(t.events ?? []),
      () => {},
    );
    run<Trail>(["findings", "trail", String(selectedIssueId)]).then(
      (t) => live && setTrail(t),
      () => {},
    );
    run<Finding>(["findings", "show", String(selectedIssueId)])
      .then((f) => {
        if (!live) return;
        setDetail(f);
        setDetailLoading(false);
        if (f.history_id != null) {
          run<HistoryEntry>(["history", "show", String(f.history_id), MAX_BODY])
            .then((h) => live && openIssueRef.current === selectedIssueId && setEntry(h))
            .catch(() => {});
        }
      })
      .catch(() => {
        if (live) setDetailLoading(false);
      });

    return () => {
      live = false;
    };
  }, [selectedIssueId]);

  const selectedSummary = useMemo(
    () => filteredIssues.find((f) => f.id === selectedIssueId) ?? null,
    [filteredIssues, selectedIssueId],
  );

  const issueColumns = useMemo<Column<FindingItem>[]>(
    () => [
      {
        key: "time",
        label: "Time",
        width: 132,
        value: (r) => findingTimes.get(r.id) ?? "",
        render: (r) => <span className="mono feed-time">{formatShortTime(findingTimes.get(r.id))}</span>,
      },
      {
        key: "source",
        label: "Source",
        width: 78,
        value: (r) => sourceLabel(r.source),
        render: (r) => <span className="muted">{sourceLabel(r.source)}</span>,
      },
      {
        key: "name",
        label: "Issue type",
        width: 240,
        value: (r) => r.name,
        render: (r) => (
          <span className="feed-issue-cell">
            <span className={`feed-sev-dot sev-${r.risk}`} title={`${RISK_LABELS[r.risk]} severity`} aria-hidden="true">
              {severityGlyph(r.risk)}
            </span>
            <span className="ellipsis">{r.name}</span>
          </span>
        ),
      },
      {
        key: "host",
        label: "Host",
        width: 190,
        value: (r) => r.host || r.url,
        render: (r) => <span className="mono ellipsis">{r.host || r.url}</span>,
      },
    ],
    [findingTimes],
  );

  const sendIssueToReplay = () => {
    const f = detail ?? selectedSummary;
    if (!f) return;
    if (f.history_id == null) {
      app.toast("This finding has no linked HTTP request to replay.", "error");
      return;
    }
    historyRequest(f.history_id)
      .then((h) => {
        app.sendToRepeater({
          raw: h.raw,
          binary: h.binary,
          target: originOf(h.entry.url),
          title: pathOf(h.entry.url).slice(0, 24),
          finding: f.id,
          origin: { view: "findings", label: `Finding #${f.id}` },
        });
      })
      .catch((e) => app.toast(e.message, "error"));
  };

  const sendIssueToOrganiser = (collectionId?: string) => {
    const f = detail ?? selectedSummary;
    if (!f) return;
    if (f.history_id == null) {
      app.toast("This finding has no linked HTTP request.", "error");
      return;
    }
    historyRequest(f.history_id)
      .then((h) => {
        app.sendToOrganiser({
          rawRequest: h.raw,
          rawResponse: rawResponse(h.entry),
          binary: h.binary,
          target: originOf(h.entry.url),
          url: f.url,
          tool: "Findings",
          statusCode: h.entry.response?.status ?? null,
          notes: `${f.name} (${f.risk})`,
          historyId: f.history_id ?? undefined,
          collectionId,
        });
      })
      .catch((e) => app.toast(e.message, "error"));
  };

  const issueMsgContext = (isResponse: boolean, selection = "") => {
    const f = detail ?? selectedSummary;
    if (!f) return [];
    const hasHist = f.history_id != null;
    const rawReq = entry ? bodyText(entry.request) : "";
    const rawResp = entry ? rawResponse(entry) : "";
    const binReq = isBinary(entry?.request);
    const target = entry ? originOf(entry.url) : originOf(f.url);
    const paneText = isResponse ? rawResp : rawReq;
    return buildMessageContextMenu({
      isResponse,
      onSendToReplay: hasHist ? sendIssueToReplay : undefined,
      onSendToOrganiser: hasHist ? (colId) => sendIssueToOrganiser(colId) : undefined,
      organiserCollections: app.organiser.collections,
      mcpConnected: app.mcpConnected,
      mcpHasResponse: Boolean(rawResp),
      onSendToMcp:
        rawReq || rawResp
          ? (mode) => {
              app.sendToMcp({
                payloadMode: mode,
                rawRequest: mode === "response" ? "" : rawReq,
                rawResponse: mode === "request" ? "" : rawResp,
                url: f.url,
                method: f.method || "GET",
                statusCode: entry?.response?.status ?? null,
                sourceView: "Findings",
                historyId: f.history_id ?? undefined,
              });
              app.toast(`Sent ${mode === "both" ? "request + response" : mode} to MCP Inbox`);
            }
          : undefined,
      onSendToAuthAnalyzer: hasHist ? () => app.sendToAuthAnalyzer(f.history_id!) : undefined,
      onSendToFuzzer:
        !isResponse && hasHist && entry
          ? () => app.sendToFuzzer({ raw: rawReq, binary: binReq, target })
          : undefined,
      onSendToAccess: hasHist
        ? () => app.sendToAccess([{ id: f.history_id!, method: f.method || "GET", url: f.url }])
        : undefined,
      onSendToCodec: paneText
        ? () => app.sendToDecoder(selection || paneText)
        : undefined,
      onSendRequestToDiff: rawReq ? () => app.sendToComparer(rawReq) : undefined,
      onSendResponseToDiff: rawResp ? () => app.sendToComparer(rawResp) : undefined,
      onPassiveScan: () => void runPassiveScan(app.toast),
      onCreateFinding: () =>
        app.newFinding({
          url: f.url,
          method: f.method || "GET",
          history: hasHist ? [f.history_id!] : [],
        }),
      onCsrfPoc: !isResponse && hasHist ? () => setPoc({ kind: "csrf", source: { historyId: f.history_id! } }) : undefined,
      onClickjackingPoc:
        !isResponse && hasHist ? () => setPoc({ kind: "clickjacking", source: { historyId: f.history_id! } }) : undefined,
      onRequestInBrowser: () => void openUrlInBrowser(f.url, app.toast),
      onOpenResponseInBrowser: rawResp
        ? () => void openResponseInBrowser(rawResp, f.url, app.toast)
        : undefined,
      onAddHostToScope: () => void updateHostScope(f.url, "include", app.toast),
      onExcludeHostFromScope: () => void updateHostScope(f.url, "exclude", app.toast),
      onRevealInSiteMap: () => {
        onClose();
        app.setTab("target");
        setTimeout(() => dispatchFocusSiteMap({ url: f.url }), 0);
      },
      onCopyUrl: () => navigator.clipboard?.writeText(f.url).then(() => app.toast("URL copied")),
      onCopyAsCurl:
        !isResponse && hasHist && entry
          ? () => copyAsCurl(rawReq, target, binReq, app.toast)
          : undefined,
      onSaveItem: paneText
        ? () => {
            const content = buildSaveItemContent(rawReq, rawResp);
            downloadTextFile(defaultItemFilename(f.url, isResponse ? "response" : "request"), content);
            app.toast("Saved item to file");
          }
        : undefined,
    });
  };

  const copyAdvisory = () => {
    const f = detail;
    if (!f) return;
    navigator.clipboard?.writeText(formatAdvisoryCopy(f)).then(
      () => app.toast("Advisory copied"),
      () => app.toast("Could not write to clipboard", "error"),
    );
  };

  const hasCustomIssueFilters =
    risks.size !== ALL_RISKS.length ||
    confidences.size > 0 ||
    sources.size > 0 ||
    inScopeOnly ||
    !hideClosed ||
    issueQuery.trim().length > 0;

  const resetIssueFilters = () => {
    setRisks(new Set(ALL_RISKS));
    setConfidences(new Set());
    setSources(new Set());
    setInScopeOnly(false);
    setHideClosed(true);
    setIssueQuery("");
  };

  // --- Event Log state ---
  const [eventLevels, setEventLevels] = useState<Set<FeedEventLevel>>(() => new Set(["error", "warning", "info"]));
  const [eventSources, setEventSources] = useState<Set<FeedEventSource>>(() => new Set());
  const [eventQuery, setEventQuery] = useState("");
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);

  const filteredEvents = useMemo(
    () =>
      filterFeedEvents(app.feedEvents, {
        levels: eventLevels,
        sources: eventSources,
        query: eventQuery,
      }),
    [app.feedEvents, eventLevels, eventSources, eventQuery],
  );

  useEffect(() => {
    if (selectedEventId != null && filteredEvents.some((e) => e.id === selectedEventId)) return;
    setSelectedEventId(filteredEvents[0]?.id ?? null);
  }, [filteredEvents, selectedEventId]);

  const selectedEvent = useMemo(
    () => filteredEvents.find((e) => e.id === selectedEventId) ?? null,
    [filteredEvents, selectedEventId],
  );

  const eventColumns = useMemo<Column<FeedEvent>[]>(
    () => [
      {
        key: "time",
        label: "Time",
        width: 132,
        value: (r) => r.time,
        render: (r) => <span className="mono feed-time">{formatShortTime(r.time)}</span>,
      },
      {
        key: "level",
        label: "Level",
        width: 82,
        value: (r) => r.level,
        render: (r) => (
          <span className={`feed-level-tag lvl-${r.level}`}>
            {r.level === "error" ? "Error" : r.level === "warning" ? "Warning" : "Info"}
          </span>
        ),
      },
      {
        key: "source",
        label: "Source",
        width: 82,
        value: (r) => r.source,
        render: (r) => <span className="muted">{r.source}</span>,
      },
      {
        key: "title",
        label: "Event",
        width: 340,
        value: (r) => r.title,
      },
    ],
    [],
  );

  return (
    <div
      className="feed-overlay-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Feed: All issues and Event log"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="feed-overlay-panel feed-drawer">
        <header className="feed-overlay-head">
          <div className="feed-overlay-title-group">
            <span className="feed-overlay-icon" aria-hidden="true">
              <Icon name="feed" size={16} />
            </span>
            <h2 className="feed-overlay-title">
              {activeTab === "issues" ? "All issues" : "Event log"}
            </h2>
            <span className="feed-overlay-subtitle muted">
              {activeTab === "issues"
                ? `Showing ${filteredIssues.length} of ${findings.length} issues`
                : `Showing ${filteredEvents.length} of ${app.feedEvents.length} events`}
            </span>
          </div>
          <div className="feed-overlay-head-actions">
            <div className="seg" role="tablist" aria-label="Feed views">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "issues"}
                className={activeTab === "issues" ? "on" : ""}
                onClick={() => setActiveTab("issues")}
              >
                All issues ({findings.length})
                {unreadIssues > 0 && <span className="feed-tab-dot" aria-label={`${unreadIssues} unread`} />}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "events"}
                className={activeTab === "events" ? "on" : ""}
                onClick={() => setActiveTab("events")}
              >
                Event log ({app.feedEvents.length})
                {unreadErrors > 0 && <span className="feed-tab-dot err" aria-label={`${unreadErrors} unread errors`} />}
              </button>
            </div>
            {unreadCount > 0 && (
              <button type="button" className="btn small" onClick={onMarkAllRead}>
                Mark all read
              </button>
            )}
            <button
              type="button"
              className="btn primary small"
              onClick={onClose}
              title="Close Feed (Esc)"
            >
              Close
            </button>
          </div>
        </header>

        {activeTab === "issues" ? (
          <>
            <div className="feed-filter-bar">
              <span className="feed-filter-label muted">Filter</span>
              <div className="feed-filter-group" role="group" aria-label="Severity filter">
                {ALL_RISKS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={`feed-toggle-btn risk-btn-${r}${risks.has(r) ? " on" : ""}`}
                    aria-pressed={risks.has(r)}
                    onClick={() => setRisks((cur) => toggleInSet(cur, r))}
                  >
                    {RISK_LABELS[r]}
                  </button>
                ))}
              </div>
              <span className="feed-filter-sep" />
              <div className="feed-filter-group" role="group" aria-label="Confidence filter">
                {ALL_CONFIDENCES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`feed-toggle-btn${confidences.has(c.id) ? " on" : ""}`}
                    aria-pressed={confidences.has(c.id)}
                    onClick={() => setConfidences((cur) => toggleInSet(cur, c.id))}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              <span className="feed-filter-sep" />
              <ScopeQuickToggle
                active={inScopeOnly}
                onToggle={() => setInScopeOnly((v) => !v)}
              />
              <button
                type="button"
                className={`feed-toggle-btn${hideClosed ? " on" : ""}`}
                aria-pressed={hideClosed}
                title="Hide false positives, accepted risks, and fixed findings"
                onClick={() => setHideClosed((v) => !v)}
              >
                Open only
              </button>
              <span className="feed-filter-sep" />
              <div className="feed-filter-group" role="group" aria-label="Source filter">
                {ALL_ISSUE_SOURCES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`feed-toggle-btn${sources.has(s.id) ? " on" : ""}`}
                    aria-pressed={sources.has(s.id)}
                    onClick={() => setSources((cur) => toggleInSet(cur, s.id))}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              {hasCustomIssueFilters && (
                <button type="button" className="btn small" onClick={resetIssueFilters}>
                  Reset
                </button>
              )}
              <div className="feed-filter-search">
                <input
                  className="input"
                  placeholder="Search issues…"
                  spellCheck={false}
                  value={issueQuery}
                  onChange={(e) => setIssueQuery(e.target.value)}
                />
              </div>
            </div>

            <div className="feed-overlay-body">
              <Split id="feed-issues-split" dir="row" initial={0.42}>
                <div className="col fill feed-table-pane">
                  <DataTable
                    id="feed-issues"
                    rows={filteredIssues}
                    columns={issueColumns}
                    rowKey={(r) => r.id}
                    selected={selectedIssueId}
                    onSelect={(r) => setSelectedIssueId(r.id)}
                    initialSort={{ key: "time", desc: true }}
                    empty={
                      findings.length === 0
                        ? "No issues detected yet. Passive checks and active scans report issues here automatically."
                        : "No issues match the current filters."
                    }
                  />
                </div>
                <div className="col fill feed-detail-pane">
                  <div className="feed-detail-bar">
                    <div className="feed-detail-tabs" role="tablist">
                      {(
                        [
                          ["advisory", "Advisory"],
                          ["request", "Request"],
                          ["response", "Response"],
                          ["path", "Path to issue"],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          role="tab"
                          aria-selected={detailTab === id}
                          className={detailTab === id ? "on" : ""}
                          onClick={() => setDetailTab(id)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {selectedSummary && (
                      <div className="feed-detail-actions">
                        <button
                          type="button"
                          className="btn small"
                          disabled={selectedSummary.history_id == null}
                          onClick={sendIssueToReplay}
                          title="Open this finding's request in Replay"
                        >
                          Send to Replay
                        </button>
                        <button
                          type="button"
                          className="btn small"
                          disabled={selectedSummary.history_id == null}
                          onClick={() => sendIssueToOrganiser()}
                          title="Save this finding's request to Organiser"
                        >
                          Organiser
                        </button>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => {
                            app.openFinding(selectedSummary.id);
                            onClose();
                          }}
                          title="Jump to this finding in Findings view for full triage"
                        >
                          Open in Findings
                        </button>
                        <button
                          type="button"
                          className="btn small"
                          disabled={!detail}
                          onClick={copyAdvisory}
                          title="Copy issue advisory to clipboard"
                        >
                          Copy
                        </button>
                      </div>
                    )}
                  </div>

                  {!selectedSummary ? (
                    <div className="feed-empty-detail muted">Select an issue from the list to inspect its advisory, request, and response.</div>
                  ) : detailTab === "advisory" ? (
                    <div className="feed-advisory-scroll">
                      <div className="feed-advisory-head">
                        <span className={`feed-sev-dot lg sev-${selectedSummary.risk}`} aria-hidden="true">
                          {severityGlyph(selectedSummary.risk)}
                        </span>
                        <h3 className="feed-advisory-title">{selectedSummary.name}</h3>
                        <span className="muted mono small">#{selectedSummary.id}</span>
                      </div>

                      <dl className="feed-meta-grid">
                        <dt>Severity</dt>
                        <dd className={`risk-text-${selectedSummary.risk}`}>{RISK_LABELS[selectedSummary.risk]}</dd>
                        <dt>Confidence</dt>
                        <dd>{confidenceLabel(selectedSummary.confidence)}</dd>
                        <dt>Source</dt>
                        <dd>{sourceLabel(selectedSummary.source)}</dd>
                        <dt>State</dt>
                        <dd>{selectedSummary.state.replace(/_/g, " ")}</dd>
                        <dt>URL</dt>
                        <dd className="mono feed-url-val">{selectedSummary.url}</dd>
                        {selectedSummary.param && (
                          <>
                            <dt>Parameter</dt>
                            <dd className="mono">{selectedSummary.param}</dd>
                          </>
                        )}
                        {detail?.cwe != null && (
                          <>
                            <dt>CWE</dt>
                            <dd className="mono">CWE-{detail.cwe}</dd>
                          </>
                        )}
                      </dl>

                      {detailLoading && !detail ? (
                        <p className="muted">Loading advisory details…</p>
                      ) : (
                        <>
                          {(detail?.evidence || selectedSummary.evidence) && (
                            <section className="feed-advisory-section">
                              <h4>Issue detail &amp; evidence</h4>
                              <pre className="feed-code-block mono">{detail?.evidence || selectedSummary.evidence}</pre>
                            </section>
                          )}
                          {detail?.attack && (
                            <section className="feed-advisory-section">
                              <h4>Attack payload</h4>
                              <pre className="feed-code-block mono">{detail.attack}</pre>
                            </section>
                          )}
                          {detail?.description && (
                            <section className="feed-advisory-section">
                              <h4>Description</h4>
                              <p className="feed-prose">{detail.description}</p>
                            </section>
                          )}
                          {detail?.other_info && (
                            <section className="feed-advisory-section">
                              <h4>Additional info</h4>
                              <p className="feed-prose">{detail.other_info}</p>
                            </section>
                          )}
                          {detail?.solution && (
                            <section className="feed-advisory-section">
                              <h4>Remediation</h4>
                              <p className="feed-prose">{detail.solution}</p>
                            </section>
                          )}
                          {detail?.note && (
                            <section className="feed-advisory-section">
                              <h4>Note</h4>
                              <p className="feed-prose">{detail.note}</p>
                            </section>
                          )}
                        </>
                      )}
                    </div>
                  ) : detailTab === "request" ? (
                    <HttpView
                      title={`Request${selectedSummary.history_id != null ? ` #${selectedSummary.history_id}` : ""}`}
                      value={entry ? bodyText(entry.request) : ""}
                      binary={isBinary(entry?.request)}
                      target={entry ? originOf(entry.url) : originOf(selectedSummary.url)}
                      highlight={detail?.attack || selectedSummary.param || undefined}
                      placeholder={selectedSummary.history_id == null ? "No recorded request for this finding." : "Loading request…"}
                      allowRequestTools
                      onSendToDecoder={app.sendToDecoder}
                      onSendToComparer={app.sendToComparer}
                      contextMenu={({ selection }) => issueMsgContext(false, selection)}
                      onToast={app.toast}
                    />
                  ) : detailTab === "response" ? (
                    <HttpView
                      title="Response"
                      isResponse
                      value={entry ? rawResponse(entry) : ""}
                      binary={isBinary(entry?.response?.body)}
                      highlight={detail?.evidence || selectedSummary.evidence || undefined}
                      placeholder={selectedSummary.history_id == null ? "No recorded response for this finding." : "Loading response…"}
                      onSendToDecoder={app.sendToDecoder}
                      onSendToComparer={app.sendToComparer}
                      contextMenu={({ selection }) => issueMsgContext(true, selection)}
                      onToast={app.toast}
                    />
                  ) : (
                    <div className="feed-advisory-scroll">
                      <section className="feed-advisory-section">
                        <h4>Provenance</h4>
                        <dl className="feed-meta-grid">
                          <dt>Origin</dt>
                          <dd>{selectedSummary.origin || "scanner"}</dd>
                          <dt>Method</dt>
                          <dd className="mono">{selectedSummary.method || "—"}</dd>
                          <dt>History ID</dt>
                          <dd className="mono">{selectedSummary.history_id != null ? `#${selectedSummary.history_id}` : "—"}</dd>
                          <dt>Hits</dt>
                          <dd className="mono">{selectedSummary.hits}</dd>
                        </dl>
                      </section>
                      {trailLine(trail) && (
                        <section className="feed-advisory-section">
                          <h4>Discovery trail</h4>
                          <p className="feed-prose">{trailLine(trail)}</p>
                        </section>
                      )}
                      <section className="feed-advisory-section">
                        <h4>Timeline</h4>
                        {timeline.length > 0 ? (
                          <ul className="feed-timeline-list">
                            {timeline.map((ev) => (
                              <li key={ev.id}>
                                <span className="mono muted small">{formatShortTime(ev.time)}</span>
                                <span>{eventText(ev)}</span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="muted">No triage timeline events recorded for this finding yet.</p>
                        )}
                      </section>
                    </div>
                  )}
                </div>
              </Split>
            </div>
          </>
        ) : (
          <>
            <div className="feed-filter-bar">
              <span className="feed-filter-label muted">Filter</span>
              <div className="feed-filter-group" role="group" aria-label="Event level filter">
                {ALL_EVENT_LEVELS.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    className={`feed-toggle-btn lvl-btn-${l.id}${eventLevels.has(l.id) ? " on" : ""}`}
                    aria-pressed={eventLevels.has(l.id)}
                    onClick={() => setEventLevels((cur) => toggleInSet(cur, l.id))}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
              <span className="feed-filter-sep" />
              <div className="feed-filter-group" role="group" aria-label="Event source filter">
                {ALL_EVENT_SOURCES.map((src) => (
                  <button
                    key={src}
                    type="button"
                    className={`feed-toggle-btn${eventSources.has(src) ? " on" : ""}`}
                    aria-pressed={eventSources.has(src)}
                    onClick={() => setEventSources((cur) => toggleInSet(cur, src))}
                  >
                    {src}
                  </button>
                ))}
              </div>
              <div className="feed-filter-search">
                <input
                  className="input"
                  placeholder="Search event log…"
                  spellCheck={false}
                  value={eventQuery}
                  onChange={(e) => setEventQuery(e.target.value)}
                />
                <button
                  type="button"
                  className="btn small"
                  disabled={app.feedEvents.length === 0}
                  onClick={app.clearFeedEvents}
                  title="Clear all recorded events in this session"
                >
                  Clear log
                </button>
              </div>
            </div>

            <div className="feed-overlay-body">
              <Split id="feed-events-split" dir="row" initial={0.5}>
                <div className="col fill feed-table-pane">
                  <DataTable
                    id="feed-events"
                    rows={filteredEvents}
                    columns={eventColumns}
                    rowKey={(r) => r.id}
                    selected={selectedEventId}
                    onSelect={(r) => setSelectedEventId(r.id)}
                    initialSort={{ key: "time", desc: true }}
                    empty={
                      app.feedEvents.length === 0
                        ? "No errors or events logged yet. Proxy errors, failed scan jobs, and warnings appear here automatically."
                        : "No events match the current filters."
                    }
                  />
                </div>
                <div className="col fill feed-detail-pane">
                  <div className="feed-detail-bar">
                    <span className="feed-detail-heading">Event details</span>
                    {selectedEvent && (
                      <div className="feed-detail-actions">
                        {selectedEvent.historyId != null && (
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => {
                              app.setTab("proxy");
                              onClose();
                            }}
                          >
                            Open Proxy
                          </button>
                        )}
                        {selectedEvent.jobId != null && (
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => {
                              app.showJob(selectedEvent.jobId!);
                              onClose();
                            }}
                          >
                            Open Job #{selectedEvent.jobId}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => {
                            navigator.clipboard?.writeText(selectedEvent.detail || selectedEvent.title).then(
                              () => app.toast("Event detail copied"),
                              () => app.toast("Could not write to clipboard", "error"),
                            );
                          }}
                        >
                          Copy
                        </button>
                      </div>
                    )}
                  </div>
                  {!selectedEvent ? (
                    <div className="feed-empty-detail muted">Select an event to inspect its full error message and context.</div>
                  ) : (
                    <div className="feed-advisory-scroll">
                      <div className="feed-advisory-head">
                        <span className={`feed-level-tag lvl-${selectedEvent.level}`}>
                          {selectedEvent.level.toUpperCase()}
                        </span>
                        <h3 className="feed-advisory-title">{selectedEvent.title}</h3>
                      </div>
                      <dl className="feed-meta-grid">
                        <dt>Time</dt>
                        <dd className="mono">{new Date(selectedEvent.time).toLocaleString()}</dd>
                        <dt>Source</dt>
                        <dd>{selectedEvent.source}</dd>
                        {selectedEvent.historyId != null && (
                          <>
                            <dt>Traffic row</dt>
                            <dd className="mono">#{selectedEvent.historyId}</dd>
                          </>
                        )}
                        {selectedEvent.jobId != null && (
                          <>
                            <dt>Job ID</dt>
                            <dd className="mono">#{selectedEvent.jobId}</dd>
                          </>
                        )}
                      </dl>
                      <section className="feed-advisory-section">
                        <h4>Message</h4>
                        <pre className="feed-code-block mono">{selectedEvent.detail || selectedEvent.title}</pre>
                      </section>
                    </div>
                  )}
                </div>
              </Split>
            </div>
          </>
        )}
      </div>
      {poc && <PocDialog kind={poc.kind} source={poc.source} close={() => setPoc(null)} />}
    </div>
  );
}
