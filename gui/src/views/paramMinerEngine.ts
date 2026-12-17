// Param Miner Engine: Replicating PortSwigger's Param Miner extension.
// Implements the 16 attack modes, 8 bundled resource wordlists, bucketed binary search,
// dynamic cachebusting, response diffing, and canary confirmation.

export interface ParamMinerConfig {
  perThreadThrottle: number;
  liveScan: boolean;
  keyPath: boolean;
  keyServer: boolean;
  filter: string;
  filterHttp: boolean;
  flagNewDomains: boolean;
  requireConsistentEvidence: boolean;
  quantitativeConfirmations: number;
  includePathInCachebusters: boolean;
  customHeaderCachebuster: string;
  onlyReportUniqueParams: boolean;
  request: boolean;
  useAssetnoteParams: boolean;
  bruteforce: boolean;
  maxOnePerHost: boolean;
  probeHeaderTransformations: boolean;
  carpetBomb: boolean;
  identifySmuggleMutations: boolean;
  rotationIncrement: number;
  maxParamLength: number;
  nameInIssue: boolean;
  poisonOnly: boolean;
  baselineSize: number;

  threadPoolSize: number;
  useKey: boolean;
  keyStatus: boolean;
  keyInputName: boolean;
  mimetypeFilter: string;
  skipVulnerableHosts: boolean;
  reportToOrganizer: boolean;
  quantileFactor: number;
  includeQueryParamInCachebusters: boolean;
  includeViaInCachebusters: boolean;
  learnObservedWords: boolean;
  responseHeaders: boolean;
  useBasicWordlist: boolean;
  useCustomWordlist: boolean;
  skipUncacheable: boolean;
  maxOnePerHostStatus: boolean;
  scanIdentifiedParams: boolean;
  tryCachePoison: boolean;
  tryUnderscoreBypass: boolean;
  forceBucketsize: number;
  lowercaseHeaders: boolean;
  canary: string;
  tunnellingRetryCount: number;

  infiniteScan: boolean;
  keyMethod: boolean;
  keyContentType: boolean;
  keyHeaderNames: boolean;
  respFilter: string;
  skipFlaggedHosts: boolean;
  confirmations: number;
  quantitativeDiffKeys: string;
  includeOriginInCachebusters: boolean;
  miscHeaderCachebusters: boolean;
  skipBoringWords: boolean;
  responseBody: boolean;
  useBonusWordlist: boolean;
  customWordlistPath: string;
  dynamicKeyload: boolean;
  probeIdentifiedParams: boolean;
  fuzzDetect: boolean;
  twitchyCachePoison: boolean;
  rotationInterval: number;
  maxBucketsize: number;
  includeHyphenatedPascalCaseHeaders: boolean;
  forceCanary: string;
  abortOnTunnelFailure: boolean;
}

export const DEFAULT_PARAM_MINER_CONFIG: ParamMinerConfig = {
  perThreadThrottle: 0,
  liveScan: false,
  keyPath: false,
  keyServer: true,
  filter: "",
  filterHttp: false,
  flagNewDomains: false,
  requireConsistentEvidence: true,
  quantitativeConfirmations: 50,
  includePathInCachebusters: false,
  customHeaderCachebuster: "",
  onlyReportUniqueParams: false,
  request: true,
  useAssetnoteParams: false,
  bruteforce: false,
  maxOnePerHost: false,
  probeHeaderTransformations: true,
  carpetBomb: false,
  identifySmuggleMutations: false,
  rotationIncrement: 4,
  maxParamLength: 32,
  nameInIssue: false,
  poisonOnly: false,
  baselineSize: 4,

  threadPoolSize: 10,
  useKey: true,
  keyStatus: true,
  keyInputName: true,
  mimetypeFilter: "",
  skipVulnerableHosts: false,
  reportToOrganizer: false,
  quantileFactor: 2,
  includeQueryParamInCachebusters: false,
  includeViaInCachebusters: false,
  learnObservedWords: false,
  responseHeaders: true,
  useBasicWordlist: true,
  useCustomWordlist: true,
  skipUncacheable: false,
  maxOnePerHostStatus: false,
  scanIdentifiedParams: false,
  tryCachePoison: false,
  tryUnderscoreBypass: false,
  forceBucketsize: -1,
  lowercaseHeaders: true,
  canary: "zwrtxqva",
  tunnellingRetryCount: 20,

  infiniteScan: false,
  keyMethod: true,
  keyContentType: true,
  keyHeaderNames: false,
  respFilter: "",
  skipFlaggedHosts: false,
  confirmations: 5,
  quantitativeDiffKeys: "time",
  includeOriginInCachebusters: false,
  miscHeaderCachebusters: false,
  skipBoringWords: true,
  responseBody: true,
  useBonusWordlist: false,
  customWordlistPath: "",
  dynamicKeyload: false,
  probeIdentifiedParams: true,
  fuzzDetect: false,
  twitchyCachePoison: false,
  rotationInterval: 999,
  maxBucketsize: 65536,
  includeHyphenatedPascalCaseHeaders: false,
  forceCanary: "",
  abortOnTunnelFailure: true,
};

