// Auth Analyzer: Full multi-session authorization analyzer modeled on the user's Burp extension
// (jules-17079425136524005820-c873f443), built natively for brainproxy with a collapsible top config
// panel and a top-table / bottom-viewer vertical split.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { bodyText, hostOf, MAX_BODY, pathOf, rawResponse, run, type Body, type HistoryEntry, type HistoryItem } from "../api";
import { originOf, organiserMenuItems, useApp } from "../store";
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
import { HttpView } from "../ui/HttpView";
import { buildMessageContextMenu } from "../ui/httpContextMenu";
import { Menu, useMenu, type MenuEntry, type MenuItem } from "../ui/Menu";
import { ScopeQuickToggle } from "../ui/ScopeToggle";
import { Split } from "../ui/Split";
import {
  estimateAutoFitWidth,
  reorderColumnKeys,
  resolveOrderedColumns,
  toggleHiddenKey,
  type TablePref,
} from "../ui/tablePrefs";
import { usePoll } from "../ui/usePoll";
import { diff } from "./Comparer";
import { PocDialog } from "./PocDialog";
import type { PocKind, PocSource } from "./poc.ts";
import { recordLoggerEntry } from "./loggerStore";
import {
  applyLiveSyncUpdates,
  autoDetectParametersFromRequest,
  canCandidateMatchAnySyncRule,
  capRowsForStorage,
  classifyBypassStatus,
  createEmptySession,
  createEmptyToken,
  DEFAULT_COLUMN_VISIBILITY,
  DEFAULT_FILTERS,
  DEFAULT_SESSIONS,
  DEFAULT_SETTINGS,
  DEFAULT_TABLE_FILTER,
  DEFAULT_VAULT_SETTINGS,
  effectiveConcurrency,
  EMPTY_FILTER_COUNTS,
  evaluateGlobalFilters,
  extractLiveProxySyncFromRequest,
  extractTokenValueFromResponse,
  filterRequestRows,
  formatFromToDisplay,
  getEndpointKey,
  hasSameHeaderAsSession,
  INSERTION_POINT,
  modifyRequestForSession,
  normalizePersistedConfig,
  normalizePersistedRows,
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
  type ConfirmQueueItem,
  type FilterCounts,
  type GlobalFilters,
  type SessionResponseResult,
  type StoredEndpointBaseline,
  type TableFilterState,
  type TokenConfig,
  type TokenMode,
  type VaultSettings,
} from "./authAnalyzer.ts";
import {
  AutoSyncModal,
  ColumnSettingsModal,
  ConfirmQueueModal,
  EndpointVaultModal,
  MatchAndReplaceModal,
  NewSessionModal,
  SessionHelpModal,
  SettingsModal,
  TableFilterModal,
  TextPromptModal,
  TokenSettingsModal,
} from "./AuthAnalyzerDialogs";

interface TokenPromptItem {
  id: number;
  title: string;
  label: string;
  initialValue: string;
  resolve: (v: string | null) => void;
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
  const { project } = app;

  const [sessions, setSessions] = useState<AuthSession[]>(() => structuredClone(DEFAULT_SESSIONS));
  const [filters, setFilters] = useState<GlobalFilters>(() => ({ ...DEFAULT_FILTERS }));
  const [settings, setSettings] = useState<AnalyzerSettings>(() => ({ ...DEFAULT_SETTINGS }));
  const [columns, setColumns] = useState<ColumnVisibility>(() => ({ ...DEFAULT_COLUMN_VISIBILITY }));
  const [sessionCodeExpanded, setSessionCodeExpanded] = useState<boolean>(false);
  const [sessionLengthExpanded, setSessionLengthExpanded] = useState<boolean>(false);
  const [configOpen, setConfigOpen] = useState<boolean>(true);
  const [tableOpen, setTableOpen] = useState<boolean>(true);
  const [viewerOpen, setViewerOpen] = useState<boolean>(true);
  const [dbLoaded, setDbLoaded] = useState<boolean>(false);

  const [analyzerState, setAnalyzerState] = useState<AnalyzerState>("stopped");
  const [dropOriginal, setDropOriginal] = useState(false);
  const [activeSessionId, setActiveSessionId] = useState<string>(() => sessions[0]?.id ?? "admin");
  const [rows, setRows] = useState<AuthRequestRow[]>([]);
  const [selectedRowId, setSelectedRowId] = useState<number | null>(null);
  const [selectedRowIds, setSelectedRowIds] = useState<number[]>([]);
  const [filterCounts, setFilterCounts] = useState<FilterCounts>(EMPTY_FILTER_COUNTS);
  const [pendingCount, setPendingCount] = useState(0);
  const [tableFilter, setTableFilter] = useState<TableFilterState>(DEFAULT_TABLE_FILTER);
  const [searchDraft, setSearchDraft] = useState("");
  const [scopeHosts, setScopeHosts] = useState<string[]>([]);
  const [scopeExcludes, setScopeExcludes] = useState<string[]>([]);
  const [syncingNow, setSyncingNow] = useState(false);
  const [vault, setVault] = useState<StoredEndpointBaseline[]>([]);
  const [vaultSettings, setVaultSettings] = useState<VaultSettings>(() => ({ ...DEFAULT_VAULT_SETTINGS }));
  const [confirmQueue, setConfirmQueue] = useState<ConfirmQueueItem[]>([]);
  const [showVaultModal, setShowVaultModal] = useState<boolean>(false);
  const [showConfirmModal, setShowConfirmModal] = useState<boolean>(false);
  const [vaultModalTargetId, setVaultModalTargetId] = useState<string | undefined>(undefined);
  const vaultRef = useRef<StoredEndpointBaseline[]>(vault);
  vaultRef.current = vault;
  const vaultSettingsRef = useRef<VaultSettings>(vaultSettings);
  vaultSettingsRef.current = vaultSettings;
  const pendingVaultUpdatesRef = useRef<Set<number>>(new Set());

  // Message Viewer state (Bottom Pane) — viewerBarOpen defaults to false (collapsed) and persists in .bpdb
  const [viewerBarOpen, setViewerBarOpen] = useState<boolean>(() => {
    const saved = app.getViewPref("auth-analyzer")?.viewerBarOpen;
    return typeof saved === "boolean" ? saved : false;
  });
  const [compareView, setCompareView] = useState(false);
  const [syncTabs, setSyncTabs] = useState(true);
  const [showDiff, setShowDiff] = useState(false);
  const [expandDiff, setExpandDiff] = useState(false);
  const [pane1Session, setPane1Session] = useState<string>("original");
  const [pane1Sub, setPane1Sub] = useState<"request" | "response">("request");
  const [pane2Session, setPane2Session] = useState<string>(() => sessions[0]?.id ?? "original");
  const [pane2Sub, setPane2Sub] = useState<"request" | "response">("response");
  const [poc, setPoc] = useState<{ kind: PocKind; source: PocSource } | null>(null);

  // Sync viewerBarOpen from persisted .bpdb view prefs when project loads/changes
  useEffect(() => {
    const saved = app.getViewPref("auth-analyzer")?.viewerBarOpen;
    if (typeof saved === "boolean") setViewerBarOpen(saved);
  }, [app.uiPrefsLoaded, project]);

  const toggleViewerBar = useCallback(() => {
    setViewerBarOpen((prev) => {
      const next = !prev;
      app.setViewPref("auth-analyzer", { viewerBarOpen: next });
      return next;
    });
  }, [app]);

  // Top table reorder / resize / sort / visibility state persisted in .bpdb via ui_prefs
  const AA_TABLE_ID = "auth-analyzer";
  const savedAaTablePref = app.getTablePref(AA_TABLE_ID);
  const [aaColOrder, setAaColOrder] = useState<string[]>(() => savedAaTablePref?.order ?? []);
  const [aaColWidths, setAaColWidths] = useState<Record<string, number>>(() => savedAaTablePref?.widths ?? {});
  const [aaHiddenCols, setAaHiddenCols] = useState<string[]>(() => savedAaTablePref?.hidden ?? []);
  const [aaSort, setAaSort] = useState<{ key: string; desc: boolean }>(
    () => savedAaTablePref?.sort ?? { key: "id", desc: true },
  );
  const [aaDragKey, setAaDragKey] = useState<string | null>(null);
  const [aaDropTarget, setAaDropTarget] = useState<{ key: string; side: "before" | "after" } | null>(null);
  const aaWidthsRef = useRef(aaColWidths);
  aaWidthsRef.current = aaColWidths;

  useEffect(() => {
    const pref = app.getTablePref(AA_TABLE_ID);
    setAaColOrder(pref?.order ?? []);
    setAaColWidths(pref?.widths ?? {});
    setAaHiddenCols(pref?.hidden ?? []);
    setAaSort(pref?.sort ?? { key: "id", desc: true });
  }, [app.uiPrefsLoaded, project]);

  const saveAaTablePref = useCallback(
    (patch: Partial<TablePref>) => {
      app.setTablePref(AA_TABLE_ID, patch);
    },
    [app],
  );

