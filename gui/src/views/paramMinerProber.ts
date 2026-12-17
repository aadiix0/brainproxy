import type { ParamMinerConfig, ParamMinerMode } from "./paramMinerEngine.ts";

export interface ProbeParamEntry {
  name: string;
  value: string;
}

export interface ProbeHttpResponse {
  status: number;
  reason: string;
  headers: string[];
  body: string;
  length: number;
  durationMs: number;
  rawText: string;
}

export interface BaselineProfile {
  status: number;
  length: number;
  maxJitter: number;
  body: string;
  headers: string[];
  rawSample: string;
  echoesQuery: boolean;
}

export interface AnomalyCheckResult {
  kind: "ok" | "too_large" | "anomaly";
  confidence: "High" | "Medium" | "Low";
  evidence: string;
  reflected: boolean;
  reflectedNames: string[];
  lengthDelta: number;
}

export function getEffectiveBucketSize(config: ParamMinerConfig, mode: ParamMinerMode): number {
  if (config.forceBucketsize > 0) {
    return Math.max(1, Math.min(config.forceBucketsize, 250));
  }
  const configured = config.maxBucketsize > 0 ? config.maxBucketsize : 100;
  const isHeaderMode = mode === "Guess headers" || mode === "identify header smuggling mutations" || mode === "port-DoS";
  return isHeaderMode ? Math.min(configured, 64) : Math.min(configured, 100);
}

export function makeCanaryToken(baseCanary: string, index: number): string {
  const clean = (baseCanary || "zwrtxqva").replace(/[^a-zA-Z0-9_-]/g, "") || "zwrtxqva";
  return `${clean}p${index.toString(36)}`;
}

function sanitizeHeaderToken(s: string): string {
  return s.replace(/[\r\n:]+/g, "").trim();
}