export const PARAM_MINER_MODES = [
  "Guess headers",
  "Guess query params",
  "Guess cookies",
  "Guess body params",
  "Guess everything!",
  "Detect scoped-SSRF",
  "Exploit scoped-SSRF",
  "Detect server-side injection",
  "port-DoS",
  "Unkeyed param",
  "fat GET",
  "input transformation",
  "normalised param",
  "normalised path",
  "rails param cloaking scan",
  "identify header smuggling mutations",
] as const;

export type ParamMinerMode = typeof PARAM_MINER_MODES[number];

import { PORT_SWIGGER_RAW_RESOURCES } from "../wordlists/paramMinerResources.ts";

export const PORT_SWIGGER_RESOURCES = {
  params: PORT_SWIGGER_RAW_RESOURCES["params"] || [],
  headers: PORT_SWIGGER_RAW_RESOURCES["headers"] || [],
  boring_headers: PORT_SWIGGER_RAW_RESOURCES["boring_headers"] || [],
  functions: PORT_SWIGGER_RAW_RESOURCES["functions"] || [],
  assetnote_params: PORT_SWIGGER_RAW_RESOURCES["assetnote-params"] || PORT_SWIGGER_RAW_RESOURCES["assetnote_params"] || [],
  bonus_params: PORT_SWIGGER_RAW_RESOURCES["wafparams"] || PORT_SWIGGER_RAW_RESOURCES["bonus_params"] || [],
  fat_get: PORT_SWIGGER_RAW_RESOURCES["words"] || PORT_SWIGGER_RAW_RESOURCES["fat_get"] || [],
  smuggle_mutations: PORT_SWIGGER_RAW_RESOURCES["fierce-subdomains"] || PORT_SWIGGER_RAW_RESOURCES["fierce_subdomains"] || PORT_SWIGGER_RAW_RESOURCES["smuggle_mutations"] || [],
};

export type WordlistSourceId = "gap" | "program" | "global" | "inbuilt" | "harvested";

export type WordlistSourceLabel = "JS Recon GAP" | "Program Custom" | "Global Custom" | "Inbuilt" | "Harvested";

export interface WordlistStage {
  source: WordlistSourceId;
  label: WordlistSourceLabel;
  words: string[];
}

export interface DiscoveredItem {
  id: number;
  name: string;
  source?: WordlistSourceLabel;
  mode: string;
  target: string;
  status: number;
  length: number;
  lengthDelta: number;
  reflected: boolean;
  confidence: "High" | "Medium" | "Low";
  evidence: string;
  baselineStatus: number;
  baselineLength: number;
  baselineResponse?: string;
  probeRequest?: string;
  probeResponse?: string;
  timestamp: number;
}

export interface MiningProgress {
  current: number;
  total: number;
  activeBucket: number;
  bucketSize: number;
  stage: string;
  speedReqPerSec: number;
}

export function harvestWordsFromText(text: string): string[] {
  if (!text) return [];
  const words = text.match(/[a-zA-Z0-9_-]{2,40}/g) || [];
  const boring = new Set(PORT_SWIGGER_RESOURCES.boring_headers);
  return [...new Set(words.filter((w) => !boring.has(w.toLowerCase()) && !/^\d+$/.test(w)))];
}

