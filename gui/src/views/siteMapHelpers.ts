// Pure helpers for Site map: color highlights with custom title labels (stored in history.tags),
// unified multi-tool Issues aggregation (Scanner, JS Recon / LinkFinder, Access Control, OOB),
// and persistent layout/view preferences.

import { ORGANISER_COLORS } from "./organiser.ts";
import { highlightColorArgs, highlightColorFromTags, withHighlightColor, type TrafficHighlightColor } from "./trafficActions.ts";
import type { JsFileRecord, JsFindingItem } from "./jsReconEngine.ts";

export const SITEMAP_TITLE_PREFIX = "hl-title:";
export const MAX_HIGHLIGHT_TITLE = 48;

export type SiteMapViewMode = "contents" | "split";
export type SiteMapSingleTab = "contents" | "issues";
export type SiteMapDrawerPanel = "inspector" | "notes";
export type SiteMapDrawerDock = "closed" | "tabs" | "stacked";

export interface SiteMapPrefs {
  viewMode: SiteMapViewMode;
  singleTab: SiteMapSingleTab;
  treeCollapsed: boolean;
  drawerDock: SiteMapDrawerDock;
  drawerPanel: SiteMapDrawerPanel;
  drawerWidth: number;
  showTreeBadges: boolean;
  onlyIssueNodes: boolean;
}

export const DEFAULT_SITEMAP_PREFS: SiteMapPrefs = {
  viewMode: "contents",
  singleTab: "contents",
  treeCollapsed: false,
  drawerDock: "closed",
  drawerPanel: "inspector",
  drawerWidth: 340,
  showTreeBadges: false,
  onlyIssueNodes: false,
};

const SITEMAP_PREFS_KEY = "brainproxy.sitemap.prefs.v1";

/** Normalizes persisted Site map view modes (legacy `"issues"` upgrades cleanly to `"split"`). */
export function normalizeSiteMapViewMode(raw: unknown): SiteMapViewMode {
  return raw === "split" || raw === "issues" ? "split" : "contents";
}

export function normalizeSiteMapPrefs(raw: Partial<SiteMapPrefs> | null | undefined): SiteMapPrefs {
  const p = raw ?? {};
  return {
    viewMode: normalizeSiteMapViewMode(p.viewMode),
    singleTab: p.singleTab === "issues" ? "issues" : "contents",
    treeCollapsed: typeof p.treeCollapsed === "boolean" ? p.treeCollapsed : false,
    drawerDock: p.drawerDock === "tabs" || p.drawerDock === "stacked" ? p.drawerDock : "closed",
    drawerPanel: p.drawerPanel === "notes" ? "notes" : "inspector",
    drawerWidth:
      typeof p.drawerWidth === "number" && Number.isFinite(p.drawerWidth)
        ? Math.max(240, Math.min(640, Math.round(p.drawerWidth)))
        : 340,
    showTreeBadges: typeof p.showTreeBadges === "boolean" ? p.showTreeBadges : false,
    onlyIssueNodes: typeof p.onlyIssueNodes === "boolean" ? p.onlyIssueNodes : false,
  };
}

export function loadSiteMapPrefs(): SiteMapPrefs {
  try {
    const raw = localStorage.getItem(SITEMAP_PREFS_KEY);
    if (!raw) return DEFAULT_SITEMAP_PREFS;
    return normalizeSiteMapPrefs(JSON.parse(raw));
  } catch {
    return DEFAULT_SITEMAP_PREFS;
  }
}

