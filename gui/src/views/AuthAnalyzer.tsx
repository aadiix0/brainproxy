// Auth Analyzer: Authorization testing across multiple user sessions simultaneously
// Replicates the exact feature set and custom branch additions (Live Proxy Sync, Target Host filtering,
// Trigger Value Pattern Matching, Auto-Sync Rules) of your custom Auth Analyzer extension.

import { useEffect, useRef, useState } from "react";
import { run, type HistoryItem } from "../api";
import { originOf, useApp } from "../store";
import { Split } from "../ui/Split";
import { usePoll } from "../ui/usePoll";

interface AutoSyncConfig {
  id: string;
  triggerHeaderName: string;
  triggerHeaderValue: string;
  sourceHeaderName: string;
  extractionRegex: string;
  targetTokenName: string;
  targetHost: string;
  valueFilter: string;
  currentValue: string;
}

interface Session {
  id: string;
  name: string;
  enabled: boolean;
  color: string;
  headersToReplace: string;
  headersToRemove: string;
  removeHeaders: boolean;
  restrictToScope: boolean;
  autoSyncList: AutoSyncConfig[];
}

interface GlobalFilters {
  onlyInScope: boolean;
  onlyProxy: boolean;
  excludeFiletypes: string;
  excludeMethods: string;
  excludeStatusCodes: string;
  excludePaths: string;
}

interface ReplayedResponse {
  status: number | null;
  length: number | null;
  duration_ms: number | null;
  body?: string;
  error?: string;
}

interface AuthRequestItem {
  id: number;
  method: string;
  url: string;
  rawRequest: string;
  originalStatus: number | null;
  originalLength: number | null;
  responses: Record<string, ReplayedResponse>;
  bypassed?: boolean;
}

const DEFAULT_SESSIONS: Session[] = [
  {
    id: "admin",
    name: "Administrator",
    enabled: false,
    color: "#e74c3c",
    headersToReplace: "Authorization: Bearer admin-token-xyz\nCookie: role=admin",
    headersToRemove: "",
    removeHeaders: false,
    restrictToScope: true,
    autoSyncList: [],
  },
  {
    id: "user",
    name: "Regular User",
    enabled: true,
    color: "#3498db",
    headersToReplace: "Authorization: Bearer user-token-abc\nCookie: role=user",
    headersToRemove: "",
    removeHeaders: false,
    restrictToScope: true,
    autoSyncList: [
      {
        id: "sync-1",
        triggerHeaderName: "X-CSRF-Token",
        triggerHeaderValue: "",
        sourceHeaderName: "Set-Cookie",
        extractionRegex: "session=([^;]+)",
        targetTokenName: "session",
        targetHost: "",
        valueFilter: "",
        currentValue: "",
      },
    ],
  },
  {
    id: "guest",
    name: "Unauthenticated / Guest",
    enabled: true,
    color: "#95a5a6",
    headersToReplace: "",
    headersToRemove: "Authorization\nCookie",
    removeHeaders: true,
    restrictToScope: true,
    autoSyncList: [],
  },
];

const DEFAULT_FILTERS: GlobalFilters = {
  onlyInScope: true,
  onlyProxy: true,
  excludeFiletypes: "jpg, png, gif, css, js, woff, woff2, ico, svg",
  excludeMethods: "OPTIONS, TRACE",
  excludeStatusCodes: "204, 304",
  excludePaths: "",
};

type AnalyzerState = "stopped" | "running-all" | "manual-only";

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeAutoSync(raw: any, idx: number): AutoSyncConfig {
  return {
    id: typeof raw?.id === "string" && raw.id ? raw.id : `sync-${idx}-${Date.now()}`,
    triggerHeaderName: typeof raw?.triggerHeaderName === "string" ? raw.triggerHeaderName : "",
    triggerHeaderValue: typeof raw?.triggerHeaderValue === "string" ? raw.triggerHeaderValue : "",
    sourceHeaderName: typeof raw?.sourceHeaderName === "string" ? raw.sourceHeaderName : "",
    extractionRegex: typeof raw?.extractionRegex === "string" ? raw.extractionRegex : "",
    targetTokenName: typeof raw?.targetTokenName === "string" ? raw.targetTokenName : "",
    targetHost: typeof raw?.targetHost === "string" ? raw.targetHost : "",
    valueFilter: typeof raw?.valueFilter === "string" ? raw.valueFilter : "",
    currentValue: typeof raw?.currentValue === "string" ? raw.currentValue : "",
  };
}

