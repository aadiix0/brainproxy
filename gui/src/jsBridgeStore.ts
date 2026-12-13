// In-memory project store for the Vite dev bridge when the native Rust CLI binary is absent.
// Runs the real TypeScript static analysis engine (`jsReconEngine.ts`) over captured or imported JS.

import { createHash } from "node:crypto";
import {
  analyzeScriptText,
  decodeInlineSourcemapSources,
  defaultJsConfig,
  extractInlineScripts,
  formatJsContextLines,
  isVendorScript,
  maskSecretPreview,
  type JsConfig,
  type JsDomainSummary,
  type JsEndpointItem,
  type JsFileRecord,
  type JsFindingItem,
  type JsParamItem,
  type JsScanAlert,
  type JsScanReport,
  type JsWordItem,
} from "./views/jsReconEngine.ts";

interface StoredJsBody {
  content: string;
  referer: string | null;
}

interface ProjectJsState {
  config: JsConfig;
  nextFileId: number;
  nextRowId: number;
  watermark: number;
  files: JsFileRecord[];
  bodies: Map<number, StoredJsBody>;
  endpoints: JsEndpointItem[];
  params: JsParamItem[];
  words: Map<number, { word: string; occurrences: number }[]>;
  findings: JsFindingItem[];
}

export interface BridgeHistoryEntry {
  id: number;
  host: string;
  method: string;
  url: string;
  status: number | null;
  resp_content_type: string | null;
  requestRaw: string;
  responseRaw: string;
}

const projectStates = new Map<string, ProjectJsState>();

function getState(project: string): ProjectJsState {
  let s = projectStates.get(project);
  if (!s) {
    s = {
      config: defaultJsConfig(),
      nextFileId: 1,
      nextRowId: 1,
      watermark: 0,
      files: [],
      bodies: new Map(),
      endpoints: [],
      params: [],
      words: new Map(),
      findings: [],
    };
    projectStates.set(project, s);
  }
  return s;
}

