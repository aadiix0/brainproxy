// Pure UI state, event, filtering, and export helpers for the Target › JS workspace.

import type {
  JsDomainSummary,
  JsEndpointItem,
  JsFileRecord,
  JsFindingItem,
  JsParamItem,
  JsWordItem,
} from "./jsReconEngine.ts";

export type JsWorkspaceMode = "recon" | "security";
export type JsReconSubTab = "endpoints" | "params" | "words" | "sourcemaps";
export type JsSecuritySubTab = "all" | "secret" | "cloud_sub" | "dom_sink" | "postmessage";

export interface JsFocusTarget {
  historyId?: number;
  fileId?: number;
  mode?: JsWorkspaceMode;
  securitySub?: JsSecuritySubTab;
  byteOffset?: number;
  host?: string;
}

export const SHOW_JS_RECON = "brainproxy:show-js-recon";

export function dispatchShowJsRecon(detail: JsFocusTarget): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<JsFocusTarget>(SHOW_JS_RECON, { detail }));
  }
}

export const SUSPECTED_TAG_OPTIONS: readonly { id: string; label: string }[] = [
  { id: "redirect", label: "Redirect" },
  { id: "ssrf", label: "SSRF" },
  { id: "idor", label: "IDOR" },
  { id: "lfi", label: "LFI / Path" },
  { id: "xss", label: "XSS" },
  { id: "sqli", label: "SQLi" },
  { id: "rce", label: "RCE" },
  { id: "auth", label: "Auth / Debug" },
];

export interface AggregatedEndpoint {
  key: string;
  value: string;
  kind: string;
  http_method: string | null;
  sources: string;
  occurrences: number;
  fileCount: number;
  sample: JsEndpointItem;
}

/** Merges identical endpoint values across multiple JS files when viewing a whole domain. */
export function aggregateEndpoints(items: readonly JsEndpointItem[]): AggregatedEndpoint[] {
  const byValue = new Map<string, { item: JsEndpointItem; files: Set<number>; occ: number; sources: Set<string>; method: string | null }>();
  for (const it of items) {
    const cur = byValue.get(it.value);
    if (!cur) {
      byValue.set(it.value, {
        item: it,
        files: new Set([it.js_file_id]),
        occ: it.occurrences,
        sources: new Set(it.sources === "both" ? ["linkfinder", "gap"] : [it.sources]),
        method: it.http_method,
      });
    } else {
      cur.files.add(it.js_file_id);
      cur.occ += it.occurrences;
      if (it.sources === "both") {
        cur.sources.add("linkfinder");
        cur.sources.add("gap");
      } else {
        cur.sources.add(it.sources);
      }
      if (!cur.method && it.http_method) cur.method = it.http_method;
    }
  }
  return [...byValue.entries()].map(([value, d]) => ({
    key: `${d.item.js_file_id}:${value}`,
    value,
    kind: d.item.kind,
    http_method: d.method,
    sources: d.sources.has("linkfinder") && d.sources.has("gap") ? "both" : [...d.sources][0] || "gap",
    occurrences: d.occ,
    fileCount: d.files.size,
    sample: d.item,
  }));
}

export interface AggregatedParam {
  key: string;
  name: string;
  contexts: string[];
  suspected_tags: string[];
  occurrences: number;
  fileCount: number;
  sample: JsParamItem;
}

