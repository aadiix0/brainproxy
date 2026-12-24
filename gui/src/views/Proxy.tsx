import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { bodyText, CliError, cancelCli, historyRequest, hostOf, isBinary, MAX_BODY, pathOf, rawResponse, run, textBytes, type Body, type HistoryEntry, type HistoryItem } from "../api";
import { originOf, useApp, type Handoff } from "../store";
import { AnchoredPopover } from "../ui/AnchoredPopover";
import { ask, confirm } from "../ui/Confirm";
import { copyAsCurl } from "../ui/CurlDialog";
import { DataTable, type Column } from "../ui/DataTable";
import { HttpView } from "../ui/HttpView";
import { buildMessageContextMenu } from "../ui/httpContextMenu.ts";
import { Icon } from "../ui/Icons";
import { Menu, useMenu, type MenuEntry } from "../ui/Menu";
import { HttpPairSplit } from "../ui/PaneSwitcher";
import { ScopeQuickToggle } from "../ui/ScopeToggle";
import { Split } from "../ui/Split";
import { usePoll } from "../ui/usePoll";
import { useActions } from "../ui/useActions.ts";
import { subTabActions } from "../nav";
import {
  appliedSaved,
  clearLocalSaved,
  DEFAULT_FILTER,
  failPage,
  FILTERS_LIST_ARGS,
  isCurrent,
  isRefused,
  loadSaved,
  modeOf,
  mergePage,
  needsSearch,
  newSearch,
  refusedForGood,
  rerun,
  searchFrom,
  mergeLocal,
  deleteNamed,
  saveAs,
  saveChange,
  SavedMoved,
  savedFrom,
  searchArgs,
  searchFor,
  searchNote,
  visibleRows,
  withMode,
  usesEditableFields,
  type ContentSearch,
  type Cli,
  type SavedFilter,
  type SavedChange,
  type SavedState,
  type SearchMode,
  type SearchQuery,
  type TrafficFilter,
} from "./trafficFilter";
import {
  highlightColorArgs,
  highlightColorFromTags,
  isMutationRequest,
  REFUSED_HINT,
  scanArgs,
  scanBlocker,
  scanConfirm,
  withHighlightColor,
  type HistoryPick,
  type TrafficHighlightColor,
} from "./trafficActions";
import { ORGANISER_COLORS, type OrganiserColor } from "./organiser.ts";
import { EventStreams } from "./EventStreams";
import { modifiedRequestLabel, modifiedResponseLabel, ruleEditNote, scriptStop } from "./matchReplace.ts";
import { WebSockets } from "./WebSockets";
import { FORWARD, filterChange, filterChanged, INTERCEPT_CHANGED, INTERCEPT_FILTER_HELP, interceptChanger, interceptEnableArgs, savedQueries, savedQueryFor, type InterceptSettings } from "./intercept";
import { TrafficExport } from "./TrafficExport.tsx";
import { PocDialog } from "./PocDialog";
import type { PocKind, PocSource } from "./poc.ts";
import { dueIds, mergeRechecked, recheckCalls, SLOW_EVERY_MS, stillPending, withPending, type Pending } from "./trafficPending.ts";
import { nonColorTags, pwnfoxColor, pwnfoxColorFromTags, pwnfoxRowClass } from "./pwnfox";
import {
  countActiveInterceptFilters,
  countActiveTrafficFilters,
  loadProxyExpanded,
  saveProxyExpanded,
  type ProxyExpandedState,
  type ProxySubTab,
} from "./proxyHeader.ts";
import { dispatchShowJsRecon } from "./jsRecon.ts";
import {
  buildSaveItemContent,
  defaultItemFilename,
  dispatchFocusSiteMap,
  downloadTextFile,
  openUrlInBrowser,
  runPassiveScan,
  updateHostScope,
} from "../ui/contextTools.ts";
import { normalizeSavedScripts } from "./siteMapFilter.ts";
import {
  countActiveTrafficHistoryFilters,
  DEFAULT_TRAFFIC_HISTORY_FILTER,
  evaluateTrafficHistoryRows,
  loadLocalTrafficHistoryFilter,
  loadLocalTrafficScripts,
  normalizeTrafficHistoryFilter,
  saveLocalTrafficHistoryFilter,
  saveLocalTrafficScripts,
  summarizeTrafficHistoryFilter,
  trafficFilterNeedsDeepColumns,
  type SavedTrafficScript,
  type TrafficDeepColumns,
  type TrafficHistoryFilter,
} from "./trafficHistoryFilter.ts";
import { TrafficFilterModal } from "./TrafficFilterModal.tsx";

export function ProxyView({
  active = true,
  browsers = [],
  onOpenBrowser,
}: {
  active?: boolean;
  browsers?: { id: string; name: string; kind: string }[];
  onOpenBrowser?: (id: string) => void;
}) {
  const app = useApp();
  const [sub, setSub] = useState<ProxySubTab>("history");
  const [expanded, setExpanded] = useState<ProxyExpandedState>(() => loadProxyExpanded());
  const [interceptSlot, setInterceptSlot] = useState<HTMLDivElement | null>(null);
  const [historySlot, setHistorySlot] = useState<HTMLDivElement | null>(null);
  const [wsSlot, setWsSlot] = useState<HTMLDivElement | null>(null);
  const [sseSlot, setSseSlot] = useState<HTMLDivElement | null>(null);
  const [endSlot, setEndSlot] = useState<HTMLDivElement | null>(null);
  const browserMenu = useMenu();

  const toggleExpanded = (tab: ProxySubTab) => {
    setExpanded((prev) => {
      const next = { ...prev, [tab]: !prev[tab] };
      saveProxyExpanded(next);
      return next;
    });
  };

  // Traffic opened from elsewhere (an import's requests).
  useEffect(() => {
    if (app.traffic) setSub("history");
  }, [app.traffic]);
  useActions(
    subTabActions("proxy", "Proxy", [["intercept", "Intercept"], ["history", "Traffic"], ["ws", "WebSockets"], ["sse", "Event streams"]] as const, (s) => {
      app.setTab("proxy");
      setSub(s);
    }),
  );
  return (
    <div className="col fill">
      <div className="subtabs proxy-subtabs">
        {browsers.length > 0 && onOpenBrowser && (
          <div className="proxy-browser-dock">
            <button
              type="button"
              className="proxy-browser-btn"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                browserMenu.open(
                  { clientX: r.left, clientY: r.bottom + 4 },
                  browsers.map((b) => ({
                    label: `${b.name}${b.kind === "firefox" ? " (import the CA once)" : ""}`,
                    action: () => onOpenBrowser(b.id),
                  })),
                );
              }}
              title="Open a browser routed through the proxy"
              aria-label="Open browser through proxy"
            >
              <Icon name="globe" size={15} />
              <span className="proxy-browser-caret" aria-hidden="true">▾</span>
            </button>
            <span className="proxy-browser-divider" aria-hidden="true" />
          </div>
        )}
        <div className={`proxy-subtab-group${sub === "intercept" ? " active" : ""}`}>
          <button type="button" className={sub === "intercept" ? "on" : ""} onClick={() => setSub("intercept")}>
            Intercept
          </button>
          {sub === "intercept" && <div className="proxy-inline-controls" ref={setInterceptSlot} />}
        </div>
        <div className={`proxy-subtab-group${sub === "history" ? " active" : ""}`}>
          <button type="button" className={sub === "history" ? "on" : ""} onClick={() => setSub("history")}>
            Traffic
          </button>
          {sub === "history" && <div className="proxy-inline-controls" ref={setHistorySlot} />}
        </div>
        <div className={`proxy-subtab-group${sub === "ws" ? " active" : ""}`}>
          <button type="button" className={sub === "ws" ? "on" : ""} onClick={() => setSub("ws")}>
            WebSockets
          </button>
          {sub === "ws" && <div className="proxy-inline-controls" ref={setWsSlot} />}
        </div>
        <div className={`proxy-subtab-group${sub === "sse" ? " active" : ""}`}>
          <button type="button" className={sub === "sse" ? "on" : ""} onClick={() => setSub("sse")}>
            Event streams
          </button>
          {sub === "sse" && <div className="proxy-inline-controls" ref={setSseSlot} />}
        </div>
        <div className="proxy-header-end" ref={setEndSlot} />
      </div>
      <div className="fill" hidden={sub !== "history"}>
        <History
          active={active && sub === "history"}
          expanded={expanded.history}
          onToggleExpanded={() => toggleExpanded("history")}
          headerSlot={sub === "history" ? historySlot : null}
          endSlot={sub === "history" ? endSlot : null}
        />
      </div>
      <div className="fill" hidden={sub !== "intercept"}>
        <Intercept
          active={active && sub === "intercept"}
          expanded={expanded.intercept}
          onToggleExpanded={() => toggleExpanded("intercept")}
          headerSlot={sub === "intercept" ? interceptSlot : null}
          endSlot={sub === "intercept" ? endSlot : null}
        />
      </div>
      <div className="fill" hidden={sub !== "ws"}>
        <WebSockets
          active={active && sub === "ws"}
          expanded={expanded.ws}
          onToggleExpanded={() => toggleExpanded("ws")}
          headerSlot={sub === "ws" ? wsSlot : null}
          endSlot={sub === "ws" ? endSlot : null}
        />
      </div>
      <div className="fill" hidden={sub !== "sse"}>
        <EventStreams
          active={active && sub === "sse"}
          expanded={expanded.sse}
          onToggleExpanded={() => toggleExpanded("sse")}
          headerSlot={sub === "sse" ? sseSlot : null}
          endSlot={sub === "sse" ? endSlot : null}
        />
      </div>
      <Menu menu={browserMenu.menu} close={browserMenu.close} />
    </div>
  );
}

// ---------------- HTTP history ----------------

const statusClass = (s: number | null) => (s == null ? "s0" : s >= 500 ? "s5" : s >= 400 ? "s4" : s >= 300 ? "s3" : "s2");

/** Who or what recorded an entry, as the column shows it. */
const ORIGIN_LABEL: Record<string, string> = { gui: "app", cli: "CLI", mcp: "agent" };

const COLUMNS: Column<HistoryItem>[] = [
  { key: "id", label: "#", width: 56, value: (r) => r.id, align: "right" },
  { key: "host", label: "Host", width: 170, value: (r) => hostOf(r.url) },
  { key: "method", label: "Method", width: 64, value: (r) => r.method, render: (r) => <span className="method">{r.method}</span> },
  { key: "path", label: "URL", width: 340, value: (r) => pathOf(r.url) },
  {
    key: "status",
    label: "Status",
    width: 58,
    value: (r) => r.status,
    render: (r) => {
      if (r.error) return <span className="s5" title={r.error}>{scriptStop(r.edited_by)?.outcome === "blocked" ? "blocked" : "error"}</span>;
      // A request rule's script answered it: the status is the script's, not the target's.
      const stop = scriptStop(r.edited_by);
      if (stop?.outcome === "answered")
        return (
          <span className={`${statusClass(r.status)} script-answer`} title={stop.note}>
            {r.status ?? "—"}*
          </span>
        );
      return <span className={statusClass(r.status)}>{r.status ?? "—"}</span>;
    },
    align: "right",
  },
  { key: "length", label: "Length", width: 70, value: (r) => r.resp_body_length, align: "right" },
  { key: "mime", label: "MIME", width: 110, value: (r) => (r.resp_content_type ?? "").split(";")[0] },
  { key: "title", label: "Title", width: 180, value: (r) => r.title },
  { key: "source", label: "Source", width: 70, value: (r) => r.source },
  {
    key: "origin",
    label: "By",
    width: 60,
    value: (r) => r.origin ?? "unknown",
    render: (r) => <span title={r.client_addr ? `proxy client ${r.client_addr}` : undefined}>{ORIGIN_LABEL[r.origin ?? ""] ?? "unknown"}</span>,
  },
  { key: "ms", label: "Time", width: 60, value: (r) => r.duration_ms, render: (r) => (r.duration_ms == null ? "" : `${r.duration_ms} ms`), align: "right" },
  {
    key: "notes",
    label: "Notes",
    width: 160,
    value: (r) => [scriptStop(r.edited_by)?.outcome === "answered" ? "script answer" : null, r.note, ...nonColorTags(r.tags)].filter(Boolean).join(" "),
    render: (r) => (
      <>
        {scriptStop(r.edited_by)?.outcome === "answered" && (
          <span className="tag warn" title={scriptStop(r.edited_by)?.note}>
            script answer
          </span>
        )}
        {nonColorTags(r.tags).map((t) => (
          <span key={t} className="tag">
            {t}
          </span>
        ))}
        {r.note && <span className="note">{r.note}</span>}
      </>
    ),
  },
];

