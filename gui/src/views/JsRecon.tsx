import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { historyRequest, pathOf, rawResponse, run } from "../api";
import { originOf, organiserMenuItems, useApp } from "../store";
import { DataTable, type Column } from "../ui/DataTable";
import { Menu, useMenu, type MenuItem } from "../ui/Menu";
import { ScopeQuickToggle } from "../ui/ScopeToggle";
import { Split } from "../ui/Split";
import { usePoll } from "../ui/usePoll";
import {
  buildEndpointReplayRequest,
  defaultJsConfig,
  formatBytes,
  suspectedTagLabel,
  type JsConfig,
  type JsContextSnippet,
  type JsDomainSummary,
  type JsEndpointItem,
  type JsFileRecord,
  type JsFindingItem,
  type JsParamItem,
  type JsScanAlert,
  type JsScanReport,
  type JsWordItem,
} from "./jsReconEngine.ts";
import {
  aggregateEndpoints,
  aggregateParams,
  categoryLabel,
  dispatchShowJsRecon,
  exportEndpointsText,
  exportParamsWordlist,
  exportWordsText,
  fileDisplayName,
  filterSecurityFindings,
  formatSourcesBadge,
  severityLabel,
  severityRank,
  SHOW_JS_RECON,
  sumDomainTotals,
  SUSPECTED_TAG_OPTIONS,
  triggerTextDownload,
  type AggregatedEndpoint,
  type AggregatedParam,
  type JsFocusTarget,
  type JsReconSubTab,
  type JsSecuritySubTab,
  type JsWorkspaceMode,
} from "./jsRecon.ts";

type JsViewMode = JsWorkspaceMode | "scripts";

interface ContextInspect {
  fileId: number;
  byteOffset: number;
  title: string;
  subtitle: string;
  rawValue: string;
  isSecret: boolean;
  severity?: string;
  detailNote?: string;
  endpointForReplay?: JsEndpointItem;
  historyId?: number;
  findingId?: number | null;
  sourcemapSources?: string[];
}