/** Merges identical parameter names across files and contexts for a clean GAP-style overview. */
export function aggregateParams(items: readonly JsParamItem[]): AggregatedParam[] {
  const byName = new Map<
    string,
    { item: JsParamItem; contexts: Set<string>; tags: Set<string>; files: Set<number>; occ: number }
  >();
  for (const it of items) {
    const cur = byName.get(it.name);
    if (!cur) {
      byName.set(it.name, {
        item: it,
        contexts: new Set([it.context]),
        tags: new Set(it.suspected_tags),
        files: new Set([it.js_file_id]),
        occ: it.occurrences,
      });
    } else {
      cur.contexts.add(it.context);
      for (const t of it.suspected_tags) cur.tags.add(t);
      cur.files.add(it.js_file_id);
      cur.occ += it.occurrences;
    }
  }
  return [...byName.entries()]
    .map(([name, d]) => ({
      key: name,
      name,
      contexts: [...d.contexts].sort(),
      suspected_tags: [...d.tags],
      occurrences: d.occ,
      fileCount: d.files.size,
      sample: d.item,
    }))
    .sort((a, b) => Number(b.suspected_tags.length > 0) - Number(a.suspected_tags.length > 0) || b.occurrences - a.occurrences || a.name.localeCompare(b.name));
}

export function filterSecurityFindings(items: readonly JsFindingItem[], sub: JsSecuritySubTab): JsFindingItem[] {
  if (sub === "all") return items.filter((f) => f.category !== "sourcemap");
  if (sub === "secret") return items.filter((f) => f.category === "secret");
  if (sub === "cloud_sub") return items.filter((f) => f.category === "cloud" || f.category === "subdomain");
  if (sub === "dom_sink") return items.filter((f) => f.category === "dom_sink");
  return items.filter((f) => f.category === "postmessage");
}

export function formatSourcesBadge(sources: string): string {
  if (sources === "both") return "LinkFinder · GAP";
  if (sources === "linkfinder") return "LinkFinder";
  return "GAP";
}

export function severityRank(sev: string): number {
  switch (sev.toLowerCase()) {
    case "critical":
      return 4;
    case "high":
      return 3;
    case "medium":
      return 2;
    case "low":
      return 1;
    default:
      return 0;
  }
}

export function severityLabel(sev: string): string {
  switch (sev.toLowerCase()) {
    case "critical":
      return "Critical";
    case "high":
      return "High";
    case "medium":
      return "Medium";
    case "low":
      return "Low";
    default:
      return "Info";
  }
}

export function categoryLabel(cat: string): string {
  switch (cat) {
    case "secret":
      return "Secret";
    case "cloud":
      return "Cloud URL";
    case "subdomain":
      return "Subdomain";
    case "sourcemap":
      return "Source Map";
    case "dom_sink":
      return "DOM Sink";
    case "postmessage":
      return "postMessage";
    default:
      return cat;
  }
}

export function exportEndpointsText(items: readonly AggregatedEndpoint[]): string {
  return [...new Set(items.map((e) => e.value))].join("\n");
}

export function exportParamsWordlist(items: readonly AggregatedParam[], specialOnly = false): string {
  const filtered = specialOnly ? items.filter((p) => p.suspected_tags.length > 0) : items;
  return [...new Set(filtered.map((p) => p.name))].join("\n");
}

export function exportWordsText(items: readonly JsWordItem[]): string {
  return items.map((w) => w.word).join("\n");
}

export function sumDomainTotals(domains: readonly JsDomainSummary[]): {
  files: number;
  endpoints: number;
  params: number;
  specialParams: number;
  secrets: number;
  sinks: number;
} {
  let files = 0;
  let endpoints = 0;
  let params = 0;
  let specialParams = 0;
  let secrets = 0;
  let sinks = 0;
  for (const d of domains) {
    files += d.file_count;
    endpoints += d.endpoint_count;
    params += d.param_count;
    specialParams += d.special_param_count;
    secrets += d.secret_count;
    sinks += d.sink_count;
  }
  return { files, endpoints, params, specialParams, secrets, sinks };
}

export function fileDisplayName(f: Pick<JsFileRecord, "path" | "is_inline" | "inline_index">): string {
  const base = f.path || "/";
  return f.is_inline ? `${base} <inline #${f.inline_index || 1}>` : base;
}

export function triggerTextDownload(filename: string, content: string, mime = "text/plain;charset=utf-8"): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