const PLACEHOLDER: Record<SearchMode, string> = {
  text: "Filter: URL, title, or method",
  contents: "Search requests and responses",
  query: 'Query, e.g. status:5xx resp.body:"stack trace"',
};

const QUERY_HELP =
  "FIELD:VALUE contains (ASCII letters in any case), = equals, != differs, ~ and !~ match a regex, < <= > >= compare numbers and times, FIELD:* is present. " +
  "Fields include method, host, path, url, query, status (also 5xx), length, duration, time, source, origin, tag, note, title, type, " +
  "req, resp, req.body, resp.body, body, req.header.NAME and resp.header.NAME. A bare word searches the URL and title. " +
  "Terms side by side must all match; AND, OR, NOT (any case) and ( ) combine them; quote values with spaces. Runs history list --filter.";

const MODE_HELP: Record<SearchMode, string> = {
  text: "The text filters the URL, title and method of the rows shown",
  contents:
    "Search inside requests and responses: headers and bodies, compressed bodies included. Literal unless .* is on: the text must appear as stored (URL-encoded or JSON-escaped text included), in the same case unless Aa is off. Runs history list --contains.",
  query: QUERY_HELP,
};

function History({
  active,
  expanded,
  onToggleExpanded,
  headerSlot,
  endSlot,
}: {
  active: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  headerSlot: HTMLDivElement | null;
  endSlot: HTMLDivElement | null;
}) {
  const app = useApp();
  const [rows, setRows] = useState<HistoryItem[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [clearedBefore, setClearedBefore] = useState<number>(() => {
    try {
      const raw = localStorage.getItem("brainproxy:traffic_cleared_before:" + app.project);
      return raw ? parseInt(raw, 10) || 0 : 0;
    } catch {
      return 0;
    }
  });
  const [clearedIds, setClearedIds] = useState<Set<number>>(() => {
    try {
      const raw = localStorage.getItem("brainproxy:traffic_cleared_ids:" + app.project);
      if (!raw) return new Set<number>();
      const arr = JSON.parse(raw);
      return new Set<number>(Array.isArray(arr) ? arr : []);
    } catch {
      return new Set<number>();
    }
  });
  const [entry, setEntry] = useState<HistoryEntry | null>(null);
  const [filter, setFilter] = useState<TrafficFilter>(DEFAULT_FILTER);
  const [saved, setSaved] = useState<SavedFilter[]>([]);
  // The saved filters and their revision in the project, for the next save (0: none saved yet).
  const savedState = useRef<SavedState>({ rev: 0, list: [] });
  // Goes up when the project changes or the view closes: a load or save that answers later is dropped.
  const savedGen = useRef(0);
  const takeSaved = (s: SavedState, gen: number) => {
    // Another project's answer, or an older revision than one already shown (a slow answer).
    if (gen !== savedGen.current || s.rev < savedState.current.rev) return;
    savedState.current = s;
    setSaved(s.list);
  };
  // Every call names the project it was made for, so one still queued when another project
  // opens can't write there.
  const cliFor =
    (project: string): Cli =>
    (args, stdin) =>
      run(args, { stdin, project });
  const isConflict = (e: unknown) => e instanceof CliError && e.kind === "conflict";
  // Loads, saves and the move from local storage run one after another (`saveQueue`), each on
  // the state the one before left, so two quick saves don't send the same revision.
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const enqueue = (gen: number, work: () => Promise<void>) => {
    saveQueue.current = saveQueue.current.then(() => (gen === savedGen.current ? work() : undefined));
  };
  // Saved filters live in the project. An older build kept them in this app's storage: they
  // are added to the project's (whatever an agent or the CLI saved there first), then removed.
  useEffect(() => {
    const gen = ++savedGen.current;
    const project = app.project;
    const cli = cliFor(project);
    savedState.current = { rev: 0, list: [] };
    setSaved([]);
    enqueue(gen, async () => {
      try {
        const d = await cli(FILTERS_LIST_ARGS);
        takeSaved({ rev: d.rev, list: savedFrom(d.filters) }, gen);
        const local = loadSaved(project);
        if (gen !== savedGen.current || !local.length) return;
        try {
          const merged = await saveChange(cli, savedState.current, (list) => mergeLocal(list, local), isConflict);
          clearLocalSaved(project);
          takeSaved(merged, gen);
        } catch (e: any) {
          // Still shown, and kept where they were: the next save (or open) tries the project again.
          if (gen !== savedGen.current) return;
          takeSaved({ rev: savedState.current.rev, list: mergeLocal(savedState.current.list, local) }, gen);
          app.toast(`Saved filters stay in this app until they can be saved in the project: ${e.message}`, "error");
        }
      } catch (e: any) {
        if (gen === savedGen.current) app.toast(`Saved filters: ${e.message}`, "error");
      }
    });
    return () => {
      savedGen.current++;
    };
  }, [app.project]);
  // The saved filter last chosen or saved, so two with the same state stay apart.
  const [picked, setPicked] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  // The proof-of-concept page dialog, for a recorded request.
  const [poc, setPoc] = useState<{ kind: PocKind; source: PocSource } | null>(null);
  const lastId = useRef(0);
  const { menu, open, close } = useMenu();
  // Opened to show one source's requests: that source alone, and none of them hidden by another filter.
  useEffect(() => {
    if (app.traffic) setFilter({ ...DEFAULT_FILTER, sources: [app.traffic.source] });
  }, [app.traffic]);

  // Contents search: the CLI matches the text inside requests and responses. It runs page by
  // page up to the newest polled row, then searches only the rows each poll adds. A failed
  // page is tried again on a later poll, waiting longer after each failure.
  const search = useRef<ContentSearch | null>(null);
  const [found, setFound] = useState<ContentSearch | null>(null);
  const searching = useRef(false);
  // The CLI call running for the search, stopped when the query changes.
  const searchCall = useRef<string | null>(null);
  // The filter in force, which decides which matches count toward the cap.
  const current = useRef(filter);
  current.current = filter;
  const searchMore = async () => {
    if (searching.current) return;
    searching.current = true;
    try {
      for (;;) {
        const s = search.current;
        const upTo = lastId.current;
        if (!s || !needsSearch(s, upTo)) return;
        const call = `traffic-search-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        searchCall.current = call;
        let next: ContentSearch;
        try {
          next = mergePage(s, (await run<{ items?: HistoryItem[] }>(searchArgs(s), { call })).items ?? [], upTo);
        } catch (e: any) {
          // A query that doesn't parse fails the same way every time: stop until it changes.
          next = failPage(s, e.message, Date.now(), e instanceof CliError && e.kind === "invalid_input" && refusedForGood(s.query));
        } finally {
          searchCall.current = null;
        }
        // The query changed (this call was stopped) or the cap was worked out again
        // meanwhile: drop this page and carry on with the search as it is now.
        if (search.current !== s) continue;
        search.current = next;
        setFound(next);
        if (next.error) return;
      }
    } finally {
      searching.current = false;
    }
  };

  // Rows whose request was out when they were read (see trafficPending.ts), read again by id.
  const pending = useRef<Pending>(new Map());
  const rechecking = useRef(false);
  const lastSlow = useRef(0);
  const recheck = async (ids: number[]) => {
    if (!ids.length || rechecking.current) return;
    rechecking.current = true;
    try {
      for (const c of recheckCalls(ids)) {
        const d = await run<{ items?: HistoryItem[] }>(c.args);
        const items = d.items ?? [];
        const before = pending.current;
        pending.current = stillPending(before, c.ids, items, Date.now());
        setRows((r) => mergeRechecked(r, items));
        // Answered now: a search that passed them while they had no response looks again.
        const answered = c.ids.filter((id) => before.has(id) && !pending.current.has(id));
        if (answered.length && search.current) {
          search.current = searchFrom(search.current, Math.min(...answered));
          setFound(search.current);
        }
      }
    } catch {
      // Still pending: the next poll asks again.
    } finally {
      rechecking.current = false;
    }
  };

  // Fetch only new rows each tick (ids only grow), then search them.
  usePoll(async () => {
    const now = Date.now();
    const slow = now - lastSlow.current >= SLOW_EVERY_MS;
    if (slow) lastSlow.current = now;
    const waiting = dueIds(pending.current, now, slow);
    for (;;) {
      const d = await run<{ items?: HistoryItem[] }>(["history", "list", "--after", String(lastId.current), "--limit", "2000"]);
      const items = d.items ?? [];
      if (!items.length) break;
      lastId.current = items[items.length - 1].id;
      pending.current = withPending(pending.current, items, Date.now());
      // Overlapping polls can fetch the same rows; keep each id once.
      setRows((r) => {
        const max = r.length ? r[r.length - 1].id : 0;
        return [...r, ...items.filter((i) => i.id > max)];
      });
      if (items.length < 2000) break;
    }
    await recheck(waiting);
    await searchMore();
  }, 1500, active);

  // A new search shortly after the text, the single source or (for a contents search) Aa stops changing. The old one's
  // CLI call is stopped at once: it may be reading every body in the project.
  const wanted = JSON.stringify(searchFor(filter));
  useEffect(() => {
    const want = JSON.parse(wanted) as SearchQuery | null;
    if (!want) {
      setFound(null);
      return;
    }
    const t = setTimeout(() => {
      search.current = newSearch(want);
      setFound(search.current);
      searchMore();
    }, 300);
    return () => {
      clearTimeout(t);
      search.current = null;
      if (searchCall.current) cancelCli(searchCall.current).catch(() => {});
    };
  }, [wanted]);

  // A modified exchange (Intercept edit, Match & Replace, or session rules) has two versions:
  // Original request vs Auto-modified / Edited request, and Original vs Auto-modified response.
  const [beforeRules, setBeforeRules] = useState(false);
  const [afterRules, setAfterRules] = useState(true);
  const [reqVariantOpen, setReqVariantOpen] = useState(false);
  const [respVariantOpen, setRespVariantOpen] = useState(false);
  const reqVariantBtnRef = useRef<HTMLButtonElement>(null);
  const respVariantBtnRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setBeforeRules(false);
    setAfterRules(true);
    setReqVariantOpen(false);
    setRespVariantOpen(false);
  }, [selected]);

  const row = rows.find((r) => r.id === selected);
  // A pending row's detail is read again once its response (or failure) is recorded.
  useEffect(() => {
    if (selected == null) return setEntry(null);
    let live = true;
    run<HistoryEntry>(["history", "show", String(selected), "--max-body", "2000000"])
      .then((e) => live && setEntry(e))
      .catch((e) => live && app.toast(e.message, "error"));
    return () => {
      live = false;
    };
  }, [selected, row?.status, row?.error, app.toast]);

  const [trafficHistoryFilter, setTrafficHistoryFilter] = useState<TrafficHistoryFilter>(loadLocalTrafficHistoryFilter);
  const trafficHistoryFilterRef = useRef(trafficHistoryFilter);
  trafficHistoryFilterRef.current = trafficHistoryFilter;
  const [trafficScripts, setTrafficScripts] = useState<SavedTrafficScript[]>(loadLocalTrafficScripts);
  const trafficScriptsRef = useRef(trafficScripts);
  trafficScriptsRef.current = trafficScripts;
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [modalDraftFilter, setModalDraftFilter] = useState<TrafficHistoryFilter | null>(null);

  useEffect(() => {
    let live = true;
    run<{ present?: boolean; data?: unknown }>(["project", "state", "traffic_history_filter"], {
      project: app.project,
    })
      .then((res) => {
        if (!live || !res?.present || !res.data) return;
        const loaded = normalizeTrafficHistoryFilter(res.data);
        trafficHistoryFilterRef.current = loaded;
        setTrafficHistoryFilter(loaded);
        saveLocalTrafficHistoryFilter(loaded);
      })
      .catch(() => {});
    run<{ present?: boolean; data?: unknown }>(["project", "state", "traffic_history_scripts"], {
      project: app.project,
    })
      .then((res) => {
        if (!live || !res?.present || !res.data) return;
        const loaded = normalizeSavedScripts(res.data);
        trafficScriptsRef.current = loaded;
        setTrafficScripts(loaded);
        saveLocalTrafficScripts(loaded);
      })
      .catch(() => {});
    run<{ present?: boolean; data?: unknown }>(["project", "state", "traffic_cleared_state"], {
      project: app.project,
    })
      .then((res) => {
        if (!live || !res?.present || !res.data) return;
        const d = res.data as { clearedBefore?: number; clearedIds?: number[] };
        if (typeof d.clearedBefore === "number") {
          setClearedBefore(d.clearedBefore);
        }
        if (Array.isArray(d.clearedIds)) {
          setClearedIds(new Set(d.clearedIds));
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [app.project]);

  const persistTrafficHistoryFilter = useCallback(
    (next: TrafficHistoryFilter) => {
      trafficHistoryFilterRef.current = next;
      setTrafficHistoryFilter(next);
      saveLocalTrafficHistoryFilter(next);
      run(["project", "state", "traffic_history_filter", "--set"], {
        project: app.project,
        stdin: JSON.stringify(next),
      }).catch(() => {});
    },
    [app.project],
  );

  const persistTrafficScripts = useCallback(
    (next: SavedTrafficScript[]) => {
      trafficScriptsRef.current = next;
      setTrafficScripts(next);
      saveLocalTrafficScripts(next);
      run(["project", "state", "traffic_history_scripts", "--set"], {
        project: app.project,
        stdin: JSON.stringify(next),
      }).catch(() => {});
    },
    [app.project],
  );

  const handleSaveTrafficScript = useCallback(
    (name: string, code: string) => {
      const now = new Date().toISOString();
      const existing = trafficScriptsRef.current.find((s) => s.name.toLowerCase() === name.toLowerCase());
      const next = existing
        ? trafficScriptsRef.current.map((s) => (s.id === existing.id ? { ...s, name, code, updatedAt: now } : s))
        : [
            { id: `thf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name, code, updatedAt: now },
            ...trafficScriptsRef.current,
          ];
      persistTrafficScripts(next);
      app.toast(`Saved filter script "${name}"`, "info");
    },
    [persistTrafficScripts, app.toast],
  );

  const handleDeleteTrafficScript = useCallback(
    (id: string) => {
      persistTrafficScripts(trafficScriptsRef.current.filter((s) => s.id !== id));
    },
    [persistTrafficScripts],
  );

  const persistClearedState = useCallback(
    (before: number, idsSet: Set<number>) => {
      setClearedBefore(before);
      setClearedIds(idsSet);
      try {
        localStorage.setItem("brainproxy:traffic_cleared_before:" + app.project, String(before));
        localStorage.setItem("brainproxy:traffic_cleared_ids:" + app.project, JSON.stringify([...idsSet]));
      } catch {}
      run(["project", "state", "traffic_cleared_state", "--set"], {
        project: app.project,
        stdin: JSON.stringify({ clearedBefore: before, clearedIds: [...idsSet] }),
      }).catch(() => {});
    },
    [app.project],
  );

  const handleClearTraffic = useCallback(async () => {
    if (
      !(await confirm(
        "Clear HTTP traffic history?",
        "Are you sure you want to clear the HTTP traffic history? (Note: Site Map endpoints and target data will not be cleared.)",
        "Clear traffic",
        "Cancel",
      ))
    ) {
      return;
    }
    const maxId = rows.reduce((m, r) => Math.max(m, r.id), lastId.current);
    persistClearedState(maxId, new Set<number>());
    setSelected(null);
    setSelectedIds([]);
    setEntry(null);
    app.toast("Traffic history cleared", "info");
  }, [rows, persistClearedState, app]);

  const handleDeleteRequests = useCallback(
    (targetIds: number[]) => {
      if (!targetIds.length) return;
      const nextSet = new Set(clearedIds);
      for (const id of targetIds) nextSet.add(id);
      persistClearedState(clearedBefore, nextSet);
      setSelectedIds((prev) => prev.filter((id) => !targetIds.includes(id)));
      if (selected != null && targetIds.includes(selected)) {
        setSelected(null);
        setEntry(null);
      }
      app.toast(
        targetIds.length === 1 ? `Deleted request #${targetIds[0]}` : `Deleted ${targetIds.length} requests`,
        "info",
      );
    },
    [clearedBefore, clearedIds, persistClearedState, selected, app],
  );

  const unclearedRows = useMemo(() => {
    if (clearedBefore === 0 && clearedIds.size === 0) return rows;
    return rows.filter((r) => r.id > clearedBefore && !clearedIds.has(r.id));
  }, [rows, clearedBefore, clearedIds]);

  const needsDeepTraffic =
    trafficFilterNeedsDeepColumns(trafficHistoryFilter) ||
    (filterModalOpen && modalDraftFilter != null && trafficFilterNeedsDeepColumns(modalDraftFilter));

  const deepCacheRef = useRef<{
    project: string;
    maxId: number;
    data: { byId: Map<number, TrafficDeepColumns>; loaded: boolean };
  }>({ project: "", maxId: 0, data: { byId: new Map(), loaded: false } });

  const [deepTrafficData] = usePoll<{ byId: Map<number, TrafficDeepColumns>; loaded: boolean }>(
    async () => {
      if (deepCacheRef.current.project !== app.project) {
        deepCacheRef.current = { project: app.project, maxId: 0, data: { byId: new Map(), loaded: false } };
      }
      const cache = deepCacheRef.current;
      // Skip SQLite completely when no new history rows arrived since the last deep fetch.
      if (cache.data.loaded && cache.maxId >= lastId.current && lastId.current > 0) {
        return cache.data;
      }
      const sql =
        cache.maxId > 0
          ? `SELECT id, req_headers, resp_headers, req_body_text, resp_body_text FROM history WHERE id > ${cache.maxId} ORDER BY id DESC`
          : "SELECT id, req_headers, resp_headers, req_body_text, resp_body_text FROM history ORDER BY id DESC";
      try {
        const d = await run<{ rows?: ({ id: number } & TrafficDeepColumns)[] }>([
          "query",
          sql,
          "--shape",
          "objects",
          "--limit",
          "20000",
        ]);
        const incoming = d.rows ?? [];
        if (cache.data.loaded && incoming.length === 0) {
          return cache.data;
        }
        const map = new Map(cache.data.byId);
        let maxId = cache.maxId;
        for (const item of incoming) {
          map.set(item.id, item);
          if (item.id > maxId) maxId = item.id;
        }
        const next = { byId: map, loaded: true };
        deepCacheRef.current = { project: app.project, maxId, data: next };
        return next;
      } catch {
        return cache.data.loaded ? cache.data : { byId: new Map<number, TrafficDeepColumns>(), loaded: true };
      }
    },
    4000,
    active && needsDeepTraffic,
  );

  const deepById = deepTrafficData?.byId;
  const refused = useMemo(() => unclearedRows.filter(isRefused).length, [unclearedRows]);
  const baseShown = useMemo(() => visibleRows(unclearedRows, filter, found), [unclearedRows, filter, found]);
  const historyFilterEval = useMemo(
    () => evaluateTrafficHistoryRows(baseShown, trafficHistoryFilter, deepById, app.isUrlInScope),
    [baseShown, trafficHistoryFilter, deepById, app.isUrlInScope],
  );
  const shown = historyFilterEval.matched;
  const modalPreviewStats = useMemo(() => {
    const targetFilter = filterModalOpen && modalDraftFilter ? modalDraftFilter : trafficHistoryFilter;
    const draftNeedsDeep = trafficFilterNeedsDeepColumns(targetFilter);
    if (filterModalOpen && draftNeedsDeep && !deepTrafficData?.loaded) {
      return { matched: 0, total: unclearedRows.length, loading: true, error: null, runtimeErrors: 0 };
    }
    const res = evaluateTrafficHistoryRows(unclearedRows, targetFilter, deepById, app.isUrlInScope);
    return {
      matched: res.matched.length,
      total: res.total,
      loading: false,
      error: res.error,
      runtimeErrors: res.runtimeErrors,
    };
  }, [filterModalOpen, modalDraftFilter, trafficHistoryFilter, deepTrafficData?.loaded, unclearedRows, deepById, app.isUrlInScope]);
  const contents = searchFor(filter) != null;
  const note = contents ? (isCurrent(found, filter) ? searchNote(found, lastId.current) : "Searching…") : "";

  const handoff = (id: number, f: (h: Handoff & { entry: HistoryEntry }) => void) =>
    historyRequest(id).then(
      (h) => f({ raw: h.raw, binary: h.binary, target: originOf(h.entry.url), entry: h.entry }),
      (e) => app.toast(e.message, "error"),
    );

  // Whether a pick carries a GraphQL mutation, from its recorded request, so the questions name it.
  // Unknown when the request can't be read: the questions then go by its method.
  const withMutation = (p: HistoryPick): Promise<HistoryPick> =>
    run<HistoryEntry>(["history", "show", String(p.id), MAX_BODY]).then(
      (e) => ({ ...p, mutation: isMutationRequest(bodyText(e.request), !!e.request.truncated) }),
      () => p,
    );

  // Attack traffic: asked first, then started in the background and shown in Scans › Tasks on a click.
  const scan = async (pick: HistoryPick) => {
    const [checks, picks] = await Promise.all([
      run<{ nuclei: unknown }>(["checks", "status"]).catch(() => ({ nuclei: null })),
      withMutation(pick).then((p) => [p]),
    ]);
    const defaults = { nuclei: !!checks.nuclei };
    const q = scanConfirm(picks, defaults);
    if (!(await confirm(q.title, q.message, q.ok, q.cancel))) return;
    try {
      const d = await run<{ job: number }>(scanArgs(picks, defaults, true));
      app.toast(`Active scan started (job ${d.job}). Click to follow it in Scans.`, "info", () => app.showJob(d.job));
    } catch (e: any) {
      app.toast(e.message, "error");
    }
  };

  // A note or tag edit can change which rows a query on notes or tags matches, also for rows
  // searched already: search again from the start. (Edits made elsewhere show on the next query.)
  const rerunQuery = () => {
    const s = search.current;
    if (!s || s.query.kind !== "filter" || !usesEditableFields(s.query.text)) return;
    if (searchCall.current) cancelCli(searchCall.current).catch(() => {});
    search.current = rerun(s);
    setFound(search.current);
    searchMore();
  };

  const highlightColor = (r: HistoryItem, color: TrafficHighlightColor) =>
    run(highlightColorArgs(r.id, r.tags, color))
      .then(() => setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, tags: withHighlightColor(x.tags ?? [], color) } : x))))
      .then(rerunQuery)
      .catch((e) => app.toast(e.message, "error"));

  // The palette's and shortcuts' Traffic actions, on the selected row, while Traffic shows.
  const noRow: string | false = row ? false : "Select a request in Traffic first";
  const rowBlocker = row ? scanBlocker(row) : null;
  useActions([
    { id: "proxy.traffic.filter", title: "Open HTTP history filter…", group: "Proxy", where: "proxy", hidden: !active, keywords: "bambda script mime status scope filter", run: () => setFilterModalOpen(true) },
    { id: "proxy.traffic.export", title: "Export Traffic as HAR…", group: "Proxy", where: "proxy", hidden: !active, keywords: "save har file", run: () => setExporting(true) },
    ...[
      { id: "proxy.traffic.replay", title: "Send the selected request to Replay", run: (r: HistoryItem) => handoff(r.id, (h) => app.sendToRepeater({ ...h, title: pathOf(r.url).slice(0, 24), origin: { view: "proxy", label: `Traffic #${r.id}` } })) },
      { id: "proxy.traffic.authAnalyzer", title: "Send the selected request to Auth Analyzer", run: (r: HistoryItem) => app.sendToAuthAnalyzer(r.id) },
      {
        id: "proxy.traffic.organiser",
        title: "Send the selected request to Organiser",
        run: (r: HistoryItem) =>
          handoff(r.id, (h) =>
            app.sendToOrganiser({
              rawRequest: h.raw,
              rawResponse: rawResponse(h.entry),
              binary: h.binary,
              target: h.target,
              url: r.url,
              tool: r.source ? r.source.charAt(0).toUpperCase() + r.source.slice(1) : "Proxy",
              statusCode: r.status ?? h.entry.response?.status ?? null,
              notes: r.note ?? "",
              historyId: r.id,
            }),
          ),
      },
      { id: "proxy.traffic.fuzzer", title: "Send the selected request to Fuzzer", run: (r: HistoryItem) => handoff(r.id, app.sendToFuzzer) },
      { id: "proxy.traffic.finding", title: "Create a finding from the selected request…", run: (r: HistoryItem) => app.newFinding({ url: r.url, method: r.method, history: [r.id] }) },
      { id: "proxy.traffic.csrfPoc", title: "CSRF proof of concept of the selected request…", keywords: "poc page form", run: (r: HistoryItem) => setPoc({ kind: "csrf", source: { historyId: r.id } }) },
      { id: "proxy.traffic.clickjackingPoc", title: "Clickjacking proof of concept of the selected request…", keywords: "poc page frame", run: (r: HistoryItem) => setPoc({ kind: "clickjacking", source: { historyId: r.id } }) },
    ].map((a) => ({ ...a, group: "Proxy", where: "proxy", hidden: !active, disabled: noRow, run: () => row && a.run(row) })),
    {
      id: "proxy.traffic.scan",
      title: "Scan the selected request…",
      group: "Proxy",
      where: "proxy",
      hidden: !active,
      disabled: noRow || rowBlocker || false,
      run: () => row && scan({ id: row.id, method: row.method, url: row.url }),
    },
  ]);

  const rowMenu = (r: HistoryItem, ev: React.MouseEvent) => {
    const pick = { id: r.id, method: r.method, url: r.url };
    const refused = isRefused(r);
    const noScan = scanBlocker(r);
    const currentColor = highlightColorFromTags(r.tags);
    const sendOrg = (collectionId?: string) =>
      handoff(r.id, (h) =>
        app.sendToOrganiser({
          rawRequest: h.raw,
          rawResponse: rawResponse(h.entry),
          binary: h.binary,
          target: h.target,
          url: r.url,
          tool: r.source ? r.source.charAt(0).toUpperCase() + r.source.slice(1) : "Proxy",
          statusCode: r.status ?? h.entry.response?.status ?? null,
          color: currentColor !== "none" ? currentColor : undefined,
          notes: r.note ?? "",
          historyId: r.id,
          collectionId,
        }),
      );
    const revealSiteMap = (url: string, historyId: number) => {
      app.setTab("target");
      setTimeout(() => dispatchFocusSiteMap({ url, historyId }), 0);
    };
    const targetIds = selectedIds.includes(r.id) && selectedIds.length > 1 ? selectedIds : [r.id];
    const baseItems = buildMessageContextMenu({
      isResponse: false,
      onSendToReplay: () =>
        handoff(r.id, (h) =>
          app.sendToRepeater({ ...h, title: pathOf(r.url).slice(0, 24), origin: { view: "proxy", label: `Traffic #${r.id}` } }),
        ),
      onSendToOrganiser: sendOrg,
      organiserCollections: app.organiser.collections,
      mcpConnected: app.mcpConnected,
      mcpCount: targetIds.length,
      mcpHasResponse: targetIds.length > 1 || r.status != null,
      onSendToMcp: (mode) => {
        void Promise.all(
          targetIds.map((id) =>
            historyRequest(id).then(({ raw, entry }) => ({
              sourceView: "Proxy",
              payloadMode: mode,
              method: entry.entry.method,
              url: entry.url,
              statusCode: entry.response?.status ?? null,
              rawRequest: raw,
              rawResponse: rawResponse(entry),
              targetOrigin: originOf(entry.url),
              historyId: id,
            })),
          ),
        )
          .then((items) => app.sendToMcp(items))
          .catch((e: Error) => app.toast(e.message, "error"));
      },
      onSendToFuzzer: () => handoff(r.id, app.sendToFuzzer),
      onSendToAuthAnalyzer: () => app.sendToAuthAnalyzer(r.id),
      onSendToParamMiner: (mode) => handoff(r.id, (h) => app.sendToParamMiner(mode, h)),
      onSendToCodec: () => handoff(r.id, (h) => app.sendToDecoder(h.raw)),
      onSendRequestToDiff: () => handoff(r.id, (h) => app.sendToComparer(h.raw)),
      onSendResponseToDiff: () => handoff(r.id, (h) => app.sendToComparer(rawResponse(h.entry))),
      onAnalyzeJs: () => {
        app.setTab("target");
        setTimeout(() => dispatchShowJsRecon({ historyId: r.id }), 0);
      },
      onScan: () => scan(pick),
      scanDisabled: !!noScan,
      scanHint: noScan ?? undefined,
      onPassiveScan: () => void runPassiveScan(app.toast),
      onSendToAccess: () => withMutation(pick).then((p) => app.sendToAccess([p])),
      accessDisabled: refused,
      accessHint: refused ? REFUSED_HINT : undefined,
      onCreateFinding: () => app.newFinding({ url: r.url, method: r.method, history: [r.id] }),
      onCsrfPoc: () => setPoc({ kind: "csrf", source: { historyId: r.id } }),
      onClickjackingPoc: () => setPoc({ kind: "clickjacking", source: { historyId: r.id } }),
      onRequestInBrowser: () => void openUrlInBrowser(r.url, app.toast),
      onAddHostToScope: () => void updateHostScope(r.url, "include", app.toast),
      onExcludeHostFromScope: () => void updateHostScope(r.url, "exclude", app.toast),
      onRevealInSiteMap: () => revealSiteMap(r.url, r.id),
      onCopyUrl: () => navigator.clipboard.writeText(r.url).then(() => app.toast("URL copied")),
      onCopyAsCurl: () => handoff(r.id, (h) => copyAsCurl(h.raw, h.target, h.binary, app.toast)),
      onSaveItem: () =>
        handoff(r.id, (h) => {
          const fname = defaultItemFilename(r.url, `traffic-${r.id}.http`);
          downloadTextFile(fname, buildSaveItemContent(h.raw, rawResponse(h.entry)));
          app.toast(`Saved ${fname}`);
        }),
      highlight: {
        current: currentColor,
        colors: ORGANISER_COLORS,
        onSelect: (id) => highlightColor(r, id as TrafficHighlightColor),
      },
      onAddNote: () => promptNote(r),
    });
    const trafficItems: MenuEntry[] = [
      ...baseItems,
      "-",
      {
        label: targetIds.length > 1 ? `Delete selected requests (${targetIds.length})` : "Delete request",
        action: () => handleDeleteRequests(targetIds),
      },
      {
        label: "Clear traffic",
        action: handleClearTraffic,
      },
      ...(clearedBefore > 0 || clearedIds.size > 0
        ? [
            {
              label: "Restore cleared traffic",
              action: () => {
                persistClearedState(0, new Set<number>());
                app.toast("Restored cleared traffic", "info");
              },
            },
          ]
        : []),
    ];
    open(ev, trafficItems);
  };

  // Saved filters are kept in the project (`history filters`), so they travel with it.
  const applied = appliedSaved(saved, filter, picked);
  const keepSaved = (change: SavedChange) => {
    const gen = savedGen.current;
    const cli = cliFor(app.project);
    enqueue(gen, async () => {
      try {
        takeSaved(await saveChange(cli, savedState.current, change, isConflict), gen);
      } catch (e: any) {
        if (gen !== savedGen.current) return;
        if (e instanceof SavedMoved) takeSaved(e.now, gen);
        app.toast(e instanceof SavedMoved ? e.message : `Saved filters: ${e.message}`, "error");
      }
    });
  };
  const saveFilter = async () => {
    const name = (await ask("Save the current filter", "Name it to apply it again later.", "Save", "Cancel", applied ?? ""))?.trim();
    if (!name) return;
    if (name !== applied && saved.some((s) => s.name === name) && !(await confirm(`Replace the filter ${name}?`, "A saved filter already has that name.", "Replace", "Cancel"))) return;
    keepSaved(saveAs(name, filter));
    setPicked(name);
  };
  const deleteFilter = async () => {
    if (!applied || !(await confirm(`Delete the filter ${applied}?`, "Only the saved filter is deleted, not any traffic.", "Delete", "Cancel"))) return;
    keepSaved(deleteNamed(applied));
  };

  const activeFilterCount = useMemo(
    () => countActiveTrafficFilters(filter) + countActiveTrafficHistoryFilters(trafficHistoryFilter),
    [filter, trafficHistoryFilter],
  );
  const filterSummary = useMemo(() => summarizeTrafficHistoryFilter(trafficHistoryFilter), [trafficHistoryFilter]);
  const resetAllTrafficFilters = () => {
    setFilter(DEFAULT_FILTER);
    setPicked(null);
    persistTrafficHistoryFilter(DEFAULT_TRAFFIC_HISTORY_FILTER);
  };
  const countText = contents
    ? `${shown.length} match${shown.length === 1 ? "" : "es"} of ${unclearedRows.length} items`
    : shown.length === unclearedRows.length
      ? `${unclearedRows.length} items`
      : `${shown.length} of ${unclearedRows.length} items`;

  const promptNote = (item: HistoryItem) => {
    const text = window.prompt("Note for #" + item.id, item.note ?? "");
    if (text == null) return;
    run(["history", "note", String(item.id), ...(text ? ["--", text] : [])])
      .then(() => setRows((rs) => rs.map((x) => (x.id === item.id ? { ...x, note: text || null } : x))))
      .then(rerunQuery)
      .catch((e) => app.toast(e.message, "error"));
  };

  const activeRow = row ?? entry?.entry ?? null;
  const activePwnfox = activeRow ? pwnfoxColorFromTags(activeRow.tags) : null;
  const activeHighlight = activeRow ? highlightColorFromTags(activeRow.tags) : "none";
  const reqColor = activePwnfox || (activeHighlight !== "none" ? activeHighlight : null);
  const msgContext = (isResponse: boolean): MenuEntry[] => {
    if (!activeRow) return [];
    const pick = { id: activeRow.id, method: activeRow.method, url: activeRow.url };
    const refused = isRefused(activeRow);
    const noScan = scanBlocker(activeRow);
    const currentColor = highlightColorFromTags(activeRow.tags);
    const baseItems = buildMessageContextMenu({
      isResponse,
      onSendToReplay: () =>
        handoff(activeRow.id, (h) =>
          app.sendToRepeater({ ...h, title: pathOf(activeRow.url).slice(0, 24), origin: { view: "proxy", label: `Traffic #${activeRow.id}` } }),
        ),
      onAnalyzeJs: () => {
        app.setTab("target");
        setTimeout(() => dispatchShowJsRecon({ historyId: activeRow.id }), 0);
      },
      onSendToAuthAnalyzer: () => app.sendToAuthAnalyzer(activeRow.id),
      onSendToParamMiner: (mode) => handoff(activeRow.id, (h) => app.sendToParamMiner(mode, h)),
      mcpConnected: app.mcpConnected,
      mcpHasResponse: activeRow.status != null,
      onSendToMcp: (mode) =>
        handoff(activeRow.id, (h) =>
          app.sendToMcp({
            sourceView: "Proxy",
            payloadMode: mode,
            method: activeRow.method,
            url: activeRow.url,
            statusCode: activeRow.status ?? h.entry.response?.status ?? null,
            rawRequest: h.raw,
            rawResponse: rawResponse(h.entry),
            targetOrigin: h.target,
            historyId: activeRow.id,
          }),
        ),
      onSendToOrganiser: (collectionId) =>
        handoff(activeRow.id, (h) =>
          app.sendToOrganiser({
            rawRequest: h.raw,
            rawResponse: rawResponse(h.entry),
            binary: h.binary,
            target: h.target,
            url: activeRow.url,
            tool: activeRow.source ? activeRow.source.charAt(0).toUpperCase() + activeRow.source.slice(1) : "Proxy",
            statusCode: activeRow.status ?? h.entry.response?.status ?? null,
            color: currentColor !== "none" ? currentColor : undefined,
            notes: activeRow.note ?? "",
            historyId: activeRow.id,
            collectionId,
          }),
        ),
      organiserCollections: app.organiser.collections,
      onSendToFuzzer: () => handoff(activeRow.id, app.sendToFuzzer),
      onCreateFinding: () => app.newFinding({ url: activeRow.url, method: activeRow.method, history: [activeRow.id] }),
      onScan: () => scan(pick),
      scanDisabled: !!noScan,
      scanHint: noScan ?? undefined,
      onPassiveScan: () => void runPassiveScan(app.toast),
      onSendToAccess: () => withMutation(pick).then((p) => app.sendToAccess([p])),
      accessDisabled: refused,
      accessHint: refused ? REFUSED_HINT : undefined,
      onCsrfPoc: () => setPoc({ kind: "csrf", source: { historyId: activeRow.id } }),
      onClickjackingPoc: () => setPoc({ kind: "clickjacking", source: { historyId: activeRow.id } }),
      onRequestInBrowser: () => void openUrlInBrowser(activeRow.url, app.toast),
      onAddHostToScope: () => void updateHostScope(activeRow.url, "include", app.toast),
      onExcludeHostFromScope: () => void updateHostScope(activeRow.url, "exclude", app.toast),
      onRevealInSiteMap: () => {
        app.setTab("target");
        setTimeout(() => dispatchFocusSiteMap({ url: activeRow.url, historyId: activeRow.id }), 0);
      },
      onCopyUrl: () => navigator.clipboard.writeText(activeRow.url).then(() => app.toast("URL copied")),
      onCopyAsCurl: () => handoff(activeRow.id, (h) => copyAsCurl(h.raw, h.target, h.binary, app.toast)),
      onSaveItem: () =>
        handoff(activeRow.id, (h) => {
          const fname = defaultItemFilename(activeRow.url, `traffic-${activeRow.id}.http`);
          downloadTextFile(fname, buildSaveItemContent(h.raw, rawResponse(h.entry)));
          app.toast(`Saved ${fname}`);
        }),
      onAddNote: () => promptNote(activeRow),
      highlight: {
        current: currentColor,
        colors: ORGANISER_COLORS,
        onSelect: (id) => highlightColor(activeRow, id as TrafficHighlightColor),
      },
    });
    const msgItems: MenuEntry[] = [
      ...baseItems,
      "-",
      {
        label: "Delete request",
        action: () => handleDeleteRequests([activeRow.id]),
      },
      {
        label: "Clear traffic",
        action: handleClearTraffic,
      },
      ...(clearedBefore > 0 || clearedIds.size > 0
        ? [
            {
              label: "Restore cleared traffic",
              action: () => {
                persistClearedState(0, new Set<number>());
                app.toast("Restored cleared traffic", "info");
              },
            },
          ]
        : []),
    ];
    return msgItems;
  };

  return (
    <div className="col fill">
      {headerSlot &&
        createPortal(
          <>
            <ScopeQuickToggle
              active={trafficHistoryFilter.mode === "settings" && trafficHistoryFilter.settings.onlyInScope}
              onToggle={() =>
                persistTrafficHistoryFilter({
                  ...trafficHistoryFilter,
                  mode: "settings",
                  settings: {
                    ...trafficHistoryFilter.settings,
                    onlyInScope: !trafficHistoryFilter.settings.onlyInScope,
                  },
                })
              }
            />
            <button
              type="button"
              className={`proxy-collapse-btn${expanded ? " open" : ""}${activeFilterCount > 0 ? " has-active" : ""}`}
              onClick={onToggleExpanded}
              aria-expanded={expanded}
              title={expanded ? "Collapse Traffic filters" : "Expand Traffic filters"}
            >
              <span className="proxy-collapse-arrow" aria-hidden="true">▸</span>
              {activeFilterCount > 0 && (
                <span className="proxy-filter-badge" title={`${activeFilterCount} active filter${activeFilterCount === 1 ? "" : "s"}`}>
                  {activeFilterCount}
                </span>
              )}
            </button>
            {!expanded && activeFilterCount > 0 && (
              <button
                type="button"
                className="proxy-inline-reset"
                onClick={resetAllTrafficFilters}
                title="Reset all active Traffic filters"
              >
                Reset
              </button>
            )}
          </>,
          headerSlot,
        )}
      {endSlot &&
        createPortal(
          <>
            {note && (
              <span className={`proxy-header-meta ${found?.error && isCurrent(found, filter) ? "s5" : "muted"}`} aria-live="polite">
                {note}
              </span>
            )}
            <span className="proxy-header-count muted">{countText}</span>
          </>,
          endSlot,
        )}
      {expanded && (
        <div className="thf-bar">
          <button
            type="button"
            className="thf-summary-btn"
            onClick={() => setFilterModalOpen(true)}
            title="Click to configure HTTP history filter (Settings mode & Burp Bambda Script mode)"
          >
            <span className="smf-summary-icon" aria-hidden="true">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path
                  d="M2.2 3.2h11.6L9.4 8.2v4.1l-2.8 1.2V8.2L2.2 3.2z"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className="smf-summary-label">Filter:</span>
            {trafficHistoryFilter.mode === "script" && <span className="smf-mode-pill">Script</span>}
            {historyFilterEval.error && (
              <span className="smf-err-pill" title={historyFilterEval.error}>
                Error
              </span>
            )}
            <span className="smf-summary-text ellipsis">{filterSummary}</span>
          </button>

          <div className="thf-quick-pills">
            <button
              type="button"
              className={`thf-chip${trafficHistoryFilter.mode === "settings" && trafficHistoryFilter.settings.onlyInScope ? " on" : ""}`}
              onClick={() =>
                persistTrafficHistoryFilter({
                  ...trafficHistoryFilter,
                  mode: "settings",
                  settings: {
                    ...trafficHistoryFilter.settings,
                    onlyInScope: !trafficHistoryFilter.settings.onlyInScope,
                  },
                })
              }
              title="Show only in-scope requests"
            >
              In-scope{trafficHistoryFilter.settings.onlyInScope && refused > 0 ? ` (-${refused})` : ""}
            </button>
            <button
              type="button"
              className={`thf-chip${trafficHistoryFilter.mode === "settings" && trafficHistoryFilter.settings.extHideEnabled ? " on" : ""}`}
              onClick={() =>
                persistTrafficHistoryFilter({
                  ...trafficHistoryFilter,
                  mode: "settings",
                  settings: {
                    ...trafficHistoryFilter.settings,
                    extHideEnabled: !trafficHistoryFilter.settings.extHideEnabled,
                  },
                })
              }
              title={`Hide file extensions (${trafficHistoryFilter.settings.extHide || "js,gif,jpg,png"})`}
            >
              Hide static
            </button>
            <button
              type="button"
              className={`thf-chip${trafficHistoryFilter.mode === "settings" && trafficHistoryFilter.settings.onlyParameterized ? " on" : ""}`}
              onClick={() =>
                persistTrafficHistoryFilter({
                  ...trafficHistoryFilter,
                  mode: "settings",
                  settings: {
                    ...trafficHistoryFilter.settings,
                    onlyParameterized: !trafficHistoryFilter.settings.onlyParameterized,
                  },
                })
              }
              title="Show only parameterized requests"
            >
              Parameterized
            </button>
          </div>

          <input
            className="input"
            style={{ width: 200 }}
            placeholder={PLACEHOLDER[modeOf(filter)]}
            title={modeOf(filter) === "query" ? QUERY_HELP : undefined}
            spellCheck={false}
            value={filter.text}
            onChange={(e) => setFilter({ ...filter, text: e.target.value })}
          />
          <select
            className="input"
            aria-label="What the text searches"
            value={modeOf(filter)}
            title={MODE_HELP[modeOf(filter)]}
            onChange={(e) => setFilter(withMode(filter, e.target.value as SearchMode))}
          >
            <option value="text">URL</option>
            <option value="contents">Contents</option>
            <option value="query">Query</option>
          </select>
          {modeOf(filter) === "contents" && (
            <div className="seg">
              <button
                className={filter.ignoreCase ? "" : "on"}
                aria-pressed={!filter.ignoreCase}
                aria-label="Match case"
                title={
                  filter.ignoreCase
                    ? "Match case is off: letters match in any case."
                    : "Match case is on: the text must match in the case it was recorded."
                }
                onClick={() => setFilter({ ...filter, ignoreCase: !filter.ignoreCase })}
              >
                Aa
              </button>
              <button
                className={filter.regex ? "on" : ""}
                aria-pressed={filter.regex}
                aria-label="Regex"
                title={filter.regex ? "Regex is on." : "Regex is off. Click to search with a regex."}
                onClick={() => setFilter({ ...filter, regex: !filter.regex })}
              >
                .*
              </button>
            </div>
          )}

          {saved.length > 0 && (
            <select
              className="input"
              aria-label="Saved filters"
              value={applied ?? ""}
              title="Saved filters for this project"
              onChange={(e) => {
                const s = saved.find((x) => x.name === e.target.value);
                if (s) {
                  setPicked(s.name);
                  setFilter(s.filter);
                }
              }}
            >
              <option value="">Saved filters</option>
              {saved.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="btn small"
            onClick={() => setFilterModalOpen(true)}
            title="Open full Burp-style HTTP history filter (Settings & Script mode)"
          >
            Filter…
          </button>
          <button className="btn small" onClick={saveFilter} title="Name the current search filter to apply it again later">
            Save…
          </button>
          {applied && (
            <button className="btn small" onClick={deleteFilter} title={`Delete the saved filter ${applied}`}>
              Delete
            </button>
          )}
          <button className="btn small" onClick={() => setExporting(true)} title="Save what the filter shows as a HAR file, secrets masked">
            Export…
          </button>
          <button type="button" className="btn small" onClick={handleClearTraffic} title="Clear HTTP traffic history (Site Map data is preserved)">
            Clear…
          </button>
          {clearedBefore > 0 || clearedIds.size > 0 ? (
            <button
              type="button"
              className="btn small"
              onClick={() => {
                persistClearedState(0, new Set<number>());
                app.toast("Restored cleared traffic", "info");
              }}
              title="Restore cleared requests in HTTP traffic history"
            >
              Restore
            </button>
          ) : null}
          {activeFilterCount > 0 && (
            <button type="button" className="btn small" onClick={resetAllTrafficFilters} title="Reset all active Traffic filters">
              Reset
            </button>
          )}
        </div>
      )}
      {exporting && <TrafficExport filter={filter} shown={shown.length} close={() => setExporting(false)} />}
      <Split id="history" dir="col" initial={0.5}>
        <DataTable
          id="proxy-traffic"
          rows={shown}
          columns={COLUMNS}
          rowKey={(r) => r.id}
          selected={selected}
          selectedIds={selectedIds}
          onSelect={(r) => {
            setSelected(r.id);
            setSelectedIds((prev) => (prev.includes(r.id) && prev.length > 1 ? prev : [r.id]));
          }}
          onSelectRows={(pickedRows, meta) => {
            if (meta.isToggle) {
              const toggleId = pickedRows[0]?.id;
              if (toggleId != null) {
                setSelectedIds((prev) =>
                  prev.includes(toggleId) ? prev.filter((id) => id !== toggleId) : [...prev, toggleId],
                );
              }
            } else if (meta.isRange) {
              setSelectedIds(pickedRows.map((r) => r.id));
            } else {
              setSelectedIds(pickedRows.map((r) => r.id));
            }
          }}
          onSelectAll={(allRows) => {
            const ids = allRows.map((r) => r.id);
            setSelectedIds(ids);
            if (ids.length > 0 && (selected == null || !ids.includes(selected))) {
              setSelected(ids[0]);
            }
          }}
          onDeleteSelected={() => {
            const targets = selectedIds.length > 0 ? selectedIds : selected != null ? [selected] : [];
            if (targets.length > 0) handleDeleteRequests(targets);
          }}
          onActivate={(r) => handoff(r.id, (h) => app.sendToRepeater({ ...h, title: pathOf(r.url).slice(0, 24), origin: { view: "proxy", label: `Traffic #${r.id}` } }))}
          onContextMenu={rowMenu}
          rowClass={(r) => {
            const hl = highlightColorFromTags(r.tags);
            if (hl !== "none") return pwnfoxRowClass(hl, true);
            return pwnfoxRowClass(pwnfoxColorFromTags(r.tags), false);
          }}
          initialSort={{ key: "id", desc: true }}
          empty={
            contents
              ? note || "Nothing matches."
              : unclearedRows.length
                ? "Nothing matches the filter."
                : "No traffic yet. Start the proxy and point a browser at it, or use Replay."
          }
        />
        <HttpPairSplit
          splitId="history-msg"
          scopeKey="proxy-traffic"
          modes={["side", "single"]}
          renderRequest={(switcher) => (
            <HttpView
              title={
                entry?.original_request ? (
                  <span className="popover-anchor msg-variant-wrap">
                    <button
                      ref={reqVariantBtnRef}
                      type="button"
                      className={`msg-variant-btn${reqVariantOpen ? " open" : ""}`}
                      onClick={() => setReqVariantOpen((v) => !v)}
                      title={ruleEditNote(entry.entry.edited_by)}
                      aria-haspopup="menu"
                      aria-expanded={reqVariantOpen}
                    >
                      <span>{beforeRules ? "Original request" : modifiedRequestLabel(entry.entry.edited_by)}</span>
                      <span className="msg-variant-caret" aria-hidden="true">▾</span>
                    </button>
                    <AnchoredPopover
                      open={reqVariantOpen}
                      anchorRef={reqVariantBtnRef}
                      onClose={() => setReqVariantOpen(false)}
                      className="msg-variant-popover"
                      role="menu"
                      ariaLabel="Request version"
                    >
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={beforeRules}
                        className={`menu-item msg-variant-item${beforeRules ? " on" : ""}`}
                        onClick={() => {
                          setBeforeRules(true);
                          setReqVariantOpen(false);
                        }}
                      >
                        <span className="msg-variant-check" aria-hidden="true">{beforeRules ? "✓" : ""}</span>
                        <span>Original request</span>
                      </button>
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={!beforeRules}
                        className={`menu-item msg-variant-item${!beforeRules ? " on" : ""}`}
                        onClick={() => {
                          setBeforeRules(false);
                          setReqVariantOpen(false);
                        }}
                      >
                        <span className="msg-variant-check" aria-hidden="true">{!beforeRules ? "✓" : ""}</span>
                        <span>{modifiedRequestLabel(entry.entry.edited_by)}</span>
                      </button>
                    </AnchoredPopover>
                  </span>
                ) : (
                  "Request"
                )
              }
              value={entry ? bodyText(beforeRules && entry.original_request ? entry.original_request : entry.request) : ""}
              binary={isBinary(beforeRules && entry?.original_request ? entry.original_request : entry?.request)}
              target={activeRow ? originOf(activeRow.url) : undefined}
              placeholder="Select a request"
              onSendToDecoder={app.sendToDecoder}
              onSendToComparer={app.sendToComparer}
              onToast={app.toast}
              contextMenu={() => msgContext(false)}
              headerExtra={switcher}
              extra={
                <>
                  {reqColor && (
                    <span
                      className={`msg-color-indicator pwnfox-${reqColor}`}
                      title={
                        activePwnfox
                          ? `PwnFox container: ${activePwnfox} (filter: tag:pwnfox:${activePwnfox})`
                          : `Highlight: ${activeHighlight}`
                      }
                    >
                      <span className="msg-color-dot" aria-hidden="true" />
                      <span>{activePwnfox ? `PwnFox · ${activePwnfox}` : activeHighlight}</span>
                    </span>
                  )}
                </>
              }
            />
          )}
          renderResponse={(switcher) => (
            <HttpView
              title={
                entry?.modified_response ? (
                  <span className="popover-anchor msg-variant-wrap">
                    <button
                      ref={respVariantBtnRef}
                      type="button"
                      className={`msg-variant-btn${respVariantOpen ? " open" : ""}`}
                      onClick={() => setRespVariantOpen((v) => !v)}
                      title={ruleEditNote(entry.response_edits)}
                      aria-haspopup="menu"
                      aria-expanded={respVariantOpen}
                    >
                      <span>{afterRules ? modifiedResponseLabel(entry.response_edits) : "Original response"}</span>
                      <span className="msg-variant-caret" aria-hidden="true">▾</span>
                    </button>
                    <AnchoredPopover
                      open={respVariantOpen}
                      anchorRef={respVariantBtnRef}
                      onClose={() => setRespVariantOpen(false)}
                      className="msg-variant-popover"
                      role="menu"
                      ariaLabel="Response version"
                    >
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={!afterRules}
                        className={`menu-item msg-variant-item${!afterRules ? " on" : ""}`}
                        onClick={() => {
                          setAfterRules(false);
                          setRespVariantOpen(false);
                        }}
                      >
                        <span className="msg-variant-check" aria-hidden="true">{!afterRules ? "✓" : ""}</span>
                        <span>Original response</span>
                      </button>
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={afterRules}
                        className={`menu-item msg-variant-item${afterRules ? " on" : ""}`}
                        onClick={() => {
                          setAfterRules(true);
                          setRespVariantOpen(false);
                        }}
                      >
                        <span className="msg-variant-check" aria-hidden="true">{afterRules ? "✓" : ""}</span>
                        <span>{modifiedResponseLabel(entry.response_edits)}</span>
                      </button>
                    </AnchoredPopover>
                  </span>
                ) : (
                  "Response"
                )
              }
              isResponse
              value={entry ? (afterRules && entry.modified_response ? bodyText(entry.modified_response) : rawResponse(entry)) : ""}
              binary={isBinary(afterRules && entry?.modified_response ? entry.modified_response : entry?.response?.body)}
              placeholder={entry?.entry.error ?? ""}
              onSendToDecoder={app.sendToDecoder}
              onSendToComparer={app.sendToComparer}
              onToast={app.toast}
              contextMenu={() => msgContext(true)}
              headerExtra={switcher}
              extra={
                <>
                  {scriptStop(entry?.entry.edited_by) && (
                    <span className="warn-text" role="note">
                      {scriptStop(entry?.entry.edited_by)?.note}
                    </span>
                  )}
                  {entry?.duration_ms != null && <span className="muted">{entry.duration_ms} ms</span>}
                </>
              }
            />
          )}
        />
      </Split>
      <Menu menu={menu} close={close} />
      {poc && <PocDialog kind={poc.kind} source={poc.source} close={() => setPoc(null)} />}
      <TrafficFilterModal
        open={filterModalOpen}
        value={trafficHistoryFilter}
        savedScripts={trafficScripts}
        preview={modalPreviewStats}
        onDraftChange={setModalDraftFilter}
        onApply={(next, closeAfter) => {
          persistTrafficHistoryFilter(next);
          if (closeAfter) setFilterModalOpen(false);
        }}
        onClose={() => setFilterModalOpen(false)}
        onSaveScript={handleSaveTrafficScript}
        onDeleteScript={handleDeleteTrafficScript}
      />
    </div>
  );
}

// ---------------- Intercept ----------------

interface Held {
  id: number;
  time: string;
  direction: "request" | "response" | "ws-to-server" | "ws-to-client";
  state: string;
  method: string;
  url: string;
  status: number | null;
  length: number;
  color?: string | null;
}

export { interceptEnableArgs, type InterceptSettings } from "./intercept";

/**
 * The intercept's filter: a query in the filter language, with the saved Traffic filters that
 * are queries to start from. With `onCommit` (the Intercept toolbar) Enter, leaving the box or
 * picking a saved filter applies it and Escape puts it back; without, the text is part of a
 * draft saved elsewhere.
 */
export function InterceptFilter({
  value,
  onChange,
  onCommit,
  onRevert,
  disabled,
  width = 260,
}: {
  value: string;
  onChange: (text: string) => void;
  onCommit?: (text: string) => void;
  onRevert?: () => void;
  disabled?: boolean;
  width?: number;
}) {
  const { project } = useApp();
  const [saved, setSaved] = useState<{ name: string; text: string }[]>([]);
  // Read again when the list is opened: Traffic may have saved one since.
  const load = () =>
    run<{ filters: unknown }>(FILTERS_LIST_ARGS, { project })
      .then((d) => setSaved(savedQueries(savedFrom(d.filters))))
      .catch(() => {});
  useEffect(() => {
    load();
  }, []);
  const picked = savedQueryFor(saved, value);
  return (
    <>
      <input
        className="input mono"
        style={{ width }}
        aria-label="Intercept filter"
        placeholder="Hold only: query, e.g. method=POST NOT path:/static"
        title={INTERCEPT_FILTER_HELP}
        spellCheck={false}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onCommit?.(value);
          if (e.key === "Escape") onRevert?.();
        }}
        onBlur={() => onCommit?.(value)}
      />
      <select
        className="input"
        aria-label="Saved filters for intercept"
        value={picked ?? ""}
        disabled={disabled}
        onFocus={load}
        title="Saved Traffic filters in Query mode. Only the query is used: their sources and checkboxes are Traffic's."
        onChange={(e) => {
          const s = saved.find((x) => x.name === e.target.value);
          if (!s) return;
          onChange(s.text);
          onCommit?.(s.text);
        }}
      >
        <option value="">{saved.length ? "Saved filters" : "No saved queries"}</option>
        {saved.map((s) => (
          <option key={s.name} value={s.name}>
            {s.name}
          </option>
        ))}
      </select>
    </>
  );
}

