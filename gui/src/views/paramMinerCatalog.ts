import { run } from "../api.ts";
import {
  DEFAULT_PARAM_MINER_CONFIG,
  estimateInbuiltWordCount,
  type ParamMinerConfig,
  type ParamMinerMode,
} from "./paramMinerEngine.ts";

export interface CustomWordlistMeta {
  enabled: boolean;
  fileName: string | null;
  count: number;
  updatedAt: number | null;
}

export interface GapWordlistMeta {
  enabled: boolean;
  count: number;
  lastSyncedAt: number | null;
}

export interface CatalogState {
  inbuiltEnabled: boolean;
  globalCustom: CustomWordlistMeta;
  programCustom: CustomWordlistMeta;
  gap: GapWordlistMeta;
}

export interface ProgramStatePayload {
  enabled: boolean;
  fileName: string | null;
  count: number;
  updatedAt: number | null;
  storage: "inline" | "idb";
  wordsText?: string;
}

const CATALOG_META_KEY = "brainproxy.paramMiner.catalog.v1";
const ATTACK_CONFIG_KEY = "brainproxy.paramMiner.attackConfig.v1";
const LEGACY_GLOBAL_KEY = "brainproxy.paramMiner.globalWordlist.v1";
const LEGACY_GLOBAL_DEFAULT = "api_secret\ndebug_token\ninternal_key";

const IDB_NAME = "brainproxy_param_miner_v1";
const IDB_STORE = "wordlists";
const IDB_GLOBAL_KEY = "global";
const INLINE_PROJECT_LIMIT_BYTES = 10 * 1024 * 1024;

export function defaultCatalogState(): CatalogState {
  return {
    inbuiltEnabled: true,
    globalCustom: {
      enabled: false,
      fileName: null,
      count: 0,
      updatedAt: null,
    },
    programCustom: {
      enabled: false,
      fileName: null,
      count: 0,
      updatedAt: null,
    },
    gap: {
      enabled: false,
      count: 0,
      lastSyncedAt: null,
    },
  };
}

/**
 * Parses a raw wordlist string into unique, trimmed, non-empty entries.
 * Uses an index scan instead of building intermediate arrays to stay fast on large files.
 */
export function parseWordlistText(text: string): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const len = text.length;
  let start = 0;
  for (let i = 0; i <= len; i++) {
    if (i === len || text.charCodeAt(i) === 10) {
      let end = i;
      if (end > start && text.charCodeAt(end - 1) === 13) {
        end--;
      }
      if (end > start) {
        const line = text.slice(start, end).trim();
        if (line.length > 0) {
          seen.add(line);
        }
      }
      start = i + 1;
    }
  }
  return [...seen];
}

export function getCatalogTotalActiveCount(
  catalog: CatalogState,
  mode: ParamMinerMode,
  attackConfig: ParamMinerConfig,
): number {
  let total = 0;
  if (catalog.inbuiltEnabled) {
    total += estimateInbuiltWordCount(attackConfig, mode);
  }
  if (catalog.globalCustom.enabled) {
    total += catalog.globalCustom.count;
  }
  if (catalog.programCustom.enabled) {
    total += catalog.programCustom.count;
  }
  if (catalog.gap.enabled) {
    total += catalog.gap.count;
  }
  return total;
}

export function serializeProgramStatePayload(
  meta: CustomWordlistMeta,
  wordsText: string,
): ProgramStatePayload {
  const useInline = wordsText.length <= INLINE_PROJECT_LIMIT_BYTES;
  return {
    enabled: meta.enabled,
    fileName: meta.fileName,
    count: meta.count,
    updatedAt: meta.updatedAt,
    storage: useInline ? "inline" : "idb",
    ...(useInline ? { wordsText } : {}),
  };
}

