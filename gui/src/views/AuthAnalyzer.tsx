// Auth Analyzer: Full multi-session authorization analyzer modeled on the user's Burp extension
// (jules-17079425136524005820-c873f443), built natively for brainproxy with a collapsible top config
// panel and a top-table / bottom-viewer vertical split.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bodyText, hostOf, MAX_BODY, pathOf, rawResponse, run, type Body, type HistoryEntry, type HistoryItem } from "../api";
import { originOf, useApp } from "../store";
import { HttpView } from "../ui/HttpView";
import { Menu, useMenu, type MenuItem } from "../ui/Menu";
import { Split } from "../ui/Split";
import { usePoll } from "../ui/usePoll";
import { diff } from "./Comparer";
import {
  classifyBypassStatus,
  createEmptySession,
  createEmptyToken,
  DEFAULT_COLUMN_VISIBILITY,
  DEFAULT_FILTERS,
  DEFAULT_SESSIONS,
  DEFAULT_SETTINGS,
  DEFAULT_TABLE_FILTER,
  EMPTY_FILTER_COUNTS,
  evaluateGlobalFilters,
  extractLiveProxySyncFromRequest,
  extractTokenValueFromResponse,
  filterRequestRows,
  formatFromToDisplay,
  hasSameHeaderAsSession,
  INSERTION_POINT,
  modifyRequestForSession,
  normalizeFilters,
  normalizeSession,
  parseFromToDisplay,
  PWNFOX_COLORS,
  SESSION_PALETTE,
  sessionScopeMatches,
  type AnalyzerSettings,
  type AnalyzerState,
  type AuthRequestRow,
  type AuthSession,
  type BypassStatus,
  type ColumnVisibility,
  type FilterCounts,
  type GlobalFilters,
  type SessionResponseResult,
  type TableFilterState,
  type TokenMode,
} from "./authAnalyzer.ts";
import {
  AutoSyncModal,
  ColumnSettingsModal,
  DataExportModal,
  MatchAndReplaceModal,
  NewSessionModal,
  SessionHelpModal,
  SettingsModal,
  TableFilterModal,
  TextPromptModal,
  TokenSettingsModal,
} from "./AuthAnalyzerDialogs";

const STORE_SESSIONS = "auth-analyzer-sessions";
const STORE_FILTERS = "auth-analyzer-filters";
const STORE_SETTINGS = "auth-analyzer-settings";
const STORE_COLUMNS = "auth-analyzer-columns";
const STORE_CONFIG_OPEN = "auth-analyzer-config-open";
const STORE_TABLE_OPEN = "auth-analyzer-table-open";

function loadJson<T>(key: string, fallback: T, normalize?: (raw: unknown) => T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return normalize ? normalize(parsed) : (parsed as T);
  } catch {
    return fallback;
  }
}

function bypassBadgeClass(status: BypassStatus): string {
  if (status === "SAME") return "aa-status aa-same";
  if (status === "SIMILAR") return "aa-status aa-similar";
  if (status === "DIFFERENT") return "aa-status aa-diff";
  return "aa-status aa-na";
}

function statusClass(s: number | null): string {
  if (s == null) return "s0";
  return s >= 500 ? "s5" : s >= 400 ? "s4" : s >= 300 ? "s3" : "s2";
}

function getPaneText(
  row: AuthRequestRow,
  tabId: string,
  subTab: "request" | "response",
): string {
  if (tabId === "original") {
    return subTab === "request" ? row.rawRequest : row.rawResponse;
  }
  const r = row.responses[tabId];
  if (!r) return "";
  return subTab === "request" ? r.rawRequest : r.rawResponse;
}