const HELD_TITLE: Record<Held["direction"], string> = {
  request: "Request to",
  response: "Response from",
  "ws-to-server": "WebSocket message to",
  "ws-to-client": "WebSocket message from",
};

function Intercept({
  active,
  expanded,
  onToggleExpanded,
  headerSlot,
  endSlot,
}: {
  active: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  headerSlot: HTMLDivElement | null;
  endSlot: HTMLDivElement | null;
}) {
  const app = useApp();
  const [settings, refreshSettings] = usePoll<{ settings: InterceptSettings; pending: number }>(
    () => run(["intercept", "status"]),
    1500,
    active,
  );
  const [held, refreshHeld] = usePoll<{ items: Held[] }>(() => run(["intercept", "list"]), 500, active);
  const [current, setCurrent] = useState<number | null>(null);
  const [heldColors, setHeldColors] = useState<Record<number, OrganiserColor>>({});
  const { menu: heldMenu, open: openHeldMenu, close: closeHeldMenu } = useMenu();
  // binary: the text holds one char per byte; truncated: only the first 2 MB arrived, so it can't be edited.
  type HeldMessage = { original: string; text: string; binary: boolean; truncated: boolean };
  const [message, setMessage] = useState<HeldMessage | null>(null);

  // Optimistic queue state so rapid Forward/Drop clicks never stall waiting on CLI round-trips.
  const [dismissedIds, setDismissedIds] = useState<Set<number>>(() => new Set());
  const dismissedRef = useRef<Set<number>>(dismissedIds);
  dismissedRef.current = dismissedIds;
  const bodyCacheRef = useRef<Map<number, HeldMessage>>(new Map());
  const inFlightBodyRef = useRef<Set<number>>(new Set());
  const currentRef = useRef<number | null>(current);
  currentRef.current = current;
  const dispatchChainRef = useRef<Promise<void>>(Promise.resolve());
  const [optimisticEnabled, setOptimisticEnabled] = useState<boolean | null>(null);
  const toggleSeqRef = useRef(0);

  // Burp-style split button state: choosing "Forward all" / "Drop all" switches the primary button label.
  const [forwardMode, setForwardMode] = useState<"one" | "all">("one");
  const [dropMode, setDropMode] = useState<"one" | "all">("one");
  const [forwardMenuOpen, setForwardMenuOpen] = useState(false);
  const [dropMenuOpen, setDropMenuOpen] = useState(false);
  const forwardCaretRef = useRef<HTMLButtonElement | null>(null);
  const dropCaretRef = useRef<HTMLButtonElement | null>(null);

  const rawItems = held?.items ?? [];

  // Drop IDs from dismissedIds and bodyCache once the backend confirms they are no longer held.
  useEffect(() => {
    const liveIds = new Set(rawItems.map((i) => i.id));
    setDismissedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<number>();
      for (const id of prev) {
        if (liveIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
    for (const cachedId of bodyCacheRef.current.keys()) {
      if (!liveIds.has(cachedId)) bodyCacheRef.current.delete(cachedId);
    }
  }, [rawItems]);

  const items = useMemo(() => rawItems.filter((i) => !dismissedIds.has(i.id)), [rawItems, dismissedIds]);

  const fetchHeldBody = useCallback((id: number) => {
    if (bodyCacheRef.current.has(id) || inFlightBodyRef.current.has(id)) return;
    inFlightBodyRef.current.add(id);
    run<{ message: Body }>(["intercept", "show", String(id), MAX_BODY])
      .then((d) => {
        const text = bodyText(d.message);
        const loaded: HeldMessage = {
          original: text,
          text,
          binary: isBinary(d.message),
          truncated: !!d.message.truncated,
        };
        bodyCacheRef.current.set(id, loaded);
        if (currentRef.current === id) {
          setMessage(loaded);
        }
      })
      .catch(() => {
        if (currentRef.current === id) setMessage(null);
      })
      .finally(() => {
        inFlightBodyRef.current.delete(id);
      });
  }, []);

  // Follow the oldest visible held message unless the user picked one that is still visible.
  useEffect(() => {
    if (current != null && items.some((i) => i.id === current)) return;
    const nextId = items[0]?.id ?? null;
    setCurrent(nextId);
    if (nextId != null) {
      const cached = bodyCacheRef.current.get(nextId);
      if (cached) setMessage(cached);
    } else {
      setMessage(null);
    }
  }, [items, current]);

  // Prefetch the next 5 visible held message bodies so stepping through requests is instant.
  useEffect(() => {
    for (const row of items.slice(0, 5)) {
      fetchHeldBody(row.id);
    }
  }, [items, fetchHeldBody]);

  // Load current message from cache synchronously when available, otherwise fetch immediately.
  useEffect(() => {
    if (current == null) {
      setMessage(null);
      return;
    }
    const cached = bodyCacheRef.current.get(current);
    if (cached) {
      setMessage(cached);
      return;
    }
    setMessage(null);
    fetchHeldBody(current);
  }, [current, fetchHeldBody]);

  const s = settings?.settings;
  const effectiveEnabled = optimisticEnabled ?? !!s?.enabled;

  useEffect(() => {
    if (optimisticEnabled != null && s && s.enabled === optimisticEnabled) {
      setOptimisticEnabled(null);
    }
  }, [s, optimisticEnabled]);

  // Changes run one after another, each on the settings as they are when its turn comes,
  // against the project they were made for (`interceptChanger`).
  const latest = useRef({ toast: app.toast, refresh: refreshSettings });
  latest.current = { toast: app.toast, refresh: refreshSettings };
  const [changer] = useState(() =>
    interceptChanger(
      (args, opts) => run(args, opts),
      (e: any) => latest.current.toast(e?.message ?? String(e), "error"),
      () => latest.current.refresh(),
    ),
  );
  const change = (make: (cur: InterceptSettings) => string[] | null) => changer(app.project, make);

  // The filter as typed, until it is applied and shows in the settings (null: the saved one is shown).
  const [filterDraft, setFilterDraft] = useState<string | null>(null);
  // The text last applied, so Enter and then leaving the box don't apply (or refuse) it twice.
  const triedFilter = useRef<string | null>(null);
  // Applied, and kept in the box until the settings polled show it.
  const appliedFilter = useRef<string | null>(null);
  useEffect(() => {
    const text = appliedFilter.current;
    if (!s || text == null || filterChanged(s, text)) return;
    appliedFilter.current = null;
    setFilterDraft((d) => (d === text ? null : d));
  }, [s]);
  const applyFilter = async (text: string) => {
    if (!effectiveEnabled) return setFilterDraft(null);
    // Nothing typed, and the box left: nothing to do.
    if (filterDraft === null && (!s || !filterChanged(s, text))) return;
    if (triedFilter.current === text) return;
    triedFilter.current = text;
    // Compared with the settings as they are when its turn comes, not as last polled: an apply
    // still queued may change them. Kept as typed when refused, to fix.
    const ok = await change(filterChange(text));
    if (ok) appliedFilter.current = text;
  };
  const toggle = (patch: (cur: InterceptSettings) => Partial<InterceptSettings>) => {
    // A query refused for these settings may do for the new ones: Enter tries it again.
    triedFilter.current = null;
    const base: InterceptSettings = s
      ? { ...s, enabled: effectiveEnabled }
      : { enabled: effectiveEnabled, requests: true, responses: false, timeout_secs: 60, timeout_action: "forward" };
    const nextEnabledPreview = patch(base).enabled;
    const seq = ++toggleSeqRef.current;
    if (typeof nextEnabledPreview === "boolean") {
      setOptimisticEnabled(nextEnabledPreview);
      if (!nextEnabledPreview) {
        // Turning Intercept OFF auto-forwards everything pending (mirroring Burp).
        const allIds = items.map((i) => i.id);
        if (allIds.length > 0) {
          setDismissedIds((prev) => {
            const next = new Set(prev);
            for (const id of allIds) next.add(id);
            return next;
          });
          setCurrent(null);
          setMessage(null);
        }
      }
    }
    return change((cur) => {
      const next = { ...cur, ...patch(cur) };
      return next.enabled ? interceptEnableArgs(next) : ["intercept", "disable"];
    }).then(async (ok) => {
      window.dispatchEvent(new Event(INTERCEPT_CHANGED));
      void refreshHeld();
      // Wait for a fresh status poll after the command before clearing optimistic state
      // so an older in-flight poll or pre-refresh state never flickers the toggle back off.
      await refreshSettings.wait();
      if (toggleSeqRef.current === seq) {
        setOptimisticEnabled(null);
      }
      return ok;
    });
  };

  const enqueueDispatch = (task: () => Promise<void>) => {
    dispatchChainRef.current = dispatchChainRef.current
      .then(task)
      .catch((e: any) => {
        app.toast(e?.message ?? String(e), "error");
      })
      .finally(() => {
        refreshHeld();
      });
  };

  const decide = (how: "forward" | "drop") => {
    const targetId = current ?? items[0]?.id ?? null;
    if (targetId == null) return;
    const snapshot = targetId === current ? message : bodyCacheRef.current.get(targetId) ?? null;
    const isEdited = how === "forward" && !!snapshot && snapshot.text !== snapshot.original;

    // Optimistic pop: immediately hide targetId and show the next cached item so rapid clicking never lags.
    const nextDismissed = new Set(dismissedRef.current);
    nextDismissed.add(targetId);
    dismissedRef.current = nextDismissed;
    setDismissedIds(nextDismissed);

    const remaining = rawItems.filter((i) => !nextDismissed.has(i.id));
    const nextId = remaining[0]?.id ?? null;
    currentRef.current = nextId;
    setCurrent(nextId);
    if (nextId != null) {
      const cached = bodyCacheRef.current.get(nextId);
      setMessage(cached ?? null);
      if (!cached) fetchHeldBody(nextId);
    } else {
      setMessage(null);
    }

    enqueueDispatch(async () => {
      if (how === "drop") {
        await run(["intercept", "drop", String(targetId)]);
      } else if (isEdited && snapshot) {
        await run(["intercept", "forward", String(targetId), "--file=-"], textBytes(snapshot.text, snapshot.binary));
      } else {
        await run(["intercept", "forward", String(targetId)]);
      }
    });
  };

  const decideAll = (how: "forward" | "drop") => {
    if (items.length === 0) return;
    const nextDismissed = new Set(dismissedRef.current);
    for (const row of items) nextDismissed.add(row.id);
    dismissedRef.current = nextDismissed;
    setDismissedIds(nextDismissed);
    currentRef.current = null;
    setCurrent(null);
    setMessage(null);

    enqueueDispatch(async () => {
      await run(["intercept", how === "forward" ? "forward-all" : "drop-all"]);
    });
  };

  const item = items.find((i) => i.id === current);
  const toReplay = () =>
    item &&
    message &&
    app.sendToRepeater({
      raw: message.text,
      binary: message.binary,
      target: originOf(item.url),
      origin: { view: "proxy", label: `Intercept #${item.id}` },
    });
  const toOrganiser = () =>
    item &&
    message &&
    app.sendToOrganiser({
      rawRequest: item.direction === "request" ? message.text : `${item.method} ${item.url} HTTP/1.1\n\n`,
      rawResponse: item.direction === "response" ? message.text : "",
      binary: message.binary,
      target: originOf(item.url),
      url: item.url,
      tool: "Intercept",
      statusCode: item.status ?? null,
      color: heldColors[item.id] && heldColors[item.id] !== "none" ? heldColors[item.id] : undefined,
    });
  const onHeldContextMenu = (r: Held, ev: React.MouseEvent) => {
    const manual = heldColors[r.id] ?? "none";
    openHeldMenu(
      ev,
      buildMessageContextMenu({
        isResponse: r.direction === "response",
        onRequestInBrowser: () => void openUrlInBrowser(r.url, app.toast),
        onAddHostToScope: () => void updateHostScope(r.url, "include", app.toast),
        onExcludeHostFromScope: () => void updateHostScope(r.url, "exclude", app.toast),
        onRevealInSiteMap: () => {
          app.setTab("target");
          setTimeout(() => dispatchFocusSiteMap({ url: r.url }), 0);
        },
        onCopyUrl: () => navigator.clipboard.writeText(r.url).then(() => app.toast("URL copied")),
        highlight: {
          current: manual,
          colors: ORGANISER_COLORS,
          onSelect: (cid) =>
            setHeldColors((prev) => {
              const next = { ...prev };
              if (cid === "none") delete next[r.id];
              else next[r.id] = cid as OrganiserColor;
              return next;
            }),
        },
      }),
    );
  };
  const hasHeld = items.length > 0;
  const nothingHeld: string | false = hasHeld ? false : "Nothing is held";
  useActions([
    {
      id: "proxy.intercept.toggle",
      title: "Turn intercept on or off",
      group: "Proxy",
      keys: "Mod+T",
      keywords: "hold intercept",
      // On the settings as they are when it runs, polled or not.
      run: () =>
        toggle((c) => ({
          enabled: !c.enabled,
          requests: c.enabled ? c.requests : c.requests || !(c.responses || c.ws_to_server || c.ws_to_client),
        })),
    },
    { ...FORWARD, hidden: !active, disabled: nothingHeld, run: () => decide("forward") },
    {
      id: "proxy.intercept.forwardAll",
      title: "Forward all held messages",
      group: "Proxy",
      where: "proxy",
      keys: "Mod+Shift+F",
      hidden: !active,
      disabled: nothingHeld,
      run: () => decideAll("forward"),
    },
    {
      id: "proxy.intercept.drop",
      title: "Drop the held message",
      group: "Proxy",
      where: "proxy",
      hidden: !active,
      disabled: nothingHeld,
      run: () => decide("drop"),
    },
    {
      id: "proxy.intercept.dropAll",
      title: "Drop all held messages",
      group: "Proxy",
      where: "proxy",
      keys: "Mod+Shift+D",
      hidden: !active,
      disabled: nothingHeld,
      run: () => decideAll("drop"),
    },
    {
      id: "proxy.intercept.replay",
      title: "Send the held request to Replay",
      group: "Proxy",
      where: "proxy",
      hidden: !active,
      disabled:
        !message
          ? "Nothing is held"
          : message.truncated
            ? "Over 2 MB: read-only"
            : item?.direction !== "request"
              ? "Only a held request can go to Replay"
              : false,
      run: toReplay,
    },
    {
      id: "proxy.intercept.organiser",
      title: "Send the held request to Organiser",
      group: "Proxy",
      where: "proxy",
      hidden: !active,
      disabled:
        !message
          ? "Nothing is held"
          : message.truncated
            ? "Over 2 MB: read-only"
            : item?.direction !== "request"
              ? "Only a held request can go to Organiser"
              : false,
      run: toOrganiser,
    },
  ]);
  const interceptFilterCount = countActiveInterceptFilters(s, filterDraft);
  const forwardEdited = forwardMode === "one" && !!message && message.text !== message.original;
  return (
    <div className="col fill">
      {headerSlot &&
        createPortal(
          <>
            <button
              type="button"
              className={`btn small proxy-inline-btn ${effectiveEnabled ? "primary" : ""}`}
              onClick={() =>
                toggle((c) => ({
                  enabled: !c.enabled,
                  requests: c.enabled ? c.requests : c.requests || !(c.responses || c.ws_to_server || c.ws_to_client),
                }))
              }
            >
              Intercept is {effectiveEnabled ? "on" : "off"}
            </button>
            <div className={`split-action-btn primary${!hasHeld ? " disabled" : ""}`}>
              <button
                type="button"
                className="split-action-main"
                disabled={!hasHeld}
                onClick={() => (forwardMode === "all" ? decideAll("forward") : decide("forward"))}
                title={forwardMode === "all" ? "Forward all held requests (Ctrl+Shift+F)" : "Forward current request (Ctrl+F)"}
              >
                <span className="split-action-icon" aria-hidden="true">→</span>
                <span>{forwardMode === "all" ? "Forward all" : forwardEdited ? "Forward edited" : "Forward"}</span>
              </button>
              <button
                ref={forwardCaretRef}
                type="button"
                className="split-action-caret"
                aria-label="Choose Forward mode"
                aria-haspopup="menu"
                aria-expanded={forwardMenuOpen}
                onClick={() => {
                  setDropMenuOpen(false);
                  setForwardMenuOpen((v) => !v);
                }}
              >
                ▾
              </button>
              <AnchoredPopover
                open={forwardMenuOpen}
                anchorRef={forwardCaretRef}
                onClose={() => setForwardMenuOpen(false)}
                className="split-action-popover"
                role="menu"
                ariaLabel="Forward action"
              >
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={forwardMode === "one"}
                  className={`menu-item${forwardMode === "one" ? " on" : ""}`}
                  onClick={() => {
                    setForwardMode("one");
                    setForwardMenuOpen(false);
                  }}
                >
                  Forward
                </button>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={forwardMode === "all"}
                  className={`menu-item${forwardMode === "all" ? " on" : ""}`}
                  onClick={() => {
                    setForwardMode("all");
                    setForwardMenuOpen(false);
                  }}
                >
                  Forward all
                </button>
              </AnchoredPopover>
            </div>
            <div className={`split-action-btn${!hasHeld ? " disabled" : ""}`}>
              <button
                type="button"
                className="split-action-main"
                disabled={!hasHeld}
                onClick={() => (dropMode === "all" ? decideAll("drop") : decide("drop"))}
                title={dropMode === "all" ? "Drop all held requests (Ctrl+Shift+D)" : "Drop current request"}
              >
                <span>{dropMode === "all" ? "Drop all" : "Drop"}</span>
              </button>
              <button
                ref={dropCaretRef}
                type="button"
                className="split-action-caret"
                aria-label="Choose Drop mode"
                aria-haspopup="menu"
                aria-expanded={dropMenuOpen}
                onClick={() => {
                  setForwardMenuOpen(false);
                  setDropMenuOpen((v) => !v);
                }}
              >
                ▾
              </button>
              <AnchoredPopover
                open={dropMenuOpen}
                anchorRef={dropCaretRef}
                onClose={() => setDropMenuOpen(false)}
                className="split-action-popover"
                role="menu"
                ariaLabel="Drop action"
              >
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={dropMode === "one"}
                  className={`menu-item${dropMode === "one" ? " on" : ""}`}
                  onClick={() => {
                    setDropMode("one");
                    setDropMenuOpen(false);
                  }}
                >
                  Drop
                </button>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={dropMode === "all"}
                  className={`menu-item${dropMode === "all" ? " on" : ""}`}
                  onClick={() => {
                    setDropMode("all");
                    setDropMenuOpen(false);
                  }}
                >
                  Drop all
                </button>
              </AnchoredPopover>
            </div>
            <button
              type="button"
              className={`proxy-collapse-btn${expanded ? " open" : ""}${interceptFilterCount > 0 ? " has-active" : ""}`}
              onClick={onToggleExpanded}
              aria-expanded={expanded}
              title={expanded ? "Collapse Intercept filters & options" : "Expand Intercept filters & options"}
            >
              <span className="proxy-collapse-arrow" aria-hidden="true">▸</span>
              {interceptFilterCount > 0 && (
                <span className="proxy-filter-badge" title={`${interceptFilterCount} active intercept option${interceptFilterCount === 1 ? "" : "s"}`}>
                  {interceptFilterCount}
                </span>
              )}
            </button>
          </>,
          headerSlot,
        )}
      {endSlot &&
        createPortal(
          <>
            {items.length > 0 && <span className="proxy-header-count s4">{items.length} held</span>}
            {message?.truncated && (
              <span className="tag" title="Only the first 2 MB is shown. Forward or drop it as is, or use the CLI to edit it.">
                Over 2 MB: read-only
              </span>
            )}
          </>,
          endSlot,
        )}
      {expanded && (
        <div className="toolbar proxy-collapsible-bar">
          <label className="check">
            <input
              type="checkbox"
              checked={!!s?.requests}
              disabled={!effectiveEnabled}
              onChange={(e) => {
                const on = e.target.checked;
                toggle(() => ({ requests: on }));
              }}
            />{" "}
            Requests
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={!!s?.responses}
              disabled={!effectiveEnabled}
              onChange={(e) => {
                const on = e.target.checked;
                toggle(() => ({ responses: on }));
              }}
            />{" "}
            Responses
          </label>
          <label className="check" title="WebSocket messages from the browser (text and binary)">
            <input
              type="checkbox"
              checked={!!s?.ws_to_server}
              disabled={!effectiveEnabled}
              onChange={(e) => {
                const on = e.target.checked;
                toggle(() => ({ ws_to_server: on }));
              }}
            />{" "}
            WS to server
          </label>
          <label className="check" title="WebSocket messages from the server (text and binary)">
            <input
              type="checkbox"
              checked={!!s?.ws_to_client}
              disabled={!effectiveEnabled}
              onChange={(e) => {
                const on = e.target.checked;
                toggle(() => ({ ws_to_client: on }));
              }}
            />{" "}
            WS to client
          </label>
          <InterceptFilter
            value={filterDraft ?? s?.filter ?? ""}
            disabled={!effectiveEnabled}
            width={240}
            onChange={(text) => {
              triedFilter.current = null;
              setFilterDraft(text);
            }}
            onCommit={applyFilter}
            onRevert={() => setFilterDraft(null)}
          />
          <span className="sep" />
          <button
            className="btn"
            disabled={!message || message.truncated || item?.direction !== "request"}
            onClick={toReplay}
          >
            Send to Replay
          </button>
          <button
            className="btn"
            disabled={!message || message.truncated || item?.direction !== "request"}
            onClick={toOrganiser}
          >
            Send to Organiser
          </button>
          <span className="grow" />
          <span className="muted">
            {s ? `Unanswered messages are ${s.timeout_action === "drop" ? "dropped" : "forwarded"} after ${s.timeout_secs} s` : ""}
          </span>
        </div>
      )}
      <Split id="intercept" dir="col" initial={0.28}>
        <DataTable
          id="proxy-intercept"
          rows={items}
          columns={[
            { key: "id", label: "#", width: 50, value: (r: Held) => r.id, align: "right" },
            { key: "dir", label: "Direction", width: 80, value: (r: Held) => r.direction },
            { key: "method", label: "Method", width: 64, value: (r: Held) => r.method },
            { key: "url", label: "URL", width: 420, value: (r: Held) => r.url },
            { key: "status", label: "Status", width: 60, value: (r: Held) => r.status, align: "right" },
            { key: "len", label: "Length", width: 70, value: (r: Held) => r.length, align: "right" },
            {
              key: "color",
              label: "Container",
              width: 90,
              value: (r: Held) => pwnfoxColor(r.color) ?? "",
              render: (r: Held) => {
                const color = pwnfoxColor(r.color);
                return color ? <span className={`tag pwnfox pwnfox-${color}`}>{color}</span> : null;
              },
            },
          ]}
          rowKey={(r) => r.id}
          selected={current}
          onSelect={(r) => setCurrent(r.id)}
          onContextMenu={onHeldContextMenu}
          rowClass={(r) => {
            const manual = heldColors[r.id];
            return pwnfoxRowClass(manual && manual !== "none" ? manual : r.color);
          }}
          initialSort={{ key: "id", desc: false }}
          empty={
            effectiveEnabled
              ? "Waiting for traffic through the proxy…"
              : "Intercept is off. Turn it on to hold requests before they are sent."
          }
        />
        <HttpView
          title={item ? `${HELD_TITLE[item.direction]} ${hostOf(item.url.replace(/^ws/, "http"))}` : "Message"}
          isResponse={item?.direction === "response"}
          value={message?.text ?? ""}
          binary={message?.binary}
          target={item ? originOf(item.url.replace(/^ws/, "http")) : undefined}
          onChange={
            message && !message.truncated
              ? (text) => {
                  const updated = { ...message, text };
                  setMessage(updated);
                  if (current != null) bodyCacheRef.current.set(current, updated);
                }
              : undefined
          }
          onSendToDecoder={app.sendToDecoder}
          onSendToComparer={app.sendToComparer}
          onToast={app.toast}
          placeholder="Nothing held"
          extra={
            item && (pwnfoxColor(item.color) || (heldColors[item.id] && heldColors[item.id] !== "none")) ? (
              <span
                className={`msg-color-indicator pwnfox-${heldColors[item.id] && heldColors[item.id] !== "none" ? heldColors[item.id] : pwnfoxColor(item.color)}`}
              >
                <span className="msg-color-dot" aria-hidden="true" />
                <span>
                  {pwnfoxColor(item.color) ? `PwnFox · ${pwnfoxColor(item.color)}` : heldColors[item.id]}
                </span>
              </span>
            ) : undefined
          }
          contextMenu={({ isResponse }) => {
            if (!item || !message) return [];
            const canSendReq = !message.truncated && item.direction === "request";
            const manual = heldColors[item.id] ?? "none";
            return buildMessageContextMenu({
              isResponse,
              extraTop: [
                {
                  label: message.text !== message.original ? "Forward edited" : "Forward",
                  action: () => decide("forward"),
                },
                { label: "Forward all", action: () => decideAll("forward") },
                { label: "Drop", action: () => decide("drop") },
                { label: "Drop all", action: () => decideAll("drop") },
              ],
              onSendToReplay: canSendReq ? toReplay : undefined,
              onSendToOrganiser: canSendReq
                ? (collectionId) =>
                    app.sendToOrganiser({
                      rawRequest: message.text,
                      rawResponse: "",
                      binary: message.binary,
                      target: originOf(item.url),
                      url: item.url,
                      tool: "Intercept",
                      statusCode: item.status ?? null,
                      color: manual !== "none" ? manual : undefined,
                      collectionId,
                    })
                : undefined,
              organiserCollections: app.organiser.collections,
              onSendToFuzzer: canSendReq
                ? () => app.sendToFuzzer({ raw: message.text, binary: message.binary, target: originOf(item.url) })
                : undefined,
              onSendToParamMiner: canSendReq
                ? (mode) => app.sendToParamMiner(mode, { raw: message.text, binary: message.binary, target: item.url })
                : undefined,
              onPassiveScan: () => void runPassiveScan(app.toast),
              onRequestInBrowser: () => void openUrlInBrowser(item.url, app.toast),
              onAddHostToScope: () => void updateHostScope(item.url, "include", app.toast),
              onExcludeHostFromScope: () => void updateHostScope(item.url, "exclude", app.toast),
              onRevealInSiteMap: () => {
                app.setTab("target");
                setTimeout(() => dispatchFocusSiteMap({ url: item.url }), 0);
              },
              onCopyUrl: () => navigator.clipboard.writeText(item.url).then(() => app.toast("URL copied")),
              onCopyAsCurl: canSendReq
                ? () => copyAsCurl(message.text, originOf(item.url), message.binary, app.toast)
                : undefined,
              highlight: {
                current: manual,
                colors: ORGANISER_COLORS,
                onSelect: (cid) =>
                  setHeldColors((prev) => {
                    const next = { ...prev };
                    if (cid === "none") delete next[item.id];
                    else next[item.id] = cid as OrganiserColor;
                    return next;
                  }),
              },
            });
          }}
        />
      </Split>
      <Menu menu={heldMenu} close={closeHeldMenu} />
    </div>
  );
}