function parseHeadersMap(rawRequest: string): Record<string, string> {
  const out: Record<string, string> = {};
  const head = rawRequest.split(/\r?\n\r?\n/, 1)[0] ?? "";
  for (const line of head.split(/\r?\n/).slice(1)) {
    const idx = line.indexOf(":");
    if (idx > 0) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return out;
}

function responseBodyOf(rawResponse: string): string {
  const idx = rawResponse.indexOf("\r\n\r\n");
  if (idx >= 0) return rawResponse.slice(idx + 4);
  const idx2 = rawResponse.indexOf("\n\n");
  return idx2 >= 0 ? rawResponse.slice(idx2 + 2) : "";
}

function isJsOrJson(path: string, ct: string | null): boolean {
  const c = (ct ?? "").toLowerCase();
  if (c.includes("javascript") || c.includes("ecmascript") || c.includes("application/json")) return true;
  const p = path.toLowerCase();
  return p.endsWith(".js") || p.endsWith(".mjs") || p.endsWith(".cjs") || p.endsWith(".jsx") || p.endsWith(".json");
}

function isHtml(path: string, ct: string | null): boolean {
  const c = (ct ?? "").toLowerCase();
  if (c.includes("text/html") || c.includes("application/xhtml")) return true;
  const p = path.toLowerCase();
  return p.endsWith(".html") || p.endsWith(".htm");
}

function ingestScript(
  state: ProjectJsState,
  opts: {
    historyId: number;
    url: string;
    referer: string | null;
    contentType: string | null;
    status: number | null;
    isInline: boolean;
    inlineIndex: number;
    body: string;
    reqHeaders: Record<string, string> | null;
  },
): { endpoints: number; params: number; findings: number; alerts: JsScanAlert[] } {
  let scheme = "https";
  let host = "example.test";
  let port = 443;
  let path = "/";
  let query: string | null = null;
  try {
    const u = new URL(opts.url);
    scheme = u.protocol.replace(/:$/, "");
    host = u.hostname;
    port = u.port ? Number(u.port) : scheme === "http" ? 80 : 443;
    path = u.pathname || "/";
    query = u.search ? u.search.slice(1) : null;
  } catch {
    /* keep defaults */
  }

  // Remove previous analysis for same (historyId, isInline, inlineIndex).
  const existing = state.files.find(
    (f) => f.history_id === opts.historyId && f.is_inline === opts.isInline && f.inline_index === opts.inlineIndex,
  );
  if (existing) {
    state.files = state.files.filter((f) => f.id !== existing.id);
    state.endpoints = state.endpoints.filter((e) => e.js_file_id !== existing.id);
    state.params = state.params.filter((p) => p.js_file_id !== existing.id);
    state.findings = state.findings.filter((f) => f.js_file_id !== existing.id);
    state.words.delete(existing.id);
    state.bodies.delete(existing.id);
  }

  const analysis = analyzeScriptText(opts.body, opts.url, host, query, opts.reqHeaders, state.config);
  const sha = createHash("sha256").update(opts.body, "utf8").digest("hex");
  const vendor = isVendorScript(opts.url, state.config);
  const fileId = state.nextFileId++;

  const specialParams = analysis.params.filter((p) => p.suspected_tags.length > 0).length;
  const secretCount = analysis.findings.filter((f) => ["secret", "cloud", "subdomain", "sourcemap"].includes(f.category)).length;
  const sinkCount = analysis.findings.filter((f) => ["dom_sink", "postmessage"].includes(f.category)).length;

  const fileRec: JsFileRecord = {
    id: fileId,
    history_id: opts.historyId,
    scheme,
    host,
    port,
    url: opts.url,
    path,
    referer: opts.referer,
    content_type: opts.contentType,
    status: opts.status,
    body_sha256: sha,
    is_inline: opts.isInline,
    inline_index: opts.inlineIndex,
    is_vendor: vendor,
    byte_length: Buffer.byteLength(opts.body, "utf8"),
    endpoint_count: analysis.endpoints.length,
    param_count: analysis.params.length,
    special_param_count: specialParams,
    word_count: analysis.words.length,
    secret_count: secretCount,
    sink_count: sinkCount,
    analyzed_at: new Date().toISOString(),
  };

  state.files.push(fileRec);
  state.bodies.set(fileId, { content: opts.body, referer: opts.referer });

  for (const ep of analysis.endpoints) {
    state.endpoints.push({
      id: state.nextRowId++,
      js_file_id: fileId,
      value: ep.value,
      kind: ep.kind,
      http_method: ep.http_method,
      sources: ep.sources,
      byte_offset: ep.byte_offset,
      occurrences: ep.occurrences,
      file_url: opts.url,
      file_path: path,
      host,
      scheme,
      port,
      referer: opts.referer,
      history_id: opts.historyId,
    });
  }

  for (const p of analysis.params) {
    state.params.push({
      id: state.nextRowId++,
      js_file_id: fileId,
      name: p.name,
      context: p.context,
      suspected_tags: p.suspected_tags,
      sources: p.sources,
      byte_offset: p.byte_offset,
      occurrences: p.occurrences,
      file_url: opts.url,
      file_path: path,
      host,
      referer: opts.referer,
      history_id: opts.historyId,
    });
  }

  state.words.set(fileId, analysis.words);

  const alerts: JsScanAlert[] = [];
  for (const f of analysis.findings) {
    const preview = maskSecretPreview(f.category, f.match_value);
    state.findings.push({
      id: state.nextRowId++,
      js_file_id: fileId,
      category: f.category,
      rule_id: f.rule_id,
      rule_name: f.rule_name,
      severity: f.severity,
      confidence: f.confidence,
      entropy: f.entropy,
      match_value: f.match_value,
      match_preview: preview,
      detail_note: f.detail_note,
      byte_offset: f.byte_offset,
      finding_id: null,
      file_url: opts.url,
      file_path: path,
      host,
      referer: opts.referer,
      history_id: opts.historyId,
    });
    if (!vendor && (f.severity === "high" || f.severity === "medium") && alerts.length < 20) {
      alerts.push({
        file_id: fileId,
        url: opts.url,
        category: f.category,
        rule_name: f.rule_name,
        severity: f.severity,
        match_preview: preview,
        byte_offset: f.byte_offset,
      });
    }
  }

  if (state.config.notify_endpoints && !vendor && analysis.endpoints.length > 0 && alerts.length < 20) {
    alerts.push({
      file_id: fileId,
      url: opts.url,
      category: "endpoint",
      rule_name: `${analysis.endpoints.length} JS endpoint(s) discovered`,
      severity: "info",
      match_preview: analysis.endpoints[0].value,
      byte_offset: analysis.endpoints[0].byte_offset,
    });
  }

  return {
    endpoints: analysis.endpoints.length,
    params: analysis.params.length,
    findings: analysis.findings.length,
    alerts,
  };
}

function flagValue(args: string[], name: string): string | null {
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const idx = args.indexOf(name);
  if (idx >= 0 && idx + 1 < args.length && !args[idx + 1].startsWith("--")) return args[idx + 1];
  return null;
}

export function handleBridgeJsCli(
  args: string[],
  project: string,
  stdinText: string,
  historyEntries: readonly BridgeHistoryEntry[],
  recordManualHistory: (url: string, referer: string | null, body: string) => number,
): any {
  const cmd = args.join(" ");
  const pos = args.filter((a) => !a.startsWith("-"));
  const sub2 = pos[1] || "";
  const sub3 = pos[2] || "";
  const state = getState(project);

  if (sub2 === "config" && sub3 === "get") {
    return { ok: true, command: cmd, data: state.config };
  }
  if (sub2 === "config" && sub3 === "set") {
    try {
      const parsed = JSON.parse(stdinText) as Partial<JsConfig>;
      state.config = { ...defaultJsConfig(), ...parsed };
      return { ok: true, command: cmd, data: state.config };
    } catch (e) {
      return { ok: false, command: cmd, error: { kind: "invalid_input", message: String(e) } };
    }
  }

  if (sub2 === "analyze") {
    const url = flagValue(args, "--url") || "";
    const referer = flagValue(args, "--referer");
    if (!url) {
      return { ok: false, command: cmd, error: { kind: "invalid_input", message: "Missing --url for js analyze." } };
    }
    try {
      new URL(url);
    } catch {
      return { ok: false, command: cmd, error: { kind: "invalid_input", message: `Invalid URL: ${url}` } };
    }
    const hid = recordManualHistory(url, referer, stdinText);
    const reqHeaders = referer ? { Referer: referer } : null;
    const res = ingestScript(state, {
      historyId: hid,
      url,
      referer,
      contentType: "application/javascript",
      status: 200,
      isInline: false,
      inlineIndex: 0,
      body: stdinText,
      reqHeaders,
    });
    const report: JsScanReport = {
      scanned_history: 1,
      files_analyzed: 1,
      endpoints_found: res.endpoints,
      params_found: res.params,
      findings_found: res.findings,
      synced_findings: 0,
      alerts: res.alerts,
    };
    return { ok: true, command: cmd, data: report };
  }

  if (sub2 === "scan") {
    const rescan = args.includes("--rescan");
    const hostFilter = flagValue(args, "--host");
    const histIdStr = flagValue(args, "--history-id");
    const histIdFilter = histIdStr ? Number(histIdStr) : null;
    const minId = rescan || histIdFilter != null ? 0 : state.watermark;

    if (rescan && !hostFilter && histIdFilter == null) {
      // Re-analyze all existing scripts (both history entries and manually imported bodies).
      const prevFiles = [...state.files];
      const prevBodies = new Map(state.bodies);
      state.files = [];
      state.endpoints = [];
      state.params = [];
      state.findings = [];
      state.words.clear();
      state.bodies.clear();
      const report: JsScanReport = {
        scanned_history: prevFiles.length,
        files_analyzed: 0,
        endpoints_found: 0,
        params_found: 0,
        findings_found: 0,
        synced_findings: 0,
        alerts: [],
      };
      for (const f of prevFiles) {
        const b = prevBodies.get(f.id);
        if (!b) continue;
        const r = ingestScript(state, {
          historyId: f.history_id,
          url: f.url,
          referer: f.referer,
          contentType: f.content_type,
          status: f.status,
          isInline: f.is_inline,
          inlineIndex: f.inline_index,
          body: b.content,
          reqHeaders: f.referer ? { Referer: f.referer } : null,
        });
        report.files_analyzed += 1;
        report.endpoints_found += r.endpoints;
        report.params_found += r.params;
        report.findings_found += r.findings;
        report.alerts.push(...r.alerts.slice(0, Math.max(0, 20 - report.alerts.length)));
      }
      return { ok: true, command: cmd, data: report };
    }

    const candidates = historyEntries.filter(
      (h) =>
        h.id > minId &&
        (!hostFilter || h.host === hostFilter) &&
        (histIdFilter == null || h.id === histIdFilter),
    );
    const report: JsScanReport = {
      scanned_history: candidates.length,
      files_analyzed: 0,
      endpoints_found: 0,
      params_found: 0,
      findings_found: 0,
      synced_findings: 0,
      alerts: [],
    };
    let maxId = state.watermark;
    for (const h of candidates) {
      maxId = Math.max(maxId, h.id);
      const body = responseBodyOf(h.responseRaw);
      if (!body) continue;
      let path = "/";
      try {
        path = new URL(h.url).pathname;
      } catch {
        /* ignore */
      }
      const reqHeaders = parseHeadersMap(h.requestRaw);
      const referer = Object.entries(reqHeaders).find(([k]) => k.toLowerCase() === "referer")?.[1] ?? null;
      const scripts: { isInline: boolean; idx: number; text: string }[] = [];
      if (isJsOrJson(path, h.resp_content_type)) {
        scripts.push({ isInline: false, idx: 0, text: body });
      } else if (state.config.include_inline && isHtml(path, h.resp_content_type)) {
        extractInlineScripts(body).forEach((text, i) => scripts.push({ isInline: true, idx: i + 1, text }));
      }
      for (const sc of scripts) {
        const r = ingestScript(state, {
          historyId: h.id,
          url: h.url,
          referer,
          contentType: h.resp_content_type,
          status: h.status,
          isInline: sc.isInline,
          inlineIndex: sc.idx,
          body: sc.text,
          reqHeaders,
        });
        report.files_analyzed += 1;
        report.endpoints_found += r.endpoints;
        report.params_found += r.params;
        report.findings_found += r.findings;
        report.alerts.push(...r.alerts.slice(0, Math.max(0, 20 - report.alerts.length)));
      }
    }
    if (!hostFilter && histIdFilter == null) state.watermark = maxId;
    return { ok: true, command: cmd, data: report };
  }

  const hideVendor = args.includes("--hide-vendor");
  const includeInlineArg = flagValue(args, "--include-inline");
  const includeInline = includeInlineArg == null ? true : includeInlineArg !== "false";
  const host = flagValue(args, "--host");
  const fileIdStr = flagValue(args, "--file-id");
  const fileId = fileIdStr ? Number(fileIdStr) : null;
  const search = (flagValue(args, "--search") || "").toLowerCase();

  const visibleFileIds = new Set(
    state.files
      .filter((f) => (!hideVendor || !f.is_vendor) && (includeInline || !f.is_inline))
      .map((f) => f.id),
  );

  if (sub2 === "summary") {
    const files = state.files.filter((f) => visibleFileIds.has(f.id));
    const domainMap = new Map<string, JsDomainSummary>();
    for (const f of files) {
      const def = (f.scheme === "http" && f.port === 80) || (f.scheme === "https" && f.port === 443);
      const origin = `${f.scheme}://${f.host}${def ? "" : `:${f.port}`}`;
      const cur = domainMap.get(origin) ?? {
        origin,
        scheme: f.scheme,
        host: f.host,
        port: f.port,
        file_count: 0,
        endpoint_count: 0,
        param_count: 0,
        special_param_count: 0,
        secret_count: 0,
        sink_count: 0,
      };
      cur.file_count += 1;
      cur.endpoint_count += f.endpoint_count;
      cur.param_count += f.param_count;
      cur.special_param_count += f.special_param_count;
      cur.secret_count += f.secret_count;
      cur.sink_count += f.sink_count;
      domainMap.set(origin, cur);
    }
    const domains = [...domainMap.values()].sort((a, b) => a.origin.localeCompare(b.origin));
    return { ok: true, command: cmd, data: { domains, files } };
  }

  if (sub2 === "endpoints") {
    const items = state.endpoints.filter(
      (e) =>
        visibleFileIds.has(e.js_file_id) &&
        (!host || e.host === host) &&
        (fileId == null || e.js_file_id === fileId) &&
        (!search || e.value.toLowerCase().includes(search) || e.file_path.toLowerCase().includes(search)),
    );
    return { ok: true, command: cmd, data: { items } };
  }

  if (sub2 === "params") {
    const specialOnly = args.includes("--special-only");
    const tag = (flagValue(args, "--tag") || "").toLowerCase();
    const items = state.params.filter(
      (p) =>
        visibleFileIds.has(p.js_file_id) &&
        (!host || p.host === host) &&
        (fileId == null || p.js_file_id === fileId) &&
        (!specialOnly || p.suspected_tags.length > 0) &&
        (!tag || p.suspected_tags.includes(tag)) &&
        (!search || p.name.toLowerCase().includes(search) || p.file_path.toLowerCase().includes(search)),
    );
    return { ok: true, command: cmd, data: { items } };
  }

  if (sub2 === "words") {
    const minLen = Number(flagValue(args, "--min-len") || 3);
    const agg = new Map<string, { occ: number; files: Set<number> }>();
    for (const f of state.files) {
      if (!visibleFileIds.has(f.id)) continue;
      if (host && f.host !== host) continue;
      if (fileId != null && f.id !== fileId) continue;
      for (const w of state.words.get(f.id) ?? []) {
        if (w.word.length < minLen) continue;
        if (search && !w.word.toLowerCase().includes(search)) continue;
        const cur = agg.get(w.word) ?? { occ: 0, files: new Set() };
        cur.occ += w.occurrences;
        cur.files.add(f.id);
        agg.set(w.word, cur);
      }
    }
    const items: JsWordItem[] = [...agg.entries()]
      .map(([word, d]) => ({ word, occurrences: d.occ, files: d.files.size }))
      .sort((a, b) => b.occurrences - a.occurrences || a.word.localeCompare(b.word));
    return { ok: true, command: cmd, data: { items } };
  }

  if (sub2 === "findings") {
    const category = flagValue(args, "--category");
    const severity = flagValue(args, "--severity");
    const items = state.findings.filter(
      (f) =>
        visibleFileIds.has(f.js_file_id) &&
        (!host || f.host === host) &&
        (fileId == null || f.js_file_id === fileId) &&
        (!category || f.category === category) &&
        (!severity || f.severity === severity) &&
        (!search ||
          f.rule_name.toLowerCase().includes(search) ||
          f.match_value.toLowerCase().includes(search) ||
          f.detail_note.toLowerCase().includes(search)),
    );
    return { ok: true, command: cmd, data: { items } };
  }

  if (sub2 === "context") {
    const fid = Number(sub3) || 0;
    const offset = Number(flagValue(args, "--offset") || 0);
    const file = state.files.find((f) => f.id === fid);
    const body = state.bodies.get(fid);
    if (!file || !body) {
      return { ok: false, command: cmd, error: { kind: "not_found", message: `JS file ${fid} not found.` } };
    }
    const formatted = formatJsContextLines(body.content, offset, 1200);
    return {
      ok: true,
      command: cmd,
      data: {
        file_id: file.id,
        history_id: file.history_id,
        url: file.url,
        referer: file.referer,
        is_inline: file.is_inline,
        match_line: formatted.match_line,
        lines: formatted.lines,
      },
    };
  }

  if (sub2 === "sourcemap") {
    const mapUrl = sub3 || "";
    if (mapUrl.startsWith("data:")) {
      const sources = decodeInlineSourcemapSources(mapUrl) ?? [];
      return { ok: true, command: cmd, data: { url: mapUrl, fetched: false, sources } };
    }
    return {
      ok: true,
      command: cmd,
      data: {
        url: mapUrl,
        fetched: false,
        sources: [],
        note: "External .js.map fetching requires the native Rust CLI binary (guarded by engagement scope).",
      },
    };
  }

  if (sub2 === "dump") {
    const files = state.files
      .filter((f) => visibleFileIds.has(f.id) && (!host || f.host === host))
      .map((f) => ({
        id: f.id,
        host: f.host,
        path: f.path,
        url: f.url,
        is_inline: f.is_inline,
        content: state.bodies.get(f.id)?.content ?? "",
      }));
    return { ok: true, command: cmd, data: { count: files.length, files } };
  }

  return { ok: true, command: cmd, data: {} };
}