export function JsRecon({
  active,
  onUnreadChange,
  headerSlot,
}: {
  active: boolean;
  onUnreadChange?: (count: number) => void;
  filtersExpanded?: boolean;
  onToggleFilters?: () => void;
  headerSlot?: HTMLDivElement | null;
}) {
  const app = useApp();
  const [mode, setMode] = useState<JsViewMode>("recon");
  const [reconSub, setReconSub] = useState<JsReconSubTab>("endpoints");
  const [secSub, setSecSub] = useState<JsSecuritySubTab>("all");
  const [railTab, setRailTab] = useState<"domains" | "scripts">("domains");

  const [hideVendor, setHideVendor] = useState(true);
  const [includeInline, setIncludeInline] = useState(true);
  const [onlyInScope, setOnlyInScope] = useState<boolean>(() => {
    const saved = app.getViewPref<{ onlyInScope?: boolean }>("js-recon");
    return saved?.onlyInScope === true;
  });
  const [search, setSearch] = useState("");
  const [railSearch, setRailSearch] = useState("");
  const [specialOnly, setSpecialOnly] = useState(false);
  const [tagFilter, setTagFilter] = useState<string>("");

  const [selectedHost, setSelectedHost] = useState<string | null>(null);
  const [selectedFileId, setSelectedFileId] = useState<number | null>(null);

  const [scanning, setScanning] = useState(false);
  const [summary, setSummary] = useState<{ domains: JsDomainSummary[]; files: JsFileRecord[] }>({ domains: [], files: [] });
  const [endpoints, setEndpoints] = useState<JsEndpointItem[]>([]);
  const [params, setParams] = useState<JsParamItem[]>([]);
  const [words, setWords] = useState<JsWordItem[]>([]);
  const [findings, setFindings] = useState<JsFindingItem[]>([]);

  const [inspect, setInspect] = useState<ContextInspect | null>(null);
  const [contextData, setContextData] = useState<JsContextSnippet | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [revealSecret, setRevealSecret] = useState(false);

  const [optionsOpen, setOptionsOpen] = useState(false);
  const [config, setConfig] = useState<JsConfig>(() => defaultJsConfig());
  const [excludePatternsText, setExcludePatternsText] = useState("");
  const [excludeExtsText, setExcludeExtsText] = useState("");

  const [analyzeOpen, setAnalyzeOpen] = useState(false);
  const [pasteUrl, setPasteUrl] = useState("https://app.example.com/static/app.js");
  const [pasteReferer, setPasteReferer] = useState("https://app.example.com/");
  const [pasteBody, setPasteBody] = useState("");
  const [analyzingPaste, setAnalyzingPaste] = useState(false);

  const { menu, open, close } = useMenu();
  const seenAlertsRef = useRef<Set<string>>(new Set());
  const unreadRef = useRef(0);
  const activeRef = useRef(active);
  activeRef.current = active;

  const toggleOnlyInScope = () => {
    setOnlyInScope((prev) => {
      const next = !prev;
      app.setViewPref("js-recon", { onlyInScope: next });
      return next;
    });
  };

  useEffect(() => {
    if (active && unreadRef.current > 0) {
      unreadRef.current = 0;
      onUnreadChange?.(0);
    }
  }, [active, onUnreadChange]);

  const emitAlerts = useCallback(
    (alerts: readonly JsScanAlert[]) => {
      let newlyAdded = 0;
      for (const a of alerts) {
        const key = `${a.file_id}:${a.category}:${a.rule_name}:${a.byte_offset}`;
        if (seenAlertsRef.current.has(key)) continue;
        seenAlertsRef.current.add(key);
        newlyAdded += 1;
        const isSec = a.category !== "endpoint";
        app.recordFeedEvent({
          level: a.severity === "high" ? "warning" : "info",
          source: "Scanner",
          title: `JS: ${a.rule_name}`,
          detail: `${pathOf(a.url)} — ${a.match_preview}`,
        });
        if (newlyAdded <= 2) {
          app.toast(`JS: ${a.rule_name} in ${pathOf(a.url)}`, "info", () => {
            app.setTab("target");
            dispatchShowJsRecon({
              fileId: a.file_id,
              mode: isSec ? "security" : "recon",
              byteOffset: a.byte_offset,
            });
          });
        }
      }
      if (newlyAdded > 0 && !activeRef.current) {
        unreadRef.current += newlyAdded;
        onUnreadChange?.(unreadRef.current);
      }
    },
    [app, onUnreadChange],
  );

  const loadSummary = useCallback(async () => {
    try {
      const args = ["js", "summary", `--include-inline=${includeInline ? "true" : "false"}`];
      if (hideVendor) args.push("--hide-vendor");
      const d = await run<{ domains: JsDomainSummary[]; files: JsFileRecord[] }>(args);
      setSummary({ domains: d.domains ?? [], files: d.files ?? [] });
    } catch (e: any) {
      app.toast(e.message, "error");
    }
  }, [hideVendor, includeInline, app.toast]);

  const loadDetails = useCallback(async () => {
    const scopeArgs: string[] = [];
    if (selectedHost) scopeArgs.push(`--host=${selectedHost}`);
    if (selectedFileId != null) scopeArgs.push(`--file-id=${selectedFileId}`);
    if (hideVendor) scopeArgs.push("--hide-vendor");
    if (search.trim()) scopeArgs.push(`--search=${search.trim()}`);

    try {
      const [epRes, pRes, wRes, fRes] = await Promise.all([
        run<{ items: JsEndpointItem[] }>(["js", "endpoints", ...scopeArgs]),
        run<{ items: JsParamItem[] }>([
          "js",
          "params",
          ...scopeArgs,
          ...(specialOnly ? ["--special-only"] : []),
          ...(tagFilter ? [`--tag=${tagFilter}`] : []),
        ]),
        run<{ items: JsWordItem[] }>(["js", "words", ...scopeArgs]),
        run<{ items: JsFindingItem[] }>(["js", "findings", ...scopeArgs]),
      ]);
      setEndpoints(epRes.items ?? []);
      setParams(pRes.items ?? []);
      setWords(wRes.items ?? []);
      setFindings(fRes.items ?? []);
    } catch (e: any) {
      app.toast(e.message, "error");
    }
  }, [selectedHost, selectedFileId, hideVendor, search, specialOnly, tagFilter, app.toast]);

  const runScan = useCallback(
    async (rescan: boolean, historyId?: number) => {
      setScanning(true);
      try {
        const args = ["js", "scan"];
        if (rescan) args.push("--rescan");
        if (historyId != null) args.push(`--history-id=${historyId}`);
        const rep = await run<JsScanReport>(args);
        if (rep.alerts?.length) emitAlerts(rep.alerts);
        if (rescan) {
          app.toast(
            `JS scan complete: ${rep.files_analyzed} script${rep.files_analyzed === 1 ? "" : "s"}, ${rep.endpoints_found} endpoints, ${rep.params_found} params, ${rep.findings_found} security items`,
          );
        }
        await loadSummary();
        await loadDetails();
      } catch (e: any) {
        app.toast(e.message, "error");
      } finally {
        setScanning(false);
      }
    },
    [emitAlerts, loadSummary, loadDetails, app.toast],
  );

  // Incremental background catch-up when JS tab is active.
  usePoll(
    async () => {
      const rep = await run<JsScanReport>(["js", "scan"]);
      if (rep.alerts?.length) emitAlerts(rep.alerts);
      if (rep.files_analyzed > 0 || summary.files.length === 0) {
        await loadSummary();
        await loadDetails();
      }
      return rep;
    },
    5000,
    active,
  );

  useEffect(() => {
    if (!active) return;
    loadSummary();
  }, [active, loadSummary]);

  useEffect(() => {
    if (!active) return;
    loadDetails();
  }, [active, loadDetails]);

  useEffect(() => {
    const onFocus = (ev: Event) => {
      const d = (ev as CustomEvent<JsFocusTarget>).detail;
      if (!d) return;
      if (d.mode) setMode(d.mode);
      if (d.securitySub) setSecSub(d.securitySub);
      if (d.host) setSelectedHost(d.host);
      if (d.historyId != null) {
        runScan(false, d.historyId).then(() => {
          setSelectedFileId(null);
        });
      } else if (d.fileId != null) {
        setSelectedFileId(d.fileId);
        if (d.byteOffset != null) {
          setInspect({
            fileId: d.fileId,
            byteOffset: d.byteOffset,
            title: "JS Match Context",
            subtitle: `Offset ${d.byteOffset}`,
            rawValue: "",
            isSecret: false,
          });
        }
      }
    };
    window.addEventListener(SHOW_JS_RECON, onFocus);
    return () => window.removeEventListener(SHOW_JS_RECON, onFocus);
  }, [runScan]);

  useEffect(() => {
    if (!inspect) {
      setContextData(null);
      return;
    }
    let live = true;
    setContextLoading(true);
    setRevealSecret(false);
    run<JsContextSnippet>(["js", "context", String(inspect.fileId), `--offset=${inspect.byteOffset}`])
      .then((c) => live && setContextData(c))
      .catch(() => live && setContextData(null))
      .finally(() => live && setContextLoading(false));
    return () => {
      live = false;
    };
  }, [inspect]);

  const openOptions = async () => {
    try {
      const cfg = await run<JsConfig>(["js", "config", "get"]);
      const merged = { ...defaultJsConfig(), ...cfg };
      setConfig(merged);
      setExcludePatternsText(merged.exclude_patterns.join(", "));
      setExcludeExtsText(merged.exclude_extensions.join(", "));
      setOptionsOpen(true);
    } catch (e: any) {
      app.toast(e.message, "error");
    }
  };

  const saveOptions = async () => {
    const next: JsConfig = {
      ...config,
      exclude_patterns: excludePatternsText
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
      exclude_extensions: excludeExtsText
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
    };
    try {
      await run(["js", "config", "set"], JSON.stringify(next));
      setConfig(next);
      setOptionsOpen(false);
      app.toast("Saved JS analyzer options. Re-scanning scripts…");
      await runScan(true);
    } catch (e: any) {
      app.toast(e.message, "error");
    }
  };

  const submitAnalyzeScript = async () => {
    if (!pasteUrl.trim() || !pasteBody.trim()) {
      app.toast("Provide both a target JS URL and script content.", "error");
      return;
    }
    setAnalyzingPaste(true);
    try {
      const args = ["js", "analyze", `--url=${pasteUrl.trim()}`];
      if (pasteReferer.trim()) args.push(`--referer=${pasteReferer.trim()}`);
      const rep = await run<JsScanReport>(args, pasteBody);
      if (rep.alerts?.length) emitAlerts(rep.alerts);
      setAnalyzeOpen(false);
      setPasteBody("");
      app.toast(
        `Analyzed script: ${rep.endpoints_found} endpoints, ${rep.params_found} params, ${rep.findings_found} secrets/sinks`,
      );
      await loadSummary();
      await loadDetails();
    } catch (e: any) {
      app.toast(e.message, "error");
    } finally {
      setAnalyzingPaste(false);
    }
  };

  const onUploadJsFile = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setPasteBody(String(reader.result ?? ""));
      if (!pasteUrl.trim() || pasteUrl === "https://app.example.com/static/app.js") {
        setPasteUrl(`https://app.example.com/static/${file.name}`);
      }
    };
    reader.readAsText(file);
  };

  // Apply unified Target Scope filter across domains, files, endpoints, params, and findings.
  const scopedDomains = useMemo(() => {
    if (!onlyInScope) return summary.domains;
    return summary.domains.filter((d) => app.isUrlInScope(d.origin));
  }, [summary.domains, onlyInScope, app.isUrlInScope]);

  const scopedFiles = useMemo(() => {
    let list = summary.files;
    if (onlyInScope) list = list.filter((f) => app.isUrlInScope(f.url));
    if (selectedHost) list = list.filter((f) => f.host === selectedHost);
    return list;
  }, [summary.files, onlyInScope, selectedHost, app.isUrlInScope]);

  const scopedEndpoints = useMemo(() => {
    if (!onlyInScope) return endpoints;
    return endpoints.filter((e) => app.isUrlInScope(e.file_url));
  }, [endpoints, onlyInScope, app.isUrlInScope]);

  const scopedParams = useMemo(() => {
    if (!onlyInScope) return params;
    return params.filter((p) => app.isUrlInScope(p.file_url));
  }, [params, onlyInScope, app.isUrlInScope]);

  const scopedFindings = useMemo(() => {
    if (!onlyInScope) return findings;
    return findings.filter((f) => app.isUrlInScope(f.file_url));
  }, [findings, onlyInScope, app.isUrlInScope]);

  const totals = useMemo(() => sumDomainTotals(scopedDomains), [scopedDomains]);

  const railQuery = railSearch.trim().toLowerCase();
  const filteredRailDomains = useMemo(() => {
    if (!railQuery) return scopedDomains;
    return scopedDomains.filter(
      (d) => d.host.toLowerCase().includes(railQuery) || d.origin.toLowerCase().includes(railQuery),
    );
  }, [scopedDomains, railQuery]);

  const filteredRailScripts = useMemo(() => {
    if (!railQuery) return scopedFiles;
    return scopedFiles.filter(
      (f) =>
        fileDisplayName(f).toLowerCase().includes(railQuery) ||
        f.url.toLowerCase().includes(railQuery) ||
        f.host.toLowerCase().includes(railQuery),
    );
  }, [scopedFiles, railQuery]);

  const aggEndpoints = useMemo(() => aggregateEndpoints(scopedEndpoints), [scopedEndpoints]);
  const aggParams = useMemo(() => aggregateParams(scopedParams), [scopedParams]);
  const specialParamCount = useMemo(() => aggParams.filter((p) => p.suspected_tags.length > 0).length, [aggParams]);
  const sourcemaps = useMemo(() => scopedFindings.filter((f) => f.category === "sourcemap"), [scopedFindings]);
  const secFindingsAll = useMemo(() => scopedFindings.filter((f) => f.category !== "sourcemap"), [scopedFindings]);
  const secFindings = useMemo(() => filterSecurityFindings(scopedFindings, secSub), [scopedFindings, secSub]);

  const secCounts = useMemo(() => {
    let secret = 0;
    let cloudSub = 0;
    let domSink = 0;
    let postMsg = 0;
    for (const f of secFindingsAll) {
      if (f.category === "secret") secret += 1;
      else if (f.category === "cloud" || f.category === "subdomain") cloudSub += 1;
      else if (f.category === "dom_sink") domSink += 1;
      else if (f.category === "postmessage") postMsg += 1;
    }
    return { all: secFindingsAll.length, secret, cloudSub, domSink, postMsg };
  }, [secFindingsAll]);

  const sendEndpointToReplay = (ep: JsEndpointItem) => {
    const req = buildEndpointReplayRequest(ep);
    app.sendToRepeater({
      raw: req.raw,
      target: req.target,
      title: req.title,
      origin: { view: "target", label: `JS ${ep.file_path}` },
    });
    app.toast(`Sent ${req.title} to Replay`);
  };

  const sendJsHistoryToReplay = (historyId: number) =>
    historyRequest(historyId)
      .then(({ raw, binary, entry: e }) =>
        app.sendToRepeater({
          raw,
          binary,
          target: originOf(e.url),
          title: pathOf(e.url).slice(0, 24),
          origin: { view: "target", label: `JS #${e.id}` },
        }),
      )
      .catch((e) => app.toast(e.message, "error"));

  const sendJsHistoryToOrganiser = (historyId: number, collectionId?: string) =>
    historyRequest(historyId)
      .then(({ raw, binary, entry: e }) =>
        app.sendToOrganiser({
          rawRequest: raw,
          rawResponse: rawResponse(e),
          binary,
          target: originOf(e.url),
          url: e.url,
          tool: "JS Recon",
          statusCode: e.response?.status ?? e.entry?.status ?? null,
          notes: e.entry?.note ?? "",
          historyId: e.entry?.id ?? historyId,
          collectionId,
        }),
      )
      .catch((e) => app.toast(e.message, "error"));

  const fetchSourceMap = async (f: JsFindingItem) => {
    try {
      const res = await run<{ url: string; fetched: boolean; sources: string[]; note?: string }>([
        "js",
        "sourcemap",
        f.match_value,
        ...(f.match_value.startsWith("data:") ? [] : ["--fetch"]),
      ]);
      if (res.sources?.length) {
        app.toast(`Parsed source map: ${res.sources.length} original source file(s)`);
        setInspect({
          fileId: f.js_file_id,
          byteOffset: f.byte_offset,
          title: f.rule_name,
          subtitle: f.file_url,
          rawValue: f.match_value,
          isSecret: false,
          historyId: f.history_id,
          detailNote: `${res.sources.length} source file(s) recovered`,
          sourcemapSources: res.sources,
        });
      } else {
        app.toast(res.note || "No source entries returned by source map.");
      }
    } catch (e: any) {
      app.toast(e.message, "error");
    }
  };

  const dumpStaticJsFiles = async () => {
    try {
      const args = ["js", "dump"];
      if (selectedHost) args.push(`--host=${selectedHost}`);
      if (hideVendor) args.push("--hide-vendor");
      const res = await run<{ count: number; files: { host: string; path: string; url: string; content: string }[] }>(args);
      if (!res.files?.length) {
        app.toast("No captured JS files to dump.");
        return;
      }
      const bundle = res.files
        .map(
          (f) =>
            `/* ======================================================\n * URL: ${f.url}\n * ====================================================== */\n\n${f.content}\n`,
        )
        .join("\n");
      triggerTextDownload(
        `brainproxy-js-dump-${selectedHost || "all"}.js`,
        bundle,
        "application/javascript;charset=utf-8",
      );
      app.toast(`Dumped ${res.files.length} JS file(s)`);
    } catch (e: any) {
      app.toast(e.message, "error");
    }
  };

  const openExportMenu = (e: React.MouseEvent) => {
    const items: MenuItem[] = [
      {
        label: `Copy Endpoints (${aggEndpoints.length})`,
        action: () => {
          navigator.clipboard.writeText(exportEndpointsText(aggEndpoints));
          app.toast(`Copied ${aggEndpoints.length} unique endpoint(s)`);
        },
      },
      {
        label: `Export Endpoints (.txt)`,
        action: () => triggerTextDownload(`js-endpoints-${selectedHost || "all"}.txt`, exportEndpointsText(aggEndpoints)),
      },
      {
        label: `Copy Parameters Wordlist (${aggParams.length})`,
        action: () => {
          navigator.clipboard.writeText(exportParamsWordlist(aggParams, false));
          app.toast(`Copied ${aggParams.length} parameter name(s)`);
        },
      },
      {
        label: `Export Special Parameters Only (${specialParamCount})`,
        action: () =>
          triggerTextDownload(`js-special-params-${selectedHost || "all"}.txt`, exportParamsWordlist(aggParams, true)),
      },
      {
        label: `Export GAP Words Wordlist (${words.length})`,
        action: () => triggerTextDownload(`js-words-${selectedHost || "all"}.txt`, exportWordsText(words)),
      },
      {
        label: `Export Secrets & Sinks (.json)`,
        action: () =>
          triggerTextDownload(
            `js-secrets-sinks-${selectedHost || "all"}.json`,
            JSON.stringify(secFindingsAll, null, 2),
            "application/json;charset=utf-8",
          ),
      },
      {
        label: "Dump Static JS Files (JS Miner)",
        action: () => dumpStaticJsFiles(),
      },
    ];
    open(e, items);
  };

  const fileColumns: Column<JsFileRecord>[] = useMemo(
    () => [
      {
        key: "path",
        label: "Script",
        width: 300,
        value: (r) => fileDisplayName(r),
        render: (r) => (
          <span className="mono ellipsis" title={r.url}>
            {fileDisplayName(r)}
            {r.is_vendor ? <span className="muted"> · vendor</span> : null}
          </span>
        ),
      },
      {
        key: "host",
        label: "Host",
        width: 160,
        value: (r) => r.host,
        render: (r) => <span className="muted ellipsis">{r.host}</span>,
      },
      {
        key: "status",
        label: "Status",
        width: 60,
        align: "right",
        value: (r) => r.status,
        render: (r) => <span className="js-num">{r.status ?? "—"}</span>,
      },
      {
        key: "size",
        label: "Size",
        width: 78,
        align: "right",
        value: (r) => r.byte_length,
        render: (r) => <span className="js-num muted">{formatBytes(r.byte_length)}</span>,
      },
      {
        key: "endpoints",
        label: "Endpoints",
        width: 82,
        align: "right",
        value: (r) => r.endpoint_count,
        render: (r) => <span className="js-num">{r.endpoint_count}</span>,
      },
      {
        key: "params",
        label: "Params",
        width: 88,
        align: "right",
        value: (r) => r.param_count,
        render: (r) => (
          <span className="js-num">
            {r.param_count}
            {r.special_param_count > 0 ? <span className="js-special-note"> ({r.special_param_count}★)</span> : null}
          </span>
        ),
      },
      {
        key: "secrets",
        label: "Secrets",
        width: 72,
        align: "right",
        value: (r) => r.secret_count,
        render: (r) => <span className={`js-num ${r.secret_count > 0 ? "js-sev-high" : "muted"}`}>{r.secret_count}</span>,
      },
      {
        key: "sinks",
        label: "Sinks",
        width: 66,
        align: "right",
        value: (r) => r.sink_count,
        render: (r) => <span className={`js-num ${r.sink_count > 0 ? "js-sev-medium" : "muted"}`}>{r.sink_count}</span>,
      },
      {
        key: "referer",
        label: "Referer",
        width: 190,
        value: (r) => r.referer ?? "",
        render: (r) => (
          <span className="muted ellipsis" title={r.referer ?? "No Referer header"}>
            {r.referer ? pathOf(r.referer) : "—"}
          </span>
        ),
      },
    ],
    [],
  );

  const endpointColumns: Column<AggregatedEndpoint>[] = useMemo(
    () => [
      {
        key: "value",
        label: "Endpoint / Route",
        width: 340,
        value: (r) => r.value,
        render: (r) => <span className="mono ellipsis" title={r.value}>{r.value}</span>,
      },
      {
        key: "method",
        label: "Method",
        width: 68,
        value: (r) => r.http_method ?? "",
        render: (r) => <span className={r.http_method ? "method" : "muted"}>{r.http_method ?? "—"}</span>,
      },
      {
        key: "kind",
        label: "Kind",
        width: 84,
        value: (r) => r.kind,
        render: (r) => <span className="muted">{r.kind}</span>,
      },
      {
        key: "sources",
        label: "Found by",
        width: 120,
        value: (r) => r.sources,
        render: (r) => <span className="muted">{formatSourcesBadge(r.sources)}</span>,
      },
      {
        key: "occ",
        label: "Hits",
        width: 58,
        align: "right",
        value: (r) => r.occurrences,
        render: (r) => <span className="js-num">{r.occurrences}</span>,
      },
      {
        key: "file",
        label: "Source JS",
        width: 210,
        value: (r) => r.sample.file_path,
        render: (r) => (
          <span className="muted ellipsis" title={r.sample.file_url}>
            {r.sample.file_path}
            {r.fileCount > 1 ? ` (+${r.fileCount - 1})` : ""}
          </span>
        ),
      },
      {
        key: "referer",
        label: "Referer",
        width: 160,
        value: (r) => r.sample.referer ?? "",
        render: (r) => <span className="muted ellipsis">{r.sample.referer ? pathOf(r.sample.referer) : "—"}</span>,
      },
    ],
    [],
  );

  const paramColumns: Column<AggregatedParam>[] = useMemo(
    () => [
      {
        key: "name",
        label: "Parameter",
        width: 190,
        value: (r) => r.name,
        render: (r) => <span className="mono">{r.name}</span>,
      },
      {
        key: "special",
        label: "Suspected Review (GAP)",
        width: 210,
        value: (r) => r.suspected_tags.join(","),
        render: (r) =>
          r.suspected_tags.length > 0 ? (
            <span className="js-special-note">{r.suspected_tags.map(suspectedTagLabel).join(" · ")}</span>
          ) : (
            <span className="muted">—</span>
          ),
      },
      {
        key: "context",
        label: "Context",
        width: 110,
        value: (r) => r.contexts.join(","),
        render: (r) => <span className="muted">{r.contexts.join(" · ")}</span>,
      },
      {
        key: "occ",
        label: "Hits",
        width: 58,
        align: "right",
        value: (r) => r.occurrences,
        render: (r) => <span className="js-num">{r.occurrences}</span>,
      },
      {
        key: "file",
        label: "Source JS",
        width: 210,
        value: (r) => r.sample.file_path,
        render: (r) => (
          <span className="muted ellipsis" title={r.sample.file_url}>
            {r.sample.file_path}
            {r.fileCount > 1 ? ` (+${r.fileCount - 1})` : ""}
          </span>
        ),
      },
      {
        key: "referer",
        label: "Referer",
        width: 160,
        value: (r) => r.sample.referer ?? "",
        render: (r) => <span className="muted ellipsis">{r.sample.referer ? pathOf(r.sample.referer) : "—"}</span>,
      },
    ],
    [],
  );

  const wordColumns: Column<JsWordItem>[] = useMemo(
    () => [
      { key: "word", label: "Word (GAP Dictionary)", width: 280, value: (r) => r.word, render: (r) => <span className="mono">{r.word}</span> },
      { key: "occ", label: "Occurrences", width: 100, align: "right", value: (r) => r.occurrences, render: (r) => <span className="js-num">{r.occurrences}</span> },
      { key: "files", label: "Files", width: 80, align: "right", value: (r) => r.files, render: (r) => <span className="js-num muted">{r.files}</span> },
    ],
    [],
  );

  const sourcemapColumns: Column<JsFindingItem>[] = useMemo(
    () => [
      { key: "url", label: "Source Map", width: 320, value: (r) => r.match_value, render: (r) => <span className="mono ellipsis">{r.match_value}</span> },
      { key: "detail", label: "Details", width: 250, value: (r) => r.detail_note, render: (r) => <span className="muted ellipsis">{r.detail_note}</span> },
      { key: "file", label: "Source JS", width: 180, value: (r) => r.file_path, render: (r) => <span className="muted ellipsis">{r.file_path}</span> },
      {
        key: "action",
        label: "Inspect",
        width: 110,
        value: (r) => r.rule_id,
        render: (r) => (
          <button
            type="button"
            className="btn small"
            onClick={(ev) => {
              ev.stopPropagation();
              fetchSourceMap(r);
            }}
          >
            {r.match_value.startsWith("data:") ? "Parse map" : "Fetch map"}
          </button>
        ),
      },
    ],
    [],
  );

  const securityColumns: Column<JsFindingItem>[] = useMemo(
    () => [
      {
        key: "severity",
        label: "Severity",
        width: 82,
        value: (r) => severityRank(r.severity),
        render: (r) => <span className={`js-sev js-sev-${r.severity}`}>{severityLabel(r.severity)}</span>,
      },
      {
        key: "category",
        label: "Category",
        width: 100,
        value: (r) => r.category,
        render: (r) => <span className="muted">{categoryLabel(r.category)}</span>,
      },
      {
        key: "rule",
        label: "Finding",
        width: 210,
        value: (r) => r.rule_name,
        render: (r) => <span className="ellipsis" title={r.rule_name}>{r.rule_name}</span>,
      },
      {
        key: "match",
        label: "Match Preview",
        width: 220,
        value: (r) => r.match_preview,
        render: (r) => <span className="mono ellipsis" title="Click row to inspect in code context">{r.match_preview}</span>,
      },
      {
        key: "entropy",
        label: "Conf / Entropy",
        width: 116,
        value: (r) => r.entropy ?? -1,
        render: (r) => (
          <span className="js-num muted">
            {r.confidence}
            {r.entropy != null ? ` · ${r.entropy.toFixed(2)}` : ""}
          </span>
        ),
      },
      {
        key: "detail",
        label: "Audit Hint",
        width: 230,
        value: (r) => r.detail_note,
        render: (r) => <span className="muted ellipsis" title={r.detail_note}>{r.detail_note}</span>,
      },
      {
        key: "file",
        label: "Source JS",
        width: 170,
        value: (r) => r.file_path,
        render: (r) => <span className="muted ellipsis" title={r.file_url}>{r.file_path}</span>,
      },
    ],
    [],
  );

  const selectedFileRecord = useMemo(
    () => (selectedFileId != null ? summary.files.find((f) => f.id === selectedFileId) ?? null : null),
    [selectedFileId, summary.files],
  );

  const renderCenterTable = () => {
    if (mode === "scripts") {
      return (
        <DataTable
          id="js-recon-files"
          rows={scopedFiles}
          columns={fileColumns}
          rowKey={(r) => r.id}
          selected={selectedFileId}
          initialSort={{ key: "endpoints", desc: true }}
          onSelect={(r) => {
            setSelectedFileId(r.id);
            setInspect({
              fileId: r.id,
              byteOffset: 0,
              title: fileDisplayName(r),
              subtitle: `${r.host} · ${formatBytes(r.byte_length)} · ${r.endpoint_count} ep · ${r.param_count} params · ${r.secret_count} secrets · ${r.sink_count} sinks`,
              rawValue: r.url,
              isSecret: false,
              historyId: r.history_id,
            });
          }}
          onContextMenu={(r, e) => {
            e.preventDefault();
            open(e, [
              { label: "Filter Findings to This Script", action: () => { setSelectedFileId(r.id); setMode("recon"); } },
              { label: "Send JS Request to Replay", action: () => sendJsHistoryToReplay(r.history_id) },
              ...organiserMenuItems(app.organiser.collections, (colId) => sendJsHistoryToOrganiser(r.history_id, colId)),
              {
                label: "Copy JS URL",
                action: () => {
                  navigator.clipboard.writeText(r.url);
                  app.toast("Copied JS URL");
                },
              },
              ...(r.referer
                ? [
                    {
                      label: "Copy Referer URL",
                      action: () => {
                        navigator.clipboard.writeText(r.referer!);
                        app.toast("Copied Referer URL");
                      },
                    },
                  ]
                : []),
              { label: "Re-scan This Script", action: () => runScan(false, r.history_id) },
            ]);
          }}
          empty={<div className="empty">No captured JS scripts match the current scope and filter.</div>}
        />
      );
    }

    if (mode === "recon") {
      if (reconSub === "endpoints") {
        return (
          <DataTable
            id="js-recon-endpoints"
            rows={aggEndpoints}
            columns={endpointColumns}
            rowKey={(r) => r.key}
            initialSort={{ key: "occ", desc: true }}
            onSelect={(r) =>
              setInspect({
                fileId: r.sample.js_file_id,
                byteOffset: r.sample.byte_offset,
                title: r.value,
                subtitle: `${formatSourcesBadge(r.sources)} · ${r.kind}${r.http_method ? ` · ${r.http_method}` : ""}`,
                rawValue: r.value,
                isSecret: false,
                endpointForReplay: r.sample,
                historyId: r.sample.history_id,
              })
            }
            onContextMenu={(r, e) => {
              e.preventDefault();
              open(e, [
                { label: "Send to Replay (with Referer)", action: () => sendEndpointToReplay(r.sample) },
                ...organiserMenuItems(app.organiser.collections, (colId) =>
                  sendJsHistoryToOrganiser(r.sample.history_id, colId),
                ),
                {
                  label: "Copy Endpoint",
                  action: () => {
                    navigator.clipboard.writeText(r.value);
                    app.toast("Copied endpoint");
                  },
                },
                {
                  label: "Inspect in JS Source",
                  action: () =>
                    setInspect({
                      fileId: r.sample.js_file_id,
                      byteOffset: r.sample.byte_offset,
                      title: r.value,
                      subtitle: formatSourcesBadge(r.sources),
                      rawValue: r.value,
                      isSecret: false,
                      endpointForReplay: r.sample,
                      historyId: r.sample.history_id,
                    }),
                },
              ]);
            }}
            empty={<div className="empty">No extracted endpoints match the current filter.</div>}
          />
        );
      }
      if (reconSub === "params") {
        return (
          <div className="col fill">
            <div className="jsr-tag-strip">
              <button
                type="button"
                className={`js-filter-btn ${!specialOnly && !tagFilter ? "on" : ""}`}
                onClick={() => {
                  setSpecialOnly(false);
                  setTagFilter("");
                }}
              >
                All ({aggParams.length})
              </button>
              <button
                type="button"
                className={`js-filter-btn ${specialOnly && !tagFilter ? "on" : ""}`}
                onClick={() => {
                  setSpecialOnly(!specialOnly);
                  setTagFilter("");
                }}
              >
                Special only ({specialParamCount})
              </button>
              <span className="js-sep" aria-hidden="true">·</span>
              {SUSPECTED_TAG_OPTIONS.map((t) => (
                <button
                  type="button"
                  key={t.id}
                  className={`js-filter-btn ${tagFilter === t.id ? "on" : ""}`}
                  onClick={() => {
                    setTagFilter(tagFilter === t.id ? "" : t.id);
                    setSpecialOnly(false);
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="fill">
              <DataTable
                id="js-recon-params"
                rows={aggParams}
                columns={paramColumns}
                rowKey={(r) => r.key}
                initialSort={{ key: "occ", desc: true }}
                onSelect={(r) =>
                  setInspect({
                    fileId: r.sample.js_file_id,
                    byteOffset: r.sample.byte_offset,
                    title: r.name,
                    subtitle: `GAP parameter · ${r.contexts.join(" / ")}${r.suspected_tags.length ? ` · ${r.suspected_tags.map(suspectedTagLabel).join(" · ")}` : ""}`,
                    rawValue: r.name,
                    isSecret: false,
                    historyId: r.sample.history_id,
                  })
                }
                onContextMenu={(r, e) => {
                  e.preventDefault();
                  open(e, [
                    {
                      label: "Copy Parameter Name",
                      action: () => {
                        navigator.clipboard.writeText(r.name);
                        app.toast(`Copied ${r.name}`);
                      },
                    },
                    {
                      label: `Copy Visible Wordlist (${aggParams.length})`,
                      action: () => {
                        navigator.clipboard.writeText(exportParamsWordlist(aggParams));
                        app.toast(`Copied ${aggParams.length} parameter names`);
                      },
                    },
                    {
                      label: "Inspect in JS Source",
                      action: () =>
                        setInspect({
                          fileId: r.sample.js_file_id,
                          byteOffset: r.sample.byte_offset,
                          title: r.name,
                          subtitle: `GAP parameter · ${r.contexts.join(" / ")}`,
                          rawValue: r.name,
                          isSecret: false,
                          historyId: r.sample.history_id,
                        }),
                    },
                  ]);
                }}
                empty={<div className="empty">No parameters match the current filter.</div>}
              />
            </div>
          </div>
        );
      }
      if (reconSub === "words") {
        return (
          <DataTable
            id="js-recon-words"
            rows={words}
            columns={wordColumns}
            rowKey={(r) => r.word}
            initialSort={{ key: "occ", desc: true }}
            onContextMenu={(r, e) => {
              e.preventDefault();
              open(e, [
                {
                  label: "Copy Word",
                  action: () => {
                    navigator.clipboard.writeText(r.word);
                    app.toast(`Copied ${r.word}`);
                  },
                },
                {
                  label: `Copy Full Wordlist (${words.length})`,
                  action: () => {
                    navigator.clipboard.writeText(exportWordsText(words));
                    app.toast(`Copied ${words.length} words`);
                  },
                },
              ]);
            }}
            empty={<div className="empty">No target words harvested yet.</div>}
          />
        );
      }
      return (
        <DataTable
          id="js-recon-sourcemaps"
          rows={sourcemaps}
          columns={sourcemapColumns}
          rowKey={(r) => r.id}
          onSelect={(r) =>
            setInspect({
              fileId: r.js_file_id,
              byteOffset: r.byte_offset,
              title: r.rule_name,
              subtitle: r.file_url,
              rawValue: r.match_value,
              isSecret: false,
              detailNote: r.detail_note,
              historyId: r.history_id,
            })
          }
          empty={<div className="empty">No .js.map or inline source maps detected in captured scripts.</div>}
        />
      );
    }

    return (
      <DataTable
        id="js-recon-security"
        rows={secFindings}
        columns={securityColumns}
        rowKey={(r) => r.id}
        initialSort={{ key: "severity", desc: true }}
        onSelect={(r) =>
          setInspect({
            fileId: r.js_file_id,
            byteOffset: r.byte_offset,
            title: r.rule_name,
            subtitle: `${severityLabel(r.severity)} · ${categoryLabel(r.category)}${r.entropy != null ? ` · Entropy ${r.entropy.toFixed(2)}` : ""}`,
            rawValue: r.match_value,
            isSecret: r.category === "secret",
            severity: r.severity,
            detailNote: r.detail_note,
            findingId: r.finding_id,
            historyId: r.history_id,
          })
        }
        onContextMenu={(r, e) => {
          e.preventDefault();
          open(e, [
            {
              label: "Inspect in JS Source",
              action: () =>
                setInspect({
                  fileId: r.js_file_id,
                  byteOffset: r.byte_offset,
                  title: r.rule_name,
                  subtitle: `${severityLabel(r.severity)} · ${categoryLabel(r.category)}`,
                  rawValue: r.match_value,
                  isSecret: r.category === "secret",
                  severity: r.severity,
                  detailNote: r.detail_note,
                  findingId: r.finding_id,
                  historyId: r.history_id,
                }),
            },
            {
              label: "Copy Matched Value",
              action: () => {
                navigator.clipboard.writeText(r.match_value);
                app.toast("Copied match value");
              },
            },
            {
              label: "Send Source Script to Replay",
              action: () => sendJsHistoryToReplay(r.history_id),
            },
            ...organiserMenuItems(app.organiser.collections, (colId) => sendJsHistoryToOrganiser(r.history_id, colId)),
          ]);
        }}
        empty={<div className="empty">No secrets, cloud URLs, DOM sinks, or postMessage handlers match this filter.</div>}
      />
    );
  };

  const activeScopeBreadcrumb = selectedFileRecord
    ? fileDisplayName(selectedFileRecord)
    : selectedHost
      ? selectedHost
      : "All targets";

  return (
    <div className="col fill jsr-redesign">
      {headerSlot &&
        createPortal(
          <ScopeQuickToggle active={onlyInScope} onToggle={toggleOnlyInScope} />,
          headerSlot,
        )}

      {/* Unified single-line command toolbar */}
      <div className="jsr-topbar">
        <div className="seg" role="tablist" aria-label="JS workspace mode">
          <button type="button" className={mode === "recon" ? "on" : ""} onClick={() => setMode("recon")}>
            Recon
          </button>
          <button type="button" className={mode === "security" ? "on" : ""} onClick={() => setMode("security")}>
            Security{secCounts.all > 0 ? ` (${secCounts.all})` : ""}
          </button>
          <button type="button" className={mode === "scripts" ? "on" : ""} onClick={() => setMode("scripts")}>
            Scripts ({scopedFiles.length})
          </button>
        </div>

        <input
          className="input jsr-search"
          placeholder="Search endpoints, params, secrets, sinks…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <label className="check jsr-check" title="Hide vendor bundles (jQuery, analytics, etc.)">
          <input type="checkbox" checked={hideVendor} onChange={(e) => setHideVendor(e.target.checked)} />
          <span>Hide vendor</span>
        </label>
        <label className="check jsr-check" title="Include inline <script> blocks extracted from HTML responses">
          <input type="checkbox" checked={includeInline} onChange={(e) => setIncludeInline(e.target.checked)} />
          <span>Inline</span>
        </label>

        {!headerSlot && <ScopeQuickToggle active={onlyInScope} onToggle={toggleOnlyInScope} />}

        <div className="jsr-topbar-actions">
          <button type="button" className="btn small" onClick={() => setAnalyzeOpen(true)} title="Paste or upload a JS file to analyze immediately">
            Analyze JS…
          </button>
          <button type="button" className="btn small" onClick={openOptions} title="Configure extractors and exclusions">
            Options
          </button>
          <button type="button" className="btn small" onClick={openExportMenu} title="Export endpoints, wordlists, JSON findings, or dump JS">
            Export ▾
          </button>
          <button type="button" className="btn small primary" disabled={scanning} onClick={() => runScan(true)}>
            {scanning ? "Scanning…" : "Re-scan"}
          </button>
        </div>
      </div>

      {/* Quiet typographic KPI strip */}
      {summary.files.length > 0 && (
        <div className="jsr-kpi-strip" role="region" aria-label="JS recon summary metrics">
          <button
            type="button"
            className={`jsr-kpi-cell${mode === "scripts" ? " active" : ""}`}
            onClick={() => setMode("scripts")}
          >
            <span className="jsr-kpi-val js-num">{totals.files}</span>
            <span className="jsr-kpi-lbl">Scripts</span>
          </button>
          <button
            type="button"
            className={`jsr-kpi-cell${mode === "recon" && reconSub === "endpoints" ? " active" : ""}`}
            onClick={() => {
              setMode("recon");
              setReconSub("endpoints");
            }}
          >
            <span className="jsr-kpi-val js-num">{aggEndpoints.length}</span>
            <span className="jsr-kpi-lbl">Endpoints</span>
          </button>
          <button
            type="button"
            className={`jsr-kpi-cell${mode === "recon" && reconSub === "params" ? " active" : ""}`}
            onClick={() => {
              setMode("recon");
              setReconSub("params");
            }}
          >
            <span className="jsr-kpi-val js-num">
              {aggParams.length}
              {specialParamCount > 0 && <span className="js-special-note"> · {specialParamCount}★</span>}
            </span>
            <span className="jsr-kpi-lbl">Parameters</span>
          </button>
          <button
            type="button"
            className={`jsr-kpi-cell${mode === "security" && secSub === "secret" ? " active" : ""}`}
            onClick={() => {
              setMode("security");
              setSecSub("secret");
            }}
          >
            <span className={`jsr-kpi-val js-num${secCounts.secret > 0 ? " js-sev-high" : ""}`}>{secCounts.secret}</span>
            <span className="jsr-kpi-lbl">Secrets</span>
          </button>
          <button
            type="button"
            className={`jsr-kpi-cell${mode === "security" && secSub === "dom_sink" ? " active" : ""}`}
            onClick={() => {
              setMode("security");
              setSecSub("dom_sink");
            }}
          >
            <span className={`jsr-kpi-val js-num${secCounts.domSink > 0 ? " js-sev-medium" : ""}`}>{secCounts.domSink}</span>
            <span className="jsr-kpi-lbl">DOM Sinks</span>
          </button>
          <button
            type="button"
            className={`jsr-kpi-cell${mode === "recon" && reconSub === "sourcemaps" ? " active" : ""}`}
            onClick={() => {
              setMode("recon");
              setReconSub("sourcemaps");
            }}
          >
            <span className="jsr-kpi-val js-num">{sourcemaps.length}</span>
            <span className="jsr-kpi-lbl">Source Maps</span>
          </button>
          <div className="jsr-kpi-scope muted small">
            <span>Scope: <strong>{activeScopeBreadcrumb}</strong></span>
            {(selectedHost != null || selectedFileId != null) && (
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setSelectedHost(null);
                  setSelectedFileId(null);
                }}
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {summary.files.length === 0 ? (
        <div className="empty js-empty-hero">
          <div className="js-empty-title">No JavaScript analyzed yet</div>
          <p className="muted">
            Captured JavaScript, JSON, and inline &lt;script&gt; traffic is analyzed automatically using LinkFinder, GAP, JS Miner, and DOM / postMessage sink rules.
          </p>
          <div className="row gap">
            <button type="button" className="btn primary" disabled={scanning} onClick={() => runScan(true)}>
              {scanning ? "Scanning…" : "Scan Captured History"}
            </button>
            <button type="button" className="btn" onClick={() => setAnalyzeOpen(true)}>
              Analyze Local / Pasted JS…
            </button>
          </div>
        </div>
      ) : (
        <div className="fill jsr-workspace">
          <Split id="js-recon-master" dir="row" initial={0.22}>
            {/* Left Master Rail: Clean Selectable Domain & Script Cards */}
            <aside className="jsr-rail" aria-label="JS targets and scripts">
              <div className="jsr-rail-head">
                <div className="seg" role="tablist" aria-label="JS rail view">
                  <button
                    type="button"
                    className={railTab === "domains" ? "on" : ""}
                    onClick={() => setRailTab("domains")}
                  >
                    Domains ({scopedDomains.length})
                  </button>
                  <button
                    type="button"
                    className={railTab === "scripts" ? "on" : ""}
                    onClick={() => setRailTab("scripts")}
                  >
                    Scripts ({scopedFiles.length})
                  </button>
                </div>
              </div>

              <div className="jsr-rail-search">
                <input
                  className="input"
                  placeholder={railTab === "domains" ? "Filter domains…" : "Filter scripts…"}
                  value={railSearch}
                  onChange={(e) => setRailSearch(e.target.value)}
                />
              </div>

              <div className="jsr-rail-list">
                {railTab === "domains" ? (
                  <>
                    <button
                      type="button"
                      className={`jsr-card${selectedHost == null && selectedFileId == null ? " selected" : ""}`}
                      onClick={() => {
                        setSelectedHost(null);
                        setSelectedFileId(null);
                      }}
                    >
                      <div className="jsr-card-top">
                        <span className="jsr-card-title">All domains</span>
                        <span className="jsr-card-count js-num">{totals.files}</span>
                      </div>
                      <div className="jsr-card-meta js-num">
                        <span>{totals.endpoints} ep</span>
                        <span>·</span>
                        <span>{totals.params} params</span>
                        {(totals.secrets > 0 || totals.sinks > 0) && (
                          <>
                            <span>·</span>
                            <span className="js-sev-high">{totals.secrets + totals.sinks} sec/sink</span>
                          </>
                        )}
                      </div>
                    </button>

                    {filteredRailDomains.map((d) => {
                      const isSel = selectedHost === d.host && selectedFileId == null;
                      return (
                        <button
                          type="button"
                          key={d.origin}
                          className={`jsr-card${isSel ? " selected" : ""}`}
                          onClick={() => {
                            setSelectedHost(d.host);
                            setSelectedFileId(null);
                          }}
                          title={d.origin}
                        >
                          <div className="jsr-card-top">
                            <span className="jsr-card-title mono ellipsis">{d.host}</span>
                            <span className="jsr-card-count js-num">{d.file_count}</span>
                          </div>
                          <div className="jsr-card-meta js-num">
                            <span>{d.endpoint_count} ep</span>
                            <span>·</span>
                            <span>{d.param_count} p</span>
                            {d.secret_count > 0 && (
                              <>
                                <span>·</span>
                                <span className="js-sev-high">{d.secret_count} sec</span>
                              </>
                            )}
                            {d.sink_count > 0 && (
                              <>
                                <span>·</span>
                                <span className="js-sev-medium">{d.sink_count} sink</span>
                              </>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className={`jsr-card${selectedFileId == null ? " selected" : ""}`}
                      onClick={() => setSelectedFileId(null)}
                    >
                      <div className="jsr-card-top">
                        <span className="jsr-card-title">All scripts{selectedHost ? ` on ${selectedHost}` : ""}</span>
                        <span className="jsr-card-count js-num">{scopedFiles.length}</span>
                      </div>
                      <div className="jsr-card-meta">Combined results across scripts</div>
                    </button>

                    {filteredRailScripts.map((f) => {
                      const isSel = selectedFileId === f.id;
                      return (
                        <button
                          type="button"
                          key={f.id}
                          className={`jsr-card${isSel ? " selected" : ""}`}
                          onClick={() => {
                            setSelectedFileId(isSel ? null : f.id);
                            if (!isSel) {
                              setInspect({
                                fileId: f.id,
                                byteOffset: 0,
                                title: fileDisplayName(f),
                                subtitle: `${f.host} · ${formatBytes(f.byte_length)}`,
                                rawValue: f.url,
                                isSecret: false,
                                historyId: f.history_id,
                              });
                            }
                          }}
                          title={f.url}
                        >
                          <div className="jsr-card-top">
                            <span className="jsr-card-title mono ellipsis">{fileDisplayName(f)}</span>
                            <span className="jsr-card-count js-num">{formatBytes(f.byte_length)}</span>
                          </div>
                          <div className="jsr-card-meta js-num">
                            <span>{f.endpoint_count} ep</span>
                            <span>·</span>
                            <span>{f.param_count} p</span>
                            {f.secret_count > 0 && (
                              <>
                                <span>·</span>
                                <span className="js-sev-high">{f.secret_count} sec</span>
                              </>
                            )}
                            {f.sink_count > 0 && (
                              <>
                                <span>·</span>
                                <span className="js-sev-medium">{f.sink_count} sink</span>
                              </>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </>
                )}
              </div>
            </aside>

            {/* Center Findings Table + Right Source Inspector */}
            <Split id="js-recon-detail" dir="row" initial={0.64} solo={!inspect}>
              <div className="col fill jsr-center">
                {mode !== "scripts" && (
                  <div className="jsr-subtab-bar">
                    {mode === "recon" ? (
                      <div className="row gap-sm">
                        <button
                          type="button"
                          className={`js-subtab ${reconSub === "endpoints" ? "on" : ""}`}
                          onClick={() => setReconSub("endpoints")}
                        >
                          Endpoints <span className="js-num muted">({aggEndpoints.length})</span>
                        </button>
                        <button
                          type="button"
                          className={`js-subtab ${reconSub === "params" ? "on" : ""}`}
                          onClick={() => setReconSub("params")}
                        >
                          Parameters{" "}
                          <span className="js-num muted">
                            ({aggParams.length}
                            {specialParamCount > 0 ? ` · ${specialParamCount}★` : ""})
                          </span>
                        </button>
                        <button
                          type="button"
                          className={`js-subtab ${reconSub === "words" ? "on" : ""}`}
                          onClick={() => setReconSub("words")}
                        >
                          Words <span className="js-num muted">({words.length})</span>
                        </button>
                        <button
                          type="button"
                          className={`js-subtab ${reconSub === "sourcemaps" ? "on" : ""}`}
                          onClick={() => setReconSub("sourcemaps")}
                        >
                          Source Maps <span className="js-num muted">({sourcemaps.length})</span>
                        </button>
                      </div>
                    ) : (
                      <div className="row gap-sm">
                        <button
                          type="button"
                          className={`js-subtab ${secSub === "all" ? "on" : ""}`}
                          onClick={() => setSecSub("all")}
                        >
                          All <span className="js-num muted">({secCounts.all})</span>
                        </button>
                        <button
                          type="button"
                          className={`js-subtab ${secSub === "secret" ? "on" : ""}`}
                          onClick={() => setSecSub("secret")}
                        >
                          Secrets <span className="js-num muted">({secCounts.secret})</span>
                        </button>
                        <button
                          type="button"
                          className={`js-subtab ${secSub === "cloud_sub" ? "on" : ""}`}
                          onClick={() => setSecSub("cloud_sub")}
                        >
                          Cloud &amp; Subdomains <span className="js-num muted">({secCounts.cloudSub})</span>
                        </button>
                        <button
                          type="button"
                          className={`js-subtab ${secSub === "dom_sink" ? "on" : ""}`}
                          onClick={() => setSecSub("dom_sink")}
                        >
                          DOM Sinks <span className="js-num muted">({secCounts.domSink})</span>
                        </button>
                        <button
                          type="button"
                          className={`js-subtab ${secSub === "postmessage" ? "on" : ""}`}
                          onClick={() => setSecSub("postmessage")}
                        >
                          postMessage <span className="js-num muted">({secCounts.postMsg})</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div className="fill">{renderCenterTable()}</div>
              </div>

              {/* Right Detail Inspector */}
              <aside className="col fill jsr-inspector" aria-label="JS source context inspector">
                {inspect && (
                  <>
                    <div className="jsr-inspector-head">
                      <div className="col grow" style={{ minWidth: 0 }}>
                        <span className="jsr-inspector-title mono ellipsis" title={inspect.title}>
                          {inspect.title}
                        </span>
                        <span className="small muted ellipsis">{inspect.subtitle}</span>
                      </div>
                      <button
                        type="button"
                        className="icon-btn tiny"
                        onClick={() => setInspect(null)}
                        aria-label="Close inspector"
                      >
                        ×
                      </button>
                    </div>

                    <div className="jsr-inspector-meta">
                      {inspect.detailNote && <div className="small">{inspect.detailNote}</div>}

                      {inspect.rawValue && (
                        <div className="jsr-inspector-val">
                          <code className="mono ellipsis grow">
                            {inspect.isSecret && !revealSecret ? "••••••••••••••••••••" : inspect.rawValue}
                          </code>
                          {inspect.isSecret && (
                            <button type="button" className="btn small" onClick={() => setRevealSecret((v) => !v)}>
                              {revealSecret ? "Hide" : "Reveal"}
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => {
                              navigator.clipboard.writeText(inspect.rawValue);
                              app.toast("Copied value");
                            }}
                          >
                            Copy
                          </button>
                        </div>
                      )}

                      {contextData && (
                        <div className="small muted ellipsis" title={contextData.url}>
                          Source: <span className="mono">{contextData.url}</span>
                          {contextData.referer ? (
                            <>
                              {" · "}Referer: <span className="mono">{contextData.referer}</span>
                            </>
                          ) : null}
                        </div>
                      )}

                      <div className="row gap-sm" style={{ flexWrap: "wrap" }}>
                        {inspect.endpointForReplay && (
                          <button
                            type="button"
                            className="btn small primary"
                            onClick={() => sendEndpointToReplay(inspect.endpointForReplay!)}
                          >
                            Send to Replay
                          </button>
                        )}
                        {(contextData?.history_id ?? inspect.historyId) != null && (
                          <>
                            <button
                              type="button"
                              className="btn small"
                              onClick={() => sendJsHistoryToReplay((contextData?.history_id ?? inspect.historyId)!)}
                            >
                              Open JS in Replay
                            </button>
                            <button
                              type="button"
                              className="btn small"
                              onClick={() => sendJsHistoryToOrganiser((contextData?.history_id ?? inspect.historyId)!)}
                            >
                              Send to Organiser
                            </button>
                          </>
                        )}
                        {inspect.findingId != null && (
                          <button type="button" className="btn small" onClick={() => app.openFinding(inspect.findingId!)}>
                            Open in Findings
                          </button>
                        )}
                      </div>
                    </div>

                    {inspect.sourcemapSources?.length ? (
                      <div className="js-code-box fill">
                        <div className="small muted" style={{ padding: "8px 10px" }}>
                          Reconstructed source files ({inspect.sourcemapSources.length}):
                        </div>
                        {inspect.sourcemapSources.map((s) => (
                          <div key={s} className="js-code-line">
                            <span className="js-code-text mono">{s}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="js-code-box fill">
                        {contextLoading ? (
                          <div className="empty">Formatting JS context…</div>
                        ) : contextData?.lines.length ? (
                          contextData.lines.map((line) => (
                            <div key={line.num} className={`js-code-line ${line.is_match ? "match" : ""}`}>
                              <span className="js-code-num js-num">{line.num}</span>
                              <span className="js-code-text mono">{line.text}</span>
                            </div>
                          ))
                        ) : (
                          <div className="empty">Source body unavailable for this entry.</div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </aside>
            </Split>
          </Split>
        </div>
      )}

      {/* Options Modal */}
      {optionsOpen && (
        <div className="modal-bg" onClick={() => setOptionsOpen(false)}>
          <div
            className="modal js-modal"
            role="dialog"
            aria-modal="true"
            aria-label="JS Analyzer Options"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="pane-head">
              <span>JS Analyzer Options (GAP · LinkFinder · JS Miner · Sinks)</span>
              <button type="button" className="btn small" onClick={() => setOptionsOpen(false)}>
                ×
              </button>
            </div>
            <div className="js-modal-body col gap">
              <div className="label">Active Extractors</div>
              <div className="js-opt-grid">
                <label className="check">
                  <input type="checkbox" checked={config.links} onChange={(e) => setConfig({ ...config, links: e.target.checked })} />
                  Endpoints &amp; Links (LinkFinder + GAP)
                </label>
                <label className="check">
                  <input type="checkbox" checked={config.params} onChange={(e) => setConfig({ ...config, params: e.target.checked })} />
                  Parameters &amp; Special Tags (GAP)
                </label>
                <label className="check">
                  <input type="checkbox" checked={config.words} onChange={(e) => setConfig({ ...config, words: e.target.checked })} />
                  Target Wordlist Dictionary (GAP Words)
                </label>
                <label className="check">
                  <input type="checkbox" checked={config.secrets} onChange={(e) => setConfig({ ...config, secrets: e.target.checked })} />
                  Secrets, Cloud URLs, Subdomains &amp; Maps (JS Miner)
                </label>
                <label className="check">
                  <input type="checkbox" checked={config.sinks} onChange={(e) => setConfig({ ...config, sinks: e.target.checked })} />
                  DOM XSS Sinks &amp; postMessage Audit
                </label>
                <label className="check">
                  <input type="checkbox" checked={config.include_inline} onChange={(e) => setConfig({ ...config, include_inline: e.target.checked })} />
                  Extract inline &lt;script&gt; blocks from HTML
                </label>
              </div>

              <div className="label">Findings &amp; Notifications</div>
              <div className="js-opt-grid">
                <label className="check">
                  <input type="checkbox" checked={config.sync_findings} onChange={(e) => setConfig({ ...config, sync_findings: e.target.checked })} />
                  Sync high-signal Secrets, Maps &amp; Sinks to Findings
                </label>
                <label className="check">
                  <input type="checkbox" checked={config.notify_endpoints} onChange={(e) => setConfig({ ...config, notify_endpoints: e.target.checked })} />
                  Notify when LinkFinder discovers new JS endpoints
                </label>
              </div>

              <label className="col" style={{ gap: 4 }}>
                <span className="label">Excluded Vendor / Script Patterns (comma-separated)</span>
                <textarea
                  className="input js-textarea mono"
                  rows={3}
                  value={excludePatternsText}
                  onChange={(e) => setExcludePatternsText(e.target.value)}
                />
              </label>

              <label className="col" style={{ gap: 4 }}>
                <span className="label">Excluded Static Asset Extensions (comma-separated)</span>
                <textarea
                  className="input js-textarea mono"
                  rows={2}
                  value={excludeExtsText}
                  onChange={(e) => setExcludeExtsText(e.target.value)}
                />
              </label>

              <div className="row gap" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="btn" onClick={() => setOptionsOpen(false)}>
                  Cancel
                </button>
                <button type="button" className="btn primary" onClick={saveOptions}>
                  Save &amp; Re-scan
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Analyze Local / Pasted JS Modal */}
      {analyzeOpen && (
        <div className="modal-bg" onClick={() => setAnalyzeOpen(false)}>
          <div
            className="modal js-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Analyze JavaScript"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="pane-head">
              <span>Analyze Local or Pasted JavaScript</span>
              <button type="button" className="btn small" onClick={() => setAnalyzeOpen(false)}>
                ×
              </button>
            </div>
            <div className="js-modal-body col gap">
              <label className="col" style={{ gap: 4 }}>
                <span className="label">Script URL</span>
                <input
                  className="input mono"
                  value={pasteUrl}
                  onChange={(e) => setPasteUrl(e.target.value)}
                  placeholder="https://app.example.com/static/app.js"
                />
              </label>
              <label className="col" style={{ gap: 4 }}>
                <span className="label">Originating Page / Referer (optional)</span>
                <input
                  className="input mono"
                  value={pasteReferer}
                  onChange={(e) => setPasteReferer(e.target.value)}
                  placeholder="https://app.example.com/dashboard"
                />
              </label>
              <div className="row gap">
                <span className="label grow">JavaScript Source</span>
                <label className="btn small" style={{ display: "inline-flex", alignItems: "center" }}>
                  Load .js file…
                  <input
                    type="file"
                    accept=".js,.mjs,.cjs,.jsx,.ts,.json,.txt"
                    style={{ display: "none" }}
                    onChange={(e) => onUploadJsFile(e.target.files?.[0] ?? null)}
                  />
                </label>
              </div>
              <textarea
                className="input js-textarea mono"
                rows={10}
                value={pasteBody}
                onChange={(e) => setPasteBody(e.target.value)}
                placeholder="Paste minified or formatted JavaScript here…"
              />
              <div className="row gap" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="btn" onClick={() => setAnalyzeOpen(false)}>
                  Cancel
                </button>
                <button type="button" className="btn primary" disabled={analyzingPaste} onClick={submitAnalyzeScript}>
                  {analyzingPaste ? "Analyzing…" : "Run LinkFinder + GAP + JS Miner + Sinks"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <Menu menu={menu} close={close} />
    </div>
  );
}
