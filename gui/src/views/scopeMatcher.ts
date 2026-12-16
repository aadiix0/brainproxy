// Unified Burp Suite-style Target Scope engine shared across Target > Scope,
// Traffic, Site Map, Organiser, Auth Analyzer, JS Recon, and Feed.

export const SCOPE_CHANGED = "brainproxy:scope-changed";

export type ScopeProtocol = "any" | "http" | "https";

export interface ScopeRule {
  enabled: boolean;
  protocol: ScopeProtocol;
  host: string;
  port: string;
  file: string;
}

export interface TargetScopeData {
  include: string[];
  exclude: string[];
  record_out_of_scope: boolean;
  advanced: boolean;
  include_rules: ScopeRule[];
  exclude_rules: ScopeRule[];
}

export const EMPTY_TARGET_SCOPE: TargetScopeData = {
  include: [],
  exclude: [],
  record_out_of_scope: false,
  advanced: true,
  include_rules: [],
  exclude_rules: [],
};

export function dispatchScopeChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(SCOPE_CHANGED));
  }
}

export function normalizeProtocol(raw: unknown): ScopeProtocol {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "http" || s === "https") return s;
  return "any";
}

export function normalizeScopeRule(raw: unknown): ScopeRule {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    enabled: r.enabled !== false,
    protocol: normalizeProtocol(r.protocol),
    host: typeof r.host === "string" ? r.host : "",
    port: typeof r.port === "string" ? r.port : "",
    file: typeof r.file === "string" ? r.file : "",
  };
}

/** Normalizes `scope show` output into a consistent TargetScopeData structure. */
export function normalizeTargetScope(raw: unknown): TargetScopeData {
  if (!raw || typeof raw !== "object") return { ...EMPTY_TARGET_SCOPE };
  const obj = raw as Record<string, unknown>;
  const include = Array.isArray(obj.include) ? obj.include.filter((s): s is string => typeof s === "string") : [];
  const exclude = Array.isArray(obj.exclude) ? obj.exclude.filter((s): s is string => typeof s === "string") : [];
  const include_rules = Array.isArray(obj.include_rules) ? obj.include_rules.map(normalizeScopeRule) : [];
  const exclude_rules = Array.isArray(obj.exclude_rules) ? obj.exclude_rules.map(normalizeScopeRule) : [];
  return {
    include,
    exclude,
    record_out_of_scope: Boolean(obj.record_out_of_scope),
    advanced: typeof obj.advanced === "boolean" ? obj.advanced : true,
    include_rules,
    exclude_rules,
  };
}

/**
 * Combines structured `include_rules` with any legacy `include` host regexes so the Scope UI
 * always displays every active rule in one unified Burp-style table.
 */
export function effectiveRules(scope: TargetScopeData): {
  includeRules: ScopeRule[];
  excludeRules: ScopeRule[];
} {
  const includeRules: ScopeRule[] = [...scope.include_rules];
  for (const pat of scope.include) {
    const trimmed = pat.trim();
    if (!trimmed) continue;
    if (!includeRules.some((r) => r.host === trimmed && !r.port && !r.file && r.protocol === "any")) {
      includeRules.push({ enabled: true, protocol: "any", host: trimmed, port: "", file: "" });
    }
  }
  const excludeRules: ScopeRule[] = [...scope.exclude_rules];
  for (const pat of scope.exclude) {
    const trimmed = pat.trim();
    if (!trimmed) continue;
    if (!excludeRules.some((r) => r.host === trimmed && !r.port && !r.file && r.protocol === "any")) {
      excludeRules.push({ enabled: true, protocol: "any", host: trimmed, port: "", file: "" });
    }
  }
  return { includeRules, excludeRules };
}

function safeRegex(pattern: string): RegExp | null {
  const t = pattern.trim();
  if (!t) return null;
  try {
    return new RegExp(t, "i");
  } catch {
    return null;
  }
}

export function escapeRegex(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseUrlParts(raw: string): { scheme: string; host: string; port: string; path: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
    const scheme = u.protocol.replace(/:$/, "").toLowerCase();
    const port = u.port || (scheme === "https" ? "443" : scheme === "http" ? "80" : "");
    return {
      scheme,
      host: u.hostname.toLowerCase(),
      port,
      path: `${u.pathname || "/"}${u.search || ""}`,
    };
  } catch {
    return { scheme: "any", host: trimmed.toLowerCase(), port: "", path: "/" };
  }
}