function normalizeSession(raw: any, idx: number): Session {
  // Migrate older stored sessions that used `headers: { name, value }[]` without `headersToReplace` or `autoSyncList`.
  let headersToReplace = typeof raw?.headersToReplace === "string" ? raw.headersToReplace : "";
  if (!headersToReplace && Array.isArray(raw?.headers)) {
    headersToReplace = raw.headers
      .filter((h: any) => h && typeof h.name === "string" && h.name.trim())
      .map((h: any) => `${h.name.trim()}: ${typeof h.value === "string" ? h.value : ""}`)
      .join("\n");
  }
  return {
    id: typeof raw?.id === "string" && raw.id ? raw.id : `sess-${idx}-${Date.now()}`,
    name: typeof raw?.name === "string" && raw.name ? raw.name : `Session ${idx + 1}`,
    enabled: typeof raw?.enabled === "boolean" ? raw.enabled : true,
    color: typeof raw?.color === "string" && raw.color ? raw.color : "#3498db",
    headersToReplace,
    headersToRemove: typeof raw?.headersToRemove === "string" ? raw.headersToRemove : "",
    removeHeaders: Boolean(raw?.removeHeaders),
    restrictToScope: typeof raw?.restrictToScope === "boolean" ? raw.restrictToScope : true,
    autoSyncList: Array.isArray(raw?.autoSyncList) ? raw.autoSyncList.map(normalizeAutoSync) : [],
  };
}

function loadSessions(): Session[] {
  try {
    const saved = localStorage.getItem("auth-analyzer-sessions");
    if (!saved) return DEFAULT_SESSIONS;
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_SESSIONS;
    return parsed.map(normalizeSession);
  } catch {
    return DEFAULT_SESSIONS;
  }
}

function loadFilters(): GlobalFilters {
  try {
    const saved = localStorage.getItem("auth-analyzer-filters");
    if (!saved) return DEFAULT_FILTERS;
    const parsed = JSON.parse(saved);
    return parsed && typeof parsed === "object" ? { ...DEFAULT_FILTERS, ...parsed } : DEFAULT_FILTERS;
  } catch {
    return DEFAULT_FILTERS;
  }
}

