import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { bodyText, historyRequest, isBinary, MAX_BODY, pathOf, rawResponse, run, type HistoryEntry, type HistoryItem, type Risk } from "../api";
import { originOf, organiserMenuItems, useApp } from "../store";
import { AnchoredPopover } from "../ui/AnchoredPopover";
import { copyAsCurl } from "../ui/CurlDialog";
import { confirm } from "../ui/Confirm";
import { DataTable, type Column } from "../ui/DataTable";
import { HttpView, type SelectionInfo } from "../ui/HttpView";
import { buildMessageContextMenu } from "../ui/httpContextMenu.ts";
import { Menu, useMenu, type MenuEntry, type MenuItem } from "../ui/Menu";
import { HttpPairSplit, SiteMapSplitToggle } from "../ui/PaneSwitcher";
import { BurpIssueIcon, GlassFolderIcon, LeafResourceIcon, type FolderSeverityTone } from "../ui/SiteMapIcons";
import { Split } from "../ui/Split";
import { usePoll } from "../ui/usePoll";
import { useActions } from "../ui/useActions.ts";
import { subTabActions } from "../nav";
import { ApiWizard, ImportProgress, useImportJob } from "./ApiWizard";
import type { Job } from "./Scanner";
import { importLive, importRequest, readImportJob } from "./apiScan";
import { highlightColorFromTags, isMutationRequest, scanConfirm, scanOptIns, siteMapScanArgs, type HistoryPick, type TrafficHighlightColor } from "./trafficActions";
import { byText, changeText, narrowedNotice, reviewCommands, sameFlagged, SHOW_SCOPE, type RecordingChange, reroutedNotice } from "./recording";
import { JsRecon } from "./JsRecon.tsx";
import { dispatchShowJsRecon, SHOW_JS_RECON } from "./jsRecon.ts";
import {
  downloadTextFile,
  hostFromUrl,
  openUrlInBrowser,
  pickTextFile,
  runPassiveScan,
  SHOW_SITE_MAP_FOCUS,
  updateHostScope,
  type SiteMapFocusDetail,
} from "../ui/contextTools.ts";
import { ScopeQuickToggle } from "../ui/ScopeToggle.tsx";
import {
  dispatchScopeChanged,
  effectiveRules,
  explainUrlScope,
  exportBurpScopeJson,
  normalizeTargetScope,
  parseImportedScopeFile,
  parseUrlToScopeRule,
  type ScopeProtocol,
  type ScopeRule,
  type TargetScopeData,
} from "./scopeMatcher.ts";
import type { JsFileRecord, JsFindingItem } from "./jsReconEngine.ts";
import { ORGANISER_COLORS } from "./organiser.ts";
import { pwnfoxRowClass } from "./pwnfox";
import { RepeaterInspector } from "./RepeaterInspector.tsx";
import { RepeaterNotes } from "./RepeaterNotes.tsx";
import {
  buildSiteMapIssues,
  classifyLeafResource,
  collectBranchKeys,
  filterSiteMapTree,
  highlightTitleFromTags,
  loadSiteMapPrefs,
  loadTargetExpanded,
  MAX_HIGHLIGHT_TITLE,
  normalizeSiteMapPrefs,
  saveSiteMapPrefs,
  saveTargetExpanded,
  siteMapHighlightArgs,
  siteMapHighlightBadge,
  withSiteMapHighlight,
  type RawAuthzRow,
  type RawFindingRow,
  type RawOobRow,
  type SiteMapDrawerPanel,
  type SiteMapIssue,
  type SiteMapPrefs,
  type TargetCollapsibleTab,
  type TargetExpandedState,
} from "./siteMapHelpers.ts";
import {
  countActiveSiteMapFilters,
  DEFAULT_SITEMAP_FILTER,
  evaluateSiteMapFilterRows,
  filterNeedsDeepColumns,
  loadLocalSavedScripts,
  loadLocalSiteMapFilter,
  normalizeSavedScripts,
  normalizeSiteMapFilter,
  saveLocalSavedScripts,
  saveLocalSiteMapFilter,
  summarizeSiteMapFilter,
  type SavedSiteMapScript,
  type SiteMapCandidateRow,
  type SiteMapFilter,
} from "./siteMapFilter.ts";
import { SiteMapFilterModal } from "./SiteMapFilterModal.tsx";

export function TargetView({ active }: { active: boolean }) {
  const app = useApp();
  const [sub, setSub] = useState<"map" | "js" | "scope">("map");
  const [jsUnread, setJsUnread] = useState(0);
  const [expanded, setExpanded] = useState<TargetExpandedState>(() => loadTargetExpanded());
  const [mapSlot, setMapSlot] = useState<HTMLDivElement | null>(null);
  const [jsSlot, setJsSlot] = useState<HTMLDivElement | null>(null);

  const toggleExpanded = (tab: TargetCollapsibleTab) => {
    setExpanded((prev) => {
      const next = { ...prev, [tab]: !prev[tab] };
      saveTargetExpanded(next);
      return next;
    });
  };

  // Import API opened from elsewhere shows in the map.
  useEffect(() => {
    if (app.apiImport) setSub("map");
  }, [app.apiImport]);
  // The header's "Recording narrowed by an agent" opens the scope, where the changes are listed.
  useEffect(() => {
    const showScope = () => setSub("scope");
    const showJs = () => setSub("js");
    const showMap = () => setSub("map");
    window.addEventListener(SHOW_SCOPE, showScope);
    window.addEventListener(SHOW_JS_RECON, showJs);
    window.addEventListener(SHOW_SITE_MAP_FOCUS, showMap);
    return () => {
      window.removeEventListener(SHOW_SCOPE, showScope);
      window.removeEventListener(SHOW_JS_RECON, showJs);
      window.removeEventListener(SHOW_SITE_MAP_FOCUS, showMap);
    };
  }, []);
  useActions(
    subTabActions("target", "Site map", [["map", "Map"], ["js", "JS Recon"], ["scope", "Scope"]] as const, (s) => {
      app.setTab("target");
      setSub(s);
    }),
  );
  return (
    <div className="col fill">
      <div className="subtabs proxy-subtabs">
        <div className={`proxy-subtab-group${sub === "map" ? " active" : ""}`}>
          <button type="button" className={sub === "map" ? "on" : ""} onClick={() => setSub("map")}>
            Site map
          </button>
          {sub === "map" && <div className="proxy-inline-controls" ref={setMapSlot} />}
        </div>
        <div className={`proxy-subtab-group${sub === "js" ? " active" : ""}`}>
          <button type="button" className={sub === "js" ? "on" : ""} onClick={() => setSub("js")}>
            JS Recon{jsUnread > 0 ? <span className="js-tab-unread"> ({jsUnread})</span> : null}
          </button>
          {sub === "js" && <div className="proxy-inline-controls" ref={setJsSlot} />}
        </div>
        <div className={`proxy-subtab-group${sub === "scope" ? " active" : ""}`}>
          <button type="button" className={sub === "scope" ? "on" : ""} onClick={() => setSub("scope")}>
            Scope
          </button>
        </div>
      </div>
      <div className="fill" hidden={sub !== "map"}>
        <SiteMap
          active={active && sub === "map"}
          filtersExpanded={expanded.map}
          onToggleFilters={() => toggleExpanded("map")}
          headerSlot={sub === "map" ? mapSlot : null}
        />
      </div>
      <div className="fill" hidden={sub !== "js"}>
        <JsRecon
          active={active && sub === "js"}
          onUnreadChange={setJsUnread}
          filtersExpanded={expanded.js}
          onToggleFilters={() => toggleExpanded("js")}
          headerSlot={sub === "js" ? jsSlot : null}
        />
      </div>
      <div className="fill" hidden={sub !== "scope"}>
        <Scope active={active && sub === "scope"} />
      </div>
    </div>
  );
}

// ---------------- Site map ----------------

const RISK_OF: Risk[] = ["info", "low", "medium", "high", "critical"];

/** Fast metadata query for Site Map Filter when headers/bodies are not inspected. */
const CANDIDATES_META_SQL = `SELECT id, scheme, host, port, path, query, url, method, status, resp_content_type,
  resp_body_length, title, source, error, note, tags
FROM history
ORDER BY id DESC`;

/** Full query including headers & decoded bodies when search term, parameterized filter, or Script mode is active. */
const CANDIDATES_DEEP_SQL = `SELECT id, scheme, host, port, path, query, url, method, status, resp_content_type,
  resp_body_length, title, source, error, note, tags,
  req_headers, resp_headers, req_body_text, resp_body_text
FROM history
ORDER BY id DESC`;

/** Open findings rolled up per origin + path for Site map tree severity badges. */
const TREE_FINDINGS_SQL = `SELECT x.scheme, x.host, x.port, x.path, max(f.risk_level) AS risk, count(DISTINCT f.id) AS issues
FROM findings f
JOIN history x ON x.id = f.history_id
WHERE f.state NOT IN ('false_positive', 'removed')
GROUP BY 1, 2, 3, 4`;

const ROWS_SQL = `SELECT id, time, source, method, url, status, resp_content_type, resp_body_length, title, duration_ms, error, note, tags
FROM history WHERE scheme = ?1 AND host = ?2 AND port = ?3 AND (?4 = '' OR path = ?4 OR substr(path, 1, length(?4) + 1) = ?4 || '/')
ORDER BY id DESC`;

type FindingAggRow = [string, string, number, string, number | null, number | null];

type TreeRow = [string, string, number, string, string, string | null, number, number, number | null, number | null];

interface Node {
  key: string;
  origin: string; // scheme://host:port
  scheme: string;
  host: string;
  port: number;
  path: string; // "" for the origin itself, else "/a/b"
  name: string;
  methods: Set<string>;
  statuses: Set<string>;
  count: number;
  last: number;
  risk: number; // -1 when no findings
  issues: number;
  children: Map<string, Node>;
}

function origin(scheme: string, host: string, port: number): string {
  const def = (scheme === "http" && port === 80) || (scheme === "https" && port === 443);
  return `${scheme}://${host}${def ? "" : `:${port}`}`;
}

/** Folds the per-path rows into origin → path segment nodes, rolling counts and risk up. */
function buildTree(rows: TreeRow[]): Node[] {
  const roots = new Map<string, Node>();
  const make = (o: string, r: TreeRow, path: string, name: string): Node => ({
    key: `${o}${path}`,
    origin: o,
    scheme: r[0],
    host: r[1],
    port: r[2],
    path,
    name,
    methods: new Set(),
    statuses: new Set(),
    count: 0,
    last: 0,
    risk: -1,
    issues: 0,
    children: new Map(),
  });
  for (const r of rows) {
    const o = origin(r[0], r[1], r[2]);
    let node = roots.get(o) ?? make(o, r, "", o);
    roots.set(o, node);
    const chain = [node];
    let path = "";
    for (const seg of (r[3] ?? "").split("/").filter(Boolean)) {
      path += "/" + seg;
      const next = node.children.get(seg) ?? make(o, r, path, seg);
      node.children.set(seg, next);
      node = next;
      chain.push(node);
    }
    for (const m of (r[4] ?? "").split(",").filter(Boolean)) node.methods.add(m);
    for (const s of (r[5] ?? "").split(",").filter(Boolean)) node.statuses.add(s);
    for (const n of chain) {
      n.count += r[6];
      n.last = Math.max(n.last, r[7]);
      n.risk = Math.max(n.risk, r[8] ?? -1);
      n.issues += r[9] ?? 0;
    }
  }
  return [...roots.values()].sort((a, b) => a.key.localeCompare(b.key));
}

const statusClass = (s: string) => (s[0] === "5" ? "s5" : s[0] === "4" ? "s4" : s[0] === "3" ? "s3" : "s2");

/** SQL condition selecting a node's history rows, for `scan active --where`. */
function whereFor(n: Node): string {
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const branch = n.path ? ` AND (path = ${q(n.path)} OR substr(path, 1, ${n.path.length + 1}) = ${q(n.path + "/")})` : "";
  return `scheme = ${q(n.scheme)} AND host = ${q(n.host)} AND port = ${n.port}${branch} AND source NOT IN ('scan', 'fuzz')`;
}

const FINDINGS_SQL = `SELECT f.id, f.source, f.alert_ref, f.name, f.risk, f.risk_level, f.confidence, f.cwe,
  f.host, f.method, f.url, f.param, f.evidence, f.other_info, f.history_id, f.last_history_id,
  f.hits, f.state, f.note, ft.description, ft.solution
FROM findings f
LEFT JOIN finding_types ft ON ft.alert_ref = f.alert_ref
WHERE lower(f.host) = lower(?1) AND f.state NOT IN ('false_positive', 'removed')
ORDER BY f.risk_level DESC, f.id DESC`;

const AUTHZ_SQL = `SELECT run_id, idx, source_id, method, url, owner, identity, verdict, confidence, status, history_id, reason, evidence
FROM authz_results
WHERE lower(url) LIKE '%' || lower(?1) || '%'
ORDER BY run_id DESC, idx ASC`;

const OOB_SQL = `SELECT i.id, i.time, i.protocol, i.remote, i.token, i.summary,
  p.source, p.alert_ref, p.param, p.attack, p.origin, p.history_id
FROM oob_interactions i
LEFT JOIN oob_payloads p ON p.token = i.token
WHERE p.origin IS NOT NULL AND lower(p.origin) LIKE '%' || lower(?1) || '%'
ORDER BY i.id DESC`;