function ruleMatchesParts(
  rule: ScopeRule,
  parts: { scheme: string; host: string; port: string; path: string },
  hostOnly: boolean,
): boolean {
  if (!rule.enabled) return false;
  if (!hostOnly && rule.protocol !== "any" && parts.scheme !== "any" && rule.protocol !== parts.scheme) {
    return false;
  }
  if (rule.host.trim()) {
    const re = safeRegex(rule.host);
    if (!re || !re.test(parts.host)) return false;
  }
  if (!hostOnly && rule.port.trim() && parts.port) {
    const re = safeRegex(rule.port);
    if (!re || !re.test(parts.port)) return false;
  }
  if (!hostOnly && rule.file.trim()) {
    const re = safeRegex(rule.file);
    if (!re || !re.test(parts.path)) return false;
  }
  return true;
}

/** True when at least one include or exclude rule is actively configured. */
export function hasActiveScopeRules(scope: TargetScopeData): boolean {
  const { includeRules, excludeRules } = effectiveRules(scope);
  return includeRules.some((r) => r.enabled) || excludeRules.some((r) => r.enabled);
}

/** Evaluates a URL (or bare hostname) against Burp-style Target Scope rules. */
export function isUrlInTargetScope(urlOrHost: string, scope: TargetScopeData): boolean {
  const parts = parseUrlParts(urlOrHost);
  if (!parts) return false;
  const hostOnly = !urlOrHost.includes("://");
  const { includeRules, excludeRules } = effectiveRules(scope);
  const activeInc = includeRules.filter((r) => r.enabled);
  const activeExc = excludeRules.filter((r) => r.enabled);

  const included =
    activeInc.length === 0 || activeInc.some((r) => ruleMatchesParts(r, parts, hostOnly));
  if (!included) return false;

  const excluded = activeExc.some((r) => {
    if (hostOnly && (r.file.trim() || r.port.trim() || r.protocol !== "any")) return false;
    return ruleMatchesParts(r, parts, hostOnly);
  });
  return !excluded;
}

/** Returns detailed scope evaluation (inScope + which rule matched) for the Scope tester. */
export function explainUrlScope(
  urlOrHost: string,
  scope: TargetScopeData,
): { inScope: boolean; reason: string; matchedRule?: ScopeRule } {
  const parts = parseUrlParts(urlOrHost);
  if (!parts) return { inScope: false, reason: "Invalid URL or host" };
  const hostOnly = !urlOrHost.includes("://");
  const { includeRules, excludeRules } = effectiveRules(scope);
  const activeInc = includeRules.filter((r) => r.enabled);
  const activeExc = excludeRules.filter((r) => r.enabled);

  let matchedInclude: ScopeRule | undefined;
  if (activeInc.length > 0) {
    matchedInclude = activeInc.find((r) => ruleMatchesParts(r, parts, hostOnly));
    if (!matchedInclude) {
      return { inScope: false, reason: "Does not match any enabled Include rule" };
    }
  }
  const matchedExclude = activeExc.find((r) => {
    if (hostOnly && (r.file.trim() || r.port.trim() || r.protocol !== "any")) return false;
    return ruleMatchesParts(r, parts, hostOnly);
  });
  if (matchedExclude) {
    return { inScope: false, reason: `Excluded by rule (${formatScopeRuleBrief(matchedExclude)})`, matchedRule: matchedExclude };
  }
  return {
    inScope: true,
    reason: matchedInclude
      ? `Matched include rule (${formatScopeRuleBrief(matchedInclude)})`
      : "No include restrictions (all hosts in scope)",
    matchedRule: matchedInclude,
  };
}

export function formatScopeRuleBrief(rule: ScopeRule): string {
  const parts: string[] = [];
  if (rule.protocol !== "any") parts.push(rule.protocol.toUpperCase());
  if (rule.host) parts.push(rule.host);
  if (rule.port) parts.push(`:${rule.port}`);
  if (rule.file) parts.push(rule.file);
  return parts.join(" ") || "(any)";
}