function sanitizeHeaderVal(s: string): string {
  return s.replace(/[\r\n]+/g, " ").trim();
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function appendQueryPairs(reqTarget: string, pairs: readonly ProbeParamEntry[]): string {
  if (pairs.length === 0) return reqTarget;
  const encoded = pairs
    .map((p) => `${encodeURIComponent(p.name)}=${encodeURIComponent(p.value)}`)
    .join("&");
  const hashIdx = reqTarget.indexOf("#");
  const base = hashIdx >= 0 ? reqTarget.slice(0, hashIdx) : reqTarget;
  const hash = hashIdx >= 0 ? reqTarget.slice(hashIdx) : "";
  const sep = base.includes("?") ? (base.endsWith("?") || base.endsWith("&") ? "" : "&") : "?";
  return `${base}${sep}${encoded}${hash}`;
}

export function buildMultiParamProbeRequest(opts: {
  rawRequest?: string;
  targetUrl: string;
  method: string;
  host: string;
  mode: ParamMinerMode;
  entries: readonly ProbeParamEntry[];
  config: ParamMinerConfig;
  cachebuster?: string;
}): string {
  const { rawRequest, targetUrl, method, host, mode, entries, config, cachebuster } = opts;

  let pathAndQuery = "/";
  try {
    const u = new URL(targetUrl);
    pathAndQuery = `${u.pathname || "/"}${u.search || ""}`;
  } catch {}

  let reqMethod = method || "GET";
  let reqTarget = pathAndQuery;
  let version = "HTTP/1.1";
  let headerLines: string[] = [];
  let body = "";

  if (rawRequest && rawRequest.trim()) {
    const normalized = rawRequest.replace(/\r\n/g, "\n");
    const splitIdx = normalized.indexOf("\n\n");
    const head = splitIdx >= 0 ? normalized.slice(0, splitIdx) : normalized;
    body = splitIdx >= 0 ? normalized.slice(splitIdx + 2) : "";
    const lines = head.split("\n");
    const firstParts = (lines[0] || "").trim().split(/\s+/);
    if (firstParts[0]) reqMethod = firstParts[0].toUpperCase();
    if (firstParts[1]) {
      // Keep origin-relative path+query if full URL was in request line
      if (/^https?:\/\//i.test(firstParts[1])) {
        try {
          const u = new URL(firstParts[1]);
          reqTarget = `${u.pathname || "/"}${u.search || ""}`;
        } catch {
          reqTarget = firstParts[1];
        }
      } else {
        reqTarget = firstParts[1];
      }
    }
    if (firstParts[2]) version = firstParts[2];
    headerLines = lines.slice(1).filter((l) => l.trim().length > 0);
  } else {
    headerLines = [`Host: ${host}`, "User-Agent: Mozilla/5.0", "Accept: */*"];
  }

  if (!headerLines.some((h) => h.toLowerCase().startsWith("host:"))) {
    headerLines.unshift(`Host: ${host}`);
  }

  // Optional cachebuster
  if (cachebuster) {
    if (config.includeQueryParamInCachebusters) {
      reqTarget = appendQueryPairs(reqTarget, [{ name: `cb_${cachebuster.slice(0, 4)}`, value: cachebuster }]);
    }
    if (config.customHeaderCachebuster.trim()) {
      headerLines.push(`${sanitizeHeaderToken(config.customHeaderCachebuster)}: ${sanitizeHeaderVal(cachebuster)}`);
    }
  }

  const isHeaderMode = mode === "Guess headers" || mode === "identify header smuggling mutations" || mode === "port-DoS";
  const isCookieMode = mode === "Guess cookies";
  const isBodyMode = mode === "Guess body params" || mode === "fat GET" || mode === "rails param cloaking scan";
  const isEverything = mode === "Guess everything!";

  if (isHeaderMode) {
    for (const entry of entries) {
      const name = sanitizeHeaderToken(entry.name);
      if (name) {
        headerLines.push(`${name}: ${sanitizeHeaderVal(entry.value)}`);
      }
    }
  } else if (isCookieMode) {
    const cookiePairs = entries.map((e) => `${e.name}=${e.value}`).join("; ");
    const idx = headerLines.findIndex((h) => h.toLowerCase().startsWith("cookie:"));
    if (idx >= 0) {
      const existing = headerLines[idx].slice(headerLines[idx].indexOf(":") + 1).trim();
      headerLines[idx] = `Cookie: ${existing ? `${existing}; ` : ""}${cookiePairs}`;
    } else if (cookiePairs) {
      headerLines.push(`Cookie: ${cookiePairs}`);
    }
  } else if (isBodyMode) {
    if (mode === "Guess body params" && reqMethod === "GET") {
      reqMethod = "POST";
    }
    const ctHeader = headerLines.find((h) => h.toLowerCase().startsWith("content-type:")) || "";
    const isJson = ctHeader.toLowerCase().includes("application/json") || body.trimStart().startsWith("{");
    if (isJson) {
      let obj: Record<string, unknown> = {};
      try {
        const parsed = body.trim() ? JSON.parse(body) : {};
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          obj = parsed as Record<string, unknown>;
        }
      } catch {}
      for (const entry of entries) {
        obj[entry.name] = entry.value;
      }
      body = JSON.stringify(obj);
      if (!ctHeader) headerLines.push("Content-Type: application/json");
    } else {
      const formPairs = entries
        .map((e) => `${encodeURIComponent(e.name)}=${encodeURIComponent(e.value)}`)
        .join("&");
      body = body.trim() ? `${body.trim()}&${formPairs}` : formPairs;
      if (!ctHeader) headerLines.push("Content-Type: application/x-www-form-urlencoded");
    }
  } else if (isEverything) {
    reqTarget = appendQueryPairs(reqTarget, entries);
    for (const entry of entries) {
      const name = sanitizeHeaderToken(entry.name);
      if (name) {
        headerLines.push(`${name}: ${sanitizeHeaderVal(entry.value)}`);
      }
    }
  } else {
    reqTarget = appendQueryPairs(reqTarget, entries);
  }

  // Synchronize Content-Length when body is non-empty
  headerLines = headerLines.filter((h) => !h.toLowerCase().startsWith("content-length:"));
  if (body.length > 0) {
    headerLines.push(`Content-Length: ${utf8ByteLength(body)}`);
  }

  return `${reqMethod} ${reqTarget} ${version}\r\n${headerLines.join("\r\n")}\r\n\r\n${body}`;
}

export function decodeSendResponse(data: any): ProbeHttpResponse {
  const resp = data?.response ?? {};
  const status = typeof resp.status === "number" ? resp.status : 0;
  const reason = typeof resp.reason === "string" ? resp.reason : "";
  const headers: string[] = Array.isArray(resp.headers) ? resp.headers : [];
  let body = "";
  const b = resp.body;
  if (b && typeof b.content === "string") {
    if (b.encoding === "base64") {
      try {
        body = atob(b.content);
      } catch {
        body = b.content;
      }
    } else {
      body = b.content;
    }
  }
  const length = typeof resp.raw_length === "number" ? resp.raw_length : utf8ByteLength(body);
  const durationMs = typeof data?.duration_ms === "number" ? data.duration_ms : 0;
  const rawText = `HTTP/1.1 ${status} ${reason}\r\n${headers.join("\r\n")}\r\n\r\n${body}`;
  return { status, reason, headers, body, length, durationMs, rawText };
}