  // Modals & Popups
  const [showSettings, setShowSettings] = useState(false);
  const [showAutoSync, setShowAutoSync] = useState(false);
  const [showMatchReplace, setShowMatchReplace] = useState(false);
  const [editingTokenId, setEditingTokenId] = useState<string | null>(null);
  const [showTableFilters, setShowTableFilters] = useState(false);
  const [showColumnsModal, setShowColumnsModal] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [promptModal, setPromptModal] = useState<{
    title: string;
    label: string;
    initialValue: string;
    placeholder?: string;
    onSubmit: (val: string) => void;
  } | null>(null);
  const [tokenPromptQueue, setTokenPromptQueue] = useState<TokenPromptItem[]>([]);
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
  const scopeHostsRef = useRef(scopeHosts);
  scopeHostsRef.current = scopeHosts;
  const scopeExcludesRef = useRef(scopeExcludes);
  scopeExcludesRef.current = scopeExcludes;
  const isUrlInScopeRef = useRef(app.isUrlInScope);
  isUrlInScopeRef.current = app.isUrlInScope;
  const nextRowIdRef = useRef(1);
  const processedHistoryIds = useRef(new Set<number>()).current;
  const syncedHistoryIdsRef = useRef(new Set<number>());
  const syncInFlightRef = useRef(false);
  const nextPromptIdRef = useRef(1);
  const settledPromptIds = useRef(new Set<number>()).current;
  const taskQueueRef = useRef<Array<{ item: HistoryItem; manualBypassFilter: boolean }>>([]);
  const activeWorkersRef = useRef(0);
  const dbLoadedRef = useRef(false);
  const configDirtyRef = useRef(false);
  const rowsDirtyRef = useRef(false);
  const latestConfigJsonRef = useRef("");
  const latestRowsJsonRef = useRef("");
  const rowsSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load persisted Auth Analyzer config and captured rows from this project's .bpdb database
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      run<{ present: boolean; config: unknown }>(["auth-analyzer", "show"], { project }),
      run<{ present: boolean; data: unknown }>(["auth-analyzer", "rows"], { project }),
    ])
      .then(([cfgRes, rowsRes]) => {
        if (cancelled) return;
        if (cfgRes.present && cfgRes.config) {
          const cfg = normalizePersistedConfig(cfgRes.config);
          setSessions(cfg.sessions);
          setFilters(cfg.filters);
          setSettings(cfg.settings);
          setColumns(cfg.columns);
          setConfigOpen(cfg.configOpen);
          setTableOpen(cfg.tableOpen);
          setViewerOpen(cfg.viewerOpen);
          setActiveSessionId(cfg.activeSessionId);
          if (cfg.vault) setVault(cfg.vault);
          if (cfg.vaultSettings) setVaultSettings(cfg.vaultSettings);
          setPane2Session((cur) =>
            cfg.sessions.some((s) => s.id === cur) ? cur : (cfg.sessions[0]?.id ?? "original"),
          );
          latestConfigJsonRef.current = JSON.stringify(cfg);
        }
        if (rowsRes.present && rowsRes.data) {
          const savedRows = normalizePersistedRows(rowsRes.data);
          nextRowIdRef.current = savedRows.nextRowId;
          processedHistoryIds.clear();
          for (const id of savedRows.processedHistoryIds) processedHistoryIds.add(id);
          setRows(savedRows.rows);
          setSelectedRowId((cur) => cur ?? savedRows.rows[0]?.id ?? null);
          latestRowsJsonRef.current = JSON.stringify(savedRows);
        }
        dbLoadedRef.current = true;
        setDbLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        dbLoadedRef.current = true;
        setDbLoaded(true);
      });
    return () => {
      cancelled = true;
      if (configDirtyRef.current && latestConfigJsonRef.current) {
        void run(["auth-analyzer", "save"], { project, stdin: latestConfigJsonRef.current }).catch(() => {});
      }
      if (rowsDirtyRef.current && latestRowsJsonRef.current) {
        void run(["auth-analyzer", "save-rows"], { project, stdin: latestRowsJsonRef.current }).catch(() => {});
      }
    };
  }, [project, processedHistoryIds]);

  // Save Auth Analyzer config permanently to this project's .bpdb whenever it changes
  useEffect(() => {
    if (!dbLoaded) return;
    const payload = JSON.stringify({
      v: 1,
      sessions,
      filters,
      settings,
      columns,
      configOpen,
      tableOpen,
      viewerOpen,
      activeSessionId,
      vault,
      vaultSettings,
    });
    if (payload === latestConfigJsonRef.current) return;
    latestConfigJsonRef.current = payload;
    configDirtyRef.current = true;
    const t = setTimeout(() => {
      configDirtyRef.current = false;
      void run(["auth-analyzer", "save"], { project, stdin: payload }).catch(() => {});
    }, 350);
    return () => clearTimeout(t);
  }, [dbLoaded, project, sessions, filters, settings, columns, configOpen, tableOpen, viewerOpen, activeSessionId, vault, vaultSettings]);

  // Save captured endpoint rows to this project's .bpdb (debounced; Clear writes immediately)
  useEffect(() => {
    if (!dbLoaded) return;
    const payload = JSON.stringify(
      capRowsForStorage(rows, Array.from(processedHistoryIds), nextRowIdRef.current),
    );
    if (payload === latestRowsJsonRef.current) return;
    latestRowsJsonRef.current = payload;
    rowsDirtyRef.current = true;
    if (rowsSaveTimerRef.current) clearTimeout(rowsSaveTimerRef.current);
    rowsSaveTimerRef.current = setTimeout(() => {
      rowsSaveTimerRef.current = null;
      rowsDirtyRef.current = false;
      void run(["auth-analyzer", "save-rows"], { project, stdin: payload }).catch(() => {});
    }, 600);
    return () => {
      if (rowsSaveTimerRef.current) {
        clearTimeout(rowsSaveTimerRef.current);
        rowsSaveTimerRef.current = null;
      }
    };
  }, [dbLoaded, project, rows, processedHistoryIds]);

  // Immediately flush any pending debounced Auth Analyzer writes before backups or project close.
  useEffect(() => {
    const onFlush = (e: Event) => {
      const ce = e as CustomEvent<{ project?: string; promises?: Promise<unknown>[] }>;
      if (ce.detail?.project && ce.detail.project !== project) return;
      if (rowsSaveTimerRef.current) {
        clearTimeout(rowsSaveTimerRef.current);
        rowsSaveTimerRef.current = null;
      }
      if (configDirtyRef.current && latestConfigJsonRef.current) {
        configDirtyRef.current = false;
        const p = run(["auth-analyzer", "save"], { project, stdin: latestConfigJsonRef.current })
          .then(() => {})
          .catch(() => {});
        ce.detail?.promises?.push(p);
      }
      if (rowsDirtyRef.current && latestRowsJsonRef.current) {
        rowsDirtyRef.current = false;
        const p = run(["auth-analyzer", "save-rows"], { project, stdin: latestRowsJsonRef.current })
          .then(() => {})
          .catch(() => {});
        ce.detail?.promises?.push(p);
      }
    };
    window.addEventListener("brainproxy:flush-project", onFlush);
    return () => window.removeEventListener("brainproxy:flush-project", onFlush);
  }, [project]);

  const askForTokenInput = useCallback((sessionName: string, tokenName: string): Promise<string | null> => {
    return new Promise((resolve) => {
      const item: TokenPromptItem = {
        id: nextPromptIdRef.current++,
        title: "Parameter Prompt for Input",
        label: `Session "${sessionName}" — Enter value for parameter "${tokenName}"`,
        initialValue: "",
        resolve,
      };
      setTokenPromptQueue((prev) => [...prev, item]);
    });
  }, []);

  const settleTokenPrompt = useCallback(
    (item: TokenPromptItem, value: string | null) => {
      if (settledPromptIds.has(item.id)) return;
      settledPromptIds.add(item.id);
      item.resolve(value);
      setTokenPromptQueue((prev) => prev.filter((x) => x.id !== item.id));
    },
    [settledPromptIds],
  );

  // Load engagement scope (include + exclude) whenever view becomes active or analyzer starts
  useEffect(() => {
    if (!active) return;
    run<{ engagement?: { include?: string[]; exclude?: string[] } }>(["engagement", "show"])
      .then((d) => {
        setScopeHosts(d.engagement?.include ?? []);
        setScopeExcludes(d.engagement?.exclude ?? []);
      })
      .catch(() => {
        setScopeHosts([]);
        setScopeExcludes([]);
      });
  }, [active, analyzerState]);

  const hasAnySyncRules = useMemo(
    () => sessions.some((s) => s.autoSyncList.length > 0),
    [sessions],
  );

  // Poll proxy history when analyzer is listening OR any Live Proxy Sync rules are configured
  const shouldPollHistory =
    analyzerState === "running-all" || analyzerState === "running-manual" || hasAnySyncRules;
  const isActivelyRunning = analyzerState === "running-all" || analyzerState === "running-manual";
  const lastPollHistoryIdRef = useRef<number>(0);
  const pollInitializedRef = useRef<boolean>(false);
  useEffect(() => {
    lastPollHistoryIdRef.current = 0;
    pollInitializedRef.current = false;
    syncedHistoryIdsRef.current.clear();
  }, [project]);

  const [historyData] = usePoll<{ items: HistoryItem[] }>(
    async () => {
      if (!pollInitializedRef.current) {
        const maxRow = await run<{ rows?: Array<{ max_id: number | null }> }>([
          "query",
          "SELECT max(id) AS max_id FROM history",
          "--shape",
          "objects",
        ]).catch(() => ({ rows: [] }));
        const currentMax = maxRow.rows?.[0]?.max_id ?? 0;
        lastPollHistoryIdRef.current = Math.max(0, currentMax - 100);
        pollInitializedRef.current = true;
      }
      const d = await run<{ items: HistoryItem[] }>([
        "history",
        "list",
        "--after",
        String(lastPollHistoryIdRef.current),
        "--limit",
        "300",
      ]);
      if (d.items && d.items.length > 0) {
        const maxId = Math.max(...d.items.map((i) => i.id));
        if (maxId > lastPollHistoryIdRef.current) lastPollHistoryIdRef.current = maxId;
      }
      return d;
    },
    isActivelyRunning ? 2000 : 3500,
    shouldPollHistory,
  );

  const syncFromTrafficHistory = useCallback(
    async (opts?: {
      silent?: boolean;
      onlyUnseen?: boolean;
      sessionsOverride?: AuthSession[];
      itemsOverride?: HistoryItem[];
    }) => {
      if (syncInFlightRef.current && opts?.onlyUnseen) return;
      const targetSessions = opts?.sessionsOverride ?? sessionsRef.current;
      const totalRules = targetSessions.reduce((acc, s) => acc + s.autoSyncList.length, 0);
      if (totalRules === 0) {
        if (!opts?.silent) app.toast("No Live Proxy Sync rules configured.");
        return;
      }

      // Fast path for incremental live ticks: if we already have the newly arrived metadata rows,
      // pre-filter to unseen proxy IDs that can match a sync rule before touching SQLite.
      let specificIds: number[] | null = null;
      if (opts?.onlyUnseen && opts?.itemsOverride) {
        const candidateIds: number[] = [];
        for (const item of opts.itemsOverride) {
          if (syncedHistoryIdsRef.current.has(item.id)) continue;
          if (!canCandidateMatchAnySyncRule({ source: item.source, url: item.url, tags: item.tags }, targetSessions)) {
            syncedHistoryIdsRef.current.add(item.id);
            continue;
          }
          candidateIds.push(item.id);
        }
        if (candidateIds.length === 0) return;
        specificIds = candidateIds.slice(-250);
      }

      syncInFlightRef.current = true;
      if (!opts?.silent) setSyncingNow(true);
      try {
        // Only read req_headers (small JSON [[name, value], ...]) — never giant request BLOB bodies.
        const sql = specificIds
          ? `SELECT id, source, url, tags, req_headers FROM history WHERE id IN (${specificIds.join(",")}) ORDER BY id DESC`
          : "SELECT id, source, url, tags, req_headers FROM history WHERE source = 'proxy' ORDER BY id DESC LIMIT 250";
        const qRes = await run<{
          rows?: Array<{
            id: number;
            source: string;
            url: string;
            tags: string | string[];
            req_headers: string | Array<[string, string]>;
          }>;
        }>(["query", sql, "--shape", "objects"]).catch(() => ({ rows: [] }));

        const queryRows = qRes.rows ?? [];
        const nowStr = new Date().toLocaleTimeString();

        if (queryRows.length > 0) {
          let working = targetSessions;
          const resolved = new Set<string>();
          const updates: ReturnType<typeof extractLiveProxySyncFromRequest>["updates"] = [];

          for (const item of queryRows) {
            let headerPairs: Array<[string, string]> = [];
            try {
              const parsed =
                typeof item.req_headers === "string"
                  ? JSON.parse(item.req_headers || "[]")
                  : item.req_headers;
              if (Array.isArray(parsed)) headerPairs = parsed;
            } catch {
              headerPairs = [];
            }
            if (headerPairs.length === 0) continue;
            const rawReq =
              "GET / HTTP/1.1\r\n" +
              headerPairs.map(([k, v]) => `${k}: ${v}`).join("\r\n") +
              "\r\n\r\n";

            let parsedTags: string[] = [];
            try {
              parsedTags = Array.isArray(item.tags)
                ? item.tags
                : typeof item.tags === "string"
                  ? JSON.parse(item.tags || "[]")
                  : [];
            } catch {
              parsedTags = [];
            }

            if (opts?.onlyUnseen) {
              if (syncedHistoryIdsRef.current.has(item.id)) continue;
              syncedHistoryIdsRef.current.add(item.id);
              if (!canCandidateMatchAnySyncRule({ source: item.source, url: item.url, tags: parsedTags }, working)) {
                continue;
              }
              const res = extractLiveProxySyncFromRequest(rawReq, item.url, working, nowStr, parsedTags);
              if (res.updates.length > 0) {
                working = res.sessions;
                for (const u of res.updates) updates.push(u);
              }
            } else {
              syncedHistoryIdsRef.current.add(item.id);
              const pendingSessions = working
                .map((s) => ({
                  ...s,
                  autoSyncList: s.autoSyncList.filter((r) => !resolved.has(`${s.id}:${r.id}`)),
                }))
                .filter((s) => s.autoSyncList.length > 0);
              if (pendingSessions.length === 0) break;
              if (!canCandidateMatchAnySyncRule({ source: item.source, url: item.url, tags: parsedTags }, pendingSessions)) {
                continue;
              }
              const res = extractLiveProxySyncFromRequest(rawReq, item.url, pendingSessions, nowStr, parsedTags);
              for (const m of res.matchedRules) resolved.add(`${m.sessionId}:${m.ruleId}`);
              for (const u of res.updates) updates.push(u);
              if (res.updates.length > 0) {
                // Merge updates back into full `working` list so Session 2+ rules are never dropped.
                working = applyLiveSyncUpdates(working, res.updates);
              }
            }
          }

          if (updates.length > 0) {
            setSessions((prev) => applyLiveSyncUpdates(prev, updates));
            if (!opts?.silent) {
              app.toast(`Synced ${updates.length} token${updates.length === 1 ? "" : "s"} from Proxy Traffic`);
            }
          } else if (!opts?.silent) {
            app.toast(
              resolved.size > 0
                ? "Live Proxy Sync: tokens are already up to date with latest Traffic."
                : "Live Proxy Sync: no matching requests found in recent Proxy Traffic.",
            );
          }
        } else if (!opts?.silent) {
          app.toast("No Proxy Traffic recorded yet.");
        }
      } catch (e: any) {
        if (!opts?.silent) app.toast(`Live Proxy Sync failed: ${e?.message ?? "error"}`, "error");
      } finally {
        syncInFlightRef.current = false;
        if (!opts?.silent) setSyncingNow(false);
      }
    },
    [app],
  );

  const saveRowsToVault = useCallback(
    (targetRows: AuthRequestRow[]) => {
      if (targetRows.length === 0) return;
      const now = Date.now();
      const baselines: StoredEndpointBaseline[] = targetRows.map((row, i) => ({
        id: `vault-${now}-${i}-${Math.random().toString(36).slice(2, 7)}`,
        endpointKey: getEndpointKey(row.method, row.url),
        method: row.method,
        url: row.url,
        host: row.host,
        path: row.path,
        storedAt: new Date().toISOString(),
        originalStatus: row.originalStatus,
        originalLength: row.originalLength,
        rawRequest: row.rawRequest,
        rawResponse: row.rawResponse,
        responses: structuredClone(row.responses),
        comment: row.comment,
      }));
      setVault((prev) => {
        const next = [...prev];
        for (const b of baselines) {
          const existingIdx = next.findIndex((v) => v.endpointKey === b.endpointKey);
          if (existingIdx >= 0) {
            const existing = next[existingIdx];
            next[existingIdx] = {
              ...b,
              originalStatus: b.originalStatus !== null ? b.originalStatus : existing.originalStatus,
              originalLength: b.originalLength !== null ? b.originalLength : existing.originalLength,
              rawResponse: b.rawResponse ? b.rawResponse : existing.rawResponse,
              responses: Object.keys(b.responses).length > 0 ? b.responses : existing.responses,
            };
          } else {
            next.unshift(b);
          }
        }
        return next;
      });
      if (baselines.length === 1) {
        app.toast(`Saved "${baselines[0].endpointKey}" to Baseline Vault`);
      } else {
        app.toast(`Saved ${baselines.length} endpoints to Baseline Vault`);
      }
    },
    [app],
  );

  const saveRowToVault = useCallback(
    (row: AuthRequestRow, customComment?: string) => {
      saveRowsToVault([customComment !== undefined ? { ...row, comment: customComment } : row]);
    },
    [saveRowsToVault],
  );

  const analyzeEntry = useCallback(
    async (candidate: HistoryItem, manualBypassFilter = false) => {
      const curState = analyzerStateRef.current;
      const curFilters = filtersRef.current;
      const curSettings = settingsRef.current;

      // Always check Live Proxy Sync on incoming proxy traffic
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
            const syncRes = extractLiveProxySyncFromRequest(
              rawReq,
              candidate.url,
              sessionsRef.current,
              new Date().toLocaleTimeString(),
              candidate.tags,
            );
            if (syncRes.updates.length > 0) {
              setSessions((prev) => applyLiveSyncUpdates(prev, syncRes.updates));
            }
          } catch {
            /* ignore */
          }
        }
        return;
      }

      if (!manualBypassFilter || curSettings.applyFilterOnManualRepeat) {
        const failedFilter = evaluateGlobalFilters(
          candidate,
          curFilters,
          scopeHostsRef.current,
          scopeExcludesRef.current,
          isUrlInScopeRef.current,
        );
        if (failedFilter) {
          setFilterCounts((c) => ({ ...c, [failedFilter]: c[failedFilter] + 1 }));
          // Still evaluate Live Proxy Sync on filtered proxy traffic if it matches trigger rules
          const hasSyncRules = sessionsRef.current.some((s) => s.autoSyncList.length > 0);
          if (hasSyncRules && candidate.source.toLowerCase() === "proxy") {
            try {
              const det = await ensureDetail();
              const syncRes = extractLiveProxySyncFromRequest(
                bodyText(det.request),
                candidate.url,
                sessionsRef.current,
                new Date().toLocaleTimeString(),
                candidate.tags,
              );
              if (syncRes.updates.length > 0) {
                setSessions((prev) => applyLiveSyncUpdates(prev, syncRes.updates));
              }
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

        // Trigger Live Proxy Sync on incoming proxy request
        let workingSessions = sessionsRef.current;
        if (candidate.source.toLowerCase() === "proxy") {
          const syncRes = extractLiveProxySyncFromRequest(
            rawReq,
            candidate.url,
            workingSessions,
            new Date().toLocaleTimeString(),
            candidate.tags,
          );
          if (syncRes.updates.length > 0) {
            workingSessions = syncRes.sessions;
            setSessions((prev) => applyLiveSyncUpdates(prev, syncRes.updates));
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
            const sessLen = resp ? sessBody.length : null;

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

            recordLoggerEntry({
              tool: "Auth Analyzer",
              method: candidate.method,
              url: candidate.url,
              status: sessStatus,
              length: sessLen,
              durationMs: sendRes.duration_ms ?? 0,
              inScope: app.isUrlInScope(candidate.url),
              isSessionHandling: true,
              comment: `Session "${sess.name}" (${bypassStatus})`,
              rawRequest: modifiedReq,
              rawResponse: sessRawResp,
            });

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
        if (pendingVaultUpdatesRef.current.has(candidate.id)) {
          pendingVaultUpdatesRef.current.delete(candidate.id);
          saveRowToVault(newRow);
        }
      } catch {
        /* ignore transient history fetch errors */
      } finally {
        setPendingCount((n) => Math.max(0, n - 1));
      }
    },
    [askForTokenInput, saveRowToVault],
  );

  const pumpQueue = useCallback(() => {
    const limit = effectiveConcurrency(settingsRef.current, sessionsRef.current);
    while (activeWorkersRef.current < limit && taskQueueRef.current.length > 0) {
      const next = taskQueueRef.current.shift()!;
      activeWorkersRef.current += 1;
      void analyzeEntry(next.item, next.manualBypassFilter).finally(() => {
        activeWorkersRef.current = Math.max(0, activeWorkersRef.current - 1);
        pumpQueue();
      });
    }
  }, [analyzeEntry]);

  const enqueueAnalysis = useCallback(
    (item: HistoryItem, manualBypassFilter = false) => {
      const curFilters = filtersRef.current;
      const curSettings = settingsRef.current;
      if (!manualBypassFilter || curSettings.applyFilterOnManualRepeat) {
        const failedFilter = evaluateGlobalFilters(
          item,
          curFilters,
          scopeHostsRef.current,
          scopeExcludesRef.current,
          isUrlInScopeRef.current,
        );
        if (failedFilter) {
          setFilterCounts((c) => ({ ...c, [failedFilter]: c[failedFilter] + 1 }));
          return;
        }
      }
      if (!manualBypassFilter && vaultRef.current.length > 0) {
        const epKey = getEndpointKey(item.method, item.url);
        const matched = vaultRef.current.find((v) => v.endpointKey === epKey);
        if (matched) {
          if (vaultSettingsRef.current.duplicateHandling === "queue") {
            const queueItem: ConfirmQueueItem = {
              id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              candidate: item,
              matchedBaseline: matched,
              enqueuedAt: new Date().toLocaleTimeString(),
            };
            setConfirmQueue((prev) => {
              if (prev.some((p) => p.candidate.id === item.id)) return prev;
              return [...prev, queueItem];
            });
            return;
          } else if (vaultSettingsRef.current.autoReplaceOnRun) {
            pendingVaultUpdatesRef.current.add(item.id);
          }
        }
      }
      taskQueueRef.current.push({ item, manualBypassFilter });
      pumpQueue();
    },
    [pumpQueue],
  );

  // Handle cross-tool handoff (sendToAuthAnalyzer)
  const lastAuthInputKeyRef = useRef<number>(0);
  useEffect(() => {
    const input = app.authAnalyzerInput;
    if (!input || input.key === lastAuthInputKeyRef.current) return;
    lastAuthInputKeyRef.current = input.key;
    run<HistoryEntry>(["history", "show", String(input.historyId), MAX_BODY])
      .then((entry) => {
        if (entry?.entry) {
          enqueueAnalysis(entry.entry, true);
          app.toast(`Sent request #${entry.id} to Auth Analyzer`, "info", () => app.setTab("authAnalyzer"));
        }
      })
      .catch((e) => {
        app.toast(`Failed to send to Auth Analyzer: ${e.message}`, "error");
      });
  }, [app.authAnalyzerInput, enqueueAnalysis, app]);

  const handleAcceptConfirmItem = useCallback(
    (item: ConfirmQueueItem, replaceBaseline: boolean) => {
      setConfirmQueue((prev) => prev.filter((q) => q.id !== item.id));
      if (replaceBaseline) {
        pendingVaultUpdatesRef.current.add(item.candidate.id);
      }
      taskQueueRef.current.push({ item: item.candidate, manualBypassFilter: true });
      pumpQueue();
    },
    [pumpQueue],
  );

  const handleRejectConfirmItem = useCallback((item: ConfirmQueueItem) => {
    setConfirmQueue((prev) => prev.filter((q) => q.id !== item.id));
  }, []);

  const handleAcceptAllConfirm = useCallback(
    (replaceBaseline: boolean) => {
      setConfirmQueue((prev) => {
        for (const item of prev) {
          if (replaceBaseline) {
            pendingVaultUpdatesRef.current.add(item.candidate.id);
          }
          taskQueueRef.current.push({ item: item.candidate, manualBypassFilter: true });
        }
        pumpQueue();
        return [];
      });
    },
    [pumpQueue],
  );

  const handleRejectAllConfirm = useCallback(() => {
    setConfirmQueue([]);
  }, []);

  // Continuously run Live Proxy Sync on newly arrived Proxy Traffic (even when stopped/paused or filtered)
  useEffect(() => {
    if (!dbLoaded || !hasAnySyncRules || !historyData?.items?.length) return;
    void syncFromTrafficHistory({
      silent: true,
      onlyUnseen: true,
      itemsOverride: historyData.items,
    });
  }, [dbLoaded, hasAnySyncRules, historyData, syncFromTrafficHistory]);

  // Initial backfill from existing Proxy Traffic once project config loads
  const initialSyncDoneRef = useRef(false);
  useEffect(() => {
    if (!dbLoaded || initialSyncDoneRef.current) return;
    initialSyncDoneRef.current = true;
    if (sessionsRef.current.some((s) => s.autoSyncList.length > 0)) {
      void syncFromTrafficHistory({ silent: true, onlyUnseen: false });
    }
  }, [dbLoaded, syncFromTrafficHistory]);

  // Process newly arrived history entries while running
  useEffect(() => {
    if ((analyzerState !== "running-all" && analyzerState !== "running-manual") || !historyData?.items) return;
    // Iterate chronologically (oldest unseen first) so dynamic tokens extract in order
    const ordered = [...historyData.items].sort((a, b) => a.id - b.id);
    for (const h of ordered) {
      if (!processedHistoryIds.has(h.id)) {
        processedHistoryIds.add(h.id);
        enqueueAnalysis(h);
      }
    }
  }, [historyData, analyzerState, enqueueAnalysis, processedHistoryIds]);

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

  const autoSetParametersForRow = (row: AuthRequestRow) => {
    if (!activeSession) {
      app.toast("Select a session first.", "error");
      return;
    }
    const res = autoDetectParametersFromRequest(
      row.rawRequest,
      row.url,
      activeSession.tokens,
      settings.autoSetParamStaticPatterns,
      settings.autoSetParamDynamicPatterns,
    );
    if (res.added.length === 0) {
      app.toast(`No new parameters matched Static/Dynamic patterns for "${activeSession.name}".`);
      return;
    }
    updateActiveSession((s) => ({ ...s, tokens: res.tokens }));
    app.toast(
      `Added ${res.added.length} parameter(s) to "${activeSession.name}": ${res.added.map((t) => t.name).join(", ")}`,
    );
  };

  const resetTokenValue = (sessionId: string, tok: TokenConfig) => {
    setSessions((prev) =>
      prev.map((s) =>
        s.id === sessionId
          ? {
              ...s,
              tokens: s.tokens.map((t) =>
                t.id === tok.id ? { ...t, currentValue: null, lastExtractedAt: null, sourceHistoryId: null } : t,
              ),
            }
          : s,
      ),
    );
    app.toast(`Cleared cached value for "${tok.name}". Re-run traffic to capture a fresh value.`);
  };

  const openRowMenu = (e: React.MouseEvent, row: AuthRequestRow) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedRowId(row.id);
    const effectiveSelectedIds = selectedRowIds.includes(row.id) ? selectedRowIds : [row.id];
    if (!selectedRowIds.includes(row.id)) {
      setSelectedRowIds([row.id]);
    }
    const targetRows = rows.filter((r) => effectiveSelectedIds.includes(r.id));
    const markedRows = rows.filter((r) => r.marked);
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
      {
        label:
          targetRows.length > 1
            ? `Save ${targetRows.length} Selected to Vault`
            : "Save to Vault (Store Baseline)",
        action: () => saveRowsToVault(targetRows.length > 0 ? targetRows : [row]),
      },
      ...(markedRows.length > 0 && (markedRows.length > 1 || markedRows[0]?.id !== row.id)
        ? [
            {
              label: `Save Marked Rows to Vault (${markedRows.length})`,
              action: () => saveRowsToVault(markedRows),
            } satisfies MenuItem,
          ]
        : []),
      "-",
      {
        label: "Repeat Request",
        action: () => {
          enqueueAnalysis(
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
        label: `Auto Set Parameters (${activeSession?.name ?? "Session"})`,
        disabled: !activeSession || !isStopped,
        action: () => autoSetParametersForRow(row),
      },
      "-",
      {
        label: "Send Original to Replay",
        shortcut: "Ctrl+R",
        action: () =>
          app.sendToRepeater({
            raw: row.rawRequest,
            target: originOf(row.url),
            title: `Auth #${row.id}`,
          }),
      },
      ...organiserMenuItems(
        app.organiser.collections,
        (collectionId) =>
          app.sendToOrganiser({
            rawRequest: row.rawRequest,
            rawResponse: row.rawResponse,
            target: originOf(row.url),
            url: row.url,
            tool: "Auth Analyzer",
            statusCode: row.originalStatus ?? null,
            length: row.originalLength ?? null,
            collectionId,
          }),
        "Send Original to Organiser",
      ),
      ...sessions
        .filter((s) => Boolean(row.responses[s.id]?.rawRequest))
        .flatMap((s) => [
          {
            label: `Send "${s.name}" Request to Replay`,
            action: () =>
              app.sendToRepeater({
                raw: row.responses[s.id].rawRequest,
                target: originOf(row.url),
                title: `Auth #${row.id} (${s.name})`,
              }),
          },
          {
            label: `Send "${s.name}" Request to Organiser`,
            action: () =>
              app.sendToOrganiser({
                rawRequest: row.responses[s.id].rawRequest,
                rawResponse: row.responses[s.id].rawResponse ?? "",
                target: originOf(row.url),
                url: row.url,
                tool: `Auth Analyzer (${s.name})`,
                statusCode: row.responses[s.id].statusCode ?? null,
                length: row.responses[s.id].length ?? null,
              }),
          },
        ]),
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

  interface AaColDef {
    key: string;
    label: string;
    defaultWidth: number;
    align?: "right" | "center";
    hdrClass?: string;
    hdrStyle?: CSSProperties;
    hdrTitle?: string;
    expandBtn?: ReactNode;
    sortValue: (row: AuthRequestRow) => string | number | null | undefined;
    render: (row: AuthRequestRow) => ReactNode;
    cellClass?: (row: AuthRequestRow) => string | undefined;
    cellStyle?: CSSProperties;
    cellTitle?: (row: AuthRequestRow) => string | undefined;
  }

  const allAaCols = useMemo<AaColDef[]>(() => {
    const list: AaColDef[] = [];
    if (columns.id) {
      list.push({
        key: "id",
        label: "ID",
        defaultWidth: 58,
        sortValue: (r) => r.id,
        cellClass: () => "mono",
        render: (r) => (
          <>
            {r.marked ? "★ " : ""}
            {r.id}
          </>
        ),
      });
    }
    if (columns.method) {
      list.push({
        key: "method",
        label: "Method",
        defaultWidth: 72,
        sortValue: (r) => r.method,
        render: (r) => <span className="method">{r.method}</span>,
      });
    }
    if (columns.host) {
      list.push({
        key: "host",
        label: "Host",
        defaultWidth: 160,
        sortValue: (r) => r.host,
        cellClass: () => "ellipsis",
        cellTitle: (r) => r.host,
        render: (r) => r.host,
      });
    }
    if (columns.path) {
      list.push({
        key: "path",
        label: "Path",
        defaultWidth: 320,
        sortValue: (r) => r.path,
        cellClass: () => "ellipsis mono",
        cellTitle: (r) => r.url,
        render: (r) => r.path,
      });
    }
    if (columns.origCode) {
      list.push({
        key: "origCode",
        label: "Code",
        defaultWidth: 74,
        align: "right",
        hdrClass: "aa-expandable-hdr",
        expandBtn:
          columns.sessionCode && sessions.length > 0 ? (
            <button
              type="button"
              className={`aa-col-expand-btn ${sessionCodeExpanded ? "active" : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                setSessionCodeExpanded((v) => !v);
              }}
              title={sessionCodeExpanded ? "Collapse session code columns" : "Expand all session code columns"}
              aria-label={sessionCodeExpanded ? "Collapse session code columns" : "Expand all session code columns"}
            >
              {sessionCodeExpanded ? "▾" : "▸"}
            </button>
          ) : undefined,
        sortValue: (r) => r.originalStatus ?? -1,
        cellClass: (r) => `right ${statusClass(r.originalStatus)}`,
        render: (r) => r.originalStatus ?? "—",
      });
    }
    if (columns.sessionCode && (sessionCodeExpanded || !columns.origCode)) {
      for (const s of sessions) {
        list.push({
          key: `sc:${s.id}`,
          label: `${s.name} Code`,
          defaultWidth: 92,
          align: "right",
          hdrClass: "aa-session-col-hdr",
          hdrStyle: {
            color: s.color,
            borderTop: `2px solid ${s.color}`,
            backgroundColor: `color-mix(in srgb, ${s.color} 12%, var(--panel-2))`,
          },
          hdrTitle: `Session ${s.name} HTTP Status Code`,
          sortValue: (r) => r.responses[s.id]?.status ?? -1,
          cellClass: (r) => `right ${statusClass(r.responses[s.id]?.status ?? null)} aa-session-col-cell`,
          cellStyle: { backgroundColor: `color-mix(in srgb, ${s.color} 4%, transparent)` },
          render: (r) => r.responses[s.id]?.status ?? "—",
        });
      }
    }
    if (columns.origLength) {
      list.push({
        key: "origLength",
        label: "Length",
        defaultWidth: 82,
        align: "right",
        hdrClass: "aa-expandable-hdr",
        expandBtn:
          columns.sessionLength && sessions.length > 0 ? (
            <button
              type="button"
              className={`aa-col-expand-btn ${sessionLengthExpanded ? "active" : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                setSessionLengthExpanded((v) => !v);
              }}
              title={sessionLengthExpanded ? "Collapse session length columns" : "Expand all session length columns"}
              aria-label={sessionLengthExpanded ? "Collapse session length columns" : "Expand all session length columns"}
            >
              {sessionLengthExpanded ? "▾" : "▸"}
            </button>
          ) : undefined,
        sortValue: (r) => r.originalLength ?? -1,
        cellClass: () => "right muted",
        render: (r) => r.originalLength ?? "—",
      });
    }
    if (columns.sessionLength && (sessionLengthExpanded || !columns.origLength)) {
      for (const s of sessions) {
        list.push({
          key: `sl:${s.id}`,
          label: `${s.name} Length`,
          defaultWidth: 96,
          align: "right",
          hdrClass: "aa-session-col-hdr",
          hdrStyle: {
            color: s.color,
            borderTop: `2px solid ${s.color}`,
            backgroundColor: `color-mix(in srgb, ${s.color} 12%, var(--panel-2))`,
          },
          hdrTitle: `Session ${s.name} Response Body Length`,
          sortValue: (r) => r.responses[s.id]?.length ?? -1,
          cellClass: () => "right muted aa-session-col-cell",
          cellStyle: { backgroundColor: `color-mix(in srgb, ${s.color} 4%, transparent)` },
          render: (r) => r.responses[s.id]?.length ?? "—",
        });
      }
    }
    if (columns.sessionDiff) {
      for (const s of sessions) {
        list.push({
          key: `sd:${s.id}`,
          label: `${s.name} Diff`,
          defaultWidth: 86,
          align: "right",
          hdrStyle: { color: s.color },
          sortValue: (r) => {
            const resp = r.responses[s.id];
            return r.originalLength != null && resp?.length != null ? r.originalLength - resp.length : Number.MIN_SAFE_INTEGER;
          },
          cellClass: () => "right muted",
          render: (r) => {
            const resp = r.responses[s.id];
            const d = r.originalLength != null && resp?.length != null ? r.originalLength - resp.length : null;
            return d ?? "—";
          },
        });
      }
    }
    if (columns.sessionStatus) {
      for (const s of sessions) {
        list.push({
          key: `ss:${s.id}`,
          label: `${s.name} Status`,
          defaultWidth: 108,
          align: "center",
          hdrStyle: { color: s.color },
          sortValue: (r) => {
            const st = r.responses[s.id]?.bypassStatus ?? "NA";
            return st === "SAME" ? 3 : st === "SIMILAR" ? 2 : st === "DIFFERENT" ? 1 : 0;
          },
          cellClass: () => "center",
          cellTitle: (r) => r.responses[s.id]?.infoText || r.responses[s.id]?.error,
          render: (r) => {
            const st = r.responses[s.id]?.bypassStatus ?? "NA";
            return <span className={bypassBadgeClass(st)}>{st === "NA" ? "N/A" : st}</span>;
          },
        });
      }
    }
    if (columns.comment) {
      list.push({
        key: "comment",
        label: "Comment",
        defaultWidth: 160,
        sortValue: (r) => r.comment,
        cellClass: () => "ellipsis note",
        cellTitle: (r) => r.comment,
        render: (r) => r.comment,
      });
    }
    return list;
  }, [columns, sessions, sessionCodeExpanded, sessionLengthExpanded]);

  const orderedAaCols = useMemo(
    () => resolveOrderedColumns(allAaCols, { order: aaColOrder, hidden: aaHiddenCols }).visible,
    [allAaCols, aaColOrder, aaHiddenCols],
  );

  const sortedFilteredRows = useMemo(() => {
    const col = allAaCols.find((c) => c.key === aaSort.key);
    if (!col) return filteredRows;
    const dir = aaSort.desc ? -1 : 1;
    return [...filteredRows].sort((a, b) => {
      const av = col.sortValue(a);
      const bv = col.sortValue(b);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
      return String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: "base" }) * dir;
    });
  }, [filteredRows, allAaCols, aaSort]);

  const toggleAaSort = (key: string) => {
    setAaSort((prev) => {
      const next = prev.key === key ? { key, desc: !prev.desc } : { key, desc: false };
      saveAaTablePref({ sort: next });
      return next;
    });
  };

  const startAaResize = (key: string, defaultWidth: number, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const startW = aaWidthsRef.current[key] ?? defaultWidth;
    let latestW = startW;
    const move = (ev: MouseEvent) => {
      latestW = Math.max(40, Math.round(startW + ev.clientX - startX));
      setAaColWidths((prev) => ({ ...prev, [key]: latestW }));
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      saveAaTablePref({ widths: { ...aaWidthsRef.current, [key]: latestW } });
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const autoFitAaColumn = (col: AaColDef) => {
    const samples = sortedFilteredRows.slice(0, 80).map((r) => col.sortValue(r));
    const fitted = estimateAutoFitWidth(col.label, samples, 48, 520);
    const nextWidths = { ...aaWidthsRef.current, [col.key]: fitted };
    setAaColWidths(nextWidths);
    saveAaTablePref({ widths: nextWidths });
  };

  const openAaHeaderMenu = (col: AaColDef, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const hiddenSet = new Set(aaHiddenCols);
    const visibleCount = orderedAaCols.length;
    const items: MenuEntry[] = [
      {
        label: "Sort ascending",
        action: () => {
          const next = { key: col.key, desc: false };
          setAaSort(next);
          saveAaTablePref({ sort: next });
        },
      },
      {
        label: "Sort descending",
        action: () => {
          const next = { key: col.key, desc: true };
          setAaSort(next);
          saveAaTablePref({ sort: next });
        },
      },
      {
        label: "Auto-fit column width",
        action: () => autoFitAaColumn(col),
      },
      "-",
      ...allAaCols.map((c) => {
        const isShown = !hiddenSet.has(c.key);
        return {
          label: `${isShown ? "✓ " : "   "}${c.label}`,
          disabled: isShown && visibleCount <= 1,
          action: () => {
            const nextHidden = toggleHiddenKey(
              allAaCols.map((x) => x.key),
              aaHiddenCols,
              c.key,
            );
            setAaHiddenCols(nextHidden);
            saveAaTablePref({ hidden: nextHidden });
          },
        };
      }),
      "-",
      {
        label: "Reset columns (order, widths & visibility)",
        action: () => {
          setAaColOrder([]);
          setAaColWidths({});
          setAaHiddenCols([]);
          setAaSort({ key: "id", desc: true });
          app.resetTablePref(AA_TABLE_ID);
        },
      },
    ];
    openMenu(e, items);
  };

  const renderRequestTable = () => (
    <div className="aa-table-wrap">
      <table className="aa-table aa-table-fixed">
        <colgroup>
          {orderedAaCols.map((c) => (
            <col key={c.key} style={{ width: aaColWidths[c.key] ?? c.defaultWidth }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {orderedAaCols.map((col) => {
              const isSorted = aaSort.key === col.key;
              const isDragging = aaDragKey === col.key;
              const dropSide = aaDropTarget && aaDropTarget.key === col.key ? aaDropTarget.side : null;
              return (
                <th
                  key={col.key}
                  draggable
                  className={[
                    col.align ?? "",
                    col.hdrClass ?? "",
                    "aa-th-interactive",
                    isDragging ? "dragging" : "",
                    dropSide === "before" ? "drop-before" : "",
                    dropSide === "after" ? "drop-after" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  style={{ width: aaColWidths[col.key] ?? col.defaultWidth, ...col.hdrStyle }}
                  title={col.hdrTitle ? `${col.hdrTitle} — click to sort, drag to reorder, right-click for options` : `${col.label} — click to sort, drag to reorder, right-click for options`}
                  onClick={() => toggleAaSort(col.key)}
                  onContextMenu={(e) => openAaHeaderMenu(col, e)}
                  onDragStart={(e) => {
                    setAaDragKey(col.key);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", col.key);
                  }}
                  onDragOver={(e) => {
                    if (!aaDragKey || aaDragKey === col.key) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    const rect = e.currentTarget.getBoundingClientRect();
                    const side = e.clientX - rect.left < rect.width / 2 ? "before" : "after";
                    setAaDropTarget((cur) => (cur && cur.key === col.key && cur.side === side ? cur : { key: col.key, side }));
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (aaDragKey && aaDragKey !== col.key) {
                      const currentKeys = allAaCols.map((c) => c.key);
                      const baseOrder = aaColOrder.length > 0 ? aaColOrder : currentKeys;
                      const merged = [...baseOrder.filter((k) => currentKeys.includes(k)), ...currentKeys.filter((k) => !baseOrder.includes(k))];
                      const nextOrder = reorderColumnKeys(merged, aaDragKey, col.key, aaDropTarget?.side ?? "before");
                      setAaColOrder(nextOrder);
                      saveAaTablePref({ order: nextOrder });
                    }
                    setAaDragKey(null);
                    setAaDropTarget(null);
                  }}
                  onDragEnd={() => {
                    setAaDragKey(null);
                    setAaDropTarget(null);
                  }}
                >
                  <span className="aa-hdr-content">
                    <span className="ellipsis">{col.label}</span>
                    {isSorted && <span className="sort">{aaSort.desc ? "↓" : "↑"}</span>}
                    {col.expandBtn}
                  </span>
                  <span
                    className="resize"
                    onMouseDown={(e) => startAaResize(col.key, col.defaultWidth, e)}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      autoFitAaColumn(col);
                    }}
                    title="Drag to resize · Double-click to auto-fit"
                  />
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sortedFilteredRows.map((row, rowIdx) => {
            const sel = row.id === selectedRowId || selectedRowIds.includes(row.id);
            return (
              <tr
                key={row.id}
                className={`${sel ? "selected" : ""} ${row.marked ? "aa-marked" : ""}`}
                onClick={(e) => {
                  if (e.shiftKey && selectedRowId != null) {
                    const anchorIdx = sortedFilteredRows.findIndex((r) => r.id === selectedRowId);
                    if (anchorIdx >= 0) {
                      const [lo, hi] = anchorIdx < rowIdx ? [anchorIdx, rowIdx] : [rowIdx, anchorIdx];
                      setSelectedRowIds(sortedFilteredRows.slice(lo, hi + 1).map((r) => r.id));
                      return;
                    }
                  }
                  if (e.ctrlKey || e.metaKey) {
                    setSelectedRowId(row.id);
                    setSelectedRowIds((prev) =>
                      prev.includes(row.id) ? prev.filter((id) => id !== row.id) : [...prev, row.id],
                    );
                    return;
                  }
                  setSelectedRowId(row.id);
                  setSelectedRowIds([row.id]);
                }}
                onContextMenu={(e) => openRowMenu(e, row)}
              >
                {orderedAaCols.map((col) => (
                  <td
                    key={col.key}
                    className={col.cellClass?.(row)}
                    style={col.cellStyle}
                    title={col.cellTitle?.(row)}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            );
          })}
          {sortedFilteredRows.length === 0 && (
            <tr>
              <td colSpan={Math.max(1, orderedAaCols.length)} className="muted center" style={{ padding: 36 }}>
                {isStopped
                  ? 'Click "Analyzer Stopped" to start analyzing requests across your configured sessions.'
                  : "Analyzer listening. Browse through the proxy (or Replay requests if Only Proxy Traffic is unchecked)."}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="col fill aa-root">
      {/* Always-visible slim top bar */}
      <div className="aa-topbar">
        <div className="aa-ctrl-group">
          <button
            type="button"
            className="btn small aa-vault-btn"
            onClick={() => {
              setVaultModalTargetId(undefined);
              setShowVaultModal(true);
            }}
            title="Endpoint Baseline Vault — Stored results & reference benchmarks"
          >
            📦 Vault{vault.length > 0 ? ` (${vault.length})` : ""}
          </button>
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
          <ScopeQuickToggle
            active={filters.onlyInScope}
            onToggle={() => setFilters((f) => ({ ...f, onlyInScope: !f.onlyInScope }))}
          />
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
          <button
            type="button"
            className={`btn small aa-confirm-btn ${confirmQueue.length > 0 ? "active" : ""}`}
            onClick={() => setShowConfirmModal(true)}
            title={
              confirmQueue.length > 0
                ? `${confirmQueue.length} duplicate requests waiting for confirmation`
                : `Duplicate Review Queue & Settings (${vaultSettings.duplicateHandling === "direct" ? "Direct Mode" : "Queue Mode"})`
            }
            aria-label="Duplicate Endpoint Confirmation"
          >
            {confirmQueue.length > 0 ? `⚠️ Confirm (${confirmQueue.length})` : "Confirm"}
          </button>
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
            aria-label="Table Filters & Search Options"
          >
            ⏚
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => setShowColumnsModal(true)}
            title="Show / Hide Columns"
            aria-label="Show / Hide Columns"
          >
            ⚙
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => {
              if (rowsSaveTimerRef.current) {
                clearTimeout(rowsSaveTimerRef.current);
                rowsSaveTimerRef.current = null;
              }
              setRows([]);
              setSelectedRowId(null);
              setSelectedRowIds([]);
              const payload = JSON.stringify(
                capRowsForStorage([], Array.from(processedHistoryIds), nextRowIdRef.current),
              );
              latestRowsJsonRef.current = payload;
              rowsDirtyRef.current = false;
              void run(["auth-analyzer", "save-rows"], { project, stdin: payload }).catch(() => {});
            }}
            title="Clear Table (also erases saved rows from project database)"
          >
            Clear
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
        <div className={`aa-config-panel ${!tableOpen && !viewerOpen ? "aa-config-expanded" : ""}`}>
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
                    {s.autoSyncList.some((r) => Boolean(r.currentValue)) && (
                      <span
                        className="aa-sync-ok-dot"
                        title={`Live Proxy Sync active (${s.autoSyncList.filter((r) => Boolean(r.currentValue)).length}/${s.autoSyncList.length} synced)`}
                        aria-label="Live Proxy Synced"
                      />
                    )}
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
                {activeSession.autoSyncList.length > 0 && (
                  <div className="aa-live-sync-summary">
                    <div className="label" style={{ marginBottom: 4 }}>
                      Live Proxy Synced Values
                    </div>
                    {activeSession.autoSyncList.map((sync) => (
                      <div key={sync.id} className="aa-live-token-row">
                        <div className="grow ellipsis small">
                          <strong>{sync.targetTokenName}</strong>{" "}
                          <span className="muted">
                            (Live Sync: {sync.triggerHeaderName || "(any)"}={sync.triggerHeaderValue || "*"}
                            {sync.lastSyncedAt ? ` @ ${sync.lastSyncedAt}` : ""})
                          </span>{" "}
                          = <code className={sync.currentValue ? "s2" : "s4"}>{sync.currentValue || "not synced yet"}</code>
                        </div>
                        <div className="row" style={{ gap: 4 }}>
                          <button
                            type="button"
                            className="btn tiny"
                            disabled={syncingNow}
                            title="Pull latest matching value for this rule from Proxy Traffic"
                            onClick={() => void syncFromTrafficHistory({ silent: false, onlyUnseen: false })}
                          >
                            ↻
                          </button>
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
                      </div>
                    ))}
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
                  <button
                    type="button"
                    className="btn small"
                    disabled={!selectedRow}
                    title={
                      selectedRow
                        ? "Auto-detect parameters from selected request using Static/Dynamic patterns in Settings"
                        : "Select a row in the table first to auto-detect parameters"
                    }
                    onClick={() => {
                      if (selectedRow) autoSetParametersForRow(selectedRow);
                    }}
                  >
                    Auto Set Params
                  </button>
                  <button type="button" className="btn small" onClick={() => setShowMatchReplace(true)}>
                    Match and Replace{activeSession.matchAndReplaceList.length > 0 ? ` (${activeSession.matchAndReplaceList.length})` : ""}
                  </button>
                  <button type="button" className="btn small" onClick={() => setShowAutoSync(true)}>
                    Live Proxy Sync ({activeSession.autoSyncList.length})
                  </button>
                  {activeSession.autoSyncList.length > 0 && (
                    <button
                      type="button"
                      className="btn small"
                      disabled={syncingNow}
                      onClick={() => void syncFromTrafficHistory({ silent: false, onlyUnseen: false })}
                      title="Pull latest matching token values from Proxy Traffic now"
                    >
                      {syncingNow ? "Syncing…" : "Sync Now"}
                    </button>
                  )}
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
                    {activeSession.autoSyncList.length > 0 && (
                      <button
                        type="button"
                        className="btn tiny"
                        disabled={syncingNow}
                        onClick={() => void syncFromTrafficHistory({ silent: false, onlyUnseen: false })}
                        title="Pull latest matching token values from Proxy Traffic now"
                      >
                        {syncingNow ? "Syncing…" : "Sync Now"}
                      </button>
                    )}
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
                          disabled={tok.currentValue === null && !tok.lastExtractedAt && !tok.sourceHistoryId}
                          title="Clear cached value so next intercepted request catches a fresh one"
                          onClick={() => {
                            if (activeSession) resetTokenValue(activeSession.id, tok);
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
                                t.id === tok.id ? { ...t, currentValue: null, lastExtractedAt: null, sourceHistoryId: null } : t,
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
                        (Live Sync: {sync.triggerHeaderName || "(any)"}={sync.triggerHeaderValue || "*"}
                        {sync.lastSyncedAt ? ` @ ${sync.lastSyncedAt}` : ""})
                      </span>{" "}
                      = <code className={sync.currentValue ? "s2" : "s4"}>{sync.currentValue || "not synced yet"}</code>
                    </div>
                    <div className="row" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className="btn tiny"
                        disabled={syncingNow}
                        title="Pull latest matching value for this rule from Proxy Traffic"
                        onClick={() => void syncFromTrafficHistory({ silent: false, onlyUnseen: false })}
                      >
                        ↻
                      </button>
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

      {/* Vertical Split / Collapsible Table & Viewer */}
      {tableOpen && viewerOpen ? (
        <div className="col fill" style={{ overflow: "hidden" }}>
          <Split id="auth-analyzer-main" dir="col" initial={0.5}>
            {/* Top Pane: Request Table */}
            <div className="col fill">
              {renderRequestTable()}
            </div>

            {/* Bottom Pane: Viewer */}
            <div className="col fill aa-viewer-pane">
              {viewerBarOpen && (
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
                  <button
                    type="button"
                    className="btn small aa-collapse-btn"
                    onClick={() => setViewerOpen(false)}
                    title="Collapse bottom viewer to see more of table and settings"
                    aria-expanded={true}
                  >
                    ▾
                  </button>

                  {selectedRow && (
                    <div className="toolbar-end">
                      <span className="muted small mono ellipsis" style={{ maxWidth: 360 }}>
                        #{selectedRow.id} {selectedRow.method} {selectedRow.path}
                      </span>
                    </div>
                  )}
                </div>
              )}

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
                            onOpenPoc={(kind, source) => setPoc({ kind, source })}
                            viewerBarOpen={viewerBarOpen}
                            onToggleViewerBar={toggleViewerBar}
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
                            onOpenPoc={(kind, source) => setPoc({ kind, source })}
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
                          onOpenPoc={(kind, source) => setPoc({ kind, source })}
                          viewerBarOpen={viewerBarOpen}
                          onToggleViewerBar={toggleViewerBar}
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
                  <div className="col center" style={{ gap: 8 }}>
                    <span>Select any row above to inspect Original &amp; Session Requests/Responses or compare responses side-by-side.</span>
                    {!viewerBarOpen && (
                      <button type="button" className="btn small" onClick={toggleViewerBar}>
                        Show Viewer Controls
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </Split>
        </div>
      ) : (
        <div className={tableOpen || viewerOpen || !configOpen ? "col fill" : "col"} style={{ overflow: "hidden", flexShrink: 0 }}>
          {tableOpen && (
            <div className="col fill" style={{ overflow: "hidden" }}>
              {renderRequestTable()}
            </div>
          )}

          {!tableOpen && !viewerOpen && !configOpen && (
            <div className="empty">
              All panels collapsed — click ▸ in the top bar or bottom viewer bar to expand.
            </div>
          )}

          <div className={viewerOpen ? "col fill aa-viewer-pane" : "aa-viewer-collapsed"} style={viewerOpen ? { height: "100%" } : undefined}>
            {(!viewerOpen || viewerBarOpen) && (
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
                <button
                  type="button"
                  className={`btn small aa-collapse-btn ${!viewerOpen ? "on" : ""}`}
                  onClick={() => setViewerOpen((v) => !v)}
                  title={viewerOpen ? "Collapse bottom viewer to see more of table and settings" : "Expand bottom viewer"}
                  aria-expanded={viewerOpen}
                >
                  {viewerOpen ? "▾" : "▸"}
                </button>

                {selectedRow && (
                  <div className="toolbar-end">
                    <span className="muted small mono ellipsis" style={{ maxWidth: 360 }}>
                      #{selectedRow.id} {selectedRow.method} {selectedRow.path}
                    </span>
                  </div>
                )}
              </div>
            )}

            {viewerOpen && (
              selectedRow ? (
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
                            onOpenPoc={(kind, source) => setPoc({ kind, source })}
                            viewerBarOpen={viewerBarOpen}
                            onToggleViewerBar={toggleViewerBar}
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
                            onOpenPoc={(kind, source) => setPoc({ kind, source })}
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
                          onOpenPoc={(kind, source) => setPoc({ kind, source })}
                          viewerBarOpen={viewerBarOpen}
                          onToggleViewerBar={toggleViewerBar}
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
              )
            )}
          </div>
        </div>
      )}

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
          syncing={syncingNow}
          onSaveRules={(rules) => {
            const nextSessions = sessionsRef.current.map((s) =>
              s.id === activeSession.id ? { ...s, autoSyncList: rules } : s,
            );
            setSessions(nextSessions);
            if (rules.length > 0) {
              void syncFromTrafficHistory({ silent: true, onlyUnseen: false, sessionsOverride: nextSessions });
            }
          }}
          onSyncNow={(rules) => {
            const nextSessions = sessionsRef.current.map((s) =>
              s.id === activeSession.id ? { ...s, autoSyncList: rules } : s,
            );
            void syncFromTrafficHistory({ silent: false, onlyUnseen: false, sessionsOverride: nextSessions });
          }}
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

      {showVaultModal && (
        <EndpointVaultModal
          vault={vault}
          sessions={sessions}
          initialSelectedId={vaultModalTargetId}
          onDelete={(id) => setVault((prev) => prev.filter((v) => v.id !== id))}
          onClearAll={() => setVault([])}
          onSendToReplay={(msg) => app.sendToRepeater(msg)}
          onClose={() => setShowVaultModal(false)}
        />
      )}

      {showConfirmModal && (
        <ConfirmQueueModal
          queue={confirmQueue}
          vaultSettings={vaultSettings}
          onUpdateVaultSettings={setVaultSettings}
          onAcceptItem={handleAcceptConfirmItem}
          onRejectItem={handleRejectConfirmItem}
          onAcceptAll={handleAcceptAllConfirm}
          onRejectAll={handleRejectAllConfirm}
          onViewBaseline={(baseline) => {
            setVaultModalTargetId(baseline.id);
            setShowConfirmModal(false);
            setShowVaultModal(true);
          }}
          onClose={() => setShowConfirmModal(false)}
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

      {tokenPromptQueue.length > 0 && (
        <TextPromptModal
          key={tokenPromptQueue[0].id}
          title={
            tokenPromptQueue.length > 1
              ? `${tokenPromptQueue[0].title} (1 of ${tokenPromptQueue.length})`
              : tokenPromptQueue[0].title
          }
          label={tokenPromptQueue[0].label}
          initialValue={tokenPromptQueue[0].initialValue}
          onSubmit={(val) => settleTokenPrompt(tokenPromptQueue[0], val)}
          onClose={() => settleTokenPrompt(tokenPromptQueue[0], null)}
        />
      )}
      {poc && <PocDialog kind={poc.kind} source={poc.source} close={() => setPoc(null)} />}
    </div>
  );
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
  onOpenPoc,
  viewerBarOpen,
  onToggleViewerBar,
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
  onOpenPoc?: (kind: PocKind, source: PocSource) => void;
  viewerBarOpen?: boolean;
  onToggleViewerBar?: () => void;
}) {
  const app = useApp();
  const validTab =
    activeSessionTab === "original" || sessions.some((s) => s.id === activeSessionTab)
      ? activeSessionTab
      : "original";

  const sessResult = validTab !== "original" ? row.responses[validTab] : undefined;
  const sessObj = validTab !== "original" ? sessions.find((s) => s.id === validTab) : undefined;
  const rawText = getPaneText(row, validTab, activeSubTab);
  const reqRaw = getPaneText(row, validTab, "request");
  const respRaw = getPaneText(row, validTab, "response");
  const infoNotice =
    validTab === "original"
      ? activeSubTab === "response" && row.infoText
        ? row.infoText
        : ""
      : sessResult?.infoText || sessResult?.error || "";

  return (
    <div className="col fill" style={{ minHeight: 0 }}>
      <div className="subtabs">
        {onToggleViewerBar && (
          <button
            type="button"
            className={`aa-viewer-bar-toggle${viewerBarOpen ? " open" : ""}`}
            onClick={onToggleViewerBar}
            aria-expanded={Boolean(viewerBarOpen)}
            title={viewerBarOpen ? "Collapse Compare & Diff toolbar" : "Expand Compare View, Sync Tabs & Diff toolbar"}
          >
            {viewerBarOpen ? "▾" : "▸"}
          </button>
        )}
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
          isResponse={activeSubTab === "response"}
          allowRequestTools={activeSubTab === "request"}
          title={
            validTab === "original"
              ? `Original ${activeSubTab === "request" ? "Request" : "Response"}`
              : `${sessObj?.name ?? validTab} ${activeSubTab === "request" ? "Request" : "Response"}`
          }
          target={originOf(row.url)}
          onToast={onToast}
          onSendToDecoder={onSendToDecoder}
          onSendToComparer={onSendToComparer}
          contextMenu={({ isResponse, selection }) =>
            buildMessageContextMenu({
              isResponse,
              onSendToReplay: reqRaw
                ? () =>
                    app.sendToRepeater({
                      title: `${row.method} ${pathOf(row.url)}${sessObj ? ` (${sessObj.name})` : ""}`,
                      target: originOf(row.url),
                      raw: reqRaw,
                    })
                : undefined,
              onSendToOrganiser: reqRaw
                ? (collectionId) =>
                    app.sendToOrganiser({
                      rawRequest: reqRaw,
                      rawResponse: respRaw,
                      target: originOf(row.url),
                      url: row.url,
                      tool: sessObj ? `Auth Analyzer (${sessObj.name})` : "Auth Analyzer",
                      statusCode: validTab === "original" ? row.originalStatus : sessResult?.status ?? null,
                      length: validTab === "original" ? row.originalLength : sessResult?.length ?? null,
                      historyId: row.historyId ?? undefined,
                      collectionId,
                    })
                : undefined,
              organiserCollections: app.organiser.collections,
              mcpConnected: app.mcpConnected,
              mcpHasResponse: Boolean(respRaw),
              onSendToMcp: reqRaw
                ? (mode) =>
                    app.sendToMcp({
                      sourceView: sessObj ? `Auth Analyzer (${sessObj.name})` : "Auth Analyzer",
                      payloadMode: mode,
                      method: row.method,
                      url: row.url,
                      statusCode: validTab === "original" ? row.originalStatus : sessResult?.status ?? null,
                      rawRequest: reqRaw,
                      rawResponse: respRaw,
                      targetOrigin: originOf(row.url),
                      historyId: row.historyId ?? undefined,
                    })
                : undefined,
              onSendToFuzzer:
                !isResponse && reqRaw
                  ? () => app.sendToFuzzer({ target: originOf(row.url), raw: reqRaw })
                  : undefined,
              onSendToAccess:
                row.historyId != null
                  ? () => app.sendToAccess([{ id: row.historyId!, method: row.method, url: row.url }])
                  : undefined,
              onSendToCodec: rawText ? () => onSendToDecoder(selection || rawText) : undefined,
              onSendRequestToDiff: reqRaw ? () => onSendToComparer(reqRaw) : undefined,
              onSendResponseToDiff: respRaw ? () => onSendToComparer(respRaw) : undefined,
              onPassiveScan: () => void runPassiveScan(onToast),
              onCreateFinding: () =>
                app.newFinding({
                  method: row.method,
                  url: row.url,
                  history: row.historyId != null ? [row.historyId] : [],
                }),
              onCsrfPoc:
                !isResponse && onOpenPoc && reqRaw
                  ? () =>
                      onOpenPoc(
                        "csrf",
                        validTab === "original" && row.historyId != null
                          ? { historyId: row.historyId }
                          : { raw: reqRaw, target: originOf(row.url) },
                      )
                  : undefined,
              onClickjackingPoc:
                !isResponse && onOpenPoc && reqRaw
                  ? () =>
                      onOpenPoc(
                        "clickjacking",
                        validTab === "original" && row.historyId != null
                          ? { historyId: row.historyId }
                          : { raw: reqRaw, target: originOf(row.url) },
                      )
                  : undefined,
              onRequestInBrowser: () => void openUrlInBrowser(row.url, onToast),
              onOpenResponseInBrowser: respRaw
                ? () => void openResponseInBrowser(respRaw, row.url, onToast)
                : undefined,
              onAddHostToScope: () => void updateHostScope(row.url, "include", onToast),
              onExcludeHostFromScope: () => void updateHostScope(row.url, "exclude", onToast),
              onRevealInSiteMap: () => {
                app.setTab("target");
                setTimeout(() => dispatchFocusSiteMap({ url: row.url }), 0);
              },
              onCopyUrl: () => navigator.clipboard.writeText(row.url).then(() => onToast("URL copied")),
              onCopyAsCurl:
                !isResponse && reqRaw
                  ? () => copyAsCurl(reqRaw, originOf(row.url), false, onToast)
                  : undefined,
              onSaveItem: rawText
                ? () => {
                    const content = buildSaveItemContent(reqRaw, respRaw);
                    downloadTextFile(defaultItemFilename(row.url, isResponse ? "response" : "request"), content);
                    onToast("Saved item to file");
                  }
                : undefined,
            })
          }
        />
      ) : (
        <div className="empty">No {activeSubTab} captured for this session.</div>
      )}
    </div>
  );
}