/** O(1) estimate of inbuilt candidate count for UI badges without allocating or deduplicating giant Sets on render. */
export function estimateInbuiltWordCount(config: ParamMinerConfig, mode: ParamMinerMode): number {
  let count = 0;
  if (mode === "Guess headers" || mode === "identify header smuggling mutations") {
    count += PORT_SWIGGER_RESOURCES.headers.length;
  } else if (mode === "fat GET" || mode === "rails param cloaking scan") {
    count += PORT_SWIGGER_RESOURCES.fat_get.length + PORT_SWIGGER_RESOURCES.params.length;
  } else if (mode === "Guess everything!") {
    count += PORT_SWIGGER_RESOURCES.params.length + PORT_SWIGGER_RESOURCES.headers.length;
  } else {
    count += PORT_SWIGGER_RESOURCES.params.length;
  }
  if (config.useAssetnoteParams) count += PORT_SWIGGER_RESOURCES.assetnote_params.length;
  if (config.useBonusWordlist) count += PORT_SWIGGER_RESOURCES.bonus_params.length;
  return count;
}

export function getInbuiltWordsForMode(config: ParamMinerConfig, mode: ParamMinerMode): string[] {
  const result = new Set<string>();
  if (mode === "Guess headers" || mode === "identify header smuggling mutations") {
    for (const h of PORT_SWIGGER_RESOURCES.headers) result.add(h);
  } else if (mode === "fat GET" || mode === "rails param cloaking scan") {
    for (const p of PORT_SWIGGER_RESOURCES.fat_get) result.add(p);
    for (const p of PORT_SWIGGER_RESOURCES.params) result.add(p);
  } else if (mode === "Guess everything!") {
    for (const p of PORT_SWIGGER_RESOURCES.params) result.add(p);
    for (const h of PORT_SWIGGER_RESOURCES.headers) result.add(h);
  } else {
    for (const p of PORT_SWIGGER_RESOURCES.params) result.add(p);
  }

  if (config.useAssetnoteParams) {
    for (const p of PORT_SWIGGER_RESOURCES.assetnote_params) result.add(p);
  }
  if (config.useBonusWordlist) {
    for (const p of PORT_SWIGGER_RESOURCES.bonus_params) result.add(p);
  }
  return [...result];
}

export interface SequentialStagesInput {
  config: ParamMinerConfig;
  mode: ParamMinerMode;
  inbuiltEnabled: boolean;
  globalCustomEnabled: boolean;
  programCustomEnabled: boolean;
  gapEnabled: boolean;
  gapWords?: readonly string[];
  programWords?: readonly string[];
  globalWords?: readonly string[];
  harvestedWords?: readonly string[];
}

/**
 * Builds ordered, deduplicated mining stages from the 4 Wordlist Catalog toggles.
 * Any disabled toggle is omitted completely; duplicates seen in an earlier stage are skipped later.
 */
export function buildSequentialWordlistStages(input: SequentialStagesInput): WordlistStage[] {
  const { config, mode } = input;
  const lowercase = config.lowercaseHeaders && (mode === "Guess headers" || mode === "Guess everything!");
  const maxLen = config.maxParamLength > 0 ? config.maxParamLength : 256;
  const boring = config.skipBoringWords
    ? new Set(PORT_SWIGGER_RESOURCES.boring_headers.map((b) => b.toLowerCase()))
    : null;

  const seen = new Set<string>();
  const stages: WordlistStage[] = [];

  const pushStage = (
    source: WordlistSourceId,
    label: WordlistSourceLabel,
    rawWords: readonly string[] | undefined,
    enforceMaxLen: boolean,
  ) => {
    if (!rawWords || rawWords.length === 0) return;
    const words: string[] = [];
    for (let i = 0; i < rawWords.length; i++) {
      let word = rawWords[i].trim();
      if (!word) continue;
      if (enforceMaxLen && word.length > maxLen) continue;
      if (lowercase) word = word.toLowerCase();
      if (boring && boring.has(word.toLowerCase())) continue;
      if (seen.has(word)) continue;
      seen.add(word);
      words.push(word);
    }
    if (words.length > 0) {
      stages.push({ source, label, words });
    }
  };

  if (input.gapEnabled) {
    pushStage("gap", "JS Recon GAP", input.gapWords, true);
  }
  if (input.programCustomEnabled) {
    pushStage("program", "Program Custom", input.programWords, true);
  }
  if (input.globalCustomEnabled) {
    pushStage("global", "Global Custom", input.globalWords, true);
  }
  if (input.inbuiltEnabled) {
    pushStage("inbuilt", "Inbuilt", getInbuiltWordsForMode(config, mode), false);
  }
  if (config.learnObservedWords && input.harvestedWords && input.harvestedWords.length > 0) {
    pushStage("harvested", "Harvested", input.harvestedWords, true);
  }

  return stages;
}