function SiteMap({
  active,
  filtersExpanded,
  onToggleFilters,
  headerSlot,
}: {
  active: boolean;
  filtersExpanded: boolean;
  onToggleFilters: () => void;
  headerSlot: HTMLDivElement | null;
}) {
  const app = useApp();
  const [siteMapFilter, setSiteMapFilter] = useState<SiteMapFilter>(loadLocalSiteMapFilter);
  const siteMapFilterRef = useRef(siteMapFilter);
  siteMapFilterRef.current = siteMapFilter;
  const [savedScripts, setSavedScripts] = useState<SavedSiteMapScript[]>(loadLocalSavedScripts);
  const savedScriptsRef = useRef(savedScripts);
  savedScriptsRef.current = savedScripts;
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [modalDraftFilter, setModalDraftFilter] = useState<SiteMapFilter | null>(null);

  const [treeSettingsOpen, setTreeSettingsOpen] = useState(false);
  const treeSettingsBtnRef = useRef<HTMLButtonElement>(null);
  const pendingFocusHostRef = useRef<string | null>(null);
  const [prefs, setPrefs] = useState<SiteMapPrefs>(loadSiteMapPrefs);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const prefsSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prefsDirtyRef = useRef(false);

  useEffect(() => {
    let live = true;
    run<{ present?: boolean; data?: Partial<SiteMapPrefs> }>(["project", "state", "sitemap_prefs"], {
      project: app.project,
    })
      .then((res) => {
        if (!live || !res?.present || !res.data || typeof res.data !== "object") return;
        const loaded = normalizeSiteMapPrefs(res.data);
        prefsRef.current = loaded;
        setPrefs(loaded);
        saveSiteMapPrefs(loaded);
      })
      .catch(() => {});
    run<{ present?: boolean; data?: unknown }>(["project", "state", "sitemap_filter"], {
      project: app.project,
    })
      .then((res) => {
        if (!live || !res?.present || !res.data) return;
        const loaded = normalizeSiteMapFilter(res.data);
        siteMapFilterRef.current = loaded;
        setSiteMapFilter(loaded);
        saveLocalSiteMapFilter(loaded);
      })
      .catch(() => {});
    run<{ present?: boolean; data?: unknown }>(["project", "state", "sitemap_scripts"], {
      project: app.project,
    })
      .then((res) => {
        if (!live || !res?.present || !res.data) return;
        const loaded = normalizeSavedScripts(res.data);
        savedScriptsRef.current = loaded;
        setSavedScripts(loaded);
        saveLocalSavedScripts(loaded);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [app.project]);

  const persistSiteMapFilter = useCallback(
    (next: SiteMapFilter) => {
      siteMapFilterRef.current = next;
      setSiteMapFilter(next);
      saveLocalSiteMapFilter(next);
      run(["project", "state", "sitemap_filter", "--set"], {
        project: app.project,
        stdin: JSON.stringify(next),
      }).catch(() => {});
    },
    [app.project],
  );

  const persistSavedScripts = useCallback(
    (next: SavedSiteMapScript[]) => {
      savedScriptsRef.current = next;
      setSavedScripts(next);
      saveLocalSavedScripts(next);
      run(["project", "state", "sitemap_scripts", "--set"], {
        project: app.project,
        stdin: JSON.stringify(next),
      }).catch(() => {});
    },
    [app.project],
  );

  const handleSaveFilterScript = useCallback(
    (name: string, code: string) => {
      const now = new Date().toISOString();
      const existing = savedScriptsRef.current.find((s) => s.name.toLowerCase() === name.toLowerCase());
      const next = existing
        ? savedScriptsRef.current.map((s) => (s.id === existing.id ? { ...s, name, code, updatedAt: now } : s))
        : [{ id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name, code, updatedAt: now }, ...savedScriptsRef.current];
      persistSavedScripts(next);
      app.toast(`Saved filter script "${name}"`, "info");
    },
    [persistSavedScripts, app.toast],
  );

  const handleDeleteFilterScript = useCallback(
    (id: string) => {
      const next = savedScriptsRef.current.filter((s) => s.id !== id);
      persistSavedScripts(next);
    },
    [persistSavedScripts],
  );

  const flushSiteMapPrefs = useCallback((): Promise<void> => {
    if (prefsSaveTimerRef.current) {
      clearTimeout(prefsSaveTimerRef.current);
      prefsSaveTimerRef.current = null;
    }
    if (!prefsDirtyRef.current) return Promise.resolve();
    prefsDirtyRef.current = false;
    return run(["project", "state", "sitemap_prefs", "--set"], {
      project: app.project,
      stdin: JSON.stringify(prefsRef.current),
    })
      .then(() => {})
      .catch(() => {});
  }, [app.project]);

  useEffect(() => {
    const onFlush = (e: Event) => {
      const ce = e as CustomEvent<{ project?: string; promises?: Promise<unknown>[] }>;
      ce.detail?.promises?.push(flushSiteMapPrefs());
    };
    window.addEventListener("brainproxy:flush-project", onFlush);
    return () => {
      window.removeEventListener("brainproxy:flush-project", onFlush);
      void flushSiteMapPrefs();
    };
  }, [flushSiteMapPrefs]);

  const updatePrefs = useCallback(
    (patch: Partial<SiteMapPrefs>) => {
      setPrefs((prev) => {
        const next = { ...prev, ...patch };
        prefsRef.current = next;
        saveSiteMapPrefs(next);
        prefsDirtyRef.current = true;
        if (prefsSaveTimerRef.current) clearTimeout(prefsSaveTimerRef.current);
        prefsSaveTimerRef.current = setTimeout(() => {
          void flushSiteMapPrefs();
        }, 450);
        return next;
      });
    },
    [flushSiteMapPrefs],
  );

  const needsDeep =
    filterNeedsDeepColumns(siteMapFilter) || (filterModalOpen && modalDraftFilter != null && filterNeedsDeepColumns(modalDraftFilter));

  const pollCacheRef = useRef<{
    project: string;
    fingerprint: string;
    data: { candidates: SiteMapCandidateRow[]; findings: FindingAggRow[]; deep: boolean };
  } | null>(null);

  const [pollData] = usePoll<{ candidates: SiteMapCandidateRow[]; findings: FindingAggRow[]; deep: boolean }>(
    async () => {
      // Cheap O(1) aggregate check avoids re-serializing tens of thousands of history rows & bodies
      // every 4 seconds when nothing in the database changed.
      const fpRes = await run<{
        rows?: Array<{
          h_max: number;
          h_cnt: number;
          h_ans: number;
          h_note: string;
          h_tags: string;
          f_max: number;
          f_cnt: number;
        }>;
      }>([
        "query",
        "SELECT coalesce(max(id), 0) AS h_max, count(*) AS h_cnt, coalesce(sum(CASE WHEN status IS NOT NULL THEN 1 ELSE 0 END), 0) AS h_ans, coalesce(max(note_changed_at), '') AS h_note, coalesce(max(tags_changed_at), '') AS h_tags, (SELECT coalesce(max(id), 0) FROM findings) AS f_max, (SELECT count(*) FROM findings WHERE state NOT IN ('false_positive', 'removed')) AS f_cnt FROM history",
        "--shape",
        "objects",
      ]).catch(() => null);
      const r = fpRes?.rows?.[0];
      const fp = r
        ? `${r.h_max}:${r.h_cnt}:${r.h_ans}:${r.h_note}:${r.h_tags}:${r.f_max}:${r.f_cnt}:${needsDeep ? 1 : 0}`
        : "";
      if (
        fp &&
        pollCacheRef.current &&
        pollCacheRef.current.project === app.project &&
        pollCacheRef.current.fingerprint === fp
      ) {
        return pollCacheRef.current.data;
      }
      const [candidates, findings] = await Promise.all([
        run<{ rows: SiteMapCandidateRow[] }>([
          "query",
          needsDeep ? CANDIDATES_DEEP_SQL : CANDIDATES_META_SQL,
          "--shape",
          "objects",
          "--limit",
          needsDeep ? "20000" : "100000",
        ]).then((d) => d.rows ?? []),
        run<{ rows: FindingAggRow[] }>(["query", TREE_FINDINGS_SQL, "--limit", "100000"])
          .then((d) => d.rows ?? [])
          .catch(() => [] as FindingAggRow[]),
      ]);
      const data = { candidates, findings, deep: needsDeep };
      if (fp) {
        pollCacheRef.current = { project: app.project, fingerprint: fp, data };
      }
      return data;
    },
    4000,
    active,
  );

  const filterEval = useMemo(
    () => evaluateSiteMapFilterRows(pollData?.candidates ?? [], siteMapFilter, app.isUrlInScope),
    [pollData?.candidates, siteMapFilter, app.isUrlInScope],
  );

  const previewStats = useMemo(() => {
    if (!filterModalOpen) {
      return { matched: filterEval.matched.length, total: filterEval.total, loading: false, error: null, runtimeErrors: 0 };
    }
    const targetFilter = modalDraftFilter ?? siteMapFilter;
    const draftNeedsDeep = filterNeedsDeepColumns(targetFilter);
    if (draftNeedsDeep && !pollData?.deep) {
      return { matched: 0, total: pollData?.candidates.length ?? 0, loading: true, error: null, runtimeErrors: 0 };
    }
    const res = evaluateSiteMapFilterRows(pollData?.candidates ?? [], targetFilter, app.isUrlInScope);
    return {
      matched: res.matched.length,
      total: res.total,
      loading: false,
      error: res.error,
      runtimeErrors: res.runtimeErrors,
    };
  }, [filterModalOpen, modalDraftFilter, siteMapFilter, pollData, filterEval, app.isUrlInScope]);

  const treeRows = useMemo<TreeRow[]>(() => {
    const findingMap = new Map<string, { risk: number | null; issues: number | null }>();
    for (const f of pollData?.findings ?? []) {
      findingMap.set(`${f[0]}\0${f[1]}\0${f[2]}\0${f[3]}`, { risk: f[4], issues: f[5] });
    }
    const grouped = new Map<
      string,
      {
        scheme: string;
        host: string;
        port: number;
        path: string;
        methods: Set<string>;
        statuses: Set<string>;
        count: number;
        last: number;
      }
    >();
    const hideEmpty = siteMapFilter.mode === "settings" && siteMapFilter.settings.hideEmptyFolders;
    for (const r of filterEval.matched) {
      if (hideEmpty && (r.status == null || r.status === 0) && r.path.endsWith("/")) continue;
      const k = `${r.scheme}\0${r.host}\0${r.port}\0${r.path}`;
      let g = grouped.get(k);
      if (!g) {
        g = {
          scheme: r.scheme,
          host: r.host,
          port: r.port,
          path: r.path,
          methods: new Set(),
          statuses: new Set(),
          count: 0,
          last: 0,
        };
        grouped.set(k, g);
      }
      g.methods.add(r.method);
      if (r.status != null) g.statuses.add(String(r.status));
      g.count += 1;
      if (r.id > g.last) g.last = r.id;
    }
    const out: TreeRow[] = [];
    for (const [k, g] of grouped) {
      const f = findingMap.get(k);
      out.push([
        g.scheme,
        g.host,
        g.port,
        g.path,
        [...g.methods].join(","),
        g.statuses.size ? [...g.statuses].join(",") : null,
        g.count,
        g.last,
        f?.risk ?? null,
        f?.issues ?? null,
      ]);
    }
    return out;
  }, [filterEval.matched, pollData?.findings, siteMapFilter]);

  const treeRef = useRef<Node[]>([]);
  useEffect(() => {
    const onFocus = (ev: Event) => {
      const detail = (ev as CustomEvent<SiteMapFocusDetail>).detail;
      const host = (detail?.host || hostFromUrl(detail?.url) || "").toLowerCase();
      if (!host) return;
      updatePrefs({ treeCollapsed: false });
      const match = treeRef.current.find((n) => n.host.toLowerCase() === host);
      if (match) {
        setNode(match);
        setSelected(null);
        setIssueChildHistoryId(null);
        pendingFocusHostRef.current = null;
      } else {
        pendingFocusHostRef.current = host;
      }
    };
    window.addEventListener(SHOW_SITE_MAP_FOCUS, onFocus);
    return () => window.removeEventListener(SHOW_SITE_MAP_FOCUS, onFocus);
  }, [updatePrefs]);

  const [toggled, setToggled] = useState(new Set<string>());
  const [node, setNode] = useState<Node | null>(null);
  const [rows, setRows] = useState<HistoryItem[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [entry, setEntry] = useState<HistoryEntry | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const noteSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingNoteRef = useRef<{ id: number; text: string } | null>(null);
  const [selState, setSelState] = useState<{ req: SelectionInfo; resp: SelectionInfo; active: "req" | "resp" }>({
    req: { text: "", start: 0, end: 0, chars: 0, bytes: 0 },
    resp: { text: "", start: 0, end: 0, chars: 0, bytes: 0 },
    active: "req",
  });

  // Highlight color + custom title dialog state
  const [hlDialog, setHlDialog] = useState<{
    row: HistoryItem;
    color: TrafficHighlightColor;
    title: string;
  } | null>(null);

  // Unified Issues state for selected node
  const [issues, setIssues] = useState<SiteMapIssue[]>([]);
  const [issuesLoading, setIssuesLoading] = useState(false);
  const [selectedIssueKey, setSelectedIssueKey] = useState<string | null>(null);
  const [expandedIssueKeys, setExpandedIssueKeys] = useState<Record<string, boolean>>({});
  const [issueTab, setIssueTab] = useState<"advisory" | "request" | "response">("advisory");
  const [issueEntry, setIssueEntry] = useState<HistoryEntry | null>(null);
  const [issueChildHistoryId, setIssueChildHistoryId] = useState<number | null>(null);

  const { menu, open, close } = useMenu();
  // Import API job id persisted inside `.bpdb` (`project state target_import_job`) with legacy localStorage fallback.
  const [importing, setImporting] = useState<{ source: string; graphql: boolean; key: number } | null>(null);
  const jobKey = `api-import-job:${app.project}`;
  const [importJob, setImportJobState] = useState<number | null>(null);
  const [jobShown, setJobShown] = useState(true);
  const [importStarting, setImportStarting] = useState(false);

  useEffect(() => {
    let live = true;
    if (!app.project) {
      setImportJobState(null);
      return;
    }
    run<{ value?: number | null }>(["project", "state", "target_import_job"], { project: app.project })
      .then((res) => {
        if (!live) return;
        if (typeof res.value === "number" && res.value > 0) {
          setImportJobState(res.value);
          return;
        }
        try {
          const legacy = Number(localStorage.getItem(jobKey)) || null;
          if (legacy) {
            setImportJobState(legacy);
            run(["project", "state", "target_import_job", "--set"], { project: app.project, stdin: JSON.stringify(legacy) }).catch(() => {});
          } else {
            setImportJobState(null);
          }
        } catch {
          setImportJobState(null);
        }
      })
      .catch(() => {
        if (live) setImportJobState(null);
      });
    return () => {
      live = false;
    };
  }, [app.project, jobKey]);

  const setImportJob = (id: number | null) => {
    setImportJobState(id);
    setJobShown(true);
    if (app.project) {
      run(["project", "state", "target_import_job", "--set"], {
        project: app.project,
        stdin: JSON.stringify(id),
      }).catch(() => {});
    }
    try {
      localStorage.removeItem(jobKey);
    } catch {
      /* ignore */
    }
  };
  const job = useImportJob(importJob, active, () => setImportJob(null));
  const importRunning = importLive(importJob, job?.state);
  const openImport = (next: { source: string; graphql: boolean; key: number }, jobLive = importRunning) => {
    if (importJob != null && !jobLive) setImportJob(null);
    setImporting(next);
  };
  useEffect(() => {
    const req = app.apiImport;
    if (!req) return;
    decide(req);
  }, [app.apiImport]);
  const decide = async (req: { source: string; graphql: boolean; key: number }) => {
    let state: string | undefined = job?.state;
    if (importJob != null && state == null)
      state = await readImportJob(run<Job>(["job", "status", String(importJob)])).then(
        (j) => (j === "gone" ? "gone" : j.state),
        () => undefined,
      );
    if (state === "gone") setImportJob(null);
    const what = importRequest({ live: state !== "gone" && importLive(importJob, state), starting: importStarting, wizardOpen: !!importing });
    if (what === "show_job") {
      setJobShown(true);
      app.toast(importStarting ? "An API import is starting here. Start another when it has finished." : "An API import is still running here. Start another when it has finished.");
    } else if (what === "open") {
      openImport(req, false);
    } else {
      if (await confirm("Replace the import being set up?", "Import API is already open in the Site map. Starting over with this definition loses what was chosen there.", "Start over", "Keep it")) openImport(req, false);
    }
  };

  const tree = useMemo(() => buildTree(treeRows), [treeRows]);
  treeRef.current = tree;

  useEffect(() => {
    const wanted = pendingFocusHostRef.current;
    if (!wanted) return;
    const match = tree.find((n) => n.host.toLowerCase() === wanted);
    if (match) {
      setNode(match);
      setSelected(null);
      setIssueChildHistoryId(null);
      pendingFocusHostRef.current = null;
    }
  }, [tree]);

  // Flush any pending Site map note edit to `.bpdb` (`history note`).
  const flushNote = useCallback((): Promise<void> => {
    if (noteSaveTimerRef.current) {
      clearTimeout(noteSaveTimerRef.current);
      noteSaveTimerRef.current = null;
    }
    const pending = pendingNoteRef.current;
    if (!pending) return Promise.resolve();
    pendingNoteRef.current = null;
    return run(["history", "note", String(pending.id), ...(pending.text ? ["--", pending.text] : [])])
      .then(() => {})
      .catch((e) => app.toast(e.message, "error"));
  }, [app.toast]);

  useEffect(() => {
    const onFlush = (e: Event) => {
      const ce = e as CustomEvent<{ project?: string; promises?: Promise<unknown>[] }>;
      ce.detail?.promises?.push(flushNote());
    };
    window.addEventListener("brainproxy:flush-project", onFlush);
    return () => {
      window.removeEventListener("brainproxy:flush-project", onFlush);
      void flushNote();
    };
  }, [flushNote]);

  // The node's requests; refreshed with the tree and filtered by the active Site map filter.
  useEffect(() => {
    if (!node) return setRows([]);
    let live = true;
    run<{ rows: (Omit<HistoryItem, "tags"> & { tags: string | null })[] }>([
      "query",
      ROWS_SQL,
      "--shape",
      "objects",
      "--limit",
      "5000",
      `--param=${node.scheme}`,
      `--param=${node.host}`,
      `--param=${node.port}`,
      `--param=${node.path}`,
    ])
      .then((d) => {
        if (!live) return;
        const parsed = (d.rows ?? []).map((r) => ({
          ...r,
          tags: Array.isArray(r.tags) ? r.tags : JSON.parse(r.tags ?? "[]"),
        }));
        const ids = filterEval.matchedIds;
        setRows(pollData ? parsed.filter((r) => ids.has(r.id)) : parsed);
      })
      .catch((e) => live && app.toast(e.message, "error"));
    return () => {
      live = false;
    };
  }, [node, pollData, filterEval.matchedIds, app.toast]);

  // Load unified Issues for the selected Site map node (Findings, JS Recon/LinkFinder, Access Control, OOB).
  useEffect(() => {
    if (!node) {
      setIssues([]);
      setSelectedIssueKey(null);
      return;
    }
    let live = true;
    setIssuesLoading(true);
    Promise.all([
      run<{ rows?: RawFindingRow[] }>(["query", FINDINGS_SQL, "--shape", "objects", "--limit", "2000", `--param=${node.host}`])
        .then((d) => d.rows ?? [])
        .catch(() => [] as RawFindingRow[]),
      run<{ items?: JsFindingItem[] }>(["js", "findings", `--host=${node.host}`])
        .then((d) => d.items ?? [])
        .catch(() => [] as JsFindingItem[]),
      run<{ files?: JsFileRecord[] }>(["js", "summary", "--include-inline=true"])
        .then((d) => d.files ?? [])
        .catch(() => [] as JsFileRecord[]),
      run<{ rows?: RawAuthzRow[] }>(["query", AUTHZ_SQL, "--shape", "objects", "--limit", "500", `--param=${node.host}`])
        .then((d) => d.rows ?? [])
        .catch(() => [] as RawAuthzRow[]),
      run<{ rows?: RawOobRow[] }>(["query", OOB_SQL, "--shape", "objects", "--limit", "500", `--param=${node.host}`])
        .then((d) => d.rows ?? [])
        .catch(() => [] as RawOobRow[]),
    ]).then(([findings, jsFindings, jsFiles, authz, oob]) => {
      if (!live) return;
      const merged = buildSiteMapIssues({ node, findings, jsFindings, jsFiles, authz, oob });
      setIssues(merged);
      setSelectedIssueKey((cur) => (cur && merged.some((x) => x.key === cur) ? cur : merged[0]?.key ?? null));
      setIssuesLoading(false);
    });
    return () => {
      live = false;
    };
  }, [node, pollData]);

  const activeIssue = useMemo(
    () => issues.find((i) => i.key === selectedIssueKey) ?? issues[0] ?? null,
    [issues, selectedIssueKey],
  );

  // Load request/response for the active Issue (or clicked child JS file) when viewing Issues.
  const activeIssueHistoryId = issueChildHistoryId ?? activeIssue?.historyId ?? null;
  const showingIssues = prefs.viewMode === "split" || prefs.singleTab === "issues";
  useEffect(() => {
    if (!activeIssueHistoryId || !showingIssues) {
      setIssueEntry(null);
      return;
    }
    let live = true;
    run<HistoryEntry>(["history", "show", String(activeIssueHistoryId), MAX_BODY])
      .then((e) => live && setIssueEntry(e))
      .catch(() => live && setIssueEntry(null));
    return () => {
      live = false;
    };
  }, [activeIssueHistoryId, showingIssues]);

  useEffect(() => {
    flushNote();
    if (selected == null) {
      setEntry(null);
      setNoteDraft("");
      return;
    }
    let live = true;
    run<HistoryEntry>(["history", "show", String(selected), MAX_BODY])
      .then((e) => {
        if (!live) return;
        setEntry(e);
        setNoteDraft(e.entry?.note ?? "");
      })
      .catch((e) => live && app.toast(e.message, "error"));
    return () => {
      live = false;
    };
  }, [selected, app.toast, flushNote]);

  const selRow = rows.find((r) => r.id === selected) ?? entry?.entry ?? null;

  const updateSelectedNote = (nextText: string) => {
    setNoteDraft(nextText);
    if (!selRow) return;
    const id = selRow.id;
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, note: nextText || null } : r)));
    pendingNoteRef.current = { id, text: nextText };
    if (noteSaveTimerRef.current) clearTimeout(noteSaveTimerRef.current);
    noteSaveTimerRef.current = setTimeout(() => {
      flushNote();
    }, 550);
  };

  const applyHighlight = async (row: HistoryItem, color: TrafficHighlightColor, title?: string) => {
    const args = siteMapHighlightArgs(row.id, row.tags, color, title);
    const optimistic = withSiteMapHighlight(row.tags, color, title);
    setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, tags: optimistic } : r)));
    try {
      await run(args);
    } catch (e: any) {
      app.toast(e.message, "error");
    }
  };

  const openHighlightDialog = (row: HistoryItem) => {
    const curColor = highlightColorFromTags(row.tags);
    const curTitle = highlightTitleFromTags(row.tags);
    setHlDialog({
      row,
      color: curColor === "none" ? "blue" : curColor,
      title: curTitle,
    });
  };

  const columns: Column<HistoryItem>[] = useMemo(
    () => [
      { key: "id", label: "#", width: 54, value: (r) => r.id, align: "right" },
      {
        key: "highlight",
        label: "Highlight",
        width: 118,
        value: (r) => {
          const b = siteMapHighlightBadge(r.tags);
          return b ? `${b.label} ${b.color}` : "";
        },
        render: (r) => {
          const b = siteMapHighlightBadge(r.tags);
          if (!b) return null;
          return (
            <button
              type="button"
              className={`st-hl-pill pwnfox-${b.color}`}
              title={`Highlight: ${b.label} (${b.color}) — click to edit color or title`}
              onClick={(e) => {
                e.stopPropagation();
                openHighlightDialog(r);
              }}
            >
              {b.label}
            </button>
          );
        },
      },
      { key: "method", label: "Method", width: 64, value: (r) => r.method, render: (r) => <span className="method">{r.method}</span> },
      { key: "path", label: "URL", width: 300, value: (r) => pathOf(r.url) },
      {
        key: "status",
        label: "Status",
        width: 56,
        value: (r) => r.status,
        render: (r) => (r.error ? <span className="s5" title={r.error}>error</span> : <span className={statusClass(String(r.status ?? ""))}>{r.status ?? "—"}</span>),
        align: "right",
      },
      { key: "length", label: "Length", width: 70, value: (r) => r.resp_body_length, align: "right" },
      { key: "mime", label: "MIME", width: 105, value: (r) => (r.resp_content_type ?? "").split(";")[0] },
      { key: "title", label: "Title", width: 150, value: (r) => r.title },
      { key: "note", label: "Notes", width: 130, value: (r) => r.note ?? "", render: (r) => (r.note ? <span className="muted">{r.note}</span> : null) },
      { key: "source", label: "Source", width: 68, value: (r) => r.source },
    ],
    [],
  );

  const toRepeater = (id: number) =>
    historyRequest(id)
      .then(({ raw, binary, entry: e }) => app.sendToRepeater({ raw, binary, target: originOf(e.url), title: pathOf(e.url).slice(0, 24), origin: { view: "target", label: `Site map #${e.id}` } }))
      .catch((e) => app.toast(e.message, "error"));

  const toOrganiser = (id: number, collectionId?: string) =>
    historyRequest(id)
      .then(({ raw, binary, entry: e }) => {
        const hl = highlightColorFromTags(e.entry?.tags);
        app.sendToOrganiser({
          rawRequest: raw,
          rawResponse: rawResponse(e),
          binary,
          target: originOf(e.url),
          url: e.url,
          tool: "Site map",
          statusCode: e.response?.status ?? e.entry?.status ?? null,
          color: hl !== "none" ? hl : undefined,
          notes: e.entry?.note ?? "",
          historyId: e.entry?.id ?? id,
          collectionId,
        });
      })
      .catch((e) => app.toast(e.message, "error"));

  const copyCurl = (id: number) =>
    historyRequest(id)
      .then(({ raw, binary, entry: e }) => copyAsCurl(raw, originOf(e.url), binary, app.toast))
      .catch((e) => app.toast(e.message, "error"));

  const [nucleiArgs, setNucleiArgs] = useState<string[]>([]);
  useEffect(() => {
    run<{ nuclei: unknown }>(["checks", "status"])
      .then((d) => setNucleiArgs(d.nuclei ? ["--checks", "nuclei", "--check-severity", "high"] : []))
      .catch(() => {});
  }, []);

  const launch = (args: string[], what: string) =>
    run<{ job: number }>(args)
      .then((d) => app.toast(`${what} started (job ${d.job}); see Scans`))
      .catch((e) => app.toast(e.message, "error"));

  const scanRequest = async (r: HistoryItem) => {
    const base: HistoryPick = { id: r.id, method: r.method, url: r.url };
    const pick = await run<HistoryEntry>(["history", "show", String(r.id), MAX_BODY]).then(
      (e) => ({ ...base, mutation: isMutationRequest(bodyText(e.request), !!e.request.truncated) }),
      () => base,
    );
    const asks = scanOptIns([pick]).length > 0;
    if (asks) {
      const q = scanConfirm([pick], { nuclei: nucleiArgs.length > 0 });
      if (!(await confirm(q.title, q.message, q.ok, q.cancel))) return;
    }
    return launch(siteMapScanArgs(pick, nucleiArgs, asks), "Active scan");
  };

  const highlightSubmenu = (row: HistoryItem): MenuItem => {
    const curColor = highlightColorFromTags(row.tags);
    const curTitle = highlightTitleFromTags(row.tags);
    return {
      label: curTitle ? `Highlight (${curTitle})` : "Highlight",
      icon: "highlight",
      children: [
        { label: "Set color & title…", icon: "highlight", action: () => openHighlightDialog(row) },
        "-",
        ...ORGANISER_COLORS.map((c) => ({
          label: c.label,
          selected: curColor === c.id,
          swatch: c.hex || "none",
          action: () => void applyHighlight(row, c.id as TrafficHighlightColor, c.id === "none" ? "" : undefined),
        })),
      ],
    };
  };

  const actions = (url: string, lastId: number, scan: () => void, prefix?: string): MenuEntry[] => [
    {
      label: "Send to",
      children: [
        { label: "Send to Replay", shortcut: "Ctrl+R", action: () => toRepeater(lastId) },
        ...organiserMenuItems(app.organiser.collections, (colId) => toOrganiser(lastId, colId)),
        { label: "Send to Auth Analyzer", action: () => app.sendToAuthAnalyzer(lastId) },
        { label: "Analyze in JS Recon", tag: "JS", action: () => dispatchShowJsRecon({ historyId: lastId }) },
      ],
    },
    "-",
    { label: prefix != null ? "Active scan this branch…" : "Active scan selected message…", action: scan },
    { label: "Passive scan selected message", action: () => void runPassiveScan(app.toast) },
    { label: "Crawl from here", action: () => launch(["crawl", url, ...(prefix ? [`--path-prefix=${prefix}`] : []), "--background"], "Crawl") },
    "-",
    { label: "Request in browser", action: () => void openUrlInBrowser(url, app.toast) },
    { label: "Add host to scope", action: () => void updateHostScope(url, "include", app.toast) },
    { label: "Exclude host from scope", action: () => void updateHostScope(url, "exclude", app.toast) },
  ];

  const nodeMenu = (n: Node, ev: React.MouseEvent) => {
    ev.preventDefault();
    setNode(n);
    const url = n.origin + (n.path || "/");
    open(ev, [
      ...actions(
        url,
        n.last,
        () => launch(["scan", "active", `--where=${whereFor(n)}`, ...nucleiArgs, "--background"], "Active scan"),
        n.path || "/",
      ),
      "-",
      {
        label: "Copy snippet",
        children: [{ label: "Copy URL", action: () => navigator.clipboard.writeText(url).then(() => app.toast("URL copied")) }],
      },
    ]);
  };

  const filteredTree = useMemo(
    () => filterSiteMapTree(tree, { query: "", onlyIssues: prefs.onlyIssueNodes }),
    [tree, prefs.onlyIssueNodes],
  );
  const visibleTree = filteredTree.roots;

  const isOpen = (n: Node, depth: number) =>
    filteredTree.forceExpand ? true : depth === 0 ? !toggled.has(n.key) : toggled.has(n.key);
  const toggle = (k: string) =>
    setToggled((t) => {
      const s = new Set(t);
      s.has(k) ? s.delete(k) : s.add(k);
      return s;
    });

  const expandAllFolders = () => {
    const { nestedBranchKeys } = collectBranchKeys(tree);
    setToggled(new Set(nestedBranchKeys));
  };

  const collapseAllFolders = () => {
    const { rootKeys } = collectBranchKeys(tree);
    setToggled(new Set(rootKeys));
  };

  const renderNode = (n: Node, depth: number): React.ReactNode => {
    const kids = [...n.children.values()].sort(
      (a, b) => Number(b.children.size > 0) - Number(a.children.size > 0) || a.name.localeCompare(b.name),
    );
    const hasKids = kids.length > 0;
    const isFolder = depth === 0 || hasKids;
    const expanded = hasKids && isOpen(n, depth);
    const selectedNode = node?.key === n.key;
    const folderTone: FolderSeverityTone = n.risk >= 0 ? RISK_OF[n.risk] : "none";
    const leafKind = isFolder ? null : classifyLeafResource(n.path, n.name, n.methods);
    const riskTooltip = n.risk >= 0 ? `${n.issues} issue${n.issues === 1 ? "" : "s"}, highest ${RISK_OF[n.risk]}` : "No issues";

    return (
      <div
        key={n.key}
        className={`st-tree-item${depth > 0 ? " st-tree-child" : " st-tree-root"}${selectedNode ? " is-selected" : ""}`}
      >
        <div
          role="treeitem"
          aria-selected={selectedNode}
          aria-expanded={hasKids ? expanded : undefined}
          tabIndex={0}
          className={`st-tree-row${selectedNode ? " on" : ""}${depth === 0 ? " is-root" : ""}`}
          onClick={() => {
            setNode(n);
            setSelected(null);
            setIssueChildHistoryId(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setNode(n);
              setSelected(null);
              setIssueChildHistoryId(null);
            } else if (e.key === "ArrowRight" && hasKids && !expanded) {
              e.preventDefault();
              toggle(n.key);
            } else if (e.key === "ArrowLeft" && hasKids && expanded) {
              e.preventDefault();
              toggle(n.key);
            }
          }}
          onDoubleClick={() => hasKids && toggle(n.key)}
          onContextMenu={(e) => nodeMenu(n, e)}
          title={`${n.origin + n.path} · ${riskTooltip}`}
        >
          {hasKids ? (
            <button
              type="button"
              className={`st-tree-chev${expanded ? " open" : ""}`}
              tabIndex={-1}
              aria-label={expanded ? `Collapse ${n.name}` : `Expand ${n.name}`}
              onClick={(e) => {
                e.stopPropagation();
                toggle(n.key);
              }}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                <path d="M3.5 2L6.8 5L3.5 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          ) : (
            <span className="st-tree-chev-spacer" aria-hidden="true" />
          )}

          <span className="st-tree-icon" title={riskTooltip}>
            {isFolder ? (
              <GlassFolderIcon open={expanded} tone={folderTone} />
            ) : (
              <LeafResourceIcon kind={leafKind ?? "page"} />
            )}
          </span>

          <span className={`st-tree-name ellipsis${depth === 0 ? " is-host" : ""}`}>{n.name}</span>

          {prefs.showTreeBadges && (
            <span className="st-tree-badges">
              {[...n.methods].slice(0, 2).map((m) => (
                <span key={m} className="st-badge method">
                  {m}
                </span>
              ))}
              {[...n.statuses].slice(0, 2).map((s) => (
                <span key={s} className={`st-badge ${statusClass(s)}`}>
                  {s}
                </span>
              ))}
            </span>
          )}

          <span className="st-tree-right">
            {!isFolder && n.risk >= 0 && (
              <span className={`st-leaf-sev-dot risk-${RISK_OF[n.risk]}`} title={riskTooltip} />
            )}
            <span className="st-tree-count">{n.count}</span>
            <button
              type="button"
              className="st-tree-more"
              tabIndex={-1}
              title={`Actions for ${n.name}`}
              aria-label={`Actions for ${n.name}`}
              onClick={(e) => {
                e.stopPropagation();
                nodeMenu(n, e);
              }}
            >
              ⋯
            </button>
          </span>
        </div>

        {expanded && (
          <div className="st-tree-children" role="group">
            {kids.map((k) => renderNode(k, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  const siteMsgContext = (isResponse: boolean) => {
    if (!selRow) return [];
    return buildMessageContextMenu({
      isResponse,
      onSendToReplay: () => toRepeater(selRow.id),
      onAnalyzeJs: () => dispatchShowJsRecon({ historyId: selRow.id }),
      onSendToAuthAnalyzer: () => app.sendToAuthAnalyzer(selRow.id),
      onSendToOrganiser: (colId) => toOrganiser(selRow.id, colId),
      organiserCollections: app.organiser.collections,
      mcpConnected: app.mcpConnected,
      mcpHasResponse: selRow.status != null,
      onSendToMcp: (mode) =>
        historyRequest(selRow.id)
          .then(({ raw, entry: e }) =>
            app.sendToMcp({
              sourceView: "Site Map",
              payloadMode: mode,
              method: e.entry.method,
              url: e.url,
              statusCode: e.response?.status ?? null,
              rawRequest: raw,
              rawResponse: rawResponse(e),
              targetOrigin: originOf(e.url),
              historyId: selRow.id,
            }),
          )
          .catch((e: Error) => app.toast(e.message, "error")),
      onSendToFuzzer: () =>
        historyRequest(selRow.id)
          .then(({ raw, binary, entry: e }) => app.sendToFuzzer({ raw, binary, target: originOf(e.url) }))
          .catch((e) => app.toast(e.message, "error")),
      onSendToParamMiner: (mode) =>
        historyRequest(selRow.id)
          .then(({ raw, binary, entry: e }) => app.sendToParamMiner(mode, { raw, binary, target: e.url || originOf(e.url) }))
          .catch((e) => app.toast(e.message, "error")),
      onSendToAccess: () => app.sendToAccess([{ id: selRow.id, method: selRow.method, url: selRow.url }]),
      onScan: () => scanRequest(selRow),
      onPassiveScan: () => void runPassiveScan(app.toast),
      onCreateFinding: () => app.newFinding({ url: selRow.url, method: selRow.method, history: [selRow.id] }),
      onRequestInBrowser: () => void openUrlInBrowser(selRow.url, app.toast),
      onAddHostToScope: () => void updateHostScope(selRow.url, "include", app.toast),
      onExcludeHostFromScope: () => void updateHostScope(selRow.url, "exclude", app.toast),
      onCopyUrl: () => navigator.clipboard.writeText(selRow.url).then(() => app.toast("URL copied")),
      onCopyAsCurl: () => copyCurl(selRow.id),
      extraAnnotate: [highlightSubmenu(selRow)],
    });
  };

  const openOrToggleDrawer = (panel: SiteMapDrawerPanel) => {
    if (prefs.drawerDock === "closed") {
      updatePrefs({ drawerDock: "tabs", drawerPanel: panel });
    } else if (prefs.drawerDock === "tabs" && prefs.drawerPanel === panel) {
      updatePrefs({ drawerDock: "closed" });
    } else {
      updatePrefs({ drawerPanel: panel });
    }
  };

  const startDrawerResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = prefs.drawerWidth;
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(240, Math.min(640, Math.round(startW + (startX - ev.clientX))));
      updatePrefs({ drawerWidth: next });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const toggleDrawerDock = () => updatePrefs({ drawerDock: prefs.drawerDock === "stacked" ? "tabs" : "stacked" });
  const closeDrawer = () => updatePrefs({ drawerDock: "closed" });

  const reqRawText = entry ? bodyText(entry.request) : "";
  const respRawText = entry ? rawResponse(entry) : "";

  const contentsHead = (
    <div className={`st-pane-head${prefs.viewMode === "contents" ? " st-pane-head--tabs" : ""}`}>
      <div className="st-pane-head-left">
        <button
          type="button"
          className={`icon-btn tiny st-tree-toggle-btn${prefs.treeCollapsed ? " is-collapsed active-accent" : ""}`}
          onClick={() => updatePrefs({ treeCollapsed: !prefs.treeCollapsed })}
          aria-expanded={!prefs.treeCollapsed}
          aria-label={prefs.treeCollapsed ? "Expand site map tree" : "Collapse site map tree"}
          title={prefs.treeCollapsed ? "Expand site map folder tree" : "Collapse site map folder tree"}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {prefs.treeCollapsed ? (
              <path d="M6 3.5L10.5 8L6 12.5" />
            ) : (
              <path d="M10 3.5L5.5 8L10 12.5" />
            )}
          </svg>
        </button>
        <button
          ref={treeSettingsBtnRef}
          type="button"
          className={`icon-btn tiny st-tree-settings-btn${treeSettingsOpen || prefs.showTreeBadges || prefs.onlyIssueNodes ? " active-accent" : ""}`}
          onClick={() => setTreeSettingsOpen((v) => !v)}
          aria-expanded={treeSettingsOpen}
          aria-label="Tree options"
          title="Tree display options"
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="8" cy="8" r="2.2" />
            <path d="M8 1.8V3.2M8 12.8V14.2M1.8 8H3.2M12.8 8H14.2M3.6 3.6L4.6 4.6M11.4 11.4L12.4 12.4M12.4 3.6L11.4 4.6M4.6 11.4L3.6 12.4" />
          </svg>
        </button>
        <AnchoredPopover
          open={treeSettingsOpen}
          anchorRef={treeSettingsBtnRef}
          onClose={() => setTreeSettingsOpen(false)}
          className="st-tree-popover"
          ariaLabel="Site map tree settings"
        >
          <div className="popover-head">
            <span>Tree Options</span>
            <button type="button" className="icon-btn tiny" onClick={() => setTreeSettingsOpen(false)} aria-label="Close">×</button>
          </div>
          <div className="popover-section">
            <label className="check popover-check">
              <input
                type="checkbox"
                checked={prefs.showTreeBadges}
                onChange={(e) => updatePrefs({ showTreeBadges: e.target.checked })}
              />
              Show HTTP method &amp; status chips
            </label>
            <label className="check popover-check">
              <input
                type="checkbox"
                checked={prefs.onlyIssueNodes}
                onChange={(e) => updatePrefs({ onlyIssueNodes: e.target.checked })}
              />
              Only nodes with issues
            </label>
          </div>
          <div className="popover-section">
            <div className="row gap">
              <button
                type="button"
                className="btn small grow"
                onClick={() => {
                  expandAllFolders();
                  setTreeSettingsOpen(false);
                }}
              >
                Expand all
              </button>
              <button
                type="button"
                className="btn small grow"
                onClick={() => {
                  collapseAllFolders();
                  setTreeSettingsOpen(false);
                }}
              >
                Collapse all
              </button>
            </div>
          </div>
        </AnchoredPopover>
        {prefs.viewMode === "contents" ? (
          <div className="st-burp-tabs" role="tablist" aria-label="Site map panel">
            <button
              type="button"
              role="tab"
              aria-selected={prefs.singleTab === "contents"}
              className={`st-burp-tab${prefs.singleTab === "contents" ? " on" : ""}`}
              onClick={() => updatePrefs({ singleTab: "contents" })}
            >
              Contents
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={prefs.singleTab === "issues"}
              className={`st-burp-tab${prefs.singleTab === "issues" ? " on" : ""}`}
              onClick={() => updatePrefs({ singleTab: "issues" })}
            >
              Issues{node ? ` (${issues.length})` : ""}
            </button>
          </div>
        ) : (
          <>
            <span className="st-pane-title">Contents</span>
            <span className="muted small st-pane-count">
              {rows.length} request{rows.length === 1 ? "" : "s"}
            </span>
          </>
        )}
      </div>
      <div className="st-pane-head-right">
        {importJob != null && !jobShown && (
          <span className="muted small">
            {importRunning ? "API import running" : "API import finished"} ·{" "}
            <button type="button" className="link" onClick={() => setJobShown(true)}>
              Show
            </button>
          </span>
        )}
        <button
          type="button"
          className="btn small"
          disabled={!!importing || importRunning}
          onClick={() => openImport({ source: "", graphql: false, key: 0 })}
          title={importRunning ? "An API import is running" : "Send an API definition's operations once each and record them, without scanning"}
        >
          Import API…
        </button>
        <SiteMapSplitToggle
          mode={prefs.viewMode}
          issuesCount={node ? issues.length : 0}
          onChange={(next) => updatePrefs({ viewMode: next })}
        />
      </div>
    </div>
  );

  const contentsBody = (
    <Split id="sitemap-detail" dir="col" initial={0.42}>
        <DataTable
          id="sitemap-contents"
          rows={rows}
          columns={columns}
          rowKey={(r) => r.id}
          selected={selected}
          onSelect={(r) => setSelected(r.id)}
          onActivate={(r) => toRepeater(r.id)}
          onContextMenu={(r, e) => {
            open(e, [
              ...actions(r.url, r.id, () => scanRequest(r)),
              "-",
              {
                label: "Copy snippet",
                children: [
                  { label: "Copy URL", action: () => navigator.clipboard.writeText(r.url).then(() => app.toast("URL copied")) },
                  { label: "Copy as cURL", action: () => copyCurl(r.id) },
                ],
              },
              "-",
              highlightSubmenu(r),
              {
                label: "Edit note in drawer",
                action: () => {
                  setSelected(r.id);
                  updatePrefs({ drawerDock: "tabs", drawerPanel: "notes" });
                },
              },
            ]);
          }}
          rowClass={(r) => {
            const hl = highlightColorFromTags(r.tags);
            if (hl !== "none") return pwnfoxRowClass(hl, true);
            return undefined;
          }}
          initialSort={{ key: "id", desc: true }}
          empty="No requests under this node."
        />
        <div className="repeater-workspace st-msg-workspace">
          <div className="repeater-panes">
            <HttpPairSplit
              splitId="sitemap-msg"
              scopeKey="sitemap"
              modes={["side", "single"]}
              renderRequest={(switcher) => (
                <HttpView
                  title="Request"
                  value={reqRawText}
                  binary={isBinary(entry?.request)}
                  target={selRow ? originOf(selRow.url) : undefined}
                  placeholder="Select a request"
                  onSendToDecoder={app.sendToDecoder}
                  onSendToComparer={app.sendToComparer}
                  onToast={app.toast}
                  contextMenu={() => siteMsgContext(false)}
                  headerExtra={switcher}
                  onSelectionChange={(info) =>
                    setSelState((s) => ({
                      ...s,
                      req: info,
                      ...(info.chars > 0 ? { active: "req" } : s.resp.chars > 0 ? { active: "resp" } : { active: "req" }),
                    }))
                  }
                />
              )}
              renderResponse={(switcher) => (
                <HttpView
                  title="Response"
                  isResponse
                  value={respRawText}
                  binary={isBinary(entry?.response?.body)}
                  placeholder={entry?.entry.error ?? ""}
                  onSendToDecoder={app.sendToDecoder}
                  onSendToComparer={app.sendToComparer}
                  onToast={app.toast}
                  contextMenu={() => siteMsgContext(true)}
                  headerExtra={switcher}
                  onSelectionChange={(info) =>
                    setSelState((s) => ({
                      ...s,
                      resp: info,
                      ...(info.chars > 0 ? { active: "resp" } : s.req.chars > 0 ? { active: "req" } : { active: "resp" }),
                    }))
                  }
                />
              )}
            />
          </div>

          {prefs.drawerDock !== "closed" && (
            <>
              <div className="drawer-resize" onMouseDown={startDrawerResize} title="Drag to resize side panel" />
              <aside className="repeater-drawer" style={{ width: prefs.drawerWidth }} aria-label="Site map Inspector and Notes">
                {prefs.drawerDock === "tabs" ? (
                  prefs.drawerPanel === "inspector" ? (
                    <RepeaterInspector
                      requestRaw={reqRawText}
                      responseRaw={respRawText}
                      target={selRow ? originOf(selRow.url) : ""}
                      selectedText={selState.active === "resp" && selState.resp.text ? selState.resp.text : selState.req.text}
                      selectionOrigin={selState.active === "resp" && selState.resp.text ? "resp" : "req"}
                      canApplySelection={false}
                      dockLayout="tabs"
                      onToggleDock={toggleDrawerDock}
                      onClose={closeDrawer}
                    />
                  ) : (
                    <RepeaterNotes
                      notes={noteDraft}
                      onChange={updateSelectedNote}
                      tabTitle={selRow ? `#${selRow.id} ${selRow.method} ${pathOf(selRow.url)}` : "No request selected"}
                      onToast={app.toast}
                      dockLayout="tabs"
                      onToggleDock={toggleDrawerDock}
                      onClose={closeDrawer}
                    />
                  )
                ) : (
                  <div className="drawer-stacked-col">
                    <div className="drawer-stack-slot">
                      <RepeaterInspector
                        requestRaw={reqRawText}
                        responseRaw={respRawText}
                        target={selRow ? originOf(selRow.url) : ""}
                        selectedText={selState.active === "resp" && selState.resp.text ? selState.resp.text : selState.req.text}
                        selectionOrigin={selState.active === "resp" && selState.resp.text ? "resp" : "req"}
                        canApplySelection={false}
                        dockLayout="stacked"
                        onToggleDock={toggleDrawerDock}
                        onClose={closeDrawer}
                      />
                    </div>
                    <div className="drawer-stack-slot">
                      <RepeaterNotes
                        notes={noteDraft}
                        onChange={updateSelectedNote}
                        tabTitle={selRow ? `#${selRow.id} ${selRow.method} ${pathOf(selRow.url)}` : "No request selected"}
                        onToast={app.toast}
                        dockLayout="stacked"
                        onToggleDock={toggleDrawerDock}
                      />
                    </div>
                  </div>
                )}
              </aside>
            </>
          )}

          <nav className="repeater-rail" aria-label="Site map sidebar rail">
            <button
              type="button"
              className={`rail-btn${prefs.drawerDock !== "closed" && (prefs.drawerDock === "stacked" || prefs.drawerPanel === "inspector") ? " on" : ""}`}
              onClick={() => openOrToggleDrawer("inspector")}
              title="Toggle Inspector"
            >
              <span className="rail-icon" aria-hidden="true">
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="2" y="2" width="12" height="12" rx="2" />
                  <line x1="10" y1="2" x2="10" y2="14" />
                </svg>
              </span>
              <span className="rail-label">Inspector</span>
            </button>
            <button
              type="button"
              className={`rail-btn${prefs.drawerDock !== "closed" && (prefs.drawerDock === "stacked" || prefs.drawerPanel === "notes") ? " on" : ""}`}
              onClick={() => openOrToggleDrawer("notes")}
              title="Toggle Notes"
            >
              <span className="rail-icon" aria-hidden="true">
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M3 2h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
                  <line x1="5" y1="5" x2="11" y2="5" />
                  <line x1="5" y1="8" x2="11" y2="8" />
                  <line x1="5" y1="11" x2="9" y2="11" />
                </svg>
              </span>
              <span className="rail-label">
                Notes
                {noteDraft.trim().length > 0 && <span className="rail-dot" />}
              </span>
            </button>
          </nav>
        </div>
    </Split>
  );

  const issuesBody = (
    <Split id="sitemap-issues-split" dir="col" initial={0.42}>
      <div className="st-issues-list" role="listbox" aria-label="Issues for selected host">
        {issues.length === 0 ? (
          <div className="empty">
            {issuesLoading ? "Loading issues…" : "No issues recorded under this node yet."}
          </div>
        ) : (
          issues.map((iss) => {
            const isSelected = activeIssue?.key === iss.key && issueChildHistoryId == null;
            const hasKids = Boolean(iss.children && iss.children.length > 0);
            const isExp = Boolean(expandedIssueKeys[iss.key]);
            return (
              <div key={iss.key} className="st-issue-block">
                <div
                  role="option"
                  tabIndex={0}
                  aria-selected={isSelected}
                  className={`st-issue-row${isSelected ? " on" : ""}`}
                  onClick={() => {
                    setSelectedIssueKey(iss.key);
                    setIssueChildHistoryId(null);
                  }}
                  onDoubleClick={() => {
                    if (hasKids) {
                      setExpandedIssueKeys((cur) => ({ ...cur, [iss.key]: !cur[iss.key] }));
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedIssueKey(iss.key);
                      setIssueChildHistoryId(null);
                    } else if (e.key === "ArrowRight" && hasKids && !isExp) {
                      e.preventDefault();
                      setExpandedIssueKeys((cur) => ({ ...cur, [iss.key]: true }));
                    } else if (e.key === "ArrowLeft" && hasKids && isExp) {
                      e.preventDefault();
                      setExpandedIssueKeys((cur) => ({ ...cur, [iss.key]: false }));
                    }
                  }}
                >
                  {hasKids ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      className={`st-issue-caret${isExp ? " open" : ""}`}
                      aria-label={isExp ? "Collapse issue items" : "Expand issue items"}
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedIssueKeys((cur) => ({ ...cur, [iss.key]: !cur[iss.key] }));
                      }}
                    >
                      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                        <path d="M3.5 2L6.8 5L3.5 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                  ) : (
                    <span className="st-issue-caret-spacer" aria-hidden="true" />
                  )}
                  <BurpIssueIcon severity={iss.severity} confidence={iss.confidence} />
                  <span className="st-issue-title ellipsis">{iss.title}</span>
                  {iss.hits != null && iss.hits > 1 && !iss.title.includes(`[${iss.hits}]`) && (
                    <span className="st-issue-hits">[{iss.hits}]</span>
                  )}
                </div>
                {hasKids && isExp && (
                  <div className="st-issue-children">
                    {iss.children!.map((ch, idx) => (
                      <button
                        key={`${iss.key}-ch-${idx}`}
                        type="button"
                        className={`st-issue-child${activeIssue?.key === iss.key && issueChildHistoryId === ch.historyId ? " on" : ""}`}
                        onClick={() => {
                          setSelectedIssueKey(iss.key);
                          setIssueChildHistoryId(ch.historyId ?? null);
                        }}
                        title={ch.url}
                      >
                        <span className="ellipsis mono">{ch.label}</span>
                        <span className="st-issue-child-meta">{ch.meta}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="col fill st-issue-detail">
        {activeIssue ? (
          <>
            <div className="subtabs st-issue-tabs">
              <button type="button" className={issueTab === "advisory" ? "on" : ""} onClick={() => setIssueTab("advisory")}>
                Advisory
              </button>
              <button type="button" className={issueTab === "request" ? "on" : ""} onClick={() => setIssueTab("request")}>
                Request
              </button>
              <button type="button" className={issueTab === "response" ? "on" : ""} onClick={() => setIssueTab("response")}>
                Response
              </button>
              <div className="toolbar-end">
                {activeIssueHistoryId != null && (
                  <button type="button" className="btn small" onClick={() => toRepeater(activeIssueHistoryId)}>
                    Send to Replay
                  </button>
                )}
                {activeIssue.source === "js" && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() =>
                      dispatchShowJsRecon(
                        activeIssueHistoryId != null
                          ? { historyId: activeIssueHistoryId }
                          : { host: node?.host },
                      )
                    }
                  >
                    Open in JS
                  </button>
                )}
                {activeIssue.findingId != null && (
                  <button type="button" className="btn small" onClick={() => app.setTab("findings")}>
                    Open in Findings
                  </button>
                )}
              </div>
            </div>

            {issueTab === "advisory" ? (
              <div className="st-advisory">
                <div className="st-advisory-head">
                  <BurpIssueIcon severity={activeIssue.severity} confidence={activeIssue.confidence} />
                  <h4 className="st-advisory-title">{activeIssue.title}</h4>
                  <span className="st-issue-src">{activeIssue.sourceLabel}</span>
                </div>
                <dl className="facts st-advisory-meta">
                  <dt>Severity</dt>
                  <dd className={`st-sev-text sev-${activeIssue.severity}`}>{activeIssue.severity}</dd>
                  <dt>Confidence</dt>
                  <dd>{activeIssue.confidence}</dd>
                  <dt>URL</dt>
                  <dd className="mono">{activeIssue.url}</dd>
                  {activeIssue.param && (
                    <>
                      <dt>Parameter</dt>
                      <dd className="mono">{activeIssue.param}</dd>
                    </>
                  )}
                  {activeIssue.cwe != null && (
                    <>
                      <dt>CWE</dt>
                      <dd>CWE-{activeIssue.cwe}</dd>
                    </>
                  )}
                </dl>
                <div className="st-advisory-section">
                  <h5>Issue detail</h5>
                  <p className="st-advisory-text">{activeIssue.summary}</p>
                  {activeIssue.detail && <pre className="st-advisory-pre">{activeIssue.detail}</pre>}
                </div>
                {activeIssue.evidence && (
                  <div className="st-advisory-section">
                    <h5>Evidence</h5>
                    <pre className="st-advisory-pre">{activeIssue.evidence}</pre>
                  </div>
                )}
                {activeIssue.remediation && (
                  <div className="st-advisory-section">
                    <h5>Remediation</h5>
                    <p className="st-advisory-text">{activeIssue.remediation}</p>
                  </div>
                )}
              </div>
            ) : issueTab === "request" ? (
              <HttpView
                title="Request"
                value={issueEntry ? bodyText(issueEntry.request) : ""}
                binary={isBinary(issueEntry?.request)}
                target={activeIssue ? originOf(activeIssue.url) : undefined}
                placeholder={activeIssueHistoryId == null ? "No recorded HTTP request attached to this issue." : "Loading request…"}
                onSendToDecoder={app.sendToDecoder}
                onSendToComparer={app.sendToComparer}
                onToast={app.toast}
              />
            ) : (
              <HttpView
                title="Response"
                isResponse
                value={issueEntry ? rawResponse(issueEntry) : ""}
                binary={isBinary(issueEntry?.response?.body)}
                placeholder={activeIssueHistoryId == null ? "No recorded HTTP response attached to this issue." : "Loading response…"}
                onSendToDecoder={app.sendToDecoder}
                onSendToComparer={app.sendToComparer}
                onToast={app.toast}
              />
            )}
          </>
        ) : (
          <div className="blank">Select an issue to inspect its advisory, request, and response.</div>
        )}
      </div>
    </Split>
  );

  const issuesPane = (
    <div className="col fill st-pane st-issues-pane">
      <div className="st-pane-head">
        <span className="st-pane-title">Issues{node ? ` (${issues.length})` : ""}</span>
        <span className="muted small">
          {issuesLoading ? "Loading…" : `${issues.length} issue${issues.length === 1 ? "" : "s"}`}
        </span>
      </div>
      {issuesBody}
    </div>
  );

  const rightWorkspace = node ? (
    prefs.viewMode === "contents" ? (
      <div className="col fill st-pane">
        {contentsHead}
        {prefs.singleTab === "issues" ? issuesBody : contentsBody}
      </div>
    ) : (
      <Split id="sitemap-contents-issues" dir="row" initial={0.55}>
        <div className="col fill st-pane">
          {contentsHead}
          {contentsBody}
        </div>
        {issuesPane}
      </Split>
    )
  ) : (
    <div className="col fill st-pane">
      {contentsHead}
      <div className="blank">Select a host or path to see its requests and issues.</div>
    </div>
  );

  const treePane = (
    <div className="col fill st-tree-pane">
      <div className="tree st-tree-list" role="tree" aria-label="Site map folder tree">
        {tree.length === 0 ? (
          <div className="empty">No traffic yet. Crawl a target from Scans, or browse through the proxy.</div>
        ) : visibleTree.length === 0 ? (
          <div className="empty">
            <span>No hosts or paths match the current tree options.</span>
            {prefs.onlyIssueNodes && (
              <button
                type="button"
                className="btn small"
                onClick={() => updatePrefs({ onlyIssueNodes: false })}
              >
                Show all nodes
              </button>
            )}
          </div>
        ) : (
          visibleTree.map((n) => renderNode(n, 0))
        )}
      </div>
    </div>
  );

  const activeMapFilterCount = countActiveSiteMapFilters(siteMapFilter);
  const filterSummaryText = useMemo(() => summarizeSiteMapFilter(siteMapFilter), [siteMapFilter]);

  return (
    <div className="col fill">
      {headerSlot &&
        createPortal(
          <>
            <button
              type="button"
              className={`proxy-collapse-btn${filtersExpanded ? " open" : ""}${activeMapFilterCount > 0 ? " has-active" : ""}`}
              onClick={onToggleFilters}
              aria-expanded={filtersExpanded}
              title={filtersExpanded ? "Collapse Site map filter bar" : "Expand Site map filter bar"}
            >
              <span className="proxy-collapse-arrow" aria-hidden="true">▸</span>
              {activeMapFilterCount > 0 && (
                <span className="proxy-filter-badge" title={`${activeMapFilterCount} active filter${activeMapFilterCount === 1 ? "" : "s"}`}>
                  {activeMapFilterCount}
                </span>
              )}
            </button>
            {!filtersExpanded && activeMapFilterCount > 0 && (
              <button
                type="button"
                className="proxy-inline-reset"
                onClick={() => persistSiteMapFilter(DEFAULT_SITEMAP_FILTER)}
                title="Reset Site map filter to defaults"
              >
                Reset
              </button>
            )}
            <ScopeQuickToggle
              active={siteMapFilter.mode === "settings" && siteMapFilter.settings.onlyInScope}
              onToggle={() =>
                persistSiteMapFilter({
                  ...siteMapFilter,
                  mode: "settings",
                  settings: {
                    ...siteMapFilter.settings,
                    onlyInScope: !(siteMapFilter.mode === "settings" && siteMapFilter.settings.onlyInScope),
                  },
                })
              }
            />
          </>,
          headerSlot,
        )}

      {filtersExpanded && (
        <div
          className="smf-summary-bar"
          role="button"
          tabIndex={0}
          onClick={() => setFilterModalOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setFilterModalOpen(true);
            }
          }}
          title="Click to open the full Site map filter (Settings mode & Script mode)"
        >
          <span className="smf-summary-icon" aria-hidden="true">
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 3h12l-4.5 5.2v4.3l-3 1.5V8.2L2 3z" />
            </svg>
          </span>
          <span className="smf-summary-label">Site map filter:</span>
          <span className="smf-summary-text ellipsis">{filterSummaryText}</span>
          {siteMapFilter.mode === "script" && <span className="smf-mode-pill">Script</span>}
          {filterEval.error && <span className="smf-err-pill" title={filterEval.error}>Error</span>}
          <span className="smf-summary-meta muted small">
            {filterEval.matched.length.toLocaleString()} / {filterEval.total.toLocaleString()} items · {tree.length} host{tree.length === 1 ? "" : "s"}
          </span>
          <button
            type="button"
            className="btn small"
            onClick={(e) => {
              e.stopPropagation();
              setFilterModalOpen(true);
            }}
          >
            Edit filter…
          </button>
          {activeMapFilterCount > 0 && (
            <button
              type="button"
              className="btn small"
              onClick={(e) => {
                e.stopPropagation();
                persistSiteMapFilter(DEFAULT_SITEMAP_FILTER);
              }}
            >
              Reset
            </button>
          )}
        </div>
      )}

      <SiteMapFilterModal
        open={filterModalOpen}
        filter={siteMapFilter}
        savedScripts={savedScripts}
        previewStats={previewStats}
        onDraftChange={setModalDraftFilter}
        onApply={(next, closeAfter) => {
          persistSiteMapFilter(next);
          if (closeAfter) setFilterModalOpen(false);
        }}
        onSaveScript={handleSaveFilterScript}
        onDeleteScript={handleDeleteFilterScript}
        onClose={() => setFilterModalOpen(false)}
      />

      {importing ? (
        <div className="st-import">
          <ApiWizard
            key={importing.key}
            mode="import"
            initialSource={importing.source}
            initialGraphql={importing.graphql}
            onStarted={(id) => {
              setImportJob(id);
              setImporting(null);
            }}
            onStarting={setImportStarting}
            onDismiss={() => setImporting(null)}
          />
        </div>
      ) : importJob != null && jobShown ? (
        <div className="st-import">
          <ImportProgress jobId={importJob} job={job} onClose={() => setImportJob(null)} onHide={() => setJobShown(false)} />
        </div>
      ) : prefs.treeCollapsed ? (
        rightWorkspace
      ) : (
        <Split id="sitemap" dir="row" initial={0.26}>
          {treePane}
          {rightWorkspace}
        </Split>
      )}

      {hlDialog && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Highlight endpoint"
          onMouseDown={() => setHlDialog(null)}
        >
          <div className="modal-box st-hl-modal" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <span>Highlight Endpoint #{hlDialog.row.id}</span>
              <button type="button" className="icon-btn tiny" onClick={() => setHlDialog(null)} aria-label="Close">
                ×
              </button>
            </div>
            <div className="modal-body">
              <div className="muted small mono ellipsis" style={{ marginBottom: 10 }}>
                {hlDialog.row.method} {pathOf(hlDialog.row.url)}
              </div>
              <label className="label">Highlight color</label>
              <div className="st-hl-swatches">
                {ORGANISER_COLORS.filter((c) => c.id !== "none").map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`st-hl-swatch-btn${hlDialog.color === c.id ? " on" : ""}`}
                    onClick={() => setHlDialog({ ...hlDialog, color: c.id as TrafficHighlightColor })}
                    title={c.label}
                  >
                    <span className="st-hl-swatch-dot" style={{ background: c.hex }} />
                    <span>{c.label}</span>
                  </button>
                ))}
              </div>
              <label className="label" htmlFor="st-hl-title-input" style={{ marginTop: 12 }}>
                Custom title (optional)
              </label>
              <input
                id="st-hl-title-input"
                className="input"
                autoFocus
                maxLength={MAX_HIGHLIGHT_TITLE}
                placeholder={`Leave blank to display "${hlDialog.color}"`}
                value={hlDialog.title}
                onChange={(e) => setHlDialog({ ...hlDialog, title: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    void applyHighlight(hlDialog.row, hlDialog.color, hlDialog.title);
                    setHlDialog(null);
                  }
                  if (e.key === "Escape") setHlDialog(null);
                }}
              />
            </div>
            <div className="modal-foot">
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  void applyHighlight(hlDialog.row, "none", "");
                  setHlDialog(null);
                }}
              >
                Clear highlight
              </button>
              <div style={{ flex: 1 }} />
              <button type="button" className="btn small" onClick={() => setHlDialog(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn primary small"
                onClick={() => {
                  void applyHighlight(hlDialog.row, hlDialog.color, hlDialog.title);
                  setHlDialog(null);
                }}
              >
                Save Highlight
              </button>
            </div>
          </div>
        </div>
      )}

      <Menu menu={menu} close={close} />
    </div>
  );
}

// ---------------- Scope ----------------

interface Engagement {
  engagement: { name?: string | null; include: string[]; exclude: string[] } | null;
  system: { include: string[]; exclude: string[] } | null;
  system_file: string | null;
  enforced: boolean;
  rule: string;
}

interface ProxyScope extends TargetScopeData {
  /** The latest changes to the scope and the pass-through list, newest first. */
  recording_changes?: RecordingChange[];
  narrowed_by_agent?: RecordingChange[];
  routing_changed_by_agent?: RecordingChange[];
}

interface CheckResult {
  engagement: { port: number; allowed: boolean; reason?: string; addresses?: string[] }[] | string;
  proxy: boolean | string;
  localReason?: string;
}

/** Fired after `engagement start` so the header chips reload. */
export const ENGAGEMENT_CHANGED = "engagement-changed";

const lines = (s: string) => s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);

interface RuleModalState {
  list: "include" | "exclude";
  index: number | null; // null = adding new
  rule: ScopeRule;
  prefixUrl: string;
}

function Scope({ active }: { active: boolean }) {
  const app = useApp();
  const [eng, refreshEng] = usePoll<Engagement>(() => run(["engagement", "show"]), 10000, active);
  const [scope, setScope] = useState<ProxyScope | null>(null);
  const [includeRules, setIncludeRules] = useState<ScopeRule[]>([]);
  const [excludeRules, setExcludeRules] = useState<ScopeRule[]>([]);
  const [advanced, setAdvanced] = useState<boolean>(true);
  const [recordOutOfScope, setRecordOutOfScope] = useState<boolean>(false);
  const [selInc, setSelInc] = useState<number | null>(null);
  const [selExc, setSelExc] = useState<number | null>(null);
  const [ruleModal, setRuleModal] = useState<RuleModalState | null>(null);
  const [pasteModal, setPasteModal] = useState<{ list: "include" | "exclude"; value: string } | null>(null);
  const [form, setForm] = useState({ name: "", targets: "", exclude: "", sure: false });
  const [host, setHost] = useState("");
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [saving, setSaving] = useState(false);

  const hydrateScope = useCallback((raw: ProxyScope) => {
    const norm = normalizeTargetScope(raw);
    const eff = effectiveRules(norm);
    setScope({ ...raw, ...norm });
    setIncludeRules(eff.includeRules);
    setExcludeRules(eff.excludeRules);
    setAdvanced(norm.advanced);
    setRecordOutOfScope(norm.record_out_of_scope);
  }, []);

  const loadScope = useCallback(
    () =>
      run<ProxyScope>(["scope", "show"])
        .then((s) => hydrateScope(s))
        .catch((e) => app.toast(e.message, "error")),
    [hydrateScope, app.toast],
  );

  useEffect(() => {
    if (active) void loadScope();
  }, [active, loadScope]);

  useEffect(() => {
    const onShow = () => void loadScope();
    window.addEventListener(SHOW_SCOPE, onShow);
    return () => window.removeEventListener(SHOW_SCOPE, onShow);
  }, [loadScope]);

  const persistScope = useCallback(
    async (
      nextInc: ScopeRule[],
      nextExc: ScopeRule[],
      nextAdv: boolean,
      nextRecord: boolean,
      toastMsg?: string,
    ) => {
      setIncludeRules(nextInc);
      setExcludeRules(nextExc);
      setAdvanced(nextAdv);
      setRecordOutOfScope(nextRecord);
      setSaving(true);
      const payload = {
        include: [] as string[],
        exclude: [] as string[],
        record_out_of_scope: nextRecord,
        advanced: nextAdv,
        include_rules: nextInc,
        exclude_rules: nextExc,
      };
      try {
        await run(["scope", "set", "--rules-json", "-"], { stdin: JSON.stringify(payload) });
        await loadScope();
        dispatchScopeChanged();
        if (toastMsg) app.toast(toastMsg);
      } catch (e: any) {
        app.toast(e?.message ?? "Failed to save scope", "error");
      } finally {
        setSaving(false);
      }
    },
    [loadScope, app.toast],
  );

  const markReviewed = async () => {
    try {
      const fresh = await run<ProxyScope>(["scope", "show"]);
      if (!sameFlagged(scope?.narrowed_by_agent, fresh.narrowed_by_agent)) {
        hydrateScope(fresh);
        app.toast("What the agent changed has changed since this was shown. Nothing was kept: check the notice again.", "error");
        return;
      }
      const { passthrough } = await run<{ passthrough: string[] }>(["connection", "show"]);
      for (const args of reviewCommands(fresh.narrowed_by_agent, passthrough ?? [])) await run(args);
      await loadScope();
    } catch (e: any) {
      app.toast(e.message, "error");
    }
  };

  const markRoutingReviewed = async () => {
    try {
      const fresh = await run<ProxyScope>(["scope", "show"]);
      if (!sameFlagged(scope?.routing_changed_by_agent, fresh.routing_changed_by_agent)) {
        hydrateScope(fresh);
        app.toast("What the agent changed has changed since this was shown. Nothing was kept: check the notice again.", "error");
        return;
      }
      await run(["connection", "review", ...(fresh.routing_changed_by_agent ?? []).map((c) => `--seen=${c.time}`)]);
      await loadScope();
    } catch (e: any) {
      app.toast(e.message, "error");
    }
  };

  const openAddModal = (list: "include" | "exclude") => {
    setRuleModal({
      list,
      index: null,
      rule: { enabled: true, protocol: "any", host: "", port: "", file: "" },
      prefixUrl: "",
    });
  };

  const openEditModal = (list: "include" | "exclude", idx: number) => {
    const arr = list === "include" ? includeRules : excludeRules;
    const target = arr[idx];
    if (!target) return;
    setRuleModal({
      list,
      index: idx,
      rule: { ...target },
      prefixUrl: "",
    });
  };

  const commitRuleModal = () => {
    if (!ruleModal) return;
    let rule = ruleModal.rule;
    if (!advanced && ruleModal.prefixUrl.trim()) {
      const parsed = parseUrlToScopeRule(ruleModal.prefixUrl, true);
      if (!parsed) {
        app.toast("Enter a valid URL or hostname", "error");
        return;
      }
      rule = { ...parsed, enabled: rule.enabled };
    } else if (!rule.host.trim() && !rule.file.trim() && !rule.port.trim()) {
      app.toast("Enter at least a Host / IP range, Port, or File pattern", "error");
      return;
    }
    const isInc = ruleModal.list === "include";
    const cur = isInc ? includeRules : excludeRules;
    const next =
      ruleModal.index == null
        ? [...cur, rule]
        : cur.map((r, i) => (i === ruleModal.index ? rule : r));
    setRuleModal(null);
    void persistScope(
      isInc ? next : includeRules,
      isInc ? excludeRules : next,
      advanced,
      recordOutOfScope,
    );
  };

  const toggleRuleEnabled = (list: "include" | "exclude", idx: number) => {
    const isInc = list === "include";
    const cur = isInc ? includeRules : excludeRules;
    const next = cur.map((r, i) => (i === idx ? { ...r, enabled: !r.enabled } : r));
    void persistScope(
      isInc ? next : includeRules,
      isInc ? excludeRules : next,
      advanced,
      recordOutOfScope,
    );
  };

  const removeRule = (list: "include" | "exclude", idx: number | null) => {
    if (idx == null) return;
    const isInc = list === "include";
    const cur = isInc ? includeRules : excludeRules;
    const next = cur.filter((_, i) => i !== idx);
    if (isInc) setSelInc(next.length ? Math.min(idx, next.length - 1) : null);
    else setSelExc(next.length ? Math.min(idx, next.length - 1) : null);
    void persistScope(
      isInc ? next : includeRules,
      isInc ? excludeRules : next,
      advanced,
      recordOutOfScope,
    );
  };

  const pasteUrlTo = async (list: "include" | "exclude") => {
    try {
      const clip = (await navigator.clipboard.readText()).trim();
      if (clip && (clip.includes("://") || /^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?(\/|$)/i.test(clip))) {
        const parsed = parseUrlToScopeRule(clip, true);
        if (parsed) {
          const isInc = list === "include";
          void persistScope(
            isInc ? [...includeRules, parsed] : includeRules,
            isInc ? excludeRules : [...excludeRules, parsed],
            advanced,
            recordOutOfScope,
            `Added ${clip} to ${list} scope`,
          );
          return;
        }
      }
    } catch {
      // Clipboard read blocked — fall back to clean modal input
    }
    setPasteModal({ list, value: "" });
  };

  const commitPasteModal = () => {
    if (!pasteModal) return;
    const rawLines = pasteModal.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const parsedRules = rawLines
      .map((l) => parseUrlToScopeRule(l, true))
      .filter((r): r is ScopeRule => r !== null);
    if (parsedRules.length === 0) {
      app.toast("Enter a valid URL or host (e.g. https://app.example.com/api)", "error");
      return;
    }
    const isInc = pasteModal.list === "include";
    setPasteModal(null);
    void persistScope(
      isInc ? [...includeRules, ...parsedRules] : includeRules,
      isInc ? excludeRules : [...excludeRules, ...parsedRules],
      advanced,
      recordOutOfScope,
      `Added ${parsedRules.length} rule${parsedRules.length === 1 ? "" : "s"} to ${pasteModal.list} scope`,
    );
  };

  const loadRulesFromFile = async (list: "include" | "exclude") => {
    const content = await pickTextFile();
    if (!content) return;
    const parsed = parseImportedScopeFile(content, list, true);
    const total = parsed.include.length + parsed.exclude.length;
    if (total === 0) {
      app.toast("No valid Burp scope rules or URLs found in file", "error");
      return;
    }
    const nextInc = [...includeRules, ...parsed.include];
    const nextExc = [...excludeRules, ...parsed.exclude];
    const nextAdv = parsed.advanced ?? advanced;
    void persistScope(
      nextInc,
      nextExc,
      nextAdv,
      recordOutOfScope,
      `Loaded ${total} scope rule${total === 1 ? "" : "s"}`,
    );
  };

  const exportScopeJson = () => {
    const json = exportBurpScopeJson({
      include: [],
      exclude: [],
      record_out_of_scope: recordOutOfScope,
      advanced,
      include_rules: includeRules,
      exclude_rules: excludeRules,
    });
    downloadTextFile("brainproxy-scope.json", json);
    app.toast("Exported Burp-compatible scope JSON");
  };

  const clearAllRules = async () => {
    if (
      !(await confirm(
        "Clear all target scope rules?",
        "This removes every Include and Exclude rule so all hosts are treated as in-scope.",
        "Clear all",
        "Cancel",
      ))
    ) {
      return;
    }
    try {
      await run(["scope", "clear"]);
      setSelInc(null);
      setSelExc(null);
      await loadScope();
      dispatchScopeChanged();
      app.toast("Cleared target scope rules");
    } catch (e: any) {
      app.toast(e.message, "error");
    }
  };

  const start = async () => {
    const rawTargets = lines(form.targets);
    const targets = rawTargets.map((t) => (t === "*" ? "0.0.0.0/0" : t));
    if (!targets.length || !form.sure) return;
    try {
      await run([
        "engagement",
        "start",
        ...targets.map((t) => `--target=${t}`),
        ...lines(form.exclude).map((t) => `--exclude=${t}`),
        ...(form.name.trim() ? [`--name=${form.name.trim()}`] : []),
      ]);
      app.toast("Engagement started");
      refreshEng();
      window.dispatchEvent(new Event(ENGAGEMENT_CHANGED));
    } catch (e: any) {
      app.toast(e.message, "error");
    }
  };

  const runCheck = async () => {
    const h = host.trim();
    if (!h) return;
    const local = explainUrlScope(h, {
      include: [],
      exclude: [],
      record_out_of_scope: recordOutOfScope,
      advanced,
      include_rules: includeRules,
      exclude_rules: excludeRules,
    });
    const hostForEng = h.includes("://") ? hostFromUrl(h) ?? h : h;
    const [e, p] = await Promise.all([
      run<{ results?: { port: number; allowed: boolean; reason?: string }[] }>(["engagement", "check", "--", hostForEng]).then(
        (d) => d.results ?? [],
        (x) => String(x.message),
      ),
      run<{ in_scope: boolean }>(["scope", "check", "--", h]).then(
        (d) => d.in_scope,
        (x) => String(x.message),
      ),
    ]);
    setCheck({ engagement: e, proxy: p, localReason: local.reason });
  };

  const renderRuleTable = (
    list: "include" | "exclude",
    title: string,
    rules: ScopeRule[],
    selectedIdx: number | null,
    onSelect: (idx: number | null) => void,
  ) => (
    <section className="burp-scope-section">
      <div className="burp-scope-sec-head">
        <h4>{title}</h4>
        <span className="muted small tabular">
          {rules.filter((r) => r.enabled).length} / {rules.length} active
        </span>
      </div>
      <div className="burp-scope-grid">
        <div className="burp-scope-actions">
          <button type="button" className="btn small" onClick={() => openAddModal(list)}>
            Add
          </button>
          <button
            type="button"
            className="btn small"
            disabled={selectedIdx == null || !rules[selectedIdx]}
            onClick={() => selectedIdx != null && openEditModal(list, selectedIdx)}
          >
            Edit
          </button>
          <button
            type="button"
            className="btn small"
            disabled={selectedIdx == null || !rules[selectedIdx]}
            onClick={() => removeRule(list, selectedIdx)}
          >
            Remove
          </button>
          <button type="button" className="btn small" onClick={() => void pasteUrlTo(list)}>
            Paste URL
          </button>
          <button type="button" className="btn small" onClick={() => void loadRulesFromFile(list)}>
            Load …
          </button>
        </div>
        <div
          className="burp-scope-table-wrap"
          tabIndex={0}
          onKeyDown={(ev) => {
            if ((ev.key === "Delete" || ev.key === "Backspace") && selectedIdx != null) {
              ev.preventDefault();
              removeRule(list, selectedIdx);
            } else if (ev.key === "Enter" && selectedIdx != null) {
              ev.preventDefault();
              openEditModal(list, selectedIdx);
            }
          }}
        >
          <table className="burp-scope-table">
            <thead>
              <tr>
                <th style={{ width: 66 }}>Enabled</th>
                <th style={{ width: 82 }}>Protocol</th>
                <th>Host / IP range</th>
                <th style={{ width: 86 }}>Port</th>
                <th>File</th>
              </tr>
            </thead>
            <tbody>
              {rules.length === 0 ? (
                <tr>
                  <td colSpan={5} className="burp-scope-empty">
                    {list === "include"
                      ? "No include rules — all traffic is currently treated as in-scope. Click Add or Paste URL to scope your target."
                      : "No exclude rules."}
                  </td>
                </tr>
              ) : (
                rules.map((r, idx) => (
                  <tr
                    key={`${list}-${idx}`}
                    className={`${selectedIdx === idx ? "selected" : ""}${!r.enabled ? " disabled-row" : ""}`}
                    onClick={() => onSelect(idx)}
                    onDoubleClick={() => openEditModal(list, idx)}
                  >
                    <td className="center" onClick={(ev) => ev.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        aria-label={`Enable ${list} rule ${idx + 1}`}
                        onChange={() => toggleRuleEnabled(list, idx)}
                      />
                    </td>
                    <td>{r.protocol === "any" ? "Any" : r.protocol.toUpperCase()}</td>
                    <td className="mono ellipsis">{r.host || <span className="muted">Any</span>}</td>
                    <td className="mono">{r.port || ""}</td>
                    <td className="mono ellipsis">{r.file || ""}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );

  const e = eng?.engagement;
  return (
    <div className="detail tg-scope burp-scope-page">
      {eng != null && !e && (
        <div className="burp-scope-banner">
          <div className="tg-form">
            <p className="error">No engagement yet: nothing can be sent until initial targets are enabled.</p>
            <label className="label">Name (optional)</label>
            <input className="input" value={form.name} onChange={(ev) => setForm({ ...form, name: ev.target.value })} placeholder="ACME external test" />
            <div className="row spread" style={{ alignItems: "center", marginBottom: 6 }}>
              <label className="label" style={{ margin: 0 }}>Targets, one per line</label>
              <div className="row gap">
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setForm((f) => ({ ...f, targets: "0.0.0.0/0\nlocalhost" }))}
                  title="Allow all Internet and local web traffic (Burp Suite mode)"
                >
                  Allow all (0.0.0.0/0)
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setForm((f) => ({ ...f, targets: "" }))}
                >
                  Clear
                </button>
              </div>
            </div>
            <textarea className="input code tg-area" value={form.targets} onChange={(ev) => setForm({ ...form, targets: ev.target.value })} placeholder={"0.0.0.0/0 (allows all traffic, like Burp Suite)\nlocalhost\napp.example.com\n*.example.com"} />
            <label className="label">Never contact (optional)</label>
            <textarea className="input code tg-area" value={form.exclude} onChange={(ev) => setForm({ ...form, exclude: ev.target.value })} placeholder="admin.example.com" />
            <label className="check">
              <input type="checkbox" checked={form.sure} onChange={(ev) => setForm({ ...form, sure: ev.target.checked })} /> I understand the engagement can never be changed or removed afterwards
            </label>
            <div>
              <button className="btn primary" disabled={!form.sure || !lines(form.targets).length} onClick={start}>
                Start engagement
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="burp-scope-header">
        <div>
          <h3>Target scope</h3>
          <p className="muted small">
            Define which hosts, ports, protocols, and URL paths are in scope for this project. Every In-Scope filter across Traffic, Site map, Organiser, Auth Analyzer, JS Recon, and Feed evaluates these rules live.
          </p>
        </div>
        <div className="row gap">
          <button type="button" className="btn small" onClick={exportScopeJson} disabled={saving}>
            Export JSON…
          </button>
          {(includeRules.length > 0 || excludeRules.length > 0) && (
            <button type="button" className="btn small" onClick={() => void clearAllRules()} disabled={saving}>
              Clear all
            </button>
          )}
        </div>
      </div>

      {narrowedNotice(scope?.narrowed_by_agent) && (
        <p className="error">
          {narrowedNotice(scope?.narrowed_by_agent)}
          {"\n"}Saving the scope yourself clears the scope's flag; changing the pass-through list in Settings › Connections
          clears the pass-through list's.{" "}
          <button className="btn small" onClick={markReviewed}>
            Keep as it is
          </button>
        </p>
      )}
      {reroutedNotice(scope?.routing_changed_by_agent) && (
        <p className="error">
          {reroutedNotice(scope?.routing_changed_by_agent)}
          {"\n"}Traffic to these hosts goes through the proxy, address or certificate the agent set (Settings › Connections).{" "}
          <button className="btn small" onClick={markRoutingReviewed}>
            Keep as it is
          </button>
        </p>
      )}

      <div className="burp-scope-controls-row">
        <label className="check">
          <input
            type="checkbox"
            checked={advanced}
            onChange={(ev) => void persistScope(includeRules, excludeRules, ev.target.checked, recordOutOfScope)}
          />
          Use advanced scope control
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={recordOutOfScope}
            onChange={(ev) => void persistScope(includeRules, excludeRules, advanced, ev.target.checked)}
          />
          Also record out-of-scope traffic (never intercepted or modified)
        </label>
      </div>

      {renderRuleTable("include", "Include in scope", includeRules, selInc, setSelInc)}
      {renderRuleTable("exclude", "Exclude from scope", excludeRules, selExc, setSelExc)}

      <section className="burp-scope-section burp-scope-tester">
        <h4>Test a URL or host</h4>
        <form
          className="row gap"
          onSubmit={(ev) => {
            ev.preventDefault();
            void runCheck();
          }}
        >
          <input
            className="input"
            style={{ width: 380, maxWidth: "100%" }}
            placeholder="https://api.example.com:443/v1/users or host[:port]"
            value={host}
            onChange={(ev) => setHost(ev.target.value)}
          />
          <button type="submit" className="btn small">
            Check scope
          </button>
        </form>
        {check && (
          <dl className="facts tg-check">
            <dt>Target scope</dt>
            <dd>
              {typeof check.proxy === "string" ? (
                <span className="s5">{check.proxy}</span>
              ) : check.proxy ? (
                <span className="s2">In scope</span>
              ) : (
                <span className="s4">Out of scope</span>
              )}
              {check.localReason && <span className="muted"> · {check.localReason}</span>}
            </dd>
            <dt>Network boundary</dt>
            <dd>
              {typeof check.engagement === "string" ? (
                <span className="s5">{check.engagement}</span>
              ) : (
                (Array.isArray(check.engagement) ? check.engagement : []).map((r) => (
                  <span key={r.port} style={{ marginRight: 10 }}>
                    <span className={r.allowed ? "s2" : "s5"}>{r.allowed ? "allowed" : "blocked"}</span> :{r.port}
                    {r.reason && <span className="muted"> ({r.reason})</span>}
                  </span>
                ))
              )}
            </dd>
          </dl>
        )}
      </section>

      {!!scope?.recording_changes?.length && (
        <details className="burp-scope-disclosure">
          <summary>Scope &amp; recording audit log ({scope.recording_changes.length})</summary>
          <div className="burp-scope-disclosure-body">
            <table className="set-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>By</th>
                  <th>Change</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(scope.recording_changes ?? []).map((c, i) => (
                  <tr key={i}>
                    <td>{new Date(c.time).toLocaleString()}</td>
                    <td>{byText(c.by)}</td>
                    <td className="mono">{changeText(c)}</td>
                    <td>{c.narrowed && <span className={c.by === "mcp" ? "s5" : "muted"}>narrowed recording</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {e && (
        <details className="burp-scope-disclosure">
          <summary>Advanced: Engagement network boundary</summary>
          <div className="burp-scope-disclosure-body">
            <p className="muted small">
              Safety boundary configured when this project was created. Proxy traffic is filtered by Target scope rules above; this boundary only restricts raw outbound sockets.
            </p>
            <dl className="facts">
              {e.name && (
                <>
                  <dt>Name</dt>
                  <dd>{e.name}</dd>
                </>
              )}
              <dt>Allowed networks</dt>
              <dd className="mono">{(e.include ?? []).join(", ")}</dd>
              {(e.exclude ?? []).length > 0 && (
                <>
                  <dt>Never contact</dt>
                  <dd className="mono">{(e.exclude ?? []).join(", ")}</dd>
                </>
              )}
              {eng?.system_file && (
                <>
                  <dt>System policy</dt>
                  <dd className="mono">{eng.system_file}</dd>
                </>
              )}
            </dl>
          </div>
        </details>
      )}

      {ruleModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={ruleModal.index == null ? "Add scope rule" : "Edit scope rule"}
          onMouseDown={() => setRuleModal(null)}
        >
          <div className="modal-box" onMouseDown={(ev) => ev.stopPropagation()}>
            <div className="modal-head">
              <span>
                {ruleModal.index == null ? "Add" : "Edit"} {ruleModal.list === "include" ? "Include" : "Exclude"} Scope Rule
              </span>
              <button type="button" className="icon-btn tiny" onClick={() => setRuleModal(null)} aria-label="Close">
                ×
              </button>
            </div>
            <div className="modal-body">
              {!advanced && ruleModal.index == null && (
                <div className="modal-field">
                  <label className="label">URL prefix (simple mode)</label>
                  <input
                    className="input mono"
                    autoFocus
                    placeholder="https://app.example.com/api/"
                    value={ruleModal.prefixUrl}
                    onChange={(ev) => setRuleModal({ ...ruleModal, prefixUrl: ev.target.value })}
                    onKeyDown={(ev) => ev.key === "Enter" && commitRuleModal()}
                  />
                  <span className="muted small">Converts automatically into Protocol, Host, Port, and File regexes.</span>
                </div>
              )}
              {(advanced || ruleModal.index != null) && (
                <>
                  <div className="modal-field">
                    <label className="label">Protocol</label>
                    <select
                      className="input"
                      value={ruleModal.rule.protocol}
                      onChange={(ev) =>
                        setRuleModal({
                          ...ruleModal,
                          rule: { ...ruleModal.rule, protocol: ev.target.value as ScopeProtocol },
                        })
                      }
                    >
                      <option value="any">Any</option>
                      <option value="http">HTTP</option>
                      <option value="https">HTTPS</option>
                    </select>
                  </div>
                  <div className="modal-field">
                    <label className="label">Host or IP range (regex)</label>
                    <input
                      className="input mono"
                      autoFocus
                      placeholder="^api\.example\.com$ or example\.com"
                      value={ruleModal.rule.host}
                      onChange={(ev) =>
                        setRuleModal({ ...ruleModal, rule: { ...ruleModal.rule, host: ev.target.value } })
                      }
                      onKeyDown={(ev) => ev.key === "Enter" && commitRuleModal()}
                    />
                  </div>
                  <div className="modal-field">
                    <label className="label">Port (regex, optional)</label>
                    <input
                      className="input mono"
                      placeholder="^443$ or ^(80|443)$"
                      value={ruleModal.rule.port}
                      onChange={(ev) =>
                        setRuleModal({ ...ruleModal, rule: { ...ruleModal.rule, port: ev.target.value } })
                      }
                      onKeyDown={(ev) => ev.key === "Enter" && commitRuleModal()}
                    />
                  </div>
                  <div className="modal-field">
                    <label className="label">File / Path (regex, optional)</label>
                    <input
                      className="input mono"
                      placeholder="^/api/v1/.*"
                      value={ruleModal.rule.file}
                      onChange={(ev) =>
                        setRuleModal({ ...ruleModal, rule: { ...ruleModal.rule, file: ev.target.value } })
                      }
                      onKeyDown={(ev) => ev.key === "Enter" && commitRuleModal()}
                    />
                  </div>
                </>
              )}
              <label className="check">
                <input
                  type="checkbox"
                  checked={ruleModal.rule.enabled}
                  onChange={(ev) =>
                    setRuleModal({ ...ruleModal, rule: { ...ruleModal.rule, enabled: ev.target.checked } })
                  }
                />
                Enabled
              </label>
            </div>
            <div className="modal-foot">
              <button type="button" className="btn small" onClick={() => setRuleModal(null)}>
                Cancel
              </button>
              <button type="button" className="btn primary small" onClick={commitRuleModal}>
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {pasteModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Paste URLs into scope"
          onMouseDown={() => setPasteModal(null)}
        >
          <div className="modal-box" onMouseDown={(ev) => ev.stopPropagation()}>
            <div className="modal-head">
              <span>Paste URL(s) to {pasteModal.list === "include" ? "Include" : "Exclude"}</span>
              <button type="button" className="icon-btn tiny" onClick={() => setPasteModal(null)} aria-label="Close">
                ×
              </button>
            </div>
            <div className="modal-body">
              <label className="label">One URL or host per line</label>
              <textarea
                className="input code tg-area"
                autoFocus
                placeholder={"https://app.example.com/api\napi.example.com"}
                value={pasteModal.value}
                onChange={(ev) => setPasteModal({ ...pasteModal, value: ev.target.value })}
              />
            </div>
            <div className="modal-foot">
              <button type="button" className="btn small" onClick={() => setPasteModal(null)}>
                Cancel
              </button>
              <button type="button" className="btn primary small" onClick={commitPasteModal}>
                Add
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