export function saveSiteMapPrefs(prefs: SiteMapPrefs): void {
  try {
    localStorage.setItem(SITEMAP_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore storage unavailable */
  }
}

export type TargetCollapsibleTab = "map" | "js";

export interface TargetExpandedState {
  map: boolean;
  js: boolean;
}

const TARGET_EXPANDED_KEY = "brainproxy.target.filters_expanded.v1";

export const DEFAULT_TARGET_EXPANDED: TargetExpandedState = {
  map: false,
  js: false,
};

export function loadTargetExpanded(): TargetExpandedState {
  try {
    const raw = localStorage.getItem(TARGET_EXPANDED_KEY);
    if (!raw) return DEFAULT_TARGET_EXPANDED;
    const p = JSON.parse(raw);
    return {
      map: typeof p.map === "boolean" ? p.map : false,
      js: typeof p.js === "boolean" ? p.js : false,
    };
  } catch {
    return DEFAULT_TARGET_EXPANDED;
  }
}

export function saveTargetExpanded(state: TargetExpandedState): void {
  try {
    localStorage.setItem(TARGET_EXPANDED_KEY, JSON.stringify(state));
  } catch {
    /* ignore storage unavailable */
  }
}

export type SiteMapLeafKind =
  | "js"
  | "css"
  | "php"
  | "jsp"
  | "asp"
  | "aspx"
  | "html"
  | "json"
  | "xml"
  | "png"
  | "jpg"
  | "gif"
  | "svg"
  | "pdf"
  | "api"
  | "auth"
  | "asset"
  | "page";

const EXT_MATCHERS: ReadonlyArray<readonly [RegExp, SiteMapLeafKind]> = [
  [/\.(m?js|cjs|jsx|tsx?|js\.map|map)$/i, "js"],
  [/\.(css|scss|sass|less)$/i, "css"],
  [/\.(php[34578]?|phtml)$/i, "php"],
  [/\.(jspx?|jsf)$/i, "jsp"],
  [/\.(aspx|ashx|asmx|axd)$/i, "aspx"],
  [/\.(asp|asa)$/i, "asp"],
  [/\.(s?html?|xhtml)$/i, "html"],
  [/\.(json[lp]?|webmanifest)$/i, "json"],
  [/\.(xml|xslt?|xsd|rss|atom)$/i, "xml"],
  [/\.png$/i, "png"],
  [/\.(jpe?g|jpe|jfif)$/i, "jpg"],
  [/\.gif$/i, "gif"],
  [/\.svgz?$/i, "svg"],
  [/\.pdf$/i, "pdf"],
];
const ASSET_EXT_RE = /\.(webp|avif|ico|bmp|tiff?|woff2?|ttf|eot|otf|mp4|webm|mp3|wav|ogg|zip|gz|tar)$/i;
const API_EXT_RE = /\.(ya?ml|graphql|gql|proto)$/i;
const AUTH_SEG_RE = /(?:^|\/)(login|signin|sign-in|signup|sign-up|register|auth|oauth2?|oidc|sso|token|tokens|session|logout|signout|admin|password|reset|verify|mfa|2fa|jwt|callback)(?:$|\/|\.)/i;
const API_PATH_RE = /(?:^|\/)(api|v[1-9]\d*|graphql|gql|rpc|rest|ajax|webhook|webhooks)(?:$|\/)/i;
const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Classifies a leaf Site map node into a color-coded resource type for its tree icon. */
export function classifyLeafResource(
  path: string,
  name: string,
  methods?: Iterable<string>,
): SiteMapLeafKind {
  const cleanName = (name || "").split(/[?#]/, 1)[0].trim();
  const cleanPath = (path || "").split(/[?#]/, 1)[0].trim();

  for (const [re, kind] of EXT_MATCHERS) {
    if (re.test(cleanName) || re.test(cleanPath)) return kind;
  }
  if (ASSET_EXT_RE.test(cleanName) || ASSET_EXT_RE.test(cleanPath)) return "asset";
  if (AUTH_SEG_RE.test(cleanPath) || AUTH_SEG_RE.test(cleanName)) return "auth";
  if (API_EXT_RE.test(cleanName) || API_PATH_RE.test(cleanPath)) return "api";
  if (methods) {
    for (const m of methods) {
      if (MUTATION_METHODS.has(m.toUpperCase())) return "api";
    }
  }
  return "page";
}

export interface SiteMapTreeNodeLike {
  key: string;
  origin: string;
  path: string;
  name: string;
  risk: number;
  children: Map<string, SiteMapTreeNodeLike>;
}

/** Filters a Site map tree by substring query and/or issue presence, keeping matching ancestor chains. */
export function filterSiteMapTree<T extends SiteMapTreeNodeLike>(
  roots: T[],
  opts: { query: string; onlyIssues: boolean },
): { roots: T[]; forceExpand: boolean } {
  const q = opts.query.trim().toLowerCase();
  const onlyIssues = opts.onlyIssues;
  if (!q && !onlyIssues) {
    return { roots, forceExpand: false };
  }

  const visit = (node: T): T | null => {
    const filteredKids = new Map<string, T>();
    for (const [seg, child] of node.children.entries()) {
      const kept = visit(child as T);
      if (kept) filteredKids.set(seg, kept);
    }

    const textHit =
      !q ||
      node.name.toLowerCase().includes(q) ||
      node.path.toLowerCase().includes(q) ||
      node.origin.toLowerCase().includes(q);
    const issueHit = !onlyIssues || node.risk >= 0;

    if (filteredKids.size > 0 || (textHit && issueHit)) {
      return {
        ...node,
        children: filteredKids,
      };
    }
    return null;
  };

  const out: T[] = [];
  for (const r of roots) {
    const kept = visit(r);
    if (kept) out.push(kept);
  }
  return { roots: out, forceExpand: q.length > 0 };
}

/** Collects keys of all root and nested branch nodes that have children. */
export function collectBranchKeys<T extends SiteMapTreeNodeLike>(roots: T[]): {
  rootKeys: string[];
  nestedBranchKeys: string[];
} {
  const rootKeys: string[] = [];
  const nestedBranchKeys: string[] = [];

  const walk = (node: T, depth: number) => {
    if (node.children.size === 0) return;
    if (depth === 0) rootKeys.push(node.key);
    else nestedBranchKeys.push(node.key);
    for (const child of node.children.values()) {
      walk(child as T, depth + 1);
    }
  };

  for (const r of roots) walk(r, 0);
  return { rootKeys, nestedBranchKeys };
}

/** Cleans a user-provided highlight title for safe tag storage. */
export function sanitizeHighlightTitle(raw: string): string {
  return raw.replace(/[\r\n\t]+/g, " ").trim().slice(0, MAX_HIGHLIGHT_TITLE);
}

/** Extracts the custom Site map highlight title from `history.tags` (`hl-title:<label>`), if present. */
export function highlightTitleFromTags(tags: string[] | null | undefined): string {
  for (const t of tags ?? []) {
    if (t.startsWith(SITEMAP_TITLE_PREFIX)) {
      return t.slice(SITEMAP_TITLE_PREFIX.length);
    }
  }
  return "";
}

/** Label displayed inside the Site map highlight pill: custom title if set, otherwise color name. */
export function siteMapHighlightBadge(tags: string[] | null | undefined): {
  color: TrafficHighlightColor;
  label: string;
  customTitle: string;
  hex: string;
} | null {
  const color = highlightColorFromTags(tags);
  if (color === "none") return null;
  const customTitle = highlightTitleFromTags(tags);
  const meta = ORGANISER_COLORS.find((c) => c.id === color);
  const label = customTitle || meta?.label.toLowerCase() || color;
  return {
    color,
    label,
    customTitle,
    hex: meta?.hex || "#3b82f6",
  };
}

/** CLI arguments for `history tag` updating both highlight color and optional custom title atomically. */
export function siteMapHighlightArgs(
  id: number,
  existingTags: string[] | null | undefined,
  color: TrafficHighlightColor,
  title?: string,
): string[] {
  const args = highlightColorArgs(id, existingTags, color);
  const existingTitles = (existingTags ?? []).filter((t) => t.startsWith(SITEMAP_TITLE_PREFIX));
  if (color === "none") {
    for (const t of existingTitles) args.push("--remove", t);
    return args;
  }
  if (title === undefined) return args;
  const clean = sanitizeHighlightTitle(title);
  const target = clean ? `${SITEMAP_TITLE_PREFIX}${clean}` : "";
  for (const t of existingTitles) {
    if (t !== target) args.push("--remove", t);
  }
  if (target && !existingTitles.includes(target)) {
    args.push("--add", target);
  }
  return args;
}

/** Local optimistic update of `history.tags` for Site map color + title highlight. */
export function withSiteMapHighlight(
  tags: string[] | null | undefined,
  color: TrafficHighlightColor,
  title?: string,
): string[] {
  const prev = tags ?? [];
  const next = withHighlightColor(prev, color);
  if (color === "none") {
    return next.filter((t) => !t.startsWith(SITEMAP_TITLE_PREFIX));
  }
  if (title === undefined) return next;
  const clean = sanitizeHighlightTitle(title);
  const withoutTitle = next.filter((t) => !t.startsWith(SITEMAP_TITLE_PREFIX));
  return clean ? [...withoutTitle, `${SITEMAP_TITLE_PREFIX}${clean}`] : withoutTitle;
}

// ---------------- Unified Site Map Issues ----------------

export type SiteMapIssueSeverity = "critical" | "high" | "medium" | "low" | "info";
export type SiteMapIssueSource = "scanner" | "js" | "authz" | "oob" | "manual";

export interface SiteMapIssue {
  key: string;
  source: SiteMapIssueSource;
  sourceLabel: string;
  title: string;
  severity: SiteMapIssueSeverity;
  confidence: string;
  url: string;
  method?: string;
  param?: string;
  cwe?: number | null;
  historyId?: number | null;
  findingId?: number | null;
  jsFileId?: number | null;
  hits?: number;
  summary: string;
  detail: string;
  remediation?: string;
  evidence?: string;
  /** Child rollup rows (e.g., LinkFinder analysed JS files). */
  children?: { label: string; url: string; meta: string; historyId?: number | null }[];
}

export interface RawFindingRow {
  id: number;
  source: string;
  alert_ref: string;
  name: string;
  risk: string;
  risk_level: number;
  confidence: string;
  cwe: number | null;
  host: string;
  method: string;
  url: string;
  param: string;
  evidence: string;
  other_info: string;
  history_id: number | null;
  last_history_id: number | null;
  hits: number;
  state: string;
  note: string | null;
  description: string | null;
  solution: string | null;
}

export interface RawAuthzRow {
  run_id: number;
  idx: number;
  source_id: number | null;
  method: string;
  url: string;
  owner: string;
  identity: string;
  verdict: string;
  confidence: string | null;
  status: number | null;
  history_id: number | null;
  reason: string;
  evidence: string;
}

export interface RawOobRow {
  id: number;
  time: string;
  protocol: string;
  remote: string;
  token: string | null;
  summary: string;
  source: string | null;
  alert_ref: string | null;
  param: string | null;
  attack: string | null;
  origin: string | null;
  history_id: number | null;
}

const SEV_RANK: Record<SiteMapIssueSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

export function normalizeSeverity(raw: string | null | undefined): SiteMapIssueSeverity {
  const s = (raw ?? "").trim().toLowerCase();
  if (s === "critical") return "critical";
  if (s === "high") return "high";
  if (s === "medium") return "medium";
  if (s === "low") return "low";
  return "info";
}

export function severityRankOf(s: SiteMapIssueSeverity): number {
  return SEV_RANK[s] ?? 0;
}

/** True when `url` belongs to the selected Site map node (`origin` + optional `path` prefix). */
export function urlMatchesNode(url: string, node: { scheme: string; host: string; port: number; path: string }): boolean {
  try {
    const u = new URL(url);
    if (u.hostname.toLowerCase() !== node.host.toLowerCase()) return false;
    const uPort = u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80;
    if (u.protocol !== `${node.scheme}:` || uPort !== node.port) return false;
    if (!node.path) return true;
    return u.pathname === node.path || u.pathname.startsWith(`${node.path}/`);
  } catch {
    return url.toLowerCase().includes(node.host.toLowerCase());
  }
}

function sourceLabelForFinding(src: string, alertRef: string): { source: SiteMapIssueSource; label: string } {
  const s = src.toLowerCase();
  if (s === "manual") return { source: "manual", label: "Manual" };
  if (s === "authz") return { source: "authz", label: "Access Control" };
  if (s === "js" || alertRef.startsWith("js:")) return { source: "js", label: "JS Recon" };
  if (s === "active") return { source: "scanner", label: "Active Scan" };
  if (s === "passive") return { source: "scanner", label: "Passive Scan" };
  return { source: "scanner", label: src || "Scanner" };
}

/** Merges findings from Scanner, JS Recon, Access Control, and OOB into a single sorted Site map Issues list. */
export function buildSiteMapIssues(input: {
  node: { scheme: string; host: string; port: number; path: string; origin: string };
  findings: RawFindingRow[];
  jsFindings: JsFindingItem[];
  jsFiles: JsFileRecord[];
  authz: RawAuthzRow[];
  oob: RawOobRow[];
}): SiteMapIssue[] {
  const out: SiteMapIssue[] = [];
  const syncedFindingIds = new Set<number>();

  // 1. Findings table (Passive, Active, Nuclei, Manual, synced JS / Authz)
  for (const f of input.findings) {
    if (f.state === "false_positive" || f.state === "removed") continue;
    if (!urlMatchesNode(f.url, input.node)) continue;
    syncedFindingIds.add(f.id);
    const meta = sourceLabelForFinding(f.source, f.alert_ref);
    out.push({
      key: `finding-${f.id}`,
      source: meta.source,
      sourceLabel: meta.label,
      title: f.name,
      severity: normalizeSeverity(f.risk),
      confidence: f.confidence || "medium",
      url: f.url,
      method: f.method,
      param: f.param || undefined,
      cwe: f.cwe,
      historyId: f.last_history_id ?? f.history_id,
      findingId: f.id,
      hits: f.hits,
      summary: f.description || f.other_info || `${meta.label} finding on ${f.url}`,
      detail: [f.other_info, f.note ? `Note: ${f.note}` : ""].filter(Boolean).join("\n\n"),
      remediation: f.solution || undefined,
      evidence: f.evidence || undefined,
    });
  }

  // 2. JS Recon security findings (Secrets, Cloud, Subdomains, Sourcemaps, DOM Sinks, postMessage)
  for (const jf of input.jsFindings) {
    if (jf.finding_id != null && syncedFindingIds.has(jf.finding_id)) continue;
    if (!urlMatchesNode(jf.file_url, input.node)) continue;
    const cat =
      jf.category === "secret"
        ? "Secrets / Credentials"
        : jf.category === "cloud"
          ? "Cloud Asset"
          : jf.category === "dom_sink"
            ? "DOM XSS Sink"
            : jf.category === "postmessage"
              ? "postMessage Handler"
              : jf.category === "sourcemap"
                ? "Exposed Source Map"
                : jf.category === "subdomain"
                  ? "Subdomain Reference"
                  : jf.category;
    out.push({
      key: `js-${jf.id}`,
      source: "js",
      sourceLabel: "JS Miner",
      title: `[JS Miner] ${cat}: ${jf.rule_name}`,
      severity: normalizeSeverity(jf.severity),
      confidence: jf.confidence || "medium",
      url: jf.file_url,
      historyId: jf.history_id,
      findingId: jf.finding_id,
      jsFileId: jf.js_file_id,
      summary: jf.detail_note || `Detected in JavaScript asset ${jf.file_path}`,
      detail: [
        jf.detail_note,
        jf.entropy != null ? `Entropy: ${jf.entropy.toFixed(2)}` : "",
        jf.referer ? `Referer: ${jf.referer}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
      evidence: jf.match_preview || jf.match_value,
    });
  }

  // 3. LinkFinder / JS Recon analysed JS files rollup (mirrors Burp's "Linkfinder Analysed JS files [N]")
  const matchingFiles = input.jsFiles.filter((f) => urlMatchesNode(f.url, input.node));
  if (matchingFiles.length > 0) {
    const totalEndpoints = matchingFiles.reduce((a, f) => a + (f.endpoint_count || 0), 0);
    const totalParams = matchingFiles.reduce((a, f) => a + (f.param_count || 0), 0);
    out.push({
      key: `js-files-${input.node.origin}${input.node.path}`,
      source: "js",
      sourceLabel: "JS Recon",
      title: `LinkFinder Analysed JS files [${matchingFiles.length}]`,
      severity: "info",
      confidence: "Certain",
      url: input.node.origin + (input.node.path || "/"),
      historyId: matchingFiles[0]?.history_id ?? null,
      jsFileId: matchingFiles[0]?.id ?? null,
      hits: matchingFiles.length,
      summary: `${matchingFiles.length} JavaScript asset${matchingFiles.length === 1 ? "" : "s"} analysed under this node (${totalEndpoints} endpoint${totalEndpoints === 1 ? "" : "s"}, ${totalParams} parameter${totalParams === 1 ? "" : "s"} discovered).`,
      detail: matchingFiles
        .map((f) => `• ${f.url} (${f.endpoint_count} endpoints, ${f.param_count} params${f.secret_count ? `, ${f.secret_count} secrets` : ""})`)
        .join("\n"),
      children: matchingFiles.map((f) => ({
        label: f.path || f.url,
        url: f.url,
        meta: `${f.endpoint_count} endpoints · ${f.param_count} params`,
        historyId: f.history_id,
      })),
    });
  }

  // 4. Access Control (authz_results) potential bypasses
  for (const a of input.authz) {
    const v = (a.verdict || "").toLowerCase();
    if (v === "enforced" || v === "denied" || v === "blocked" || v === "error" || v === "skipped") continue;
    if (!urlMatchesNode(a.url, input.node)) continue;
    const sev: SiteMapIssueSeverity = v === "bypass" || v === "vulnerable" ? "high" : "medium";
    out.push({
      key: `authz-${a.run_id}-${a.idx}`,
      source: "authz",
      sourceLabel: "Access Control",
      title: `Access control ${a.verdict}: ${a.method} as ${a.identity}`,
      severity: sev,
      confidence: a.confidence || "medium",
      url: a.url,
      method: a.method,
      historyId: a.history_id ?? a.source_id,
      summary: `Replayed ${a.method} ${a.url} as "${a.identity}" (baseline owner: "${a.owner}") — verdict: ${a.verdict}${a.status != null ? ` (HTTP ${a.status})` : ""}.`,
      detail: a.reason || "",
      evidence: a.evidence || undefined,
    });
  }

  // 5. Out-of-Band (OOB) callback interactions
  for (const o of input.oob) {
    const oOrigin = (o.origin || "").toLowerCase();
    if (!oOrigin) continue;
    if (!oOrigin.includes(input.node.host.toLowerCase())) continue;
    out.push({
      key: `oob-${o.id}`,
      source: "oob",
      sourceLabel: "OOB Callback",
      title: `OOB ${o.protocol.toUpperCase()} interaction${o.alert_ref ? ` (${o.alert_ref})` : ""}`,
      severity: "high",
      confidence: "Certain",
      url: o.origin || input.node.origin,
      param: o.param || undefined,
      historyId: o.history_id,
      summary: `Received ${o.protocol.toUpperCase()} callback from ${o.remote} at ${o.time}.`,
      detail: [o.summary, o.attack ? `Payload: ${o.attack}` : "", o.token ? `Token: ${o.token}` : ""].filter(Boolean).join("\n"),
      evidence: o.summary,
    });
  }

  return out.sort(
    (a, b) => severityRankOf(b.severity) - severityRankOf(a.severity) || a.title.localeCompare(b.title),
  );
}