export function AuthAnalyzerView({ active }: { active: boolean }) {
  const app = useApp();

  const [sessions, setSessions] = useState<AuthSession[]>(() =>
    loadJson(STORE_SESSIONS, DEFAULT_SESSIONS, (raw) =>
      Array.isArray(raw) && raw.length > 0 ? raw.map(normalizeSession) : DEFAULT_SESSIONS,
    ),
  );
  const [filters, setFilters] = useState<GlobalFilters>(() => loadJson(STORE_FILTERS, DEFAULT_FILTERS, normalizeFilters));
  const [settings, setSettings] = useState<AnalyzerSettings>(() =>
    loadJson(STORE_SETTINGS, DEFAULT_SETTINGS, (raw) =>
      raw && typeof raw === "object" ? { ...DEFAULT_SETTINGS, ...(raw as Partial<AnalyzerSettings>) } : DEFAULT_SETTINGS,
    ),
  );
  const [columns, setColumns] = useState<ColumnVisibility>(() =>
    loadJson(STORE_COLUMNS, DEFAULT_COLUMN_VISIBILITY, (raw) =>
      raw && typeof raw === "object" ? { ...DEFAULT_COLUMN_VISIBILITY, ...(raw as Partial<ColumnVisibility>) } : DEFAULT_COLUMN_VISIBILITY,
    ),
  );
  const [configOpen, setConfigOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORE_CONFIG_OPEN) !== "false";
    } catch {
      return true;
    }
  });
  const [tableOpen, setTableOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORE_TABLE_OPEN) !== "false";
    } catch {
      return true;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORE_TABLE_OPEN, String(tableOpen));
    } catch {
      /* ignore */
    }
  }, [tableOpen]);

  useEffect(() => {
    try {
      localStorage.setItem(STORE_SESSIONS, JSON.stringify(sessions));
    } catch {
      /* ignore */
    }
  }, [sessions]);

  useEffect(() => {
    try {
      localStorage.setItem(STORE_FILTERS, JSON.stringify(filters));
    } catch {
      /* ignore */
    }
  }, [filters]);

  useEffect(() => {
    try {
      localStorage.setItem(STORE_SETTINGS, JSON.stringify(settings));
    } catch {
      /* ignore */
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(STORE_COLUMNS, JSON.stringify(columns));
    } catch {
      /* ignore */
    }
  }, [columns]);

  useEffect(() => {
    try {
      localStorage.setItem(STORE_CONFIG_OPEN, String(configOpen));
    } catch {
      /* ignore */
    }
  }, [configOpen]);

  const [analyzerState, setAnalyzerState] = useState<AnalyzerState>("stopped");
  const [dropOriginal, setDropOriginal] = useState(false);
  const [activeSessionId, setActiveSessionId] = useState<string>(() => sessions[0]?.id ?? "admin");
  const [rows, setRows] = useState<AuthRequestRow[]>([]);
  const [selectedRowId, setSelectedRowId] = useState<number | null>(null);
  const [filterCounts, setFilterCounts] = useState<FilterCounts>(EMPTY_FILTER_COUNTS);
  const [pendingCount, setPendingCount] = useState(0);
  const [tableFilter, setTableFilter] = useState<TableFilterState>(DEFAULT_TABLE_FILTER);
  const [searchDraft, setSearchDraft] = useState("");
  const [scopeHosts, setScopeHosts] = useState<string[]>([]);

  // Message Viewer state (Bottom Pane)
  const [compareView, setCompareView] = useState(false);
  const [syncTabs, setSyncTabs] = useState(true);
  const [showDiff, setShowDiff] = useState(false);
  const [expandDiff, setExpandDiff] = useState(false);
  const [pane1Session, setPane1Session] = useState<string>("original");
  const [pane1Sub, setPane1Sub] = useState<"request" | "response">("request");
  const [pane2Session, setPane2Session] = useState<string>(() => sessions[0]?.id ?? "original");
  const [pane2Sub, setPane2Sub] = useState<"request" | "response">("response");

  // Modals & Popups
  const [showSettings, setShowSettings] = useState(false);
  const [showAutoSync, setShowAutoSync] = useState(false);
  const [showMatchReplace, setShowMatchReplace] = useState(false);
  const [editingTokenId, setEditingTokenId] = useState<string | null>(null);
  const [showTableFilters, setShowTableFilters] = useState(false);
  const [showColumnsModal, setShowColumnsModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [promptModal, setPromptModal] = useState<{
    title: string;
    label: string;
    initialValue: string;
    placeholder?: string;
    onSubmit: (val: string) => void;
  } | null>(null);
  const [tokenPromptQueue, setTokenPromptQueue] = useState<{
    title: string;
    label: string;
    initialValue: string;
    resolve: (v: string | null) => void;
  } | null>(null);
  const [newSessionModal, setNewSessionModal] = useState<{ initialName: string; initialColor: string } | null>(null);

  const headerReplaceRef = useRef<HTMLTextAreaElement>(null);
  const { menu, open: openMenu, close: closeMenu } = useMenu();

  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const dropOriginalRef = useRef(dropOriginal);
  dropOriginalRef.current = dropOriginal;
  const analyzerStateRef = useRef(analyzerState);
  analyzerStateRef.current = analyzerState;
  const nextRowIdRef = useRef(1);
  const processedHistoryIds = useRef(new Set<number>()).current;

  const askForTokenInput = useCallback((sessionName: string, tokenName: string): Promise<string | null> => {
    return new Promise((resolve) => {
      setTokenPromptQueue({
        title: "Parameter Prompt for Input",
        label: `Session "${sessionName}" — Enter value for parameter "${tokenName}"`,
        initialValue: "",
        resolve,
      });
    });
  }, []);

  // Load engagement scope whenever view becomes active or analyzer starts
  useEffect(() => {
    if (!active) return;
    run<{ engagement?: { include?: string[] } }>(["engagement", "show"])
      .then((d) => setScopeHosts(d.engagement?.include ?? []))
      .catch(() => setScopeHosts([]));
  }, [active, analyzerState]);

  // Poll proxy history when active and analyzer is listening (running-all, running-manual, or syncFromAllTools)
  const shouldPollHistory =
    active && (analyzerState === "running-all" || analyzerState === "running-manual");
  const [historyData] = usePoll<{ items: HistoryItem[] }>(
    () => run(["history", "list", "--limit", "50"]),
    2000,
    shouldPollHistory,
  );

  const analyzeEntry = useCallback(
    async (candidate: HistoryItem, manualBypassFilter = false) => {
      const curState = analyzerStateRef.current;
      const curFilters = filtersRef.current;
      const curSettings = settingsRef.current;

      // Always check Live Proxy Sync if proxy or liveProxySyncFromAllTools is enabled
      let rawEntry: HistoryEntry | null = null;
      const ensureDetail = async (): Promise<HistoryEntry> => {
        if (rawEntry) return rawEntry;
        rawEntry = await run<HistoryEntry>(["history", "show", String(candidate.id), MAX_BODY]);
        return rawEntry;
      };

      const isManualMode = curState === "running-manual";
      if (!manualBypassFilter && isManualMode && candidate.source.toLowerCase() === "proxy") {
        // In Manual-Only mode, still run Live Proxy Sync if rules match, but don't auto-analyze proxy traffic
        const hasSyncRules = sessionsRef.current.some((s) => s.autoSyncList.length > 0);
        if (hasSyncRules) {
          try {
            const det = await ensureDetail();
            const rawReq = bodyText(det.request);
            const syncRes = extractLiveProxySyncFromRequest(rawReq, candidate.url, sessionsRef.current);
            if (syncRes.updates.length > 0) {
              setSessions(syncRes.sessions);
            }
          } catch {
            /* ignore */
          }
        }
        return;
      }

      if (!manualBypassFilter || curSettings.applyFilterOnManualRepeat) {
        const failedFilter = evaluateGlobalFilters(candidate, curFilters, scopeHosts);
        if (failedFilter) {
          setFilterCounts((c) => ({ ...c, [failedFilter]: c[failedFilter] + 1 }));
          // Still evaluate Live Proxy Sync on filtered proxy traffic if it matches trigger rules
          const hasSyncRules = sessionsRef.current.some((s) => s.autoSyncList.length > 0);
          if (
            hasSyncRules &&
            (candidate.source.toLowerCase() === "proxy" || curSettings.liveProxySyncFromAllTools)
          ) {
            try {
              const det = await ensureDetail();
              const syncRes = extractLiveProxySyncFromRequest(bodyText(det.request), candidate.url, sessionsRef.current);
              if (syncRes.updates.length > 0) setSessions(syncRes.sessions);
            } catch {
              /* ignore */
            }
          }
          return;
        }
      }

      setPendingCount((n) => n + 1);
      try {
        const detail = await ensureDetail();
        const rawReq = bodyText(detail.request);
        const dropOrig = dropOriginalRef.current;
        const origStatus = dropOrig ? null : (detail.response?.status ?? candidate.status);
        const origBody = dropOrig ? "" : bodyText(detail.response?.body);
        const origRawResp = dropOrig ? "" : rawResponse(detail);
        const origLen = dropOrig ? null : (detail.response ? origBody.length : candidate.resp_body_length);

        // Trigger Live Proxy Sync on incoming request
        let workingSessions = sessionsRef.current;
        if (candidate.source.toLowerCase() === "proxy" || curSettings.liveProxySyncFromAllTools) {
          const syncRes = extractLiveProxySyncFromRequest(rawReq, candidate.url, workingSessions);
          if (syncRes.updates.length > 0) {
            workingSessions = syncRes.sessions;
            setSessions(workingSessions);
          }
        }

        const results: Record<string, SessionResponseResult> = {};
        const tokenUpdates: Record<string, { value: string; time: string; historyId: number }> = {};
        const filteredIncrements: Record<string, number> = {};

        for (const sess of workingSessions) {
          if (!sess.running) {
            results[sess.id] = {
              status: null,
              length: null,
              duration_ms: null,
              rawRequest: "",
              rawResponse: "",
              body: "",
              bypassStatus: "NA",
              infoText: "Filtered due to paused session.",
            };
            filteredIncrements[sess.id] = (filteredIncrements[sess.id] ?? 0) + 1;
            continue;
          }
          if (sess.filterRequestsWithSameHeader && hasSameHeaderAsSession(rawReq, sess)) {
            results[sess.id] = {
              status: null,
              length: null,
              duration_ms: null,
              rawRequest: "",
              rawResponse: "",
              body: "",
              bypassStatus: "NA",
              infoText: "Filtered due to same header.",
            };
            filteredIncrements[sess.id] = (filteredIncrements[sess.id] ?? 0) + 1;
            continue;
          }
          if (sess.restrictToScope && !sessionScopeMatches(candidate.url, sess)) {
            results[sess.id] = {
              status: null,
              length: null,
              duration_ms: null,
              rawRequest: "",
              rawResponse: "",
              body: "",
              bypassStatus: "NA",
              infoText: "Filtered due to scope restriction.",
            };
            filteredIncrements[sess.id] = (filteredIncrements[sess.id] ?? 0) + 1;
            continue;
          }

          // Prompt for any promptForInput tokens before building modified request
          const promptOverrides: Record<string, string> = {};
          for (const tok of sess.tokens) {
            if (tok.mode === "promptForInput" && !tok.remove) {
              const entered = await askForTokenInput(sess.name, tok.name);
              if (entered !== null) {
                promptOverrides[tok.id] = entered;
                tokenUpdates[`${sess.id}:${tok.id}`] = {
                  value: entered,
                  time: new Date().toLocaleTimeString(),
                  historyId: candidate.id,
                };
              }
            }
          }

          const modifiedReq = modifyRequestForSession(rawReq, candidate.url, sess, promptOverrides);
          if (curSettings.delayBetweenRequestsMs > 0) {
            await new Promise((r) => setTimeout(r, curSettings.delayBetweenRequestsMs));
          }

          try {
            const sendRes = await run<{
              response?: { status: number; reason?: string; headers?: string[]; body?: Body; raw_length?: number; http_version?: string };
              duration_ms?: number;
            }>(["send", `--target=${originOf(candidate.url)}`, "--no-store"], { stdin: modifiedReq });

            const resp = sendRes.response;
            const sessBody = resp?.body ? bodyText(resp.body) : "";
            const sessHeaders = resp?.headers ?? [];
            const sessRawResp = resp
              ? `${resp.http_version ?? "HTTP/1.1"} ${resp.status} ${resp.reason ?? ""}\r\n${sessHeaders.join("\r\n")}\r\n\r\n${sessBody}`
              : "";
            const sessStatus = resp?.status ?? null;
            const sessLen = resp ? (resp.raw_length ?? sessBody.length) : null;

            // Extract tokens (Auto Extract / From To String) from session response
            for (const tok of sess.tokens) {
              if ((tok.mode === "autoExtract" || tok.mode === "fromToString") && !tok.remove) {
                const extracted = extractTokenValueFromResponse(sessHeaders, sessBody, tok);
                if (extracted !== null) {
                  tokenUpdates[`${sess.id}:${tok.id}`] = {
                    value: extracted,
                    time: new Date().toLocaleTimeString(),
                    historyId: candidate.id,
                  };
                }
              }
            }

            const bypassStatus = dropOrig
              ? "NA"
              : classifyBypassStatus(origStatus, origBody, sessStatus, sessBody, curSettings);

            results[sess.id] = {
              status: sessStatus,
              length: sessLen,
              duration_ms: sendRes.duration_ms ?? null,
              rawRequest: modifiedReq,
              rawResponse: sessRawResp,
              body: sessBody,
              bypassStatus,
            };
          } catch (err: any) {
            results[sess.id] = {
              status: null,
              length: null,
              duration_ms: null,
              rawRequest: modifiedReq,
              rawResponse: "",
              body: "",
              bypassStatus: "NA",
              error: err?.message ?? "Request failed",
            };
          }
        }

        if (Object.keys(tokenUpdates).length > 0 || Object.keys(filteredIncrements).length > 0) {
          setSessions((prev) =>
            prev.map((s) => ({
              ...s,
              filteredCount: s.filteredCount + (filteredIncrements[s.id] ?? 0),
              tokens: s.tokens.map((t) => {
                const upd = tokenUpdates[`${s.id}:${t.id}`];
                return upd
                  ? { ...t, currentValue: upd.value, lastExtractedAt: upd.time, sourceHistoryId: upd.historyId }
                  : t;
              }),
            })),
          );
        }

        const rowId = nextRowIdRef.current++;
        const host = hostOf(candidate.url);
        const path = pathOf(candidate.url);
        const newRow: AuthRequestRow = {
          id: rowId,
          historyId: candidate.id,
          method: candidate.method,
          host,
          path,
          url: candidate.url,
          endpoint: `${candidate.method} ${host}${path.split("?")[0]}`,
          rawRequest: rawReq,
          rawResponse: origRawResp,
          originalBody: origBody,
          originalStatus: origStatus,
          originalLength: origLen,
          marked: false,
          comment: "",
          infoText: dropOrig ? "Request Dropped. No Response to show." : undefined,
          responses: results,
        };
        setRows((prev) => [newRow, ...prev]);
        setSelectedRowId((cur) => cur ?? rowId);
      } catch {
        /* ignore transient history fetch errors */
      } finally {
        setPendingCount((n) => Math.max(0, n - 1));
      }
    },
    [askForTokenInput, scopeHosts],
  );

  // Process newly arrived history entries while running
  useEffect(() => {
    if ((analyzerState !== "running-all" && analyzerState !== "running-manual") || !historyData?.items) return;
    // Iterate chronologically (oldest unseen first) so dynamic tokens extract in order
    const ordered = [...historyData.items].sort((a, b) => a.id - b.id);
    for (const h of ordered) {
      if (!processedHistoryIds.has(h.id)) {
        processedHistoryIds.add(h.id);
        void analyzeEntry(h);
      }
    }
  }, [historyData, analyzerState, analyzeEntry, processedHistoryIds]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  const updateActiveSession = (updater: (s: AuthSession) => AuthSession) => {
    if (!activeSession) return;
    setSessions((prev) => prev.map((s) => (s.id === activeSession.id ? updater(s) : s)));
  };

  // Validate sessions before starting
  const handleStartStop = () => {
    if (sessions.length === 0) {
      app.toast("Create at least one session first.", "error");
      return;
    }
    if (analyzerState !== "stopped") {
      setAnalyzerState("stopped");
      setDropOriginal(false);
      return;
    }
    for (const s of sessions) {
      for (const tok of s.tokens) {
        if (!tok.name.trim()) {
          setActiveSessionId(s.id);
          app.toast(`Session "${s.name}" has a parameter with an empty name.`, "error");
          return;
        }
        if (tok.mode === "fromToString" && !tok.remove && !parseFromToDisplay(formatFromToDisplay(tok.grepFromString, tok.grepToString))) {
          setActiveSessionId(s.id);
          app.toast(`Invalid From/To pattern for parameter "${tok.name}" in "${s.name}".`, "error");
          return;
        }
      }
      if (s.restrictToScope && s.scopeUrl.trim()) {
        try {
          new URL(s.scopeUrl.trim());
        } catch {
          setActiveSessionId(s.id);
          app.toast(`Invalid Scope URL in session "${s.name}".`, "error");
          return;
        }
      }
    }
    setFilterCounts(EMPTY_FILTER_COUNTS);
    setSessions((prev) => prev.map((s) => ({ ...s, filteredCount: 0 })));
    setAnalyzerState("running-all");
  };

  // 3-state adjacent switch matching Burp ConfigurationPanel: ALL_TRAFFIC (=) -> PAUSED (⏸) -> PLAY_MANUAL_ONLY (▶) -> ALL_TRAFFIC (=)
  const handleCycleTrafficState = () => {
    if (analyzerState === "stopped") return;
    if (analyzerState === "running-all") setAnalyzerState("paused");
    else if (analyzerState === "paused") setAnalyzerState("running-manual");
    else setAnalyzerState("running-all");
  };

  const sessionIds = useMemo(() => sessions.map((s) => s.id), [sessions]);
  const filteredRows = useMemo(() => filterRequestRows(rows, tableFilter, sessionIds), [rows, tableFilter, sessionIds]);
  const selectedRow = useMemo(() => rows.find((r) => r.id === selectedRowId) ?? null, [rows, selectedRowId]);

  const activeFilterNotice = useMemo(() => {
    const parts: string[] = [];
    if (tableFilter.onlyMarked) parts.push("Marked");
    if (!tableFilter.showDuplicates) parts.push("No Duplicates");
    if (!tableFilter.showSame || !tableFilter.showSimilar || !tableFilter.showDifferent || !tableFilter.showNA) {
      parts.push("Status");
    }
    if (tableFilter.searchPattern.trim()) parts.push(`Search: "${tableFilter.searchPattern.trim()}"`);
    return parts.length > 0 ? `Table Filters active (${parts.join(", ")})` : "";
  }, [tableFilter]);

  const sessionMenu = (e: React.MouseEvent) => {
    const items: (MenuItem | "-")[] = [
      {
        label: "New Session…",
        action: () =>
          setNewSessionModal({
            initialName: `session_${sessions.length + 1}`,
            initialColor: SESSION_PALETTE[sessions.length % SESSION_PALETTE.length],
          }),
      },
      {
        label: "Clone Current Session…",
        disabled: !activeSession,
        action: () => {
          if (!activeSession) return;
          setPromptModal({
            title: "Clone Session",
            label: "New Session Name",
            initialValue: `${activeSession.name}_copy`,
            onSubmit: (val) => {
              const name = val.trim();
              if (!name) return;
              const cloned: AuthSession = {
                ...structuredClone(activeSession),
                id: `sess-${Date.now()}`,
                name,
                filteredCount: 0,
              };
              setSessions((prev) => [...prev, cloned]);
              setActiveSessionId(cloned.id);
            },
          });
        },
      },
      {
        label: "Rename Session…",
        disabled: !activeSession || analyzerState !== "stopped",
        action: () => {
          if (!activeSession) return;
          setPromptModal({
            title: "Rename Session",
            label: "Session Name",
            initialValue: activeSession.name,
            onSubmit: (val) => {
              const name = val.trim();
              if (name) updateActiveSession((s) => ({ ...s, name }));
            },
          });
        },
      },
      "-",
      {
        label: "Delete Current Session",
        disabled: !activeSession || sessions.length <= 1 || analyzerState !== "stopped",
        action: () => {
          if (!activeSession || sessions.length <= 1) return;
          const remaining = sessions.filter((x) => x.id !== activeSession.id);
          setSessions(remaining);
          setActiveSessionId(remaining[0].id);
        },
      },
    ];
    openMenu(e, items);
  };

  const openRowMenu = (e: React.MouseEvent, row: AuthRequestRow) => {
    setSelectedRowId(row.id);
    const items: (MenuItem | "-")[] = [
      {
        label: row.marked ? "Unmark Row" : "Mark Row",
        action: () => setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, marked: !r.marked } : r))),
      },
      {
        label: "Add / Edit Comment…",
        action: () =>
          setPromptModal({
            title: `Comment on #${row.id}`,
            label: "Comment",
            initialValue: row.comment,
            onSubmit: (val) =>
              setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, comment: val } : r))),
          }),
      },
      "-",
      {
        label: "Repeat Request",
        action: () => {
          void analyzeEntry(
            {
              id: row.historyId,
              time: "",
              source: "manual",
              method: row.method,
              url: row.url,
              status: row.originalStatus,
              resp_content_type: null,
              resp_body_length: row.originalLength,
              title: null,
              duration_ms: null,
              error: null,
              note: null,
              tags: [],
            },
            true,
          );
        },
      },
      {
        label: "Send Original to Replay",
        action: () =>
          app.sendToRepeater({
            raw: row.rawRequest,
            target: originOf(row.url),
            title: `Auth #${row.id}`,
          }),
      },
      {
        label: "Send Original Response to Diff",
        disabled: !row.rawResponse,
        action: () => app.sendToComparer(row.rawResponse),
      },
      "-",
      {
        label: "Delete Row",
        action: () => {
          setRows((prev) => prev.filter((r) => r.id !== row.id));
          if (selectedRowId === row.id) setSelectedRowId(null);
        },
      },
    ];
    openMenu(e, items);
  };

  const insertTokenMarkerAtCursor = (tokenName: string) => {
    const el = headerReplaceRef.current;
    if (!activeSession || !tokenName.trim()) return;
    const marker = `${INSERTION_POINT}${tokenName}${INSERTION_POINT}`;
    if (!el) {
      updateActiveSession((s) => ({ ...s, headersToReplace: s.headersToReplace + marker }));
      return;
    }
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const next = el.value.slice(0, start) + marker + el.value.slice(end);
    updateActiveSession((s) => ({ ...s, headersToReplace: next }));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + marker.length, start + marker.length);
    });
  };

  const openHeadersReplaceContextMenu = (e: React.MouseEvent) => {
    if (!activeSession || activeSession.tokens.length === 0) return;
    e.preventDefault();
    openMenu(
      e,
      activeSession.tokens.map((t) => ({
        label: `Set Insertion Point for "${t.name || "(unnamed)"}"`,
        action: () => insertTokenMarkerAtCursor(t.name),
      })),
    );
  };

  const editFilterListModal = (
    title: string,
    label: string,
    currentVal: string,
    placeholder: string,
    onApply: (next: string) => void,
  ) => {
    setPromptModal({ title, label, initialValue: currentVal, placeholder, onSubmit: onApply });
  };

  const editingToken = activeSession?.tokens.find((t) => t.id === editingTokenId) ?? null;

  // Diff lines between Pane 1 and Pane 2 active messages
  const diffLines = useMemo(() => {
    if (!selectedRow || !compareView || !showDiff) return [];
    const aText = getPaneText(selectedRow, pane1Session, pane1Sub).split(/\r?\n/);
    const bText = getPaneText(selectedRow, pane2Session, pane2Sub).split(/\r?\n/);
    return diff(aText, bText);
  }, [selectedRow, compareView, showDiff, pane1Session, pane1Sub, pane2Session, pane2Sub]);

  const pane1Label = pane1Session === "original" ? "Original" : (sessions.find((s) => s.id === pane1Session)?.name ?? pane1Session);
  const pane2Label = pane2Session === "original" ? "Original" : (sessions.find((s) => s.id === pane2Session)?.name ?? pane2Session);

  const isStopped = analyzerState === "stopped";
  const switchGlyph = analyzerState === "paused" ? "⏸" : analyzerState === "running-manual" ? "▶" : "=";
  const switchTitle =
    analyzerState === "stopped"
      ? "Analyzer is Stopped"
      : analyzerState === "running-all"
        ? "All Traffic (=) — click to Pause"
        : analyzerState === "paused"
          ? "Paused (⏸) — click for Manual Only"
          : "Play / Manual Only (▶) — click for All Traffic";

  return (
    <div className="col fill aa-root">
      {/* Always-visible slim top bar */}
      <div className="aa-topbar">
        <div className="aa-ctrl-group">
          <button
            type="button"
            className={`btn small aa-start-btn ${!isStopped ? "primary" : ""}`}
            onClick={handleStartStop}
          >
            {analyzerState === "stopped" && <><span className="aa-dot aa-dot-stop" /> Analyzer Stopped</>}
            {analyzerState === "running-all" && <><span className="aa-dot aa-dot-run" /> Analyzer Running</>}
            {analyzerState === "paused" && <><span className="aa-dot aa-dot-pause" /> Analyzer Paused</>}
            {analyzerState === "running-manual" && <><span className="aa-dot aa-dot-run" /> Running (Manual Only)</>}
          </button>
          <button
            type="button"
            className="btn small aa-mode-btn"
            disabled={isStopped}
            onClick={handleCycleTrafficState}
            title={switchTitle}
          >
            {switchGlyph}
          </button>
          <button
            type="button"
            className={`btn small aa-collapse-btn ${configOpen ? "on" : ""}`}
            onClick={() => setConfigOpen((v) => !v)}
            title={configOpen ? "Collapse configuration panel" : "Expand configuration panel"}
            aria-expanded={configOpen}
          >
            {configOpen ? "▾" : "▸"}
          </button>
        </div>

        <div className="aa-topbar-summary">
          {!configOpen && (
            <>
              <span className="small muted">Sessions:</span>
              {sessions.map((s) => (
                <span key={s.id} className="tag" style={{ borderLeft: `3px solid ${s.color}` }}>
                  {s.name}
                  {s.autoSyncList.length > 0 ? ` (Sync:${s.autoSyncList.length})` : ""}
                </span>
              ))}
            </>
          )}
          {pendingCount > 0 && <span className="aa-pending-badge">Pending Queue: {pendingCount}</span>}
          {activeFilterNotice && <span className="aa-filter-badge">{activeFilterNotice}</span>}
          <span className="muted small">
            {rows.length} captured{filteredRows.length !== rows.length ? ` (${filteredRows.length} shown)` : ""}
          </span>
        </div>

        <div className="aa-right-ctrls">
          <form
            className="row"
            style={{ gap: 4 }}
            onSubmit={(e) => {
              e.preventDefault();
              setTableFilter((t) => ({ ...t, searchPattern: searchDraft }));
            }}
          >
            <input
              className="input search aa-topbar-search"
              placeholder="Search pattern..."
              value={searchDraft}
              onChange={(e) => {
                setSearchDraft(e.target.value);
                if (e.target.value === "") setTableFilter((t) => ({ ...t, searchPattern: "" }));
              }}
            />
            <button type="submit" className="btn small">Search</button>
          </form>
          <button
            type="button"
            className={`btn small ${activeFilterNotice ? "primary" : ""}`}
            onClick={() => setShowTableFilters(true)}
            title="Table Filters & Search Options"
          >
            ⏚ Filters
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => setShowColumnsModal(true)}
            title="Show / Hide Columns"
          >
            ⚙ Columns
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => {
              setRows([]);
              setSelectedRowId(null);
            }}
            title="Clear Table"
          >
            Clear
          </button>
          <button
            type="button"
            className="btn small"
            disabled={filteredRows.length === 0}
            onClick={() => setShowExportModal(true)}
            title="Export Table Data"
          >
            Export
          </button>
          <button
            type="button"
            className={`btn small aa-collapse-btn ${!tableOpen ? "on" : ""}`}
            onClick={() => setTableOpen((v) => !v)}
            title={tableOpen ? "Hide session endpoint results table & view request/response whole" : "Show session endpoint results table"}
            aria-expanded={tableOpen}
          >
            {tableOpen ? "▾" : "▸"}
          </button>
        </div>
      </div>

      {/* Collapsible 3-Column Configuration Panel */}
      {configOpen && (
        <div className="aa-config-panel">
          {/* Column 1: Left Action Stack */}
          <div className="aa-config-controls">
            <button
              type="button"
              className={`btn small ${dropOriginal ? "danger" : ""}`}
              disabled={isStopped}
              onClick={() => setDropOriginal((v) => !v)}
              title="In desktop proxy mode, marks original responses as dropped during analysis (live packet dropping happens in Proxy › Intercept)"
            >
              {dropOriginal ? "Drop Original: ON" : "Drop Original Requests"}
            </button>
            <button type="button" className="btn small" onClick={() => setShowSettings(true)}>
              Settings
            </button>
            <div className="muted small" style={{ lineHeight: 1.35, marginTop: 2 }}>
              {sessions.filter((s) => s.running).length}/{sessions.length} active
              {scopeHosts.length > 0 ? ` · ${scopeHosts.length} scope` : ""}
            </div>
          </div>

          {/* Column 2: Center Sessions Titled Box */}
          <fieldset className="aa-box aa-sessions-box">
            <legend>Sessions</legend>
            <div className="aa-session-tabs">
              {sessions.map((s) => {
                const isSel = activeSession?.id === s.id;
                return (
                  <div
                    key={s.id}
                    className={`aa-session-tab ${isSel ? "on" : ""}`}
                    onClick={() => setActiveSessionId(s.id)}
                    onDoubleClick={() => {
                      if (!isStopped) return;
                      setPromptModal({
                        title: "Rename Session",
                        label: "Session Name",
                        initialValue: s.name,
                        onSubmit: (val) => {
                          const n = val.trim();
                          if (n) setSessions((prev) => prev.map((x) => (x.id === s.id ? { ...x, name: n } : x)));
                        },
                      });
                    }}
                    title="Click to select, double-click to rename when stopped"
                  >
                    <span className="aa-sess-dot" style={{ background: s.color }} />
                    <span>{s.name}</span>
                    {isStopped && sessions.length > 1 && (
                      <button
                        type="button"
                        className="aa-tab-x"
                        aria-label={`Remove session ${s.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          const rem = sessions.filter((x) => x.id !== s.id);
                          setSessions(rem);
                          if (activeSession?.id === s.id) setActiveSessionId(rem[0].id);
                        }}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                );
              })}
              {isStopped && (
                <button
                  type="button"
                  className="aa-session-menu-btn"
                  onClick={sessionMenu}
                  title="New, clone, rename, or delete sessions"
                >
                  ···
                </button>
              )}
            </div>

            {activeSession && isStopped && (
              <div className="aa-session-body">
                <div className="row gap" style={{ alignItems: "center", marginBottom: 6 }}>
                  <span className="label" style={{ minWidth: 90 }}>Session Color</span>
                  <input
                    type="color"
                    value={activeSession.color}
                    onChange={(e) => updateActiveSession((s) => ({ ...s, color: e.target.value }))}
                    style={{ width: 28, height: 24, padding: 0, border: "1px solid var(--border)", background: "transparent", cursor: "pointer" }}
                    title="Choose session color for PwnFox matching"
                  />
                  <span className="mono small" style={{ color: activeSession.color }}>{activeSession.color}</span>
                  <div className="row gap" style={{ gap: 3, marginLeft: "auto", flexWrap: "wrap" }}>
                    {PWNFOX_COLORS.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        style={{ width: 16, height: 16, borderRadius: "50%", background: c.value, border: activeSession.color === c.value ? "2px solid white" : "1px solid rgba(0,0,0,0.3)", cursor: "pointer" }}
                        title={`${c.name} (${c.value})`}
                        onClick={() => updateActiveSession((s) => ({ ...s, color: c.value }))}
                      />
                    ))}
                  </div>
                </div>
                <div className="aa-session-field">
                  <span className="label">Header(s) to Replace</span>
                  <textarea
                    ref={headerReplaceRef}
                    className="input mono aa-header-textarea"
                    rows={2}
                    value={activeSession.headersToReplace}
                    onContextMenu={openHeadersReplaceContextMenu}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateActiveSession((s) => ({ ...s, headersToReplace: val }));
                    }}
                    placeholder={"Cookie: Session=d3c2b484...;\nAuthorization: Bearer ..."}
                  />
                </div>

                {activeSession.removeHeaders && (
                  <div className="aa-session-field">
                    <span className="label">Header(s) to Remove</span>
                    <textarea
                      className="input mono aa-header-textarea"
                      rows={2}
                      value={activeSession.headersToRemove}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateActiveSession((s) => ({ ...s, headersToRemove: val }));
                      }}
                      placeholder={"Authorization\nCookie"}
                    />
                  </div>
                )}

                {activeSession.restrictToScope && (
                  <div className="row gap">
                    <span className="label">Scope URL</span>
                    <input
                      className="input grow"
                      placeholder="https://restrict_to_this.domain/restrict/to/this/path"
                      value={activeSession.scopeUrl}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateActiveSession((s) => ({ ...s, scopeUrl: val }));
                      }}
                    />
                  </div>
                )}

                <div className="aa-session-checks">
                  <label className="check small" title="Remove specified header names from original requests before applying Header(s) to Replace">
                    <input
                      type="checkbox"
                      checked={activeSession.removeHeaders}
                      onChange={(e) => updateActiveSession((s) => ({ ...s, removeHeaders: e.target.checked }))}
                    />
                    Remove Header(s)
                    <span className="aa-info">i</span>
                  </label>
                  <label className="check small" title="Only analyze requests matching a specific URL scope prefix for this session">
                    <input
                      type="checkbox"
                      checked={activeSession.restrictToScope}
                      onChange={(e) => updateActiveSession((s) => ({ ...s, restrictToScope: e.target.checked }))}
                    />
                    Restrict to Scope
                    <span className="aa-info">i</span>
                  </label>
                  <label className="check small" title="Rewrites HTTP method to OPTIONS when sending requests for this session">
                    <input
                      type="checkbox"
                      checked={activeSession.testCors}
                      onChange={(e) => updateActiveSession((s) => ({ ...s, testCors: e.target.checked }))}
                    />
                    Test CORS
                    <span className="aa-info">i</span>
                  </label>
                  <label className="check small" title="Skip repeating if the original request already has exact identical replacement headers">
                    <input
                      type="checkbox"
                      checked={activeSession.filterRequestsWithSameHeader}
                      onChange={(e) => updateActiveSession((s) => ({ ...s, filterRequestsWithSameHeader: e.target.checked }))}
                    />
                    Filter Same Header
                  </label>
                </div>

                {activeSession.tokens.length > 0 && (
                  <div className="aa-tokens-list">
                    <div className="aa-token-head">
                      <span className="label">Parameter Name</span>
                      <span className="label">Parameter Value</span>
                      <span className="label">Static Value / From-To</span>
                      <span />
                      <span />
                    </div>
                    {activeSession.tokens.map((tok) => {
                      const genericText =
                        tok.mode === "staticValue"
                          ? tok.staticValue
                          : tok.mode === "fromToString"
                            ? formatFromToDisplay(tok.grepFromString, tok.grepToString)
                            : "";
                      return (
                        <div key={tok.id} className="aa-token-row">
                          <input
                            className="input"
                            placeholder="Param Name (*)"
                            value={tok.name}
                            onChange={(e) => {
                              const v = e.target.value;
                              updateActiveSession((s) => ({
                                ...s,
                                tokens: s.tokens.map((x) => (x.id === tok.id ? { ...x, name: v, extractName: v } : x)),
                              }));
                            }}
                          />
                          <select
                            className="input"
                            disabled={tok.remove}
                            value={tok.mode}
                            onChange={(e) => {
                              const mode = e.target.value as TokenMode;
                              updateActiveSession((s) => ({
                                ...s,
                                tokens: s.tokens.map((x) => (x.id === tok.id ? { ...x, mode } : x)),
                              }));
                            }}
                          >
                            <option value="autoExtract">Auto Extract</option>
                            <option value="staticValue">Static Value</option>
                            <option value="fromToString">From To String</option>
                            <option value="promptForInput">Prompt for Input</option>
                          </select>
                          <input
                            className="input mono"
                            disabled={tok.remove || tok.mode === "autoExtract" || tok.mode === "promptForInput"}
                            placeholder={
                              tok.mode === "staticValue"
                                ? "Enter static value..."
                                : tok.mode === "fromToString"
                                  ? "from [prefix] to [suffix]"
                                  : tok.remove
                                    ? "[Remove Parameter]"
                                    : "(extracted automatically)"
                            }
                            value={genericText}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateActiveSession((s) => ({
                                ...s,
                                tokens: s.tokens.map((x) => {
                                  if (x.id !== tok.id) return x;
                                  if (x.mode === "staticValue") return { ...x, staticValue: val, currentValue: val };
                                  if (x.mode === "fromToString") {
                                    const parsed = parseFromToDisplay(val);
                                    return parsed
                                      ? { ...x, grepFromString: parsed.from, grepToString: parsed.to }
                                      : { ...x, grepFromString: val, grepToString: "" };
                                  }
                                  return x;
                                }),
                              }));
                            }}
                          />
                          <button
                            type="button"
                            className="btn tiny"
                            title="Parameter Settings"
                            onClick={() => setEditingTokenId(tok.id)}
                          >
                            ⚙
                          </button>
                          <button
                            type="button"
                            className="btn tiny danger"
                            title="Remove Parameter"
                            onClick={() =>
                              updateActiveSession((s) => ({
                                ...s,
                                tokens: s.tokens.filter((x) => x.id !== tok.id),
                              }))
                            }
                          >
                            ✕
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="aa-session-actions">
                  <button
                    type="button"
                    className="btn small"
                    onClick={() =>
                      updateActiveSession((s) => ({
                        ...s,
                        tokens: [...s.tokens, createEmptyToken()],
                      }))
                    }
                  >
                    Add Parameter
                  </button>
                  <button type="button" className="btn small" onClick={() => setShowMatchReplace(true)}>
                    Match and Replace{activeSession.matchAndReplaceList.length > 0 ? ` (${activeSession.matchAndReplaceList.length})` : ""}
                  </button>
                  <button type="button" className="btn small" onClick={() => setShowAutoSync(true)}>
                    Live Proxy Sync ({activeSession.autoSyncList.length})
                  </button>
                  <button type="button" className="btn small" onClick={() => setShowHelpModal(true)} title="Session & Token Help">
                    ?
                  </button>
                </div>
              </div>
            )}

            {/* Live StatusPanel view when Analyzer is running / paused */}
            {activeSession && !isStopped && (
              <div className="aa-status-panel">
                <div className="row gap" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => updateActiveSession((s) => ({ ...s, running: !s.running }))}
                  >
                    <span className={`aa-dot ${activeSession.running ? "aa-dot-run" : "aa-dot-pause"}`} />{" "}
                    {activeSession.running ? "Session Running" : "Session Paused"}
                  </button>
                  {activeSession.filteredCount > 0 && (
                    <span className="small" style={{ color: "var(--medium)" }}>
                      Filtered Requests: {activeSession.filteredCount}
                    </span>
                  )}
                  <div className="row gap">
                    <button type="button" className="btn tiny" onClick={() => setShowAutoSync(true)}>
                      Live Proxy Sync ({activeSession.autoSyncList.length})
                    </button>
                  </div>
                </div>

                {activeSession.headersToReplace.trim() && (
                  <div className="small">
                    <strong>Header(s) to Replace:</strong>{" "}
                    <span className="mono muted">{activeSession.headersToReplace.replace(/\n/g, " | ")}</span>
                  </div>
                )}
                {activeSession.removeHeaders && (
                  <div className="small">
                    <strong>Header(s) to Remove:</strong>{" "}
                    <span className="mono muted">{activeSession.headersToRemove.replace(/\n/g, ", ") || "None"}</span>
                  </div>
                )}

                {activeSession.tokens.map((tok) => (
                  <div key={tok.id} className="aa-live-token-row">
                    <div className="grow ellipsis small">
                      <strong>{tok.name}</strong>{" "}
                      <span className="muted">
                        ({tok.mode}{tok.lastExtractedAt ? ` @ ${tok.lastExtractedAt}` : ""})
                      </span>{" "}
                      ={" "}
                      <code className={tok.remove ? "s5" : tok.mode === "staticValue" ? "s3" : "s2"}>
                        {tok.remove
                          ? "[Remove]"
                          : (tok.mode === "staticValue" ? tok.staticValue : tok.currentValue) ?? "null"}
                      </code>
                    </div>
                    {(tok.mode === "autoExtract" || tok.mode === "fromToString") && (
                      <div className="row" style={{ gap: 4 }}>
                        <button
                          type="button"
                          className="btn tiny"
                          disabled={!tok.sourceHistoryId}
                          title="Refresh token value from last source request"
                          onClick={() => {
                            if (!tok.sourceHistoryId) return;
                            void analyzeEntry({
                              id: tok.sourceHistoryId,
                              source: "manual",
                              method: "GET",
                              url: "",
                              status: 200,
                              resp_body_length: 0,
                            } as TrafficCandidateLike as HistoryItem, true);
                          }}
                        >
                          ↻
                        </button>
                        <button
                          type="button"
                          className="btn tiny"
                          disabled={!tok.currentValue}
                          title="Erase extracted value"
                          onClick={() =>
                            updateActiveSession((s) => ({
                              ...s,
                              tokens: s.tokens.map((t) =>
                                t.id === tok.id ? { ...t, currentValue: null, lastExtractedAt: null } : t,
                              ),
                            }))
                          }
                        >
                          ⌫
                        </button>
                      </div>
                    )}
                  </div>
                ))}

                {activeSession.autoSyncList.map((sync) => (
                  <div key={sync.id} className="aa-live-token-row">
                    <div className="grow ellipsis small">
                      <strong>{sync.targetTokenName}</strong>{" "}
                      <span className="muted">
                        (Live Sync: {sync.triggerHeaderName}={sync.triggerHeaderValue || "*"}
                        {sync.lastSyncedAt ? ` @ ${sync.lastSyncedAt}` : ""})
                      </span>{" "}
                      = <code className="s2">{sync.currentValue || "null"}</code>
                    </div>
                    <button
                      type="button"
                      className="btn tiny"
                      disabled={!sync.currentValue}
                      title="Erase Live Sync value"
                      onClick={() =>
                        updateActiveSession((s) => ({
                          ...s,
                          autoSyncList: s.autoSyncList.map((x) =>
                            x.id === sync.id ? { ...x, currentValue: "", lastSyncedAt: null } : x,
                          ),
                        }))
                      }
                    >
                      ⌫
                    </button>
                  </div>
                ))}
              </div>
            )}
          </fieldset>

          {/* Column 3: Right Filters Titled Box */}
          <fieldset className="aa-box aa-filters-box">
            <legend>Filters</legend>
            <label className="aa-filter-row" title="Filter out all requests that are not in the engagement scope">
              <input
                type="checkbox"
                checked={filters.onlyInScope}
                onChange={(e) => setFilters({ ...filters, onlyInScope: e.target.checked })}
              />
              <span>Only In Scope</span>
              {filterCounts.onlyInScope > 0 && <span className="aa-fcount">({filterCounts.onlyInScope})</span>}
              <span className="aa-info">i</span>
            </label>

            <label className="aa-filter-row" title="Analyze only Proxy traffic (uncheck to include Replay/manual/scanner requests)">
              <input
                type="checkbox"
                checked={filters.onlyProxy}
                onChange={(e) => setFilters({ ...filters, onlyProxy: e.target.checked })}
              />
              <span>Only Proxy Traffic</span>
              {filterCounts.onlyProxy > 0 && <span className="aa-fcount">({filterCounts.onlyProxy})</span>}
              <span className="aa-info">i</span>
            </label>

            <div className="aa-filter-row">
              <label className="check small grow" title={`Excluded extensions: ${filters.excludeFiletypesList || "(none)"}`}>
                <input
                  type="checkbox"
                  checked={filters.excludeFiletypes}
                  onChange={(e) => setFilters({ ...filters, excludeFiletypes: e.target.checked })}
                />
                <span>Exclude Filetypes</span>
                {filterCounts.excludeFiletypes > 0 && <span className="aa-fcount">({filterCounts.excludeFiletypes})</span>}
              </label>
              <button
                type="button"
                className="aa-edit-btn"
                title={`Edit filetypes: ${filters.excludeFiletypesList}`}
                onClick={() =>
                  editFilterListModal("Exclude Filetypes", "Comma-separated file extensions", filters.excludeFiletypesList, "js, gif, jpg, png, css", (v) =>
                    setFilters({ ...filters, excludeFiletypesList: v }),
                  )
                }
              >
                ✎
              </button>
              <span className="aa-info" title={`Exclude file extensions:\n${filters.excludeFiletypesList}`}>i</span>
            </div>

            <div className="aa-filter-row">
              <label className="check small grow" title={`Excluded HTTP methods: ${filters.excludeMethodsList || "(none)"}`}>
                <input
                  type="checkbox"
                  checked={filters.excludeMethods}
                  onChange={(e) => setFilters({ ...filters, excludeMethods: e.target.checked })}
                />
                <span>Exclude HTTP Methods</span>
                {filterCounts.excludeMethods > 0 && <span className="aa-fcount">({filterCounts.excludeMethods})</span>}
              </label>
              <button
                type="button"
                className="aa-edit-btn"
                title={`Edit HTTP methods: ${filters.excludeMethodsList}`}
                onClick={() =>
                  editFilterListModal("Exclude HTTP Methods", "Comma-separated HTTP methods", filters.excludeMethodsList, "OPTIONS, TRACE", (v) =>
                    setFilters({ ...filters, excludeMethodsList: v }),
                  )
                }
              >
                ✎
              </button>
              <span className="aa-info" title={`Exclude HTTP methods:\n${filters.excludeMethodsList}`}>i</span>
            </div>

            <div className="aa-filter-row">
              <label className="check small grow" title={`Excluded status codes: ${filters.excludeStatusCodesList || "(none)"}`}>
                <input
                  type="checkbox"
                  checked={filters.excludeStatusCodes}
                  onChange={(e) => setFilters({ ...filters, excludeStatusCodes: e.target.checked })}
                />
                <span>Exclude Status Codes</span>
                {filterCounts.excludeStatusCodes > 0 && <span className="aa-fcount">({filterCounts.excludeStatusCodes})</span>}
              </label>
              <button
                type="button"
                className="aa-edit-btn"
                title={`Edit status codes: ${filters.excludeStatusCodesList}`}
                onClick={() =>
                  editFilterListModal("Exclude Status Codes", "Comma-separated HTTP status codes", filters.excludeStatusCodesList, "204, 304", (v) =>
                    setFilters({ ...filters, excludeStatusCodesList: v }),
                  )
                }
              >
                ✎
              </button>
              <span className="aa-info" title={`Exclude status codes:\n${filters.excludeStatusCodesList}`}>i</span>
            </div>

            <div className="aa-filter-row">
              <label className="check small grow" title={`Excluded path literals: ${filters.excludePathsList || "(none)"}`}>
                <input
                  type="checkbox"
                  checked={filters.excludePaths}
                  onChange={(e) => setFilters({ ...filters, excludePaths: e.target.checked })}
                />
                <span>Exclude Paths</span>
                {filterCounts.excludePaths > 0 && <span className="aa-fcount">({filterCounts.excludePaths})</span>}
              </label>
              <button
                type="button"
                className="aa-edit-btn"
                title={`Edit excluded paths: ${filters.excludePathsList}`}
                onClick={() =>
                  editFilterListModal("Exclude Paths", "Comma-separated path literals (case-insensitive)", filters.excludePathsList, "analytics, metrics", (v) =>
                    setFilters({ ...filters, excludePathsList: v }),
                  )
                }
              >
                ✎
              </button>
              <span className="aa-info" title={`Exclude paths containing:\n${filters.excludePathsList || "(none)"}`}>i</span>
            </div>

            <div className="aa-filter-row">
              <label className="check small grow" title={`Excluded query literals: ${filters.excludeQueriesList || "(none)"}`}>
                <input
                  type="checkbox"
                  checked={filters.excludeQueries}
                  onChange={(e) => setFilters({ ...filters, excludeQueries: e.target.checked })}
                />
                <span>Exclude Queries / Params</span>
                {filterCounts.excludeQueries > 0 && <span className="aa-fcount">({filterCounts.excludeQueries})</span>}
              </label>
              <button
                type="button"
                className="aa-edit-btn"
                title={`Edit excluded query/param literals: ${filters.excludeQueriesList}`}
                onClick={() =>
                  editFilterListModal("Exclude Queries / Params", "Comma-separated query string literals", filters.excludeQueriesList, "utm_, callback=", (v) =>
                    setFilters({ ...filters, excludeQueriesList: v }),
                  )
                }
              >
                ✎
              </button>
              <span className="aa-info" title={`Exclude queries containing:\n${filters.excludeQueriesList || "(none)"}`}>i</span>
            </div>
          </fieldset>
        </div>
      )}

      {/* Vertical Split / Full Viewer */}
      <div className="col fill" style={{ overflow: "hidden" }}>
        {tableOpen ? (
          <Split id="auth-analyzer-main" dir="col" initial={0.5}>
            {/* Top Pane: Request Table */}
            <div className="col fill">
              <div className="aa-table-wrap">
                <table className="aa-table">
                  <thead>
                    <tr>
                      {columns.id && <th>ID</th>}
                      {columns.method && <th>Method</th>}
                      {columns.host && <th>Host</th>}
                      {columns.path && <th>Path</th>}
                      {columns.origCode && <th className="right">Code</th>}
                      {columns.sessionCode &&
                        sessions.map((s) => (
                          <th key={`hc-${s.id}`} className="right" style={{ color: s.color }}>
                            {s.name} Code
                          </th>
                        ))}
                      {columns.origLength && <th className="right">Length</th>}
                      {columns.sessionLength &&
                        sessions.map((s) => (
                          <th key={`hl-${s.id}`} className="right" style={{ color: s.color }}>
                            {s.name} Length
                          </th>
                        ))}
                      {columns.sessionDiff &&
                        sessions.map((s) => (
                          <th key={`hd-${s.id}`} className="right" style={{ color: s.color }}>
                            {s.name} Diff
                          </th>
                        ))}
                      {columns.sessionStatus &&
                        sessions.map((s) => (
                          <th key={`hs-${s.id}`} className="center" style={{ color: s.color }}>
                            {s.name} Status
                          </th>
                        ))}
                      {columns.comment && <th>Comment</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map((row) => {
                      const sel = row.id === selectedRowId;
                      return (
                        <tr
                          key={row.id}
                          className={`${sel ? "selected" : ""} ${row.marked ? "aa-marked" : ""}`}
                          onClick={() => setSelectedRowId(row.id)}
                          onContextMenu={(e) => openRowMenu(e, row)}
                        >
                          {columns.id && (
                            <td className="mono">
                              {row.marked ? "★ " : ""}
                              {row.id}
                            </td>
                          )}
                          {columns.method && (
                            <td>
                              <span className="method">{row.method}</span>
                            </td>
                          )}
                          {columns.host && (
                            <td className="ellipsis" style={{ maxWidth: 160 }} title={row.host}>
                              {row.host}
                            </td>
                          )}
                          {columns.path && (
                            <td className="ellipsis mono" style={{ maxWidth: 340 }} title={row.url}>
                              {row.path}
                            </td>
                          )}
                          {columns.origCode && (
                            <td className={`right ${statusClass(row.originalStatus)}`}>
                              {row.originalStatus ?? "—"}
                            </td>
                          )}
                          {columns.sessionCode &&
                            sessions.map((s) => {
                              const r = row.responses[s.id];
                              return (
                                <td key={`rc-${s.id}`} className={`right ${statusClass(r?.status ?? null)}`}>
                                  {r?.status ?? "—"}
                                </td>
                              );
                            })}
                          {columns.origLength && (
                            <td className="right muted">{row.originalLength ?? "—"}</td>
                          )}
                          {columns.sessionLength &&
                            sessions.map((s) => {
                              const r = row.responses[s.id];
                              return (
                                <td key={`rl-${s.id}`} className="right muted">
                                  {r?.length ?? "—"}
                                </td>
                              );
                            })}
                          {columns.sessionDiff &&
                            sessions.map((s) => {
                              const r = row.responses[s.id];
                              const d =
                                row.originalLength != null && r?.length != null
                                  ? row.originalLength - r.length
                                  : null;
                              return (
                                <td key={`rd-${s.id}`} className="right muted">
                                  {d ?? "—"}
                                </td>
                              );
                            })}
                          {columns.sessionStatus &&
                            sessions.map((s) => {
                              const r = row.responses[s.id];
                              const st = r?.bypassStatus ?? "NA";
                              return (
                                <td key={`rs-${s.id}`} className="center" title={r?.infoText || r?.error}>
                                  <span className={bypassBadgeClass(st)}>{st === "NA" ? "N/A" : st}</span>
                                </td>
                              );
                            })}
                          {columns.comment && (
                            <td className="ellipsis note" style={{ maxWidth: 160 }} title={row.comment}>
                              {row.comment}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                    {filteredRows.length === 0 && (
                      <tr>
                        <td colSpan={32} className="muted center" style={{ padding: 36 }}>
                          {isStopped
                            ? 'Click "Analyzer Stopped" to start analyzing requests across your configured sessions.'
                            : "Analyzer listening. Browse through the proxy (or Replay requests if Only Proxy Traffic is unchecked)."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Bottom Pane: Viewer */}
            <div className="col fill aa-viewer-pane">
              <div className="aa-viewer-bar">
                <button
                  type="button"
                  className={`btn small ${compareView ? "primary" : ""}`}
                  onClick={() => {
                    const next = !compareView;
                    setCompareView(next);
                    if (!next) setExpandDiff(false);
                  }}
                >
                  {compareView ? "Single View ▢" : "Compare View ⧉"}
                </button>
                <label className="check small">
                  <input
                    type="checkbox"
                    disabled={!compareView}
                    checked={syncTabs}
                    onChange={(e) => setSyncTabs(e.target.checked)}
                  />
                  Sync Tabs
                </label>
                <label className="check small">
                  <input
                    type="checkbox"
                    disabled={!compareView}
                    checked={showDiff}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setShowDiff(checked);
                      if (!checked) setExpandDiff(false);
                    }}
                  />
                  Show Diff
                </label>
                <button
                  type="button"
                  className="btn small"
                  disabled={!compareView || !showDiff}
                  onClick={() => setExpandDiff((v) => !v)}
                >
                  {expandDiff ? "Collapse Diff View ▽" : "Expand Diff View ▷"}
                </button>

                {selectedRow && (
                  <div className="toolbar-end">
                    <span className="muted small mono ellipsis" style={{ maxWidth: 320 }}>
                      #{selectedRow.id} {selectedRow.method} {selectedRow.path}
                    </span>
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() =>
                        app.sendToRepeater({
                          raw: selectedRow.rawRequest,
                          target: originOf(selectedRow.url),
                          title: `Auth #${selectedRow.id}`,
                        })
                      }
                    >
                      Send to Replay
                    </button>
                  </div>
                )}
              </div>

              {selectedRow ? (
                <div className="col fill" style={{ minHeight: 0 }}>
                  {!(compareView && showDiff && expandDiff) && (
                    <div className="col fill" style={{ minHeight: 0, flex: compareView && showDiff ? 1.3 : 1 }}>
                      {compareView ? (
                        <Split id="auth-analyzer-compare" dir="row" initial={0.5}>
                          <MessageTabsPane
                            row={selectedRow}
                            sessions={sessions}
                            activeSessionTab={pane1Session}
                            activeSubTab={pane1Sub}
                            onSelectSessionTab={setPane1Session}
                            onSelectSubTab={(sub) => {
                              setPane1Sub(sub);
                              if (syncTabs) setPane2Sub(sub);
                            }}
                            onToast={app.toast}
                            onSendToDecoder={app.sendToDecoder}
                            onSendToComparer={app.sendToComparer}
                          />
                          <MessageTabsPane
                            row={selectedRow}
                            sessions={sessions}
                            activeSessionTab={pane2Session}
                            activeSubTab={pane2Sub}
                            onSelectSessionTab={setPane2Session}
                            onSelectSubTab={(sub) => {
                              setPane2Sub(sub);
                              if (syncTabs) setPane1Sub(sub);
                            }}
                            onToast={app.toast}
                            onSendToDecoder={app.sendToDecoder}
                            onSendToComparer={app.sendToComparer}
                          />
                        </Split>
                      ) : (
                        <MessageTabsPane
                          row={selectedRow}
                          sessions={sessions}
                          activeSessionTab={pane1Session}
                          activeSubTab={pane1Sub}
                          onSelectSessionTab={setPane1Session}
                          onSelectSubTab={setPane1Sub}
                          onToast={app.toast}
                          onSendToDecoder={app.sendToDecoder}
                          onSendToComparer={app.sendToComparer}
                        />
                      )}
                    </div>
                  )}

                  {compareView && showDiff && (
                    <div className="aa-diff-panel">
                      <div className="aa-diff-head">
                        <strong>
                          Diff: {pane1Label} ({pane1Sub === "request" ? "Request" : "Response"}) &rarr; {pane2Label} ({pane2Sub === "request" ? "Request" : "Response"})
                        </strong>
                        <span className="muted small">
                          <span className="cmp-ins" style={{ padding: "0 4px" }}>+Inserts</span>{" "}
                          <span className="cmp-del" style={{ padding: "0 4px" }}>-Deletes</span>
                        </span>
                      </div>
                      <div className="aa-diff-body mono">
                        {diffLines.map(([op, line], i) => (
                          <div key={i} className={op === 1 ? "cmp-ins" : op === -1 ? "cmp-del" : undefined}>
                            <span className="cmp-sign">{op === 1 ? "+" : op === -1 ? "-" : " "}</span>
                            {line || " "}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="empty">
                  Select any row above to inspect Original &amp; Session Requests/Responses or compare responses side-by-side.
                </div>
              )}
            </div>
          </Split>
        ) : (
          <div className="col fill aa-viewer-pane" style={{ height: "100%" }}>
            <div className="aa-viewer-bar">
              <button
                type="button"
                className={`btn small ${compareView ? "primary" : ""}`}
                onClick={() => {
                  const next = !compareView;
                  setCompareView(next);
                  if (!next) setExpandDiff(false);
                }}
              >
                {compareView ? "Single View ▢" : "Compare View ⧉"}
              </button>
              <label className="check small">
                <input
                  type="checkbox"
                  disabled={!compareView}
                  checked={syncTabs}
                  onChange={(e) => setSyncTabs(e.target.checked)}
                />
                Sync Tabs
              </label>
              <label className="check small">
                <input
                  type="checkbox"
                  disabled={!compareView}
                  checked={showDiff}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setShowDiff(checked);
                    if (!checked) setExpandDiff(false);
                  }}
                />
                Show Diff
              </label>
              <button
                type="button"
                className="btn small"
                disabled={!compareView || !showDiff}
                onClick={() => setExpandDiff((v) => !v)}
              >
                {expandDiff ? "Collapse Diff View ▽" : "Expand Diff View ▷"}
              </button>

              {selectedRow && (
                <div className="toolbar-end">
                  <span className="muted small mono ellipsis" style={{ maxWidth: 320 }}>
                    #{selectedRow.id} {selectedRow.method} {selectedRow.path}
                  </span>
                  <button
                    type="button"
                    className="btn small primary"
                    onClick={() =>
                      app.sendToRepeater({
                        raw: selectedRow.rawRequest,
                        target: originOf(selectedRow.url),
                        title: `Auth #${selectedRow.id}`,
                      })
                    }
                  >
                    Send to Replay
                  </button>
                </div>
              )}
            </div>

            {selectedRow ? (
              <div className="col fill" style={{ minHeight: 0 }}>
                {!(compareView && showDiff && expandDiff) && (
                  <div className="col fill" style={{ minHeight: 0, flex: compareView && showDiff ? 1.3 : 1 }}>
                    {compareView ? (
                      <Split id="auth-analyzer-compare" dir="row" initial={0.5}>
                        <MessageTabsPane
                          row={selectedRow}
                          sessions={sessions}
                          activeSessionTab={pane1Session}
                          activeSubTab={pane1Sub}
                          onSelectSessionTab={setPane1Session}
                          onSelectSubTab={(sub) => {
                            setPane1Sub(sub);
                            if (syncTabs) setPane2Sub(sub);
                          }}
                          onToast={app.toast}
                          onSendToDecoder={app.sendToDecoder}
                          onSendToComparer={app.sendToComparer}
                        />
                        <MessageTabsPane
                          row={selectedRow}
                          sessions={sessions}
                          activeSessionTab={pane2Session}
                          activeSubTab={pane2Sub}
                          onSelectSessionTab={setPane2Session}
                          onSelectSubTab={(sub) => {
                            setPane2Sub(sub);
                            if (syncTabs) setPane1Sub(sub);
                          }}
                          onToast={app.toast}
                          onSendToDecoder={app.sendToDecoder}
                          onSendToComparer={app.sendToComparer}
                        />
                      </Split>
                    ) : (
                      <MessageTabsPane
                        row={selectedRow}
                        sessions={sessions}
                        activeSessionTab={pane1Session}
                        activeSubTab={pane1Sub}
                        onSelectSessionTab={setPane1Session}
                        onSelectSubTab={setPane1Sub}
                        onToast={app.toast}
                        onSendToDecoder={app.sendToDecoder}
                        onSendToComparer={app.sendToComparer}
                      />
                    )}
                  </div>
                )}

                {compareView && showDiff && (
                  <div className="aa-diff-panel">
                    <div className="aa-diff-head">
                      <strong>
                        Diff: {pane1Label} ({pane1Sub === "request" ? "Request" : "Response"}) &rarr; {pane2Label} ({pane2Sub === "request" ? "Request" : "Response"})
                      </strong>
                      <span className="muted small">
                        <span className="cmp-ins" style={{ padding: "0 4px" }}>+Inserts</span>{" "}
                        <span className="cmp-del" style={{ padding: "0 4px" }}>-Deletes</span>
                      </span>
                    </div>
                    <div className="aa-diff-body mono">
                      {diffLines.map(([op, line], i) => (
                        <div key={i} className={op === 1 ? "cmp-ins" : op === -1 ? "cmp-del" : undefined}>
                          <span className="cmp-sign">{op === 1 ? "+" : op === -1 ? "-" : " "}</span>
                          {line || " "}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="empty">
                Select any row above to inspect Original &amp; Session Requests/Responses or compare responses side-by-side.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Context Menu */}
      <Menu menu={menu} close={closeMenu} />

      {/* Modals */}
      {showSettings && (
        <SettingsModal
          settings={settings}
          sessions={sessions}
          filters={filters}
          onSaveSettings={setSettings}
          onLoadSetup={(loaded) => {
            setSessions(loaded.sessions);
            setActiveSessionId(loaded.sessions[0]?.id ?? "");
            if (loaded.filters) setFilters(loaded.filters);
            if (loaded.settings) setSettings(loaded.settings);
          }}
          onToast={app.toast}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showAutoSync && activeSession && (
        <AutoSyncModal
          session={activeSession}
          syncFromAllTools={settings.liveProxySyncFromAllTools}
          onToggleSyncAllTools={(v) => setSettings({ ...settings, liveProxySyncFromAllTools: v })}
          onSaveRules={(rules) => updateActiveSession((s) => ({ ...s, autoSyncList: rules }))}
          onClose={() => setShowAutoSync(false)}
        />
      )}

      {showMatchReplace && activeSession && (
        <MatchAndReplaceModal
          session={activeSession}
          onSave={(list) => updateActiveSession((s) => ({ ...s, matchAndReplaceList: list }))}
          onClose={() => setShowMatchReplace(false)}
        />
      )}

      {editingToken && activeSession && (
        <TokenSettingsModal
          token={editingToken}
          onSave={(nextTok) =>
            updateActiveSession((s) => ({
              ...s,
              tokens: s.tokens.map((t) => (t.id === nextTok.id ? nextTok : t)),
            }))
          }
          onClose={() => setEditingTokenId(null)}
        />
      )}

      {showTableFilters && (
        <TableFilterModal
          tableFilter={tableFilter}
          onSave={setTableFilter}
          onClose={() => setShowTableFilters(false)}
        />
      )}

      {showColumnsModal && (
        <ColumnSettingsModal
          columns={columns}
          onSave={setColumns}
          onClose={() => setShowColumnsModal(false)}
        />
      )}

      {showExportModal && (
        <DataExportModal
          rows={filteredRows}
          sessions={sessions}
          onToast={app.toast}
          onClose={() => setShowExportModal(false)}
        />
      )}

      {showHelpModal && <SessionHelpModal onClose={() => setShowHelpModal(false)} />}

      {newSessionModal && (
        <NewSessionModal
          initialName={newSessionModal.initialName}
          initialColor={newSessionModal.initialColor}
          onSubmit={(name, color) => {
            const n = name.trim();
            if (!n) return;
            if (sessions.some((s) => s.name === n)) {
              app.toast("Session name already exists.", "error");
              return;
            }
            const ns = createEmptySession(n, sessions.length, color);
            setSessions((prev) => [...prev, ns]);
            setActiveSessionId(ns.id);
          }}
          onClose={() => setNewSessionModal(null)}
        />
      )}

      {promptModal && (
        <TextPromptModal
          title={promptModal.title}
          label={promptModal.label}
          initialValue={promptModal.initialValue}
          placeholder={promptModal.placeholder}
          onSubmit={promptModal.onSubmit}
          onClose={() => setPromptModal(null)}
        />
      )}

      {tokenPromptQueue && (
        <TextPromptModal
          title={tokenPromptQueue.title}
          label={tokenPromptQueue.label}
          initialValue={tokenPromptQueue.initialValue}
          onSubmit={(val) => {
            tokenPromptQueue.resolve(val);
            setTokenPromptQueue(null);
          }}
          onClose={() => {
            tokenPromptQueue.resolve(null);
            setTokenPromptQueue(null);
          }}
        />
      )}
    </div>
  );
}

interface TrafficCandidateLike {
  id: number;
  source: string;
  method: string;
  url: string;
  status: number | null;
  resp_body_length: number | null;
}

function MessageTabsPane({
  row,
  sessions,
  activeSessionTab,
  activeSubTab,
  onSelectSessionTab,
  onSelectSubTab,
  onToast,
  onSendToDecoder,
  onSendToComparer,
}: {
  row: AuthRequestRow;
  sessions: AuthSession[];
  activeSessionTab: string;
  activeSubTab: "request" | "response";
  onSelectSessionTab: (id: string) => void;
  onSelectSubTab: (sub: "request" | "response") => void;
  onToast: (msg: string, kind?: "info" | "error") => void;
  onSendToDecoder: (text: string) => void;
  onSendToComparer: (text: string) => void;
}) {
  const validTab =
    activeSessionTab === "original" || sessions.some((s) => s.id === activeSessionTab)
      ? activeSessionTab
      : "original";

  const sessResult = validTab !== "original" ? row.responses[validTab] : undefined;
  const sessObj = validTab !== "original" ? sessions.find((s) => s.id === validTab) : undefined;
  const rawText = getPaneText(row, validTab, activeSubTab);
  const infoNotice =
    validTab === "original"
      ? activeSubTab === "response" && row.infoText
        ? row.infoText
        : ""
      : sessResult?.infoText || sessResult?.error || "";

  return (
    <div className="col fill" style={{ minHeight: 0 }}>
      <div className="subtabs">
        <button
          type="button"
          className={validTab === "original" ? "on" : ""}
          onClick={() => onSelectSessionTab("original")}
        >
          Original
        </button>
        {sessions.map((s) => {
          const st = row.responses[s.id]?.bypassStatus;
          return (
            <Fragment key={s.id}>
              <button
                type="button"
                className={validTab === s.id ? "on" : ""}
                onClick={() => onSelectSessionTab(s.id)}
              >
                <span className="aa-sess-dot" style={{ background: s.color }} />
                {s.name}
                {st && st !== "NA" && <span className={`small ${st === "SAME" ? "s5" : st === "SIMILAR" ? "s4" : "s2"}`}>({st})</span>}
              </button>
            </Fragment>
          );
        })}
      </div>

      <div className="subtabs aa-subtabs-msg">
        <button
          type="button"
          className={activeSubTab === "request" ? "on" : ""}
          onClick={() => onSelectSubTab("request")}
        >
          Request
        </button>
        <button
          type="button"
          className={activeSubTab === "response" ? "on" : ""}
          onClick={() => onSelectSubTab("response")}
        >
          Response
        </button>
      </div>

      {infoNotice && !rawText ? (
        <div className="empty">{infoNotice}</div>
      ) : rawText ? (
        <HttpView
          value={rawText}
          title={
            validTab === "original"
              ? `Original ${activeSubTab === "request" ? "Request" : "Response"}`
              : `${sessObj?.name ?? validTab} ${activeSubTab === "request" ? "Request" : "Response"}`
          }
          target={originOf(row.url)}
          onToast={onToast}
          onSendToDecoder={onSendToDecoder}
          onSendToComparer={onSendToComparer}
        />
      ) : (
        <div className="empty">No {activeSubTab} captured for this session.</div>
      )}
    </div>
  );
}