export function parseProgramStatePayload(raw: unknown): {
  meta: CustomWordlistMeta;
  storage: "inline" | "idb";
  words: string[] | null;
} | null {
  if (raw == null) return null;
  if (typeof raw === "string") {
    const words = parseWordlistText(raw);
    return {
      meta: {
        enabled: words.length > 0,
        fileName: words.length > 0 ? "migrated-program.txt" : null,
        count: words.length,
        updatedAt: null,
      },
      storage: "inline",
      words,
    };
  }
  if (typeof raw !== "object") return null;
  const obj = raw as Partial<ProgramStatePayload>;
  const words = typeof obj.wordsText === "string" ? parseWordlistText(obj.wordsText) : null;
  const count = typeof obj.count === "number" && Number.isFinite(obj.count) ? obj.count : words?.length ?? 0;
  return {
    meta: {
      enabled: Boolean(obj.enabled),
      fileName: typeof obj.fileName === "string" ? obj.fileName : null,
      count,
      updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : null,
    },
    storage: obj.storage === "idb" ? "idb" : "inline",
    words,
  };
}

function readLocalCatalogMeta(): Partial<CatalogState> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(CATALOG_META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<CatalogState>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalCatalogMeta(state: CatalogState): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      CATALOG_META_KEY,
      JSON.stringify({
        inbuiltEnabled: state.inbuiltEnabled,
        globalCustom: state.globalCustom,
        gap: { enabled: state.gap.enabled },
      }),
    );
  } catch {}
}

export function loadSavedAttackConfig(): ParamMinerConfig {
  if (typeof localStorage === "undefined") return { ...DEFAULT_PARAM_MINER_CONFIG };
  try {
    const raw = localStorage.getItem(ATTACK_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_PARAM_MINER_CONFIG };
    const parsed = JSON.parse(raw) as Partial<ParamMinerConfig>;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_PARAM_MINER_CONFIG };
    return { ...DEFAULT_PARAM_MINER_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_PARAM_MINER_CONFIG };
  }
}

export function saveAttackConfig(cfg: ParamMinerConfig): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(ATTACK_CONFIG_KEY, JSON.stringify(cfg));
  } catch {}
}

// --- IndexedDB Wordlist Backing Store (no DOM/localStorage lag on large files) ---

function openWordlistDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGetWords(key: string): Promise<string[] | null> {
  const db = await openWordlistDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const val = req.result;
        if (Array.isArray(val)) resolve(val as string[]);
        else if (typeof val === "string") resolve(parseWordlistText(val));
        else resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSetWords(key: string, words: string[]): Promise<boolean> {
  const db = await openWordlistDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      const req = store.put(words, key);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbDeleteWords(key: string): Promise<void> {
  const db = await openWordlistDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      const req = store.delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// --- Non-rendered in-memory caches (never stored in React UI state) ---

const memoryWordCache = new Map<string, string[]>();
const gapCacheByProject = new Map<string, string[]>();
let legacyMigrated = false;

function programKey(project: string): string {
  return `program:${project || "_default"}`;
}

// --- Reactive Catalog Store (lightweight metadata only) ---

function createInitialCatalog(): CatalogState {
  const base = defaultCatalogState();
  const saved = readLocalCatalogMeta();
  return {
    inbuiltEnabled: typeof saved.inbuiltEnabled === "boolean" ? saved.inbuiltEnabled : base.inbuiltEnabled,
    globalCustom: {
      enabled: typeof saved.globalCustom?.enabled === "boolean" ? saved.globalCustom.enabled : false,
      fileName: typeof saved.globalCustom?.fileName === "string" ? saved.globalCustom.fileName : null,
      count: typeof saved.globalCustom?.count === "number" ? saved.globalCustom.count : 0,
      updatedAt: typeof saved.globalCustom?.updatedAt === "number" ? saved.globalCustom.updatedAt : null,
    },
    programCustom: base.programCustom,
    gap: {
      enabled: typeof saved.gap?.enabled === "boolean" ? saved.gap.enabled : false,
      count: 0,
      lastSyncedAt: null,
    },
  };
}

let catalogSnapshot: CatalogState = createInitialCatalog();
const listeners = new Set<() => void>();

function emitCatalog(): void {
  for (const l of listeners) l();
}

export function getCatalogSnapshot(): CatalogState {
  return catalogSnapshot;
}

export function subscribeCatalog(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function updateCatalog(updater: (prev: CatalogState) => CatalogState): void {
  catalogSnapshot = updater(catalogSnapshot);
  writeLocalCatalogMeta(catalogSnapshot);
  emitCatalog();
}

export function setInbuiltEnabled(enabled: boolean): void {
  updateCatalog((prev) => ({ ...prev, inbuiltEnabled: enabled }));
}

export function setGlobalCustomEnabled(enabled: boolean): void {
  updateCatalog((prev) => ({
    ...prev,
    globalCustom: { ...prev.globalCustom, enabled },
  }));
}

export function setGapEnabled(enabled: boolean): void {
  updateCatalog((prev) => ({
    ...prev,
    gap: { ...prev.gap, enabled },
  }));
}

async function migrateLegacyGlobalIfNeeded(): Promise<void> {
  if (legacyMigrated || typeof localStorage === "undefined") return;
  legacyMigrated = true;
  try {
    const legacy = localStorage.getItem(LEGACY_GLOBAL_KEY);
    if (!legacy) return;
    if (legacy.trim() === LEGACY_GLOBAL_DEFAULT.trim()) {
      localStorage.removeItem(LEGACY_GLOBAL_KEY);
      return;
    }
    const existing = await idbGetWords(IDB_GLOBAL_KEY);
    if (!existing && catalogSnapshot.globalCustom.count === 0) {
      const words = parseWordlistText(legacy);
      if (words.length > 0) {
        memoryWordCache.set(IDB_GLOBAL_KEY, words);
        await idbSetWords(IDB_GLOBAL_KEY, words);
        updateCatalog((prev) => ({
          ...prev,
          globalCustom: {
            enabled: prev.globalCustom.enabled,
            fileName: "migrated-global.txt",
            count: words.length,
            updatedAt: Date.now(),
          },
        }));
      }
    }
    localStorage.removeItem(LEGACY_GLOBAL_KEY);
  } catch {}
}

export async function saveGlobalCustomFile(fileName: string, rawText: string): Promise<{ fileName: string; count: number }> {
  const words = parseWordlistText(rawText);
  const now = Date.now();
  memoryWordCache.set(IDB_GLOBAL_KEY, words);
  await idbSetWords(IDB_GLOBAL_KEY, words);
  updateCatalog((prev) => ({
    ...prev,
    globalCustom: {
      enabled: words.length > 0,
      fileName,
      count: words.length,
      updatedAt: now,
    },
  }));
  return { fileName, count: words.length };
}

export async function clearGlobalCustomFile(): Promise<void> {
  memoryWordCache.delete(IDB_GLOBAL_KEY);
  await idbDeleteWords(IDB_GLOBAL_KEY);
  updateCatalog((prev) => ({
    ...prev,
    globalCustom: {
      enabled: false,
      fileName: null,
      count: 0,
      updatedAt: null,
    },
  }));
}

export async function loadGlobalCustomWords(): Promise<string[]> {
  await migrateLegacyGlobalIfNeeded();
  const cached = memoryWordCache.get(IDB_GLOBAL_KEY);
  if (cached) return cached;
  const stored = await idbGetWords(IDB_GLOBAL_KEY);
  if (stored) {
    memoryWordCache.set(IDB_GLOBAL_KEY, stored);
    return stored;
  }
  return [];
}

export async function loadProgramCustomForProject(project: string): Promise<void> {
  await migrateLegacyGlobalIfNeeded();
  if (!project) return;
  const key = programKey(project);
  try {
    const res = await run<{ present?: boolean; data?: unknown }>(["project", "state", "param_miner_custom"], {
      project,
    });
    if (res?.present && res.data != null) {
      const parsed = parseProgramStatePayload(res.data);
      if (parsed) {
        if (parsed.words) {
          memoryWordCache.set(key, parsed.words);
        } else if (parsed.storage === "idb") {
          const fromIdb = await idbGetWords(key);
          if (fromIdb) memoryWordCache.set(key, fromIdb);
        }
        updateCatalog((prev) => ({
          ...prev,
          programCustom: parsed.meta,
        }));
        return;
      }
    }
  } catch {}

  memoryWordCache.delete(key);
  updateCatalog((prev) => ({
    ...prev,
    programCustom: {
      enabled: false,
      fileName: null,
      count: 0,
      updatedAt: null,
    },
  }));
}

async function persistProgramMetaAndWords(
  project: string,
  meta: CustomWordlistMeta,
  words: string[] | null,
): Promise<void> {
  const key = programKey(project);
  if (words === null) {
    const cached = memoryWordCache.get(key) ?? (await idbGetWords(key)) ?? [];
    words = cached;
  }
  const wordsText = words.join("\n");
  const payload = serializeProgramStatePayload(meta, wordsText);
  if (payload.storage === "idb") {
    await idbSetWords(key, words);
  }
  await run(["project", "state", "param_miner_custom", "--set"], {
    project,
    stdin: JSON.stringify(payload),
  }).catch(() => {});
}

export async function setProgramCustomEnabled(project: string, enabled: boolean): Promise<void> {
  const nextMeta: CustomWordlistMeta = { ...catalogSnapshot.programCustom, enabled };
  updateCatalog((prev) => ({
    ...prev,
    programCustom: nextMeta,
  }));
  await persistProgramMetaAndWords(project, nextMeta, null);
}

export async function saveProgramCustomFile(
  project: string,
  fileName: string,
  rawText: string,
): Promise<{ fileName: string; count: number }> {
  const words = parseWordlistText(rawText);
  const now = Date.now();
  const nextMeta: CustomWordlistMeta = {
    enabled: words.length > 0,
    fileName,
    count: words.length,
    updatedAt: now,
  };
  const key = programKey(project);
  memoryWordCache.set(key, words);
  updateCatalog((prev) => ({
    ...prev,
    programCustom: nextMeta,
  }));
  await persistProgramMetaAndWords(project, nextMeta, words);
  return { fileName, count: words.length };
}

export async function clearProgramCustomFile(project: string): Promise<void> {
  const key = programKey(project);
  memoryWordCache.delete(key);
  await idbDeleteWords(key);
  const nextMeta: CustomWordlistMeta = {
    enabled: false,
    fileName: null,
    count: 0,
    updatedAt: null,
  };
  updateCatalog((prev) => ({
    ...prev,
    programCustom: nextMeta,
  }));
  await run(["project", "state", "param_miner_custom", "--set"], {
    project,
    stdin: JSON.stringify(serializeProgramStatePayload(nextMeta, "")),
  }).catch(() => {});
}

export async function getProgramCustomWords(project: string): Promise<string[]> {
  const key = programKey(project);
  const cached = memoryWordCache.get(key);
  if (cached) return cached;
  const fromIdb = await idbGetWords(key);
  if (fromIdb) {
    memoryWordCache.set(key, fromIdb);
    return fromIdb;
  }
  try {
    const res = await run<{ present?: boolean; data?: unknown }>(["project", "state", "param_miner_custom"], {
      project,
    });
    if (res?.present && res.data != null) {
      const parsed = parseProgramStatePayload(res.data);
      if (parsed?.words) {
        memoryWordCache.set(key, parsed.words);
        return parsed.words;
      }
    }
  } catch {}
  return [];
}

/** Loads ALL JS Recon (GAP) parameter names directly without any filtering. */
export async function refreshGapParams(project: string): Promise<string[]> {
  if (!project) return [];
  const res = await run<{ items?: { name: string }[] }>(["js", "params"], { project });
  const seen = new Set<string>();
  const items = res?.items ?? [];
  for (let i = 0; i < items.length; i++) {
    const name = items[i]?.name?.trim();
    if (name) seen.add(name);
  }
  const unique = [...seen];
  const cacheKey = project || "_default";
  gapCacheByProject.set(cacheKey, unique);
  updateCatalog((prev) => ({
    ...prev,
    gap: {
      ...prev.gap,
      count: unique.length,
      lastSyncedAt: Date.now(),
    },
  }));
  return unique;
}

export async function getGapParamsForProject(project: string, forceRefresh = true): Promise<string[]> {
  const cacheKey = project || "_default";
  if (!forceRefresh) {
    const cached = gapCacheByProject.get(cacheKey);
    if (cached) return cached;
  }
  try {
    return await refreshGapParams(project);
  } catch {
    return gapCacheByProject.get(cacheKey) ?? [];
  }
}