/** Parses a pasted URL or domain into a clean Burp-style ScopeRule. */
export function parseUrlToScopeRule(raw: string, advanced = true): ScopeRule | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!trimmed.includes("://")) {
    const [hostPart, portPart] = trimmed.split(":");
    const host = hostPart.replace(/\/.*$/, "").trim();
    if (!host) return null;
    return {
      enabled: true,
      protocol: "any",
      host: advanced ? `^${escapeRegex(host)}$` : host,
      port: portPart && /^\d+$/.test(portPart) ? (advanced ? `^${portPart}$` : portPart) : "",
      file: "",
    };
  }
  try {
    const u = new URL(trimmed);
    const scheme = u.protocol.replace(/:$/, "").toLowerCase();
    const protocol: ScopeProtocol = scheme === "http" || scheme === "https" ? scheme : "any";
    const portNum = u.port || (protocol === "https" ? "443" : protocol === "http" ? "80" : "");
    const path = u.pathname && u.pathname !== "/" ? `${u.pathname}${u.search || ""}` : "";
    return {
      enabled: true,
      protocol,
      host: advanced ? `^${escapeRegex(u.hostname)}$` : u.hostname,
      port: portNum ? (advanced ? `^${portNum}$` : portNum) : "",
      file: path ? (advanced ? `^${escapeRegex(path)}.*` : path) : "",
    };
  } catch {
    return null;
  }
}

/**
 * Parses either a Burp Suite Pro exported scope JSON (`{ target: { scope: { include, exclude, advanced_mode } } }`),
 * a direct `{ include_rules, exclude_rules }` JSON, or newline-separated URLs/hosts.
 */
export function parseImportedScopeFile(
  content: string,
  targetList: "include" | "exclude",
  advanced = true,
): { include: ScopeRule[]; exclude: ScopeRule[]; advanced?: boolean } {
  const trimmed = content.trim();
  if (!trimmed) return { include: [], exclude: [] };
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const rules = parsed.map(normalizeScopeRule);
        return targetList === "include" ? { include: rules, exclude: [] } : { include: [], exclude: rules };
      }
      const burpScope = parsed?.target?.scope ?? parsed?.scope ?? parsed;
      const mapBurp = (arr: unknown): ScopeRule[] =>
        Array.isArray(arr)
          ? arr.map((item) => {
              if (typeof item === "string") {
                return parseUrlToScopeRule(item, advanced) ?? normalizeScopeRule({ host: item });
              }
              const o = item as Record<string, unknown>;
              if (typeof o.prefix === "string" && !o.host) {
                return parseUrlToScopeRule(o.prefix, advanced) ?? normalizeScopeRule(o);
              }
              return normalizeScopeRule(o);
            })
          : [];
      const inc = mapBurp(burpScope?.include_rules ?? burpScope?.include);
      const exc = mapBurp(burpScope?.exclude_rules ?? burpScope?.exclude);
      const adv =
        typeof burpScope?.advanced_mode === "boolean"
          ? burpScope.advanced_mode
          : typeof burpScope?.advanced === "boolean"
            ? burpScope.advanced
            : undefined;
      return { include: inc, exclude: exc, advanced: adv };
    } catch {
      // Fall through to line-based parsing
    }
  }
  const rules: ScopeRule[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const l = line.trim();
    if (!l || l.startsWith("#")) continue;
    const rule = parseUrlToScopeRule(l, advanced);
    if (rule) rules.push(rule);
  }
  return targetList === "include" ? { include: rules, exclude: [] } : { include: [], exclude: rules };
}

/** Exports TargetScopeData in Burp Suite Pro-compatible JSON format. */
export function exportBurpScopeJson(scope: TargetScopeData): string {
  const { includeRules, excludeRules } = effectiveRules(scope);
  return JSON.stringify(
    {
      target: {
        scope: {
          advanced_mode: scope.advanced,
          include: includeRules.map((r) => ({
            enabled: r.enabled,
            protocol: r.protocol,
            host: r.host,
            port: r.port,
            file: r.file,
          })),
          exclude: excludeRules.map((r) => ({
            enabled: r.enabled,
            protocol: r.protocol,
            host: r.host,
            port: r.port,
            file: r.file,
          })),
        },
      },
    },
    null,
    2,
  );
}
