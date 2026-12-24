import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from "react";
import { bodyText, rawResponse, run, type HistoryEntry, type HistoryItem } from "../api";
import { useApp } from "../store";
import { AnchoredPopover } from "../ui/AnchoredPopover";
import { copyAsCurl } from "../ui/CurlDialog";
import { buildSaveItemContent, defaultItemFilename, dispatchFocusSiteMap, downloadTextFile, openUrlInBrowser, runPassiveScan, updateHostScope } from "../ui/contextTools";
import { HttpView, type SelectionInfo } from "../ui/HttpView";
import { buildMessageContextMenu } from "../ui/httpContextMenu.ts";
import { Icon } from "../ui/Icons";
import { Menu, useMenu, type MenuEntry } from "../ui/Menu";
import { HttpPairSplit } from "../ui/PaneSwitcher";
import { ScopeQuickToggle } from "../ui/ScopeToggle";
import { Split } from "../ui/Split";
import { estimateAutoFitWidth, reorderColumnKeys, resolveOrderedColumns, type TablePref } from "../ui/tablePrefs.ts";
import { draftFromRequest } from "./manualFinding";
import { ORGANISER_COLORS, type OrganiserColor } from "./organiser.ts";
import { type ParamMinerMode } from "./paramMinerEngine";
import { RepeaterInspector } from "./RepeaterInspector.tsx";
import { highlightColorFromTags } from "./trafficActions";
import {
  buildAllLoggerColumnsMeta,
  clearLoggerEntries,
  DEFAULT_LOGGER_CAPTURE_FILTER,
  DEFAULT_LOGGER_COLUMN_WIDTHS,
  DEFAULT_LOGGER_VIEW_FILTER,
  deleteLoggerEntries,
  deleteLoggerScriptFromLibrary,
  exportLoggerEntriesCsv,
  extractCustomColumnValue,
  extractMaxHistoryId,
  filterLoggerEntries,
  getLoggerSnapshot,
  isSkippableNoStoreHistoryItem,
  LOGGER_HIGHLIGHT_COLORS,
  recordHistoryItemSnapshot,
  saveLoggerScriptToLibrary,
  setLoggerCaptureFilter,
  setLoggerViewFilter,
  setLoggingEnabled,
  subscribeLogger,
  summarizeCaptureFilter,
  summarizeViewFilter,
  updateLoggerComment,
  updateLoggerHighlight,
  updateLoggerTags,
  type LoggerColumnKey,
  type LoggerCustomColumn,
  type LoggerEntry,
  type LoggerHighlightColor,
} from "./loggerStore";
import { LoggerCaptureFilterModal, LoggerViewFilterModal } from "./LoggerFilterModals";
import {
  LoggerCustomColumnsPanel,
  LoggerGraphsPanel,
  LoggerGrepPanel,
  LoggerHighlightRulesPanel,
  LoggerOptionsPanel,
} from "./LoggerPlusPanels";

const ROW_H = 24;

type LoggerSubtab = "logs" | "highlights" | "columns" | "grep" | "graphs" | "options";

type SortKey =
  | "id"
  | "time"
  | "tool"
  | "method"
  | "host"
  | "path"
  | "paramCount"
  | "status"
  | "length"
  | "durationMs"
  | `custom:${string}`;

const HIGHLIGHT_SWATCH: Record<LoggerHighlightColor, string> = {
  none: "transparent",
  red: "#e02828",
  orange: "#d97706",
  yellow: "#facc15",
  green: "#2f9e44",
  turquoise: "#14b8a6",
  cyan: "#06b6d4",
  blue: "#2f42eb",
  pink: "#ec4899",
  magenta: "#ae3ec9",
  gray: "#64748b",
};

const statusCodeClass = (s: number) => (!s ? "s0" : s >= 500 ? "s5" : s >= 400 ? "s4" : s >= 300 ? "s3" : "s2");

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