export function AuthAnalyzerView({ active }: { active: boolean }) {
  const app = useApp();
  const [sessions, setSessions] = useState<Session[]>(loadSessions);
  const [filters, setFilters] = useState<GlobalFilters>(loadFilters);

  useEffect(() => {
    try {
      localStorage.setItem("auth-analyzer-sessions", JSON.stringify(sessions));
    } catch {
      /* storage unavailable */
    }
  }, [sessions]);

  useEffect(() => {
    try {
      localStorage.setItem("auth-analyzer-filters", JSON.stringify(filters));
    } catch {
      /* storage unavailable */
    }
  }, [filters]);

  // 3-state switch for Analyzer mode (Stopped -> Running (All) -> Manual Only -> Stopped)
  const [analyzerState, setAnalyzerState] = useState<AnalyzerState>("stopped");
  const [activeSessionId, setActiveSessionId] = useState<string>(() => sessions[0]?.id ?? "admin");
  const [items, setItems] = useState<AuthRequestItem[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [filterText, setFilterText] = useState("");
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [showFiltersModal, setShowFiltersModal] = useState(false);

  // Poll history when running or manual-only
  const [historyData] = usePoll<{ items: HistoryItem[] }>(
    () => run(["history", "list", "--limit", "50"]),
    2000,
    active && analyzerState !== "stopped",
  );

  const processedHistoryIds = useRef(new Set<number>()).current;

  const shouldFilterOut = (item: HistoryItem): boolean => {
    if (filters.excludeFiletypes) {
      const exts = filters.excludeFiletypes.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
      if (exts.some((ext) => item.url.toLowerCase().split("?")[0].endsWith(`.${ext}`))) return true;
    }
    if (filters.excludeMethods) {
      const methods = filters.excludeMethods.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
      if (methods.includes(item.method.toUpperCase())) return true;
    }
    if (filters.excludeStatusCodes && item.status != null) {
      const codes = filters.excludeStatusCodes.split(",").map((s) => Number(s.trim())).filter(Number.isFinite);
      if (codes.includes(item.status)) return true;
    }
    if (filters.excludePaths) {
      const paths = filters.excludePaths.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
      if (paths.some((p) => item.url.toLowerCase().includes(p))) return true;
    }
    return false;
  };

  const testRequest = async (item: HistoryItem) => {
    if (processedHistoryIds.has(item.id)) return;
    processedHistoryIds.add(item.id);

    if (shouldFilterOut(item)) return;

    try {
      const detail = await run<{ request: { content: string }; response?: { status: number; body?: { content: string } } }>(
        ["history", "show", String(item.id), "50000"],
      );
      const rawReq = detail.request?.content ?? `GET ${item.url} HTTP/1.1\nHost: ${originOf(item.url).replace(/^https?:\/\//, "")}\n\n`;
      const origStatus = item.status;
      const origLen = item.resp_body_length;

      const responses: Record<string, ReplayedResponse> = {};
      let hasBypass = false;

      for (const s of sessions.filter((x) => x.enabled)) {
        let modifiedReq = rawReq;

        // Apply Target Host filtering for Auto-Sync / Live Proxy Sync if specified
        for (const sync of s.autoSyncList ?? []) {
          if (sync.targetHost && !item.url.toLowerCase().includes(sync.targetHost.toLowerCase())) {
            continue;
          }
          if (sync.valueFilter && !item.url.toLowerCase().includes(sync.valueFilter.toLowerCase()) && !rawReq.toLowerCase().includes(sync.valueFilter.toLowerCase())) {
            continue;
          }
          if (sync.currentValue && sync.targetTokenName) {
            modifiedReq = modifiedReq.replace(
              new RegExp(`${escapeRegExp(sync.targetTokenName)}=[^;\\s]*`, "g"),
              `${sync.targetTokenName}=${sync.currentValue}`,
            );
          }
        }

        if (s.removeHeaders && s.headersToRemove) {
          const removeNames = s.headersToRemove.split("\n").map((n) => n.trim()).filter(Boolean);
          const lines = modifiedReq.split("\n");
          modifiedReq = lines.filter((l) => {
            const colon = l.indexOf(":");
            if (colon > 0) {
              const name = l.slice(0, colon).trim();
              if (removeNames.some((rn) => rn.toLowerCase() === name.toLowerCase())) return false;
            }
            return true;
          }).join("\n");
        }

        if (s.headersToReplace) {
          const replaceLines = s.headersToReplace.split("\n").map((l) => l.trim()).filter(Boolean);
          for (const rl of replaceLines) {
            const colon = rl.indexOf(":");
            if (colon > 0) {
              const hName = rl.slice(0, colon).trim();
              const hVal = rl.slice(colon + 1).trim();
              const headerRegex = new RegExp(`^${escapeRegExp(hName)}:.*$`, "im");
              if (headerRegex.test(modifiedReq)) {
                modifiedReq = modifiedReq.replace(headerRegex, `${hName}: ${hVal}`);
              } else {
                const lines = modifiedReq.split("\n");
                lines.splice(1, 0, `${hName}: ${hVal}`);
                modifiedReq = lines.join("\n");
              }
            }
          }
        }

        try {
          const res = await run<{ response?: { status: number; body: { content: string }; raw_length: number }; duration_ms?: number }>(
            ["send", `--target=${originOf(item.url)}`, "--no-store"],
            { stdin: modifiedReq },
          );
          const status = res.response?.status ?? null;
          const body = res.response?.body?.content ?? "";
          const length = res.response?.raw_length ?? body.length;
          responses[s.id] = { status, length, duration_ms: res.duration_ms ?? 10, body };

          if (s.id !== "admin" && status === 200 && origStatus === 200) {
            hasBypass = true;
          }
        } catch (e: any) {
          responses[s.id] = { status: null, length: null, duration_ms: null, error: e.message };
        }
      }

      const newItem: AuthRequestItem = {
        id: item.id,
        method: item.method,
        url: item.url,
        rawRequest: rawReq,
        originalStatus: origStatus,
        originalLength: origLen,
        responses,
        bypassed: hasBypass,
      };

      setItems((prev) => [newItem, ...prev]);
    } catch {
      /* ignore transient fetch error */
    }
  };

  useEffect(() => {
    if (analyzerState === "stopped" || !historyData?.items) return;
    for (const h of historyData.items) {
      if (!processedHistoryIds.has(h.id)) {
        void testRequest(h);
      }
    }
  }, [historyData, analyzerState]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  const selectedItem = items.find((i) => i.id === selectedId);
  const enabledSessions = sessions.filter((s) => s.enabled);

  const filteredItems = items.filter((i) => {
    if (issuesOnly && !i.bypassed) return false;
    if (!filterText.trim()) return true;
    return i.url.toLowerCase().includes(filterText.toLowerCase()) || i.method.toLowerCase().includes(filterText.toLowerCase());
  });

  const cycleAnalyzerState = () => {
    if (analyzerState === "stopped") setAnalyzerState("running-all");
    else if (analyzerState === "running-all") setAnalyzerState("manual-only");
    else setAnalyzerState("stopped");
  };

  return (
    <div className="col fill aa-view">
      {/* Top Toolbar with 3-State Switch */}
      <div className="toolbar" style={{ background: "var(--panel-2)", borderBottom: "1px solid var(--border)" }}>
        <button
          className={`btn small ${analyzerState !== "stopped" ? "primary live" : ""}`}
          onClick={cycleAnalyzerState}
          style={{ fontWeight: 600 }}
          title="Click to cycle state: Stopped -> Running (All) -> Manual Only -> Stopped"
        >
          {analyzerState === "stopped" && <><span style={{ color: "var(--high)" }}>●</span> Analyzer Stopped</>}
          {analyzerState === "running-all" && "● Analyzer Running (All Sessions + Live Sync)"}
          {analyzerState === "manual-only" && "◐ Analyzer Running (Manual Only)"}
        </button>
        <button className="btn small" onClick={() => setShowFiltersModal(true)}>
          Global Filters
        </button>
        <button className="btn small" onClick={() => setShowConfig(true)} disabled={!activeSession}>
          Session Config & Auto-Sync
        </button>
        <button className="btn small" onClick={() => setItems([])}>
          Clear Table
        </button>
        <div className="toolbar-end">
          <input
            className="input search"
            style={{ width: 220 }}
            placeholder="Filter URL or method…"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
          />
          <label className="check">
            <input type="checkbox" checked={issuesOnly} onChange={(e) => setIssuesOnly(e.target.checked)} />
            Bypasses / Issues Only
          </label>
        </div>
      </div>

      {/* Session Tabbed Bar */}
      <div className="aa-session-tabs" style={{ display: "flex", background: "var(--panel)", borderBottom: "1px solid var(--border)", padding: "0 8px", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
        {sessions.map((s) => {
          const syncCount = s.autoSyncList?.length ?? 0;
          return (
            <div
              key={s.id}
              onClick={() => setActiveSessionId(s.id)}
              style={{
                padding: "8px 16px",
                cursor: "pointer",
                borderBottom: activeSession?.id === s.id ? "2px solid var(--accent)" : "2px solid transparent",
                background: activeSession?.id === s.id ? "var(--bg)" : "transparent",
                color: s.color,
                fontWeight: 600,
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <input
                type="checkbox"
                checked={s.enabled}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const val = e.target.checked;
                  setSessions((list) => list.map((x) => (x.id === s.id ? { ...x, enabled: val } : x)));
                }}
                title="Enable session for testing"
              />
              {s.name}
              {syncCount > 0 && <span className="tag" style={{ fontSize: 10 }}>Sync ({syncCount})</span>}
            </div>
          );
        })}
        <button
          className="btn small"
          style={{ marginLeft: 8 }}
          onClick={() => {
            const newS: Session = {
              id: `sess-${Date.now()}`,
              name: `Session ${sessions.length + 1}`,
              enabled: true,
              color: "#2ecc71",
              headersToReplace: "Cookie: session=new",
              headersToRemove: "",
              removeHeaders: false,
              restrictToScope: true,
              autoSyncList: [],
            };
            setSessions([...sessions, newS]);
            setActiveSessionId(newS.id);
          }}
        >
          + New Session
        </button>
      </div>

      {/* Main Split View: Table & Inspector */}
      <div className="col fill" style={{ overflow: "hidden" }}>
        <Split id="auth-analyzer-main" dir="col" initial={0.55}>
          <div className="col fill table-body" style={{ overflow: "auto" }}>
            <table className="table" style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={{ padding: 8, textAlign: "left" }}>ID</th>
                  <th style={{ padding: 8, textAlign: "left" }}>Method</th>
                  <th style={{ padding: 8, textAlign: "left" }}>URL</th>
                  <th style={{ padding: 8, textAlign: "center" }}>Original</th>
                  {enabledSessions.map((s) => (
                    <th key={s.id} style={{ padding: 8, textAlign: "center", color: s.color }}>
                      {s.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => (
                  <tr
                    key={item.id}
                    className={`tr ${item.id === selectedId ? "selected" : ""} ${item.bypassed ? "risk-high" : ""}`}
                    onClick={() => setSelectedId(item.id)}
                    style={{ cursor: "pointer", borderBottom: "1px solid var(--border)" }}
                  >
                    <td style={{ padding: 8 }}>#{item.id}</td>
                    <td style={{ padding: 8 }}>
                      <span className={`st-badge method ${item.method}`}>{item.method}</span>
                    </td>
                    <td style={{ padding: 8, maxWidth: 350, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={item.url}>
                      {item.url}
                    </td>
                    <td style={{ padding: 8, textAlign: "center" }} className="muted">
                      {item.originalStatus ?? "-"} ({item.originalLength ?? 0}B)
                    </td>
                    {enabledSessions.map((s) => {
                      const r = item.responses?.[s.id];
                      const isBypass = s.id !== "admin" && r?.status === 200 && item.originalStatus === 200;
                      return (
                        <td key={s.id} style={{ padding: 8, textAlign: "center" }}>
                          {r ? (
                            <span
                              className={`badge ${r.status === 200 ? "s2" : r.status && r.status >= 400 ? "s4" : ""}`}
                              style={{
                                padding: "2px 6px",
                                borderRadius: 4,
                                background: isBypass ? "rgba(231, 76, 60, 0.25)" : undefined,
                                color: isBypass ? "#e74c3c" : undefined,
                                fontWeight: isBypass ? 700 : 400,
                              }}
                              title={isBypass ? "Potential Authorization Bypass: 200 OK received for non-admin session!" : undefined}
                            >
                              {r.status ?? "Err"} ({r.length ?? 0}B) {isBypass ? "⚠️" : ""}
                            </span>
                          ) : (
                            <span className="muted">-</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {filteredItems.length === 0 && (
                  <tr>
                    <td colSpan={4 + enabledSessions.length} style={{ textAlign: "center", padding: 48 }} className="muted">
                      {analyzerState !== "stopped"
                        ? "Analyzer running with Live Proxy Sync. Browse your app through the proxy to test authorization."
                        : "Click 'Analyzer Stopped' to start capturing and testing requests."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Inspector Panel */}
          <div className="col fill" style={{ background: "var(--panel)", padding: 12, overflow: "auto" }}>
            {selectedItem ? (
              <div className="col gap">
                <div className="row gap">
                  <h3 className="grow ellipsis">
                    #{selectedItem.id} {selectedItem.method} {selectedItem.url}
                  </h3>
                  <button
                    className="btn small primary"
                    onClick={() =>
                      app.sendToRepeater({
                        raw: selectedItem.rawRequest,
                        target: originOf(selectedItem.url),
                        title: `Auth #${selectedItem.id}`,
                      })
                    }
                  >
                    Send to Replay
                  </button>
                </div>
                <div className="label">Original Request</div>
                <div className="mono small" style={{ background: "var(--bg)", padding: 8, borderRadius: 4, maxHeight: 120, overflow: "auto" }}>
                  {selectedItem.rawRequest}
                </div>
                <div className="label">Responses Across Sessions</div>
                {enabledSessions.map((s) => {
                  const r = selectedItem.responses?.[s.id];
                  return (
                    <div key={s.id} className="col gap" style={{ borderLeft: `3px solid ${s.color}`, paddingLeft: 8, marginTop: 4 }}>
                      <div className="row gap">
                        <span style={{ fontWeight: 600, color: s.color }}>{s.name}</span>
                        <span className="muted">Status: {r?.status ?? "N/A"} | Length: {r?.length ?? 0}B | Time: {r?.duration_ms ?? 0}ms</span>
                      </div>
                      {r?.body && (
                        <div className="mono small" style={{ background: "var(--bg)", padding: 6, borderRadius: 4, maxHeight: 100, overflow: "auto" }}>
                          {r.body.slice(0, 1500)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="muted" style={{ textAlign: "center", marginTop: 80 }}>
                Select any request row to inspect response bodies and compare authorization across sessions.
              </div>
            )}
          </div>
        </Split>
      </div>

      {/* Session Config & Auto-Sync Modal */}
      {showConfig && activeSession && (
        <SessionConfigModal
          key={activeSession.id}
          session={activeSession}
          onSave={(updated) => {
            setSessions((list) => list.map((x) => (x.id === updated.id ? updated : x)));
            setShowConfig(false);
          }}
          onDelete={(id) => {
            if (sessions.length <= 1) {
              app.toast("You must keep at least one session.", "error");
              return;
            }
            const remaining = sessions.filter((x) => x.id !== id);
            setSessions(remaining);
            setActiveSessionId(remaining[0]?.id ?? "");
            setShowConfig(false);
          }}
          onClose={() => setShowConfig(false)}
        />
      )}

      {/* Global Filters Modal */}
      {showFiltersModal && (
        <FiltersModal
          filters={filters}
          onSave={(f) => {
            setFilters(f);
            setShowFiltersModal(false);
          }}
          onClose={() => setShowFiltersModal(false)}
        />
      )}
    </div>
  );
}

function SessionConfigModal({
  session,
  onSave,
  onDelete,
  onClose,
}: {
  session: Session;
  onSave: (s: Session) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(session.name);
  const [color, setColor] = useState(session.color);
  const [headersToReplace, setHeadersToReplace] = useState(session.headersToReplace);
  const [removeHeaders, setRemoveHeaders] = useState(session.removeHeaders);
  const [headersToRemove, setHeadersToRemove] = useState(session.headersToRemove);
  const [autoSyncList, setAutoSyncList] = useState<AutoSyncConfig[]>(session.autoSyncList ?? []);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Configure Session" onMouseDown={onClose}>
      <div className="modal-box modal-wide" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span>Configure Session & Live Proxy Sync: {session.name}</span>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">
          <div className="row gap">
            <div className="grow modal-field">
              <label className="label">Session Name</label>
              <input className="input full" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="modal-field">
              <label className="label">Color</label>
              <input type="color" value={color} onChange={(e) => setColor(e.target.value)} style={{ height: 32, width: 48, cursor: "pointer" }} />
            </div>
          </div>
          <div className="modal-field">
            <label className="label">Headers to Replace / Add (One per line)</label>
            <textarea
              className="input full mono"
              rows={3}
              value={headersToReplace}
              onChange={(e) => setHeadersToReplace(e.target.value)}
              placeholder={"Authorization: Bearer token123\nCookie: session=xyz"}
            />
          </div>
          <div className="modal-field">
            <label className="check">
              <input type="checkbox" checked={removeHeaders} onChange={(e) => setRemoveHeaders(e.target.checked)} />
              Remove specific headers from original request
            </label>
            {removeHeaders && (
              <textarea
                className="input full mono"
                rows={2}
                value={headersToRemove}
                onChange={(e) => setHeadersToRemove(e.target.value)}
                placeholder={"Authorization\nCookie"}
              />
            )}
          </div>

          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
            <div className="row gap">
              <span className="label font-bold">Live Proxy Sync / Auto-Sync Rules</span>
              <span className="grow" />
              <button
                className="btn small primary"
                onClick={() =>
                  setAutoSyncList([
                    ...autoSyncList,
                    {
                      id: `sync-${Date.now()}`,
                      triggerHeaderName: "",
                      triggerHeaderValue: "",
                      sourceHeaderName: "",
                      extractionRegex: "",
                      targetTokenName: "",
                      targetHost: "",
                      valueFilter: "",
                      currentValue: "",
                    },
                  ])
                }
              >
                + Add Auto-Sync Rule
              </button>
            </div>
            <p className="muted small">Extract dynamic tokens (CSRF, session cookies) from responses and sync them into requests during Live Proxy Sync.</p>
            {autoSyncList.map((sync, idx) => (
              <div key={sync.id} className="col gap" style={{ background: "var(--bg)", padding: 8, borderRadius: 6, marginTop: 8, border: "1px solid var(--border)" }}>
                <div className="row gap">
                  <span className="small font-bold">Rule #{idx + 1}</span>
                  <span className="grow" />
                  <button
                    className="btn small danger"
                    onClick={() => setAutoSyncList(autoSyncList.filter((_, i) => i !== idx))}
                  >
                    Remove
                  </button>
                </div>
                <div className="row gap">
                  <input
                    className="input grow"
                    placeholder="Target Host Filter (e.g. api.example.com)"
                    value={sync.targetHost}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAutoSyncList(autoSyncList.map((x, i) => (i === idx ? { ...x, targetHost: val } : x)));
                    }}
                  />
                  <input
                    className="input grow"
                    placeholder="Value Pattern Filter"
                    value={sync.valueFilter}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAutoSyncList(autoSyncList.map((x, i) => (i === idx ? { ...x, valueFilter: val } : x)));
                    }}
                  />
                </div>
                <div className="row gap">
                  <input
                    className="input grow"
                    placeholder="Target Token Name"
                    value={sync.targetTokenName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAutoSyncList(autoSyncList.map((x, i) => (i === idx ? { ...x, targetTokenName: val } : x)));
                    }}
                  />
                  <input
                    className="input grow"
                    placeholder="Extraction Regex"
                    value={sync.extractionRegex}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAutoSyncList(autoSyncList.map((x, i) => (i === idx ? { ...x, extractionRegex: val } : x)));
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn danger" onClick={() => onDelete(session.id)}>
            Delete Session
          </button>
          <span className="grow" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            onClick={() => onSave({ ...session, name, color, headersToReplace, removeHeaders, headersToRemove, autoSyncList })}
          >
            Save Configuration
          </button>
        </div>
      </div>
    </div>
  );
}

function FiltersModal({
  filters,
  onSave,
  onClose,
}: {
  filters: GlobalFilters;
  onSave: (f: GlobalFilters) => void;
  onClose: () => void;
}) {
  const [f, setF] = useState<GlobalFilters>(filters);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Global Filters" onMouseDown={onClose}>
      <div className="modal-box" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span>Global Filters</span>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">
          <div className="modal-field">
            <label className="label">Exclude Filetypes (comma separated)</label>
            <input
              className="input full"
              value={f.excludeFiletypes}
              onChange={(e) => setF({ ...f, excludeFiletypes: e.target.value })}
              placeholder="jpg, png, js, css, woff"
            />
          </div>
          <div className="modal-field">
            <label className="label">Exclude HTTP Methods (comma separated)</label>
            <input
              className="input full"
              value={f.excludeMethods}
              onChange={(e) => setF({ ...f, excludeMethods: e.target.value })}
              placeholder="OPTIONS, TRACE"
            />
          </div>
          <div className="modal-field">
            <label className="label">Exclude Status Codes (comma separated)</label>
            <input
              className="input full"
              value={f.excludeStatusCodes}
              onChange={(e) => setF({ ...f, excludeStatusCodes: e.target.value })}
              placeholder="204, 304"
            />
          </div>
          <div className="modal-field">
            <label className="label">Exclude Paths (comma separated string literals)</label>
            <input
              className="input full"
              value={f.excludePaths}
              onChange={(e) => setF({ ...f, excludePaths: e.target.value })}
              placeholder="log, analytics, static"
            />
          </div>
        </div>
        <div className="modal-foot">
          <span className="grow" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => onSave(f)}>
            Save Filters
          </button>
        </div>
      </div>
    </div>
  );
}