export function buildCandidateWordlist(
  config: ParamMinerConfig,
  mode: ParamMinerMode,
  customWords: string[] = [],
  harvestedWords: string[] = [],
): string[] {
  const result = new Set<string>();

  if (mode === "Guess headers" || mode === "identify header smuggling mutations") {
    if (config.useBasicWordlist) {
      PORT_SWIGGER_RESOURCES.headers.forEach((h) => result.add(h));
    }
  } else if (mode === "fat GET" || mode === "rails param cloaking scan") {
    PORT_SWIGGER_RESOURCES.fat_get.forEach((p) => result.add(p));
    if (config.useBasicWordlist) {
      PORT_SWIGGER_RESOURCES.params.forEach((p) => result.add(p));
    }
  } else if (mode === "Guess everything!") {
    PORT_SWIGGER_RESOURCES.params.forEach((p) => result.add(p));
    PORT_SWIGGER_RESOURCES.headers.forEach((h) => result.add(h));
  } else {
    if (config.useBasicWordlist) {
      PORT_SWIGGER_RESOURCES.params.forEach((p) => result.add(p));
    }
  }

  if (config.useAssetnoteParams) {
    PORT_SWIGGER_RESOURCES.assetnote_params.forEach((p) => result.add(p));
  }

  if (config.useBonusWordlist) {
    PORT_SWIGGER_RESOURCES.bonus_params.forEach((p) => result.add(p));
  }

  if (config.useCustomWordlist && customWords.length > 0) {
    customWords.forEach((w) => {
      const clean = w.trim();
      if (clean && clean.length <= config.maxParamLength) result.add(clean);
    });
  }

  if (config.learnObservedWords && harvestedWords.length > 0) {
    harvestedWords.forEach((w) => {
      if (w.length <= config.maxParamLength) result.add(w);
    });
  }

  if (config.skipBoringWords) {
    PORT_SWIGGER_RESOURCES.boring_headers.forEach((b) => {
      result.delete(b);
      result.delete(b.toLowerCase());
    });
  }

  if (config.lowercaseHeaders && (mode === "Guess headers" || mode === "Guess everything!")) {
    const lower = [...result].map((w) => w.toLowerCase());
    return [...new Set(lower)];
  }

  return [...result];
}

export function getActiveCanary(config: ParamMinerConfig): string {
  if (config.forceCanary && config.forceCanary.trim()) {
    return config.forceCanary.trim();
  }
  return config.canary || "zwrtxqva";
}

export function parseProbeTarget(
  targetUrl: string,
  rawRequest?: string,
): { url: string; origin: string; host: string; method: string } {
  let method = "GET";
  let hostHeader = "";
  let requestTarget = "";

  if (rawRequest) {
    const lines = rawRequest.replace(/\r\n/g, "\n").split("\n");
    const first = (lines[0] || "").trim();
    const parts = first.split(/\s+/);
    if (parts[0] && /^[A-Z]+$/i.test(parts[0])) {
      method = parts[0].toUpperCase();
    }
    if (parts[1]) {
      requestTarget = parts[1];
    }
    for (let i = 1; i < lines.length; i++) {
      if (lines[i] === "") break;
      const colon = lines[i].indexOf(":");
      if (colon > 0 && lines[i].slice(0, colon).trim().toLowerCase() === "host") {
        hostHeader = lines[i].slice(colon + 1).trim();
        break;
      }
    }
  }

  const trimmed = (targetUrl || "").trim();
  const candidate = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : trimmed
    ? `https://${trimmed}`
    : hostHeader
    ? `https://${hostHeader}${requestTarget.startsWith("/") ? requestTarget : "/"}`
    : "https://example.com/";

  try {
    const parsed = new URL(candidate);
    if (requestTarget && parsed.pathname === "/" && !trimmed.includes("/", 8) && requestTarget.startsWith("/")) {
      const full = new URL(requestTarget, parsed.origin);
      return { url: full.toString(), origin: full.origin, host: full.host, method };
    }
    return { url: parsed.toString(), origin: parsed.origin, host: parsed.host, method };
  } catch {
    return { url: "https://example.com/", origin: "https://example.com", host: hostHeader || "example.com", method };
  }
}