export function LoggerView({ active }: { active: boolean }) {
  const app = useApp();
  const logger = useSyncExternalStore(subscribeLogger, getLoggerSnapshot, getLoggerSnapshot);

  const [subtab, setSubtab] = useState<LoggerSubtab>("logs");
  const [quickSearch, setQuickSearch] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [anchorId, setAnchorId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [sortCol, setSortCol] = useState<SortKey>("id");
  const [sortDesc, setSortDesc] = useState<boolean>(true);

  const [tableCollapsed, setTableCollapsed] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [drawerWidth, setDrawerWidth] = useState(330);
  const [showColSettings, setShowColSettings] = useState(false);
  const [showRailSettings, setShowRailSettings] = useState(false);

  const [dragColId, setDragColId] = useState<LoggerColumnKey | null>(null);
  const [dropColHint, setDropColHint] = useState<{ id: LoggerColumnKey; side: "before" | "after" } | null>(null);

  const [viewFilterModalOpen, setViewFilterModalOpen] = useState(false);
  const [captureFilterModalOpen, setCaptureFilterModalOpen] = useState(false);
  const [commentModal, setCommentModal] = useState<{ id: number; value: string } | null>(null);
  const [tagsModal, setTagsModal] = useState<{ ids: number[]; value: string } | null>(null);

  const [selState, setSelState] = useState<{
    req: SelectionInfo;
    resp: SelectionInfo;
    active: "req" | "resp";
  }>({
    req: { text: "", start: 0, end: 0, chars: 0, bytes: 0 },
    resp: { text: "", start: 0, end: 0, chars: 0, bytes: 0 },
    active: "req",
  });

  const { menu, open: openMenu, close: closeMenu } = useMenu();
  const settingsBtnRef = useRef<HTMLButtonElement>(null);
  const railGearBtnRef = useRef<HTMLButtonElement>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const [tableScrollTop, setTableScrollTop] = useState(0);
  const [tableHeight, setTableHeight] = useState(280);

  // Live project history sync (anchors at current tail id so only new live traffic is captured while idle)
  const lastHistoryIdRef = useRef<number | null>(null);
  const pendingHistoryIdsRef = useRef<Set<number>>(new Set());
  const pollingBusyRef = useRef<boolean>(false);

  useEffect(() => {
    lastHistoryIdRef.current = null;
    pendingHistoryIdsRef.current.clear();
  }, [app.project]);

  useEffect(() => {
    if (!app.project || !logger.loggingEnabled) {
      lastHistoryIdRef.current = null;
      pendingHistoryIdsRef.current.clear();
      return;
    }
    let cancelled = false;

    const recordOneHistory = async (item: HistoryItem) => {
      try {
        const full = await run<HistoryEntry>(["history", "show", String(item.id), "--max-body=400000"], {
          project: app.project,
        });
        if (cancelled) return;
        const reqRaw = bodyText(full.request);
        const respRaw = rawResponse(full);
        const mergedItem: HistoryItem = {
          ...item,
          status: full.entry?.status ?? full.response?.status ?? item.status,
          error: full.entry?.error ?? item.error,
          duration_ms: full.duration_ms ?? item.duration_ms,
          tags: full.entry?.tags ?? item.tags,
        };
        recordHistoryItemSnapshot({
          item: mergedItem,
          rawRequest: reqRaw,
          rawResponse: respRaw,
          inScope: app.isUrlInScope(item.url),
        });
        if (mergedItem.status == null && !mergedItem.error) {
          pendingHistoryIdsRef.current.add(item.id);
        } else {
          pendingHistoryIdsRef.current.delete(item.id);
        }
        const hl = highlightColorFromTags(mergedItem.tags);
        if (hl !== "none") {
          const latest = getLoggerSnapshot().entries.find((e) => e.historyId === item.id);
          if (latest && latest.highlightColor === "none") updateLoggerHighlight([latest.id], hl);
        }
      } catch {
        recordHistoryItemSnapshot({
          item,
          rawRequest: `${item.method} ${item.url} HTTP/1.1\r\n\r\n`,
          rawResponse: "",
          inScope: app.isUrlInScope(item.url),
        });
        if (item.status == null && !item.error) {
          pendingHistoryIdsRef.current.add(item.id);
        }
      }
    };

    const syncHistory = async () => {
      if (pollingBusyRef.current || cancelled) return;
      pollingBusyRef.current = true;
      try {
        // Initialize cursor at current max history ID so existing history is never backfilled on idle
        let afterId: number | null = lastHistoryIdRef.current;
        if (afterId === null) {
          const tailRes = await run<{ rows?: { max_id?: unknown }[] }>(
            ["query", "SELECT coalesce(max(id), 0) AS max_id FROM history", "--shape", "objects"],
            { project: app.project },
          );
          if (cancelled) return;
          lastHistoryIdRef.current = extractMaxHistoryId(tailRes?.rows);
          return;
        }

        // 1. Pull only newly arriving live history rows incrementally via --after <tail>
        for (let page = 0; page < 4 && !cancelled; page++) {
          const listRes: { items?: HistoryItem[] } = await run<{ items?: HistoryItem[] }>(
            ["history", "list", "--after", String(afterId), "--limit", "500"],
            { project: app.project },
          );
          if (cancelled) break;
          const items = [...(listRes?.items ?? [])].sort((a, b) => a.id - b.id);
          if (!items.length) break;

          const snap = getLoggerSnapshot();
          for (const item of items) {
            if (cancelled) break;
            if (item.id <= afterId) continue;
            afterId = item.id;
            lastHistoryIdRef.current = afterId;
            if (isSkippableNoStoreHistoryItem(item)) continue;
            if (snap.seenHistoryIds.has(item.id) && !pendingHistoryIdsRef.current.has(item.id)) continue;
            await recordOneHistory(item);
          }
          if (items.length < 500) break;
        }

        // 2. Re-check any previously pending in-flight live entries so their responses appear once completed
        if (!cancelled && pendingHistoryIdsRef.current.size > 0) {
          const idsToCheck = Array.from(pendingHistoryIdsRef.current).slice(0, 20);
          for (const pid of idsToCheck) {
            if (cancelled) break;
            try {
              const full = await run<HistoryEntry>(["history", "show", String(pid), "--max-body=400000"], {
                project: app.project,
              });
              if (cancelled) break;
              const entry = full.entry;
              if (entry && (entry.status != null || entry.error != null || full.response != null)) {
                pendingHistoryIdsRef.current.delete(pid);
                recordHistoryItemSnapshot({
                  item: {
                    ...entry,
                    status: entry.status ?? full.response?.status ?? null,
                    duration_ms: full.duration_ms ?? entry.duration_ms,
                  },
                  rawRequest: bodyText(full.request),
                  rawResponse: rawResponse(full),
                  inScope: app.isUrlInScope(entry.url || full.url),
                });
              }
            } catch {
              pendingHistoryIdsRef.current.delete(pid);
            }
          }
        }
      } catch {
        // Ignore transient CLI polling issues
      } finally {
        pollingBusyRef.current = false;
      }
    };

    void syncHistory();
    const timer = setInterval(syncHistory, active ? 1800 : 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [app.project, logger.loggingEnabled, active, app]);

  // Measure scroll viewport for crisp row virtualization (identical to Organiser)
  useEffect(() => {
    if (subtab !== "logs") return;
    const el = tableScrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    setTableHeight(el.clientHeight || 280);
    const ro = new ResizeObserver(() => setTableHeight(el.clientHeight || 280));
    ro.observe(el);
    return () => ro.disconnect();
  }, [subtab]);

  const allColumnsMeta = useMemo(
    () => buildAllLoggerColumnsMeta(logger.customColumns),
    [logger.customColumns],
  );

  const customColumnsByKey = useMemo(() => {
    const map = new Map<string, LoggerCustomColumn>();
    for (const c of logger.customColumns) {
      if (c.enabled) map.set(`custom:${c.id}`, c);
    }
    return map;
  }, [logger.customColumns]);

  const filteredEntries = useMemo(
    () => filterLoggerEntries(logger.entries, logger.viewFilter, quickSearch),
    [logger.entries, logger.viewFilter, quickSearch],
  );

  const sortedEntries = useMemo(() => {
    const arr = [...filteredEntries];
    const customSortCol = typeof sortCol === "string" && sortCol.startsWith("custom:") ? customColumnsByKey.get(sortCol) : undefined;
    arr.sort((a, b) => {
      let cmp = 0;
      if (sortCol === "id") cmp = a.id - b.id;
      else if (sortCol === "time") cmp = a.timestamp - b.timestamp;
      else if (sortCol === "tool") cmp = a.tool.localeCompare(b.tool);
      else if (sortCol === "method") cmp = a.method.localeCompare(b.method);
      else if (sortCol === "host") cmp = a.host.localeCompare(b.host);
      else if (sortCol === "path") cmp = a.path.localeCompare(b.path);
      else if (sortCol === "paramCount") cmp = a.paramCount - b.paramCount;
      else if (sortCol === "status") cmp = a.status - b.status;
      else if (sortCol === "length") cmp = a.length - b.length;
      else if (sortCol === "durationMs") cmp = a.durationMs - b.durationMs;
      else if (customSortCol) {
        cmp = extractCustomColumnValue(a, customSortCol).localeCompare(extractCustomColumnValue(b, customSortCol));
      }
      return sortDesc ? -cmp : cmp;
    });
    return arr;
  }, [filteredEntries, sortCol, sortDesc, customColumnsByKey]);

  const orderedIds = useMemo(() => sortedEntries.map((e) => e.id), [sortedEntries]);

  useEffect(() => {
    const valid = new Set(orderedIds);
    setSelectedIds((prev) => {
      const kept = prev.filter((id) => valid.has(id));
      if (kept.length > 0) return kept;
      return orderedIds.length > 0 ? [orderedIds[0]] : [];
    });
    setSelectedId((prev) => {
      if (prev != null && valid.has(prev)) return prev;
      return orderedIds[0] ?? null;
    });
  }, [orderedIds]);

  // Auto-scroll to latest entry when Logger++ "autoScrollLatest" option is enabled
  const prevCountRef = useRef(0);
  useEffect(() => {
    if (logger.options.autoScrollLatest && subtab === "logs" && sortedEntries.length > prevCountRef.current) {
      const el = tableScrollRef.current;
      if (el) {
        el.scrollTop = sortCol === "id" && sortDesc ? 0 : el.scrollHeight;
      }
    }
    prevCountRef.current = sortedEntries.length;
  }, [sortedEntries.length, logger.options.autoScrollLatest, subtab, sortCol, sortDesc]);

  const selectedEntry: LoggerEntry | null = useMemo(() => {
    if (selectedId != null) {
      return sortedEntries.find((e) => e.id === selectedId) ?? logger.entries.find((e) => e.id === selectedId) ?? null;
    }
    return sortedEntries[0] ?? null;
  }, [logger.entries, selectedId, sortedEntries]);

  // Reset highlighted selection tracking when changing log row
  useEffect(() => {
    setSelState({
      req: { text: "", start: 0, end: 0, chars: 0, bytes: 0 },
      resp: { text: "", start: 0, end: 0, chars: 0, bytes: 0 },
      active: "req",
    });
  }, [selectedEntry?.id]);

  // Table column prefs (persisted via project ui_prefs just like Organiser)
  const tablePref: TablePref | undefined = app.getTablePref("logger");
  const { ordered: resolvedColumns, visible: visibleColumns } = useMemo(
    () => resolveOrderedColumns(allColumnsMeta, tablePref),
    [allColumnsMeta, tablePref],
  );
  const colWidth = useCallback(
    (key: LoggerColumnKey) => tablePref?.widths?.[key] ?? DEFAULT_LOGGER_COLUMN_WIDTHS[key] ?? 150,
    [tablePref],
  );
  const templateCols = useMemo(
    () => `${visibleColumns.map((c) => `${colWidth(c.key)}px`).join(" ")} minmax(24px, 1fr)`,
    [visibleColumns, colWidth],
  );
  const minTableWidth = useMemo(
    () => visibleColumns.reduce((sum, c) => sum + colWidth(c.key), 24),
    [visibleColumns, colWidth],
  );

  const toggleLoggerColumn = (key: LoggerColumnKey, show: boolean) => {
    const hidden = new Set(tablePref?.hidden ?? []);
    if (show) hidden.delete(key);
    else if (visibleColumns.length > 1) hidden.add(key);
    app.setTablePref("logger", { hidden: [...hidden] });
  };

  const resetLoggerColumns = () => {
    app.setTablePref("logger", {
      order: allColumnsMeta.map((c) => c.key),
      hidden: [],
      widths: {},
    });
  };

  const autoFitColumn = (key: LoggerColumnKey) => {
    const meta = allColumnsMeta.find((c) => c.key === key);
    if (!meta) return;
    const vals = sortedEntries.slice(0, 250).map((e) => {
      if (meta.customColumn) return extractCustomColumnValue(e, meta.customColumn);
      if (key === "tool") return e.tool === "Repeater" ? "Replay" : e.tool;
      if (key === "tags") return e.tags.join(", ");
      return (e as unknown as Record<string, unknown>)[key] as string | number | undefined;
    });
    const nextW = estimateAutoFitWidth(meta.label, vals);
    app.setTablePref("logger", { widths: { ...(tablePref?.widths ?? {}), [key]: nextW } });
  };

  const startColResize = (key: LoggerColumnKey, startX: number, initialWidth: number) => {
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(40, Math.min(800, Math.round(initialWidth + (ev.clientX - startX))));
      app.setTablePref("logger", { widths: { ...(app.getTablePref("logger")?.widths ?? {}), [key]: next } });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startDrawerResize = (e: ReactMouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = drawerWidth;
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(240, Math.min(620, Math.round(startW + (startX - ev.clientX))));
      setDrawerWidth(next);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleRowSelect = (row: LoggerEntry, e: ReactMouseEvent) => {
    if (e.shiftKey && anchorId != null) {
      const a = orderedIds.indexOf(anchorId);
      const b = orderedIds.indexOf(row.id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        setSelectedIds(orderedIds.slice(lo, hi + 1));
        setSelectedId(row.id);
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      setSelectedId(row.id);
      setAnchorId(row.id);
      setSelectedIds((prev) => (prev.includes(row.id) ? prev.filter((x) => x !== row.id) : [...prev, row.id]));
      return;
    }
    setSelectedId(row.id);
    setAnchorId(row.id);
    setSelectedIds([row.id]);
  };

  const handleTableKeyDown = (e: React.KeyboardEvent) => {
    if (!sortedEntries.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const idx = selectedId != null ? orderedIds.indexOf(selectedId) : -1;
      const nextIdx = e.key === "ArrowDown" ? Math.min(orderedIds.length - 1, idx + 1) : Math.max(0, idx <= 0 ? 0 : idx - 1);
      const nextId = orderedIds[nextIdx];
      if (nextId != null) {
        setSelectedId(nextId);
        setAnchorId(nextId);
        setSelectedIds([nextId]);
        const el = tableScrollRef.current;
        if (el) {
          const top = nextIdx * ROW_H;
          if (top < el.scrollTop) el.scrollTop = top;
          else if (top + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_H - el.clientHeight;
        }
      }
    } else if (e.key === "Delete" || e.key === "Backspace") {
      const targets = selectedIds.length ? selectedIds : selectedId != null ? [selectedId] : [];
      if (targets.length > 0) {
        e.preventDefault();
        deleteLoggerEntries(targets);
      }
    }
  };

  const toggleSort = (col: SortKey) => {
    if (sortCol === col) setSortDesc((v) => !v);
    else {
      setSortCol(col);
      setSortDesc(col === "id" || col === "time");
    }
  };

  const openColumnHeaderMenu = (e: ReactMouseEvent, key: LoggerColumnKey) => {
    e.preventDefault();
    e.stopPropagation();
    openMenu(e, [
      { label: "Auto-fit column width", action: () => autoFitColumn(key) },
      { label: "Reset all columns", action: resetLoggerColumns },
      "-",
      ...resolvedColumns.map((col) => {
        const visible = visibleColumns.some((v) => v.key === col.key);
        return {
          label: `${visible ? "✓ " : ""}${col.label}`,
          disabled: visible && visibleColumns.length <= 1,
          action: () => toggleLoggerColumn(col.key, !visible),
        };
      }),
    ]);
  };

  const openRowContextMenu = (e: ReactMouseEvent, entry: LoggerEntry) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedId(entry.id);
    setAnchorId(entry.id);
    const targetIds = selectedIds.includes(entry.id) ? selectedIds : [entry.id];
    if (!selectedIds.includes(entry.id)) setSelectedIds([entry.id]);

    const items: MenuEntry[] = [
      {
        label: "Highlight",
        children: LOGGER_HIGHLIGHT_COLORS.map((color) => ({
          label: color === "none" ? "None (Clear)" : color[0].toUpperCase() + color.slice(1),
          swatch: HIGHLIGHT_SWATCH[color],
          selected: entry.highlightColor === color,
          action: () => updateLoggerHighlight(targetIds, color),
        })),
      },
      {
        label: "Add / Edit comment…",
        action: () => setCommentModal({ id: entry.id, value: entry.comment }),
      },
      {
        label: "Add / Edit tags…",
        action: () => setTagsModal({ ids: targetIds, value: entry.tags.join(", ") }),
      },
      "-",
      {
        label: "Send to Replay",
        action: () =>
          app.sendToRepeater({
            raw: entry.rawRequest,
            target: originOf(entry.url),
            title: `${entry.method} ${entry.path} (#${entry.id})`,
          }),
      },
      {
        label: "Send to Organiser",
        children: app.organiser.collections.map((col) => ({
          label: col.name,
          action: () =>
            app.sendToOrganiser({
              rawRequest: entry.rawRequest,
              rawResponse: entry.rawResponse,
              target: originOf(entry.url),
              url: entry.url,
              tool: entry.tool,
              statusCode: entry.status || null,
              length: entry.length || null,
              historyId: entry.historyId ?? undefined,
              notes: entry.comment || undefined,
              collectionId: col.id,
            }),
        })),
      },
      {
        label: "Send to Param Miner",
        children: (
          [
            "Guess query params",
            "Guess body params",
            "Guess headers",
            "Guess cookies",
            "Guess everything!",
          ] as ParamMinerMode[]
        ).map((m) => ({
          label: m,
          action: () =>
            app.sendToParamMiner(m, {
              raw: entry.rawRequest,
              target: entry.url,
            }),
        })),
      },
      {
        label: "Send to Fuzzer",
        action: () =>
          app.sendToFuzzer({
            raw: entry.rawRequest,
            target: originOf(entry.url),
          }),
      },
      ...(entry.historyId != null
        ? [
            {
              label: "Send to Auth Analyzer",
              action: () => app.sendToAuthAnalyzer(entry.historyId!),
            },
          ]
        : []),
      "-",
      {
        label: "Send Request to Diff",
        action: () => app.sendToComparer(entry.rawRequest),
      },
      {
        label: "Send Response to Diff",
        disabled: !entry.rawResponse,
        action: () => app.sendToComparer(entry.rawResponse),
      },
      {
        label: "Send to Codec",
        action: () => app.sendToDecoder(entry.rawRequest),
      },
      "-",
      {
        label: "Copy URL",
        action: () => void navigator.clipboard?.writeText(entry.url).then(() => app.toast("URL copied")),
      },
      {
        label: "Copy as cURL",
        action: () => copyAsCurl(entry.rawRequest, originOf(entry.url), false, app.toast),
      },
      {
        label: "Save item…",
        action: () => {
          const fname = defaultItemFilename(entry.url, `logger-${entry.id}.http`);
          downloadTextFile(fname, buildSaveItemContent(entry.rawRequest, entry.rawResponse));
          app.toast(`Saved ${fname}`);
        },
      },
      "-",
      {
        label: targetIds.length > 1 ? `Delete ${targetIds.length} items` : "Delete item",
        danger: true,
        action: () => {
          deleteLoggerEntries(targetIds);
          setSelectedIds([]);
          if (selectedId != null && targetIds.includes(selectedId)) setSelectedId(null);
        },
      },
    ];
    openMenu(e, items);
  };

  const loggerMsgContext = (isResponse: boolean): MenuEntry[] => {
    if (!selectedEntry) return [];
    const targetOrigin = originOf(selectedEntry.url);
    return buildMessageContextMenu({
      isResponse,
      organiserCollections: app.organiser.collections,
      mcpConnected: app.mcpConnected,
      mcpHasResponse: Boolean(selectedEntry.rawResponse),
      onSendToMcp: (mode) =>
        app.sendToMcp({
          sourceView: "Logger",
          payloadMode: mode,
          method: selectedEntry.method,
          url: selectedEntry.url,
          statusCode: selectedEntry.status || null,
          rawRequest: selectedEntry.rawRequest,
          rawResponse: selectedEntry.rawResponse,
          targetOrigin,
        }),
      onSendToReplay: () =>
        app.sendToRepeater({
          raw: selectedEntry.rawRequest,
          target: targetOrigin,
          title: `${selectedEntry.method} ${selectedEntry.path} (#${selectedEntry.id})`,
        }),
      onSendToOrganiser: (collectionId) =>
        app.sendToOrganiser({
          rawRequest: selectedEntry.rawRequest,
          rawResponse: selectedEntry.rawResponse,
          target: targetOrigin,
          url: selectedEntry.url,
          tool: selectedEntry.tool,
          statusCode: selectedEntry.status || null,
          length: selectedEntry.length || null,
          historyId: selectedEntry.historyId ?? undefined,
          notes: selectedEntry.comment || undefined,
          collectionId,
        }),
      onSendToFuzzer: () => app.sendToFuzzer({ raw: selectedEntry.rawRequest, target: targetOrigin }),
      onSendToParamMiner: (mode) =>
        app.sendToParamMiner(mode, {
          raw: selectedEntry.rawRequest,
          target: selectedEntry.url,
        }),
      onSendToAuthAnalyzer:
        selectedEntry.historyId != null ? () => app.sendToAuthAnalyzer(selectedEntry.historyId!) : undefined,
      onSendToAccess:
        selectedEntry.historyId != null
          ? () => app.sendToAccess([{ id: selectedEntry.historyId!, method: selectedEntry.method, url: selectedEntry.url }])
          : undefined,
      onSendToCodec: () => app.sendToDecoder(isResponse && selectedEntry.rawResponse ? selectedEntry.rawResponse : selectedEntry.rawRequest),
      onSendRequestToDiff: () => app.sendToComparer(selectedEntry.rawRequest),
      onSendResponseToDiff: selectedEntry.rawResponse ? () => app.sendToComparer(selectedEntry.rawResponse) : undefined,
      onPassiveScan: () => void runPassiveScan(app.toast),
      onCreateFinding: () =>
        app.newFinding({
          ...draftFromRequest(selectedEntry.rawRequest, targetOrigin),
          url: selectedEntry.url,
          method: selectedEntry.method,
          history: selectedEntry.historyId != null ? [selectedEntry.historyId] : [],
        }),
      onRequestInBrowser: selectedEntry.url ? () => void openUrlInBrowser(selectedEntry.url, app.toast) : undefined,
      onAddHostToScope: selectedEntry.url ? () => void updateHostScope(selectedEntry.url, "include", app.toast) : undefined,
      onExcludeHostFromScope: selectedEntry.url ? () => void updateHostScope(selectedEntry.url, "exclude", app.toast) : undefined,
      onRevealInSiteMap: selectedEntry.url
        ? () => {
            app.setTab("target");
            setTimeout(() => dispatchFocusSiteMap({ url: selectedEntry.url, historyId: selectedEntry.historyId ?? undefined }), 0);
          }
        : undefined,
      onCopyUrl: () => navigator.clipboard?.writeText(selectedEntry.url).then(() => app.toast("URL copied")),
      onCopyAsCurl: () => copyAsCurl(selectedEntry.rawRequest, targetOrigin, false, app.toast),
      onSaveItem: () => {
        const fname = defaultItemFilename(selectedEntry.url, `logger-${selectedEntry.id}.http`);
        downloadTextFile(fname, buildSaveItemContent(selectedEntry.rawRequest, selectedEntry.rawResponse));
        app.toast(`Saved ${fname}`);
      },
      onAddNote: () => setCommentModal({ id: selectedEntry.id, value: selectedEntry.comment }),
      highlight: {
        current: selectedEntry.highlightColor,
        colors: ORGANISER_COLORS,
        onSelect: (cid) => updateLoggerHighlight([selectedEntry.id], cid as OrganiserColor),
      },
    });
  };

  const captureSummary = useMemo(() => summarizeCaptureFilter(logger.captureFilter), [logger.captureFilter]);
  const viewSummary = useMemo(() => summarizeViewFilter(logger.viewFilter), [logger.viewFilter]);

  const captureCustom =
    logger.captureFilter.mode === "script" ||
    JSON.stringify(logger.captureFilter.settings) !== JSON.stringify(DEFAULT_LOGGER_CAPTURE_FILTER.settings) ||
    logger.captureFilter.memoryLimitMb !== DEFAULT_LOGGER_CAPTURE_FILTER.memoryLimitMb;

  const viewCustom =
    logger.viewFilter.mode === "script" ||
    JSON.stringify(logger.viewFilter.settings) !== JSON.stringify(DEFAULT_LOGGER_VIEW_FILTER.settings);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const firstVisibleIdx = Math.max(0, Math.floor(tableScrollTop / ROW_H) - 4);
  const lastVisibleIdx = Math.min(sortedEntries.length, Math.ceil((tableScrollTop + tableHeight) / ROW_H) + 6);

  return (
    <div className="col fill org-main">
      {/* Strip 1: Capture Filter + Logging Toggle + Actions */}
      <div className="org-collection-header">
        <span className="org-col-header-icon" aria-hidden>
          <Icon name="logger" size={15} />
        </span>
        <h2 className="org-collection-title">Logger</h2>
        <span className="muted small org-collection-meta">
          {sortedEntries.length}
          {sortedEntries.length !== logger.entries.length ? `/${logger.entries.length}` : ""}
        </span>

        <div className="popover-anchor org-filter-anchor">
          <button
            type="button"
            className={`org-filter-pill${captureCustom ? " active" : ""}`}
            onClick={() => setCaptureFilterModalOpen(true)}
            aria-haspopup="dialog"
            title="Configure Logger capture filter (memory limit, size cap, tools, Capture Script)"
          >
            <svg className="org-funnel-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
              <path d="M2 3h12l-4.5 5.3V13l-3-1.4V8.3z" />
            </svg>
            <span className="org-filter-label">Capture filter:</span>
            <span className="org-filter-summary">{captureSummary}</span>
            {logger.captureFilter.mode === "script" && <span className="smf-mode-pill">Script</span>}
          </button>
          {captureCustom && (
            <button
              type="button"
              className="icon-btn tiny org-filter-reset-inline"
              onClick={() =>
                setLoggerCaptureFilter({
                  ...DEFAULT_LOGGER_CAPTURE_FILTER,
                  settings: { ...DEFAULT_LOGGER_CAPTURE_FILTER.settings, tools: { ...DEFAULT_LOGGER_CAPTURE_FILTER.settings.tools } },
                })
              }
              title="Reset capture filter"
              aria-label="Reset capture filter"
            >
              ×
            </button>
          )}
        </div>

        <div className="org-filter-right">
          <span className="muted mono small" title="Memory currently held by captured log entries">
            {(logger.totalBytes / (1024 * 1024)).toFixed(2)} / {logger.captureFilter.memoryLimitMb} MB
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={logger.loggingEnabled}
            className={`scope-quick-toggle${logger.loggingEnabled ? " on" : ""}`}
            onClick={() => setLoggingEnabled(!logger.loggingEnabled)}
            title={logger.loggingEnabled ? "Capture is ON — click to pause logging" : "Capture is PAUSED — click to resume logging"}
          >
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: "50%",
                background: logger.loggingEnabled ? "var(--accent)" : "var(--muted)",
              }}
            />
            <span>{logger.loggingEnabled ? "Logging on" : "Logging off"}</span>
          </button>

          <button
            type="button"
            className="btn small"
            disabled={sortedEntries.length === 0}
            onClick={() => {
              downloadTextFile(
                `brainproxy-logger-${Date.now()}.csv`,
                exportLoggerEntriesCsv(sortedEntries, logger.customColumns),
              );
              app.toast(`Exported ${sortedEntries.length} logger entries to CSV.`);
            }}
          >
            Export CSV
          </button>
          <button
            type="button"
            className="btn small"
            disabled={logger.entries.length === 0}
            onClick={() => {
              clearLoggerEntries();
              setSelectedId(null);
              setSelectedIds([]);
            }}
          >
            Clear
          </button>

          <div className="popover-anchor">
            <button
              ref={settingsBtnRef}
              type="button"
              className={`icon-btn tiny${showColSettings ? " active-accent" : ""}`}
              onClick={() => setShowColSettings((v) => !v)}
              title="Visible table columns"
              aria-label="Logger table settings"
            >
              ⚙
            </button>
            <AnchoredPopover
              open={showColSettings}
              anchorRef={settingsBtnRef}
              onClose={() => setShowColSettings(false)}
              align="right"
              className="org-cols-popover"
              role="dialog"
              ariaLabel="Logger table columns"
            >
              <div className="popover-head">
                <span>Visible Columns</span>
                <button type="button" className="icon-btn tiny" onClick={() => setShowColSettings(false)} aria-label="Close">
                  ×
                </button>
              </div>
              <div className="popover-section org-cols-list">
                {resolvedColumns.map((col) => {
                  const visible = visibleColumns.some((v) => v.key === col.key);
                  return (
                    <label key={col.key} className="check popover-check">
                      <input
                        type="checkbox"
                        checked={visible}
                        disabled={visible && visibleColumns.length <= 1}
                        onChange={(e) => toggleLoggerColumn(col.key, e.target.checked)}
                      />
                      <span>{col.label}</span>
                    </label>
                  );
                })}
              </div>
              <div className="org-popover-foot">
                <button type="button" className="btn small" onClick={resetLoggerColumns}>
                  Reset columns
                </button>
              </div>
            </AnchoredPopover>
          </div>

          <button
            type="button"
            className={`icon-btn tiny org-collapse-btn${tableCollapsed ? " active-accent" : ""}`}
            onClick={() => setTableCollapsed((v) => !v)}
            title={tableCollapsed ? "Expand Logger table" : "Collapse Logger table to maximize Request/Response view"}
            aria-label={tableCollapsed ? "Expand Logger table" : "Collapse Logger table"}
            aria-expanded={!tableCollapsed}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              {tableCollapsed ? <path d="M4 6l4 4 4-4" /> : <path d="M4 10l4-4 4 4" />}
            </svg>
          </button>
        </div>
      </div>

      {/* Strip 2: View Filter + In-Scope Quick Toggle + Search */}
      <div className="org-collection-header">
        <div className="popover-anchor org-filter-anchor" style={{ marginLeft: 0 }}>
          <button
            type="button"
            className={`org-filter-pill${viewCustom ? " active" : ""}`}
            onClick={() => setViewFilterModalOpen(true)}
            aria-haspopup="dialog"
            title="Configure Logger view filter (Settings mode or Logger++ / Bambda Script mode)"
          >
            <svg className="org-funnel-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
              <path d="M2 3h12l-4.5 5.3V13l-3-1.4V8.3z" />
            </svg>
            <span className="org-filter-label">View filter:</span>
            <span className="org-filter-summary">{viewSummary}</span>
            {logger.viewFilter.mode === "script" && <span className="smf-mode-pill">Script</span>}
          </button>
          {viewCustom && (
            <button
              type="button"
              className="icon-btn tiny org-filter-reset-inline"
              onClick={() =>
                setLoggerViewFilter({
                  ...DEFAULT_LOGGER_VIEW_FILTER,
                  settings: { ...DEFAULT_LOGGER_VIEW_FILTER.settings, tools: { ...DEFAULT_LOGGER_VIEW_FILTER.settings.tools } },
                })
              }
              title="Reset view filter"
              aria-label="Reset view filter"
            >
              ×
            </button>
          )}
        </div>

        <ScopeQuickToggle
          active={logger.viewFilter.settings.onlyInScope}
          onToggle={() =>
            setLoggerViewFilter({
              ...logger.viewFilter,
              settings: { ...logger.viewFilter.settings, onlyInScope: !logger.viewFilter.settings.onlyInScope },
            })
          }
        />

        <div className="org-filter-right">
          <div className="org-item-search-wrap">
            <input
              className="input org-item-search"
              placeholder="Search"
              aria-label="Search logger entries"
              value={quickSearch}
              onChange={(e) => setQuickSearch(e.target.value)}
              spellCheck={false}
            />
            {quickSearch ? (
              <button
                type="button"
                className="icon-btn tiny org-search-clear-right"
                onClick={() => setQuickSearch("")}
                aria-label="Clear search"
              >
                ×
              </button>
            ) : (
              <span className="org-search-icon-right" aria-hidden>⌕</span>
            )}
          </div>
        </div>
      </div>

      {/* Logger++ Workspace Subtabs */}
      <div className="subtabs" role="tablist" aria-label="Logger++ Sections">
        <button
          type="button"
          role="tab"
          aria-selected={subtab === "logs"}
          className={subtab === "logs" ? "on" : undefined}
          onClick={() => setSubtab("logs")}
        >
          View Logs ({sortedEntries.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subtab === "highlights"}
          className={subtab === "highlights" ? "on" : undefined}
          onClick={() => setSubtab("highlights")}
        >
          Highlight Rules ({logger.highlightRules.filter((r) => r.enabled).length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subtab === "columns"}
          className={subtab === "columns" ? "on" : undefined}
          onClick={() => setSubtab("columns")}
        >
          Custom Columns ({logger.customColumns.filter((c) => c.enabled).length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subtab === "grep"}
          className={subtab === "grep" ? "on" : undefined}
          onClick={() => setSubtab("grep")}
        >
          Grep Tool
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subtab === "graphs"}
          className={subtab === "graphs" ? "on" : undefined}
          onClick={() => setSubtab("graphs")}
        >
          Graphs
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subtab === "options"}
          className={subtab === "options" ? "on" : undefined}
          onClick={() => setSubtab("options")}
        >
          Options & Elasticsearch
        </button>
      </div>

      {subtab === "highlights" && (
        <LoggerHighlightRulesPanel
          rules={logger.highlightRules}
          entries={logger.entries}
          onToast={app.toast}
        />
      )}

      {subtab === "columns" && (
        <LoggerCustomColumnsPanel
          columns={logger.customColumns}
          sampleEntry={selectedEntry ?? logger.entries[logger.entries.length - 1] ?? null}
          onOpenLogs={() => setSubtab("logs")}
          onToast={app.toast}
        />
      )}

      {subtab === "grep" && (
        <LoggerGrepPanel
          allEntries={logger.entries}
          filteredEntries={sortedEntries}
          onSelectEntry={(id) => {
            setSelectedId(id);
            setSelectedIds([id]);
            setAnchorId(id);
            setSubtab("logs");
          }}
          onToast={app.toast}
        />
      )}

      {subtab === "graphs" && (
        <LoggerGraphsPanel
          allEntries={logger.entries}
          filteredEntries={sortedEntries}
          onFilterByTool={(tool) => {
            const tools = Object.fromEntries(Object.keys(logger.viewFilter.settings.tools).map((k) => [k, k === tool])) as Record<typeof tool, boolean>;
            setLoggerViewFilter({
              ...logger.viewFilter,
              mode: "settings",
              settings: { ...logger.viewFilter.settings, tools },
            });
            setSubtab("logs");
          }}
          onFilterByStatusClass={(cls) => {
            setLoggerViewFilter({
              ...logger.viewFilter,
              mode: "settings",
              settings: {
                ...logger.viewFilter.settings,
                status2xx: cls === "2xx",
                status3xx: cls === "3xx",
                status4xx: cls === "4xx",
                status5xx: cls === "5xx",
              },
            });
            setSubtab("logs");
          }}
          onFilterByHost={(host) => {
            setQuickSearch(host);
            setSubtab("logs");
          }}
          onSelectEntry={(id) => {
            setSelectedId(id);
            setSelectedIds([id]);
            setAnchorId(id);
            setSubtab("logs");
          }}
        />
      )}

      {subtab === "options" && (
        <LoggerOptionsPanel
          options={logger.options}
          allEntries={logger.entries}
          filteredEntries={sortedEntries}
          customColumns={logger.customColumns}
          onToast={app.toast}
        />
      )}

      {/* Main Split (Logs tab): Top Logger Table / Bottom Request-Response + Native Inspector */}
      {subtab === "logs" && (
      <Split id="logger-main" dir="col" initial={0.44} hideFirst={tableCollapsed}>
        {/* Top: Organiser-aligned Virtualized Grid Table */}
        <div
          className="table org-table"
          tabIndex={0}
          onKeyDown={handleTableKeyDown}
          aria-label="Logger entries table"
        >
          <div
            className="org-table-scroll"
            ref={tableScrollRef}
            onScroll={(e) => setTableScrollTop(e.currentTarget.scrollTop)}
          >
            <div
              className="table-head org-table-head"
              style={{ gridTemplateColumns: templateCols, minWidth: `${minTableWidth}px` }}
            >
              {visibleColumns.map((col) => {
                const key = col.key;
                const align = key === "id" || key === "paramCount" || key === "length" || key === "status" || key === "durationMs" ? "right" : "";
                const isSorted = col.sortable && sortCol === key;
                const isDragging = dragColId === key;
                const dropClass =
                  dropColHint?.id === key ? (dropColHint.side === "before" ? " drop-before" : " drop-after") : "";
                return (
                  <div
                    key={key}
                    draggable
                    onDragStart={(e) => {
                      setDragColId(key);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", key);
                    }}
                    onDragOver={(e) => {
                      if (!dragColId || dragColId === key) return;
                      e.preventDefault();
                      const rect = e.currentTarget.getBoundingClientRect();
                      const side: "before" | "after" = e.clientX < rect.left + rect.width / 2 ? "before" : "after";
                      if (dropColHint?.id !== key || dropColHint.side !== side) setDropColHint({ id: key, side });
                    }}
                    onDragLeave={() => setDropColHint((cur) => (cur?.id === key ? null : cur))}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragColId && dragColId !== key && dropColHint) {
                        const nextOrder = reorderColumnKeys(
                          resolvedColumns.map((c) => c.key),
                          dragColId,
                          key,
                          dropColHint.side,
                        );
                        app.setTablePref("logger", { order: nextOrder });
                      }
                      setDragColId(null);
                      setDropColHint(null);
                    }}
                    onDragEnd={() => {
                      setDragColId(null);
                      setDropColHint(null);
                    }}
                    onContextMenu={(e) => openColumnHeaderMenu(e, key)}
                    className={`th ${align} ${isSorted ? "sorted" : ""}${isDragging ? " dragging" : ""}${dropClass}`}
                    title="Click to sort · Drag to reorder · Double-click divider to auto-fit · Right-click for columns"
                    onClick={() => col.sortable && toggleSort(key as SortKey)}
                  >
                    {col.label}
                    {isSorted && <span className="sort">{sortDesc ? "▾" : "▴"}</span>}
                    <span
                      className="resize"
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        autoFitColumn(key);
                      }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        startColResize(key, e.clientX, colWidth(key));
                      }}
                    />
                  </div>
                );
              })}
              <div className="th" />
            </div>

            {sortedEntries.length === 0 ? (
              <div className="empty org-empty">
                {logger.entries.length === 0
                  ? logger.loggingEnabled
                    ? "Logger listening — HTTP traffic from Proxy, Replay, Param Miner, Auth Analyzer, Fuzzer, and Scanner appears here in real time."
                    : "Logging is currently paused. Turn on 'Logging on' above to capture traffic."
                  : "No log entries match the active View filter or search query."}
              </div>
            ) : (
              <div
                className="org-table-rows"
                style={{ height: sortedEntries.length * ROW_H, minWidth: `${minTableWidth}px`, position: "relative" }}
              >
                {sortedEntries.slice(firstVisibleIdx, lastVisibleIdx).map((row, idx) => {
                  const isSel = selectedSet.has(row.id);
                  const isPrimary = selectedEntry?.id === row.id;
                  const hlClass = row.highlightColor !== "none" ? `org-hl-${row.highlightColor}` : "";
                  return (
                    <div
                      key={row.id}
                      className={`tr org-tr${isSel ? " selected" : ""}${isPrimary ? " primary" : ""}${hlClass ? ` ${hlClass}` : ""}`}
                      style={{
                        gridTemplateColumns: templateCols,
                        top: (firstVisibleIdx + idx) * ROW_H,
                      }}
                      onMouseDown={(e) => {
                        if (e.button !== 0) return;
                        handleRowSelect(row, e);
                      }}
                      onDoubleClick={() => setCommentModal({ id: row.id, value: row.comment })}
                      onContextMenu={(e) => openRowContextMenu(e, row)}
                    >
                      {visibleColumns.map((col) => {
                        switch (col.key) {
                          case "id":
                            return (
                              <div key={col.key} className="td right mono">
                                {row.id}
                              </div>
                            );
                          case "time":
                            return (
                              <div key={col.key} className="td mono" title={row.time}>
                                {row.time}
                              </div>
                            );
                          case "tool":
                            return (
                              <div key={col.key} className="td">
                                {row.tool === "Repeater" ? "Replay" : row.tool}
                              </div>
                            );
                          case "method":
                            return (
                              <div key={col.key} className="td method">
                                {row.method}
                              </div>
                            );
                          case "host":
                            return (
                              <div key={col.key} className="td" title={row.host}>
                                {row.host}
                              </div>
                            );
                          case "path":
                            return (
                              <div key={col.key} className="td mono" title={row.path}>
                                {row.path}
                              </div>
                            );
                          case "query":
                            return (
                              <div key={col.key} className="td mono muted" title={row.query}>
                                {row.query}
                              </div>
                            );
                          case "paramCount":
                            return (
                              <div key={col.key} className="td right mono">
                                {row.paramCount}
                              </div>
                            );
                          case "status":
                            return (
                              <div key={col.key} className={`td right mono ${hlClass ? "" : statusCodeClass(row.status)}`}>
                                {row.status || "—"}
                              </div>
                            );
                          case "length":
                            return (
                              <div key={col.key} className="td right mono">
                                {row.length}
                              </div>
                            );
                          case "durationMs":
                            return (
                              <div key={col.key} className="td right mono">
                                {row.durationMs}
                              </div>
                            );
                          case "tags":
                            return (
                              <div
                                key={col.key}
                                className="td"
                                title={row.tags.join(", ")}
                                style={{ display: "flex", gap: 4, alignItems: "center", overflow: "hidden" }}
                              >
                                {row.tags.map((t) => (
                                  <span
                                    key={t}
                                    className="tag"
                                    style={{ fontSize: 10, padding: "0 5px", lineHeight: "16px", flexShrink: 0 }}
                                  >
                                    {t}
                                  </span>
                                ))}
                              </div>
                            );
                          case "comment":
                            return (
                              <div key={col.key} className="td" title={row.comment}>
                                {row.comment}
                              </div>
                            );
                          default: {
                            if (col.customColumn) {
                              const val = extractCustomColumnValue(row, col.customColumn);
                              return (
                                <div key={col.key} className="td mono" title={val}>
                                  {val}
                                </div>
                              );
                            }
                            return <div key={col.key} className="td" />;
                          }
                        }
                      })}
                      <div className="td" />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Bottom: Request / Response (HttpView + HttpPairSplit) + Real RepeaterInspector + Right Rail */}
        <div className="repeater-workspace org-workspace">
          <div className="repeater-panes">
            {selectedEntry ? (
              <HttpPairSplit
                splitId="logger-msg"
                scopeKey="logger"
                initial={0.5}
                renderRequest={(switcher) => (
                  <HttpView
                    title="Request"
                    value={selectedEntry.rawRequest}
                    onSendToDecoder={app.sendToDecoder}
                    onSendToComparer={app.sendToComparer}
                    contextMenu={() => loggerMsgContext(false)}
                    allowRequestTools={true}
                    onToast={app.toast}
                    onSelectionChange={(info) =>
                      setSelState((s) => ({
                        ...s,
                        req: info,
                        ...(info.chars > 0 ? { active: "req" } : s.resp.chars > 0 ? { active: "resp" } : { active: "req" }),
                      }))
                    }
                    headerExtra={switcher}
                  />
                )}
                renderResponse={(switcher) => (
                  <HttpView
                    title="Response"
                    isResponse
                    value={selectedEntry.rawResponse}
                    placeholder="No response recorded for this Logger entry."
                    extra={
                      selectedEntry.durationMs > 0 ? (
                        <span className="muted">
                          {selectedEntry.durationMs} ms
                          {selectedEntry.historyId != null ? ` · history #${selectedEntry.historyId}` : ""}
                        </span>
                      ) : selectedEntry.historyId != null ? (
                        <span className="muted">history #{selectedEntry.historyId}</span>
                      ) : null
                    }
                    onSendToDecoder={app.sendToDecoder}
                    onSendToComparer={app.sendToComparer}
                    contextMenu={() => loggerMsgContext(true)}
                    allowRequestTools={false}
                    onToast={app.toast}
                    onSelectionChange={(info) =>
                      setSelState((s) => ({
                        ...s,
                        resp: info,
                        ...(info.chars > 0 ? { active: "resp" } : s.req.chars > 0 ? { active: "req" } : { active: "resp" }),
                      }))
                    }
                    headerExtra={switcher}
                  />
                )}
              />
            ) : (
              <div className="blank">
                <p>Select a Logger entry above to inspect its HTTP request, response, parameters, and decoded selections.</p>
              </div>
            )}
          </div>

          {inspectorOpen && (
            <>
              <div className="drawer-resize" onMouseDown={startDrawerResize} title="Drag to resize Inspector panel" />
              <aside className="repeater-drawer" style={{ width: drawerWidth }} aria-label="Logger inspector">
                <RepeaterInspector
                  requestRaw={selectedEntry?.rawRequest ?? ""}
                  responseRaw={selectedEntry?.rawResponse ?? ""}
                  selectedText={selState.active === "resp" && selState.resp.text ? selState.resp.text : selState.req.text}
                  selectionOrigin={selState.active === "resp" && selState.resp.text ? "resp" : "req"}
                  onClose={() => setInspectorOpen(false)}
                />
              </aside>
            </>
          )}

          <nav className="repeater-rail" aria-label="Logger sidebar rail">
            <button
              type="button"
              className={`rail-btn${inspectorOpen ? " on" : ""}`}
              onClick={() => setInspectorOpen((v) => !v)}
              title={inspectorOpen ? "Hide Inspector" : "Show Inspector"}
            >
              <span className="rail-icon" aria-hidden>
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="2" y="2" width="12" height="12" rx="2" />
                  <line x1="10" y1="2" x2="10" y2="14" />
                </svg>
              </span>
              <span className="rail-label">Inspector</span>
            </button>

            <div className="rail-spacer" />

            <div className="rail-bottom">
              <div className="popover-anchor">
                <button
                  ref={railGearBtnRef}
                  type="button"
                  className={`rail-gear${showRailSettings ? " on" : ""}`}
                  onClick={() => setShowRailSettings((v) => !v)}
                  title="Inspector layout settings"
                  aria-label="Inspector layout settings"
                >
                  ⚙
                </button>
                <AnchoredPopover
                  open={showRailSettings}
                  anchorRef={railGearBtnRef}
                  onClose={() => setShowRailSettings(false)}
                  preferSide="left"
                  className="rail-settings-popover"
                  role="dialog"
                  ariaLabel="Inspector layout settings"
                >
                  <div className="popover-section-title">Inspector Panel</div>
                  <div className="rail-settings-btns">
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        setDrawerWidth(330);
                        setInspectorOpen(true);
                        setShowRailSettings(false);
                      }}
                    >
                      Reset width
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        setInspectorOpen(false);
                        setShowRailSettings(false);
                      }}
                    >
                      Hide panel
                    </button>
                  </div>
                </AnchoredPopover>
              </div>
            </div>
          </nav>
        </div>
      </Split>
      )}

      {/* Filter Modals */}
      <LoggerViewFilterModal
        open={viewFilterModalOpen}
        value={logger.viewFilter}
        savedScripts={logger.savedScripts}
        matchedCount={sortedEntries.length}
        totalCount={logger.entries.length}
        onApply={(next, closeAfter) => {
          setLoggerViewFilter(next);
          if (closeAfter) setViewFilterModalOpen(false);
        }}
        onClose={() => setViewFilterModalOpen(false)}
        onSaveScript={(name, code) => saveLoggerScriptToLibrary(name, code)}
        onDeleteScript={(id) => deleteLoggerScriptFromLibrary(id)}
      />

      <LoggerCaptureFilterModal
        open={captureFilterModalOpen}
        value={logger.captureFilter}
        savedScripts={logger.savedScripts}
        onApply={(next, closeAfter) => {
          setLoggerCaptureFilter(next);
          if (closeAfter) setCaptureFilterModalOpen(false);
        }}
        onClose={() => setCaptureFilterModalOpen(false)}
        onSaveScript={(name, code) => saveLoggerScriptToLibrary(name, code)}
        onDeleteScript={(id) => deleteLoggerScriptFromLibrary(id)}
      />

      {/* Comment Dialog */}
      {commentModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Logger Comment"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCommentModal(null);
          }}
        >
          <div className="modal-box" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <strong>Comment on entry #{commentModal.id}</strong>
              <button type="button" className="icon-btn tiny" onClick={() => setCommentModal(null)} aria-label="Close">
                ×
              </button>
            </div>
            <div className="modal-body">
              <label className="label" htmlFor="logger-comment-input">Note / comment</label>
              <input
                id="logger-comment-input"
                type="text"
                className="input"
                value={commentModal.value}
                onChange={(e) => setCommentModal({ ...commentModal, value: e.target.value })}
                placeholder="Enter note or annotation…"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    updateLoggerComment(commentModal.id, commentModal.value);
                    setCommentModal(null);
                  } else if (e.key === "Escape") {
                    setCommentModal(null);
                  }
                }}
              />
            </div>
            <div className="modal-foot">
              <button type="button" className="btn small" onClick={() => setCommentModal(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn small primary"
                onClick={() => {
                  updateLoggerComment(commentModal.id, commentModal.value);
                  setCommentModal(null);
                }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tags Dialog */}
      {tagsModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Logger Tags"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setTagsModal(null);
          }}
        >
          <div className="modal-box" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <strong>
                Tags on {tagsModal.ids.length > 1 ? `${tagsModal.ids.length} entries` : `entry #${tagsModal.ids[0]}`}
              </strong>
              <button type="button" className="icon-btn tiny" onClick={() => setTagsModal(null)} aria-label="Close">
                ×
              </button>
            </div>
            <div className="modal-body">
              <label className="label" htmlFor="logger-tags-input">Comma-separated tags</label>
              <input
                id="logger-tags-input"
                type="text"
                className="input mono"
                value={tagsModal.value}
                onChange={(e) => setTagsModal({ ...tagsModal, value: e.target.value })}
                placeholder="authz, idor, slow, interesting"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    updateLoggerTags(
                      tagsModal.ids,
                      tagsModal.value.split(",").map((s) => s.trim()).filter(Boolean),
                    );
                    setTagsModal(null);
                  } else if (e.key === "Escape") {
                    setTagsModal(null);
                  }
                }}
              />
            </div>
            <div className="modal-foot">
              <button type="button" className="btn small" onClick={() => setTagsModal(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn small primary"
                onClick={() => {
                  updateLoggerTags(
                    tagsModal.ids,
                    tagsModal.value.split(",").map((s) => s.trim()).filter(Boolean),
                  );
                  setTagsModal(null);
                }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      <Menu menu={menu} close={closeMenu} />
    </div>
  );
}