export function buildBaselineProfile(
  samples: readonly { response: ProbeHttpResponse; cachebusterToken: string }[],
): BaselineProfile {
  const first = samples[0]?.response;
  if (!first) {
    return { status: 200, length: 0, maxJitter: 0, body: "", headers: [], rawSample: "", echoesQuery: false };
  }
  const lengths = samples.map((s) => s.response.length).sort((a, b) => a - b);
  const medianLen = lengths[Math.floor(lengths.length / 2)] ?? first.length;
  let maxJitter = 0;
  for (const s of samples) {
    const diff = Math.abs(s.response.length - medianLen);
    if (diff > maxJitter) maxJitter = diff;
  }
  const echoesQuery = samples.some(
    (s) => s.cachebusterToken.length > 0 && s.response.body.includes(s.cachebusterToken),
  );
  return {
    status: first.status,
    length: medianLen,
    maxJitter,
    body: first.body,
    headers: first.headers,
    rawSample: first.rawText,
    echoesQuery,
  };
}

export function analyzeProbeAgainstBaseline(
  baseline: BaselineProfile,
  probe: ProbeHttpResponse,
  entries: readonly ProbeParamEntry[],
): AnomalyCheckResult {
  const lengthDelta = probe.length - baseline.length;

  // Detect URI/Header-too-large errors when probing multi-parameter buckets
  if (
    entries.length > 1 &&
    (probe.status === 414 || probe.status === 431 || probe.status === 413 || (probe.status === 400 && baseline.status < 400))
  ) {
    return {
      kind: "too_large",
      confidence: "Low",
      evidence: `Bucket triggered HTTP ${probe.status} (shrinking bucket size)`,
      reflected: false,
      reflectedNames: [],
      lengthDelta,
    };
  }

  // Check if specific parameter canaries reflected in response body or headers (when baseline isn't a raw URL echoer)
  const reflectedNames: string[] = [];
  if (!baseline.echoesQuery) {
    const respHaystack = `${probe.headers.join("\n")}\n${probe.body}`;
    for (const entry of entries) {
      if (entry.value && respHaystack.includes(entry.value) && !baseline.rawSample.includes(entry.value)) {
        reflectedNames.push(entry.name);
      }
    }
  }

  if (reflectedNames.length > 0) {
    return {
      kind: "anomaly",
      confidence: "High",
      evidence:
        reflectedNames.length === 1
          ? `Reflected canary for '${reflectedNames[0]}' in response`
          : `Reflected ${reflectedNames.length} parameter canaries in response`,
      reflected: true,
      reflectedNames,
      lengthDelta,
    };
  }

  if (probe.status !== baseline.status) {
    return {
      kind: "anomaly",
      confidence: probe.status >= 500 || probe.status === 302 || probe.status === 403 ? "High" : "Medium",
      evidence: `Status changed from ${baseline.status} to ${probe.status}`,
      reflected: false,
      reflectedNames: [],
      lengthDelta,
    };
  }

  // Check if header set changed significantly (e.g. Set-Cookie, Location, X-* changes)
  const baseHeaderNames = new Set(baseline.headers.map((h) => h.split(":")[0]?.trim().toLowerCase()));
  const newHeaders = probe.headers
    .map((h) => h.split(":")[0]?.trim())
    .filter((name) => name && !baseHeaderNames.has(name.toLowerCase()));
  if (newHeaders.length > 0) {
    return {
      kind: "anomaly",
      confidence: "Medium",
      evidence: `New response header(s): ${newHeaders.join(", ")}`,
      reflected: false,
      reflectedNames: [],
      lengthDelta,
    };
  }

  // Significant length variance outside baseline jitter (ignore pure echo length growth when echoesQuery is true)
  const varianceThreshold = Math.max(24, baseline.maxJitter * 2 + 12);
  if (!baseline.echoesQuery && Math.abs(lengthDelta) > varianceThreshold) {
    return {
      kind: "anomaly",
      confidence: Math.abs(lengthDelta) > 120 ? "Medium" : "Low",
      evidence: `Response length variance (${lengthDelta > 0 ? "+" : ""}${lengthDelta}B vs baseline ${baseline.length}B)`,
      reflected: false,
      reflectedNames: [],
      lengthDelta,
    };
  }

  return {
    kind: "ok",
    confidence: "Low",
    evidence: "Matched baseline",
    reflected: false,
    reflectedNames: [],
    lengthDelta,
  };
}
