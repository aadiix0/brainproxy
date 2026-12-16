// Pure domain model, persistence normalization, filtering, and collection/item mutations for Organiser.

import { splitRaw } from "../ui/message.ts";
import { parseRequestMessage, parseResponseMessage, utf8ByteLength } from "./httpMessage.ts";

export type OrganiserStatus = "new" | "in_progress" | "postponed" | "done" | "ignored";

export type OrganiserColor =
  | "none"
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "turquoise"
  | "cyan"
  | "blue"
  | "pink"
  | "magenta"
  | "gray";

export type OrganiserColumnKey =
  | "id"
  | "status"
  | "tool"
  | "method"
  | "host"
  | "path"
  | "paramCount"
  | "length"
  | "statusCode"
  | "createdAt"
  | "query"
  | "notes";

export interface OrganiserStatusMeta {
  id: OrganiserStatus;
  label: string;
  symbol: string;
}

export const ORGANISER_STATUSES: readonly OrganiserStatusMeta[] = [
  { id: "new", label: "New", symbol: "→" },
  { id: "in_progress", label: "In progress", symbol: "◐" },
  { id: "postponed", label: "Postponed", symbol: "⏸" },
  { id: "done", label: "Done", symbol: "✓" },
  { id: "ignored", label: "Ignored", symbol: "⊘" },
];

export interface OrganiserColorMeta {
  id: OrganiserColor;
  label: string;
  hex: string;
}

export const ORGANISER_COLORS: readonly OrganiserColorMeta[] = [
  { id: "none", label: "None", hex: "" },
  { id: "red", label: "Red", hex: "#d93025" },
  { id: "orange", label: "Orange", hex: "#e07b24" },
  { id: "yellow", label: "Yellow", hex: "#d4a72c" },
  { id: "green", label: "Green", hex: "#2f9e44" },
  { id: "turquoise", label: "Turquoise", hex: "#14b8a6" },
  { id: "cyan", label: "Cyan", hex: "#15aabf" },
  { id: "blue", label: "Blue", hex: "#2f45e0" },
  { id: "pink", label: "Pink", hex: "#e598c8" },
  { id: "magenta", label: "Magenta", hex: "#ae3ec9" },
  { id: "gray", label: "Gray", hex: "#6c757d" },
];

export const ORGANISER_COLUMNS_META: readonly { key: OrganiserColumnKey; label: string; defaultVisible: boolean }[] = [
  { key: "id", label: "#", defaultVisible: true },
  { key: "status", label: "Status", defaultVisible: true },
  { key: "tool", label: "Tool", defaultVisible: true },
  { key: "method", label: "Method", defaultVisible: true },
  { key: "host", label: "Host", defaultVisible: true },
  { key: "path", label: "Path", defaultVisible: true },
  { key: "paramCount", label: "Param count", defaultVisible: true },
  { key: "length", label: "Length", defaultVisible: true },
  { key: "statusCode", label: "Status code", defaultVisible: true },
  { key: "createdAt", label: "Time", defaultVisible: true },
  { key: "query", label: "Query", defaultVisible: true },
  { key: "notes", label: "Notes", defaultVisible: true },
];

export interface OrganiserCollection {
  id: string;
  name: string;
  createdAt: string;
  system?: boolean;
}

export interface OrganiserItem {
  id: number;
  collectionId: string;
  status: OrganiserStatus;
  color: OrganiserColor;
  tool: string;
  method: string;
  target: string;
  url: string;
  host: string;
  path: string;
  query: string;
  paramCount: number;
  length: number | null;
  statusCode: number | null;
  createdAt: string;
  rawRequest: string;
  rawResponse: string;
  binary?: boolean;
  notes: string;
  historyId?: number | null;
  inScope?: boolean;
}

export interface OrganiserState {
  v: 1;
  nextId: number;
  activeCollectionId: string;
  collections: OrganiserCollection[];
  items: OrganiserItem[];
}

export interface OrganiserItemInput {
  rawRequest: string;
  target: string;
  rawResponse?: string;
  binary?: boolean;
  tool?: string;
  status?: OrganiserStatus;
  color?: OrganiserColor;
  statusCode?: number | null;
  length?: number | null;
  url?: string;
  notes?: string;
  collectionId?: string;
  historyId?: number | null;
  inScope?: boolean;
  createdAt?: string;
}

export type OrganiserMimeType =
  | "html"
  | "script"
  | "xml"
  | "css"
  | "otherText"
  | "images"
  | "flash"
  | "otherBinary";

export type OrganiserStatusClass = "2xx" | "3xx" | "4xx" | "5xx";

export const ORGANISER_MIME_TYPES: readonly { id: OrganiserMimeType; label: string }[] = [
  { id: "html", label: "HTML" },
  { id: "script", label: "Script" },
  { id: "xml", label: "XML" },
  { id: "css", label: "CSS" },
  { id: "otherText", label: "Other text" },
  { id: "images", label: "Images" },
  { id: "flash", label: "Flash" },
  { id: "otherBinary", label: "Other binary" },
];

export const ORGANISER_STATUS_CLASSES: readonly { id: OrganiserStatusClass; label: string }[] = [
  { id: "2xx", label: "2xx [success]" },
  { id: "3xx", label: "3xx [redirection]" },
  { id: "4xx", label: "4xx [request error]" },
  { id: "5xx", label: "5xx [server error]" },
];

export const ORGANISER_TOOLS: readonly { id: string; label: string }[] = [
  { id: "Target", label: "Target" },
  { id: "Proxy", label: "Proxy" },
  { id: "Scanner", label: "Scanner" },
  { id: "Fuzzer", label: "Fuzzer" },
  { id: "Replay", label: "Replay" },
  { id: "Auth Analyzer", label: "Auth Analyzer" },
  { id: "Organiser", label: "Organiser" },
  { id: "Intercept", label: "Intercept" },
  { id: "Findings", label: "Findings" },
  { id: "JS Recon", label: "JS Recon" },
  { id: "Extensions", label: "Extensions" },
];

export interface OrganiserFilterState {
  statuses: OrganiserStatus[];
  hideAllStatuses?: boolean;
  colors: OrganiserColor[];
  method: string;
  statusCode: string;
  tool: string;
  onlyWithNotes: boolean;
  onlyWithResponse: boolean;
  onlyInScope: boolean;
  onlyParameterized?: boolean;
  onlyHighlighted?: boolean;
  /** Undefined = all MIME types enabled; empty array = none enabled. */
  mimeTypes?: OrganiserMimeType[];
  /** Undefined = all 2xx-5xx enabled; empty array = none enabled. */
  statusClasses?: OrganiserStatusClass[];
  /** Undefined = all tools enabled; empty array = none enabled. */
  tools?: string[];
  searchTerm?: string;
  searchRegex?: boolean;
  searchCaseSensitive?: boolean;
  searchNegative?: boolean;
  showExtensionsEnabled?: boolean;
  showExtensions?: string;
  hideExtensionsEnabled?: boolean;
  hideExtensions?: string;
}

export const INBOX_COLLECTION_ID = "inbox";

export const DEFAULT_SHOW_EXTENSIONS = "asp,aspx,jsp,php";
export const DEFAULT_HIDE_EXTENSIONS = "js,gif,jpg,png,css";

export const DEFAULT_ORGANISER_FILTERS: OrganiserFilterState = {
  statuses: [],
  hideAllStatuses: false,
  colors: [],
  method: "",
  statusCode: "",
  tool: "",
  onlyWithNotes: false,
  onlyWithResponse: false,
  onlyInScope: false,
  onlyParameterized: false,
  onlyHighlighted: false,
  mimeTypes: undefined,
  statusClasses: undefined,
  tools: undefined,
  searchTerm: "",
  searchRegex: false,
  searchCaseSensitive: false,
  searchNegative: false,
  showExtensionsEnabled: false,
  showExtensions: DEFAULT_SHOW_EXTENSIONS,
  hideExtensionsEnabled: false,
  hideExtensions: DEFAULT_HIDE_EXTENSIONS,
};

export function hideAllOrganiserFilters(): OrganiserFilterState {
  return {
    ...DEFAULT_ORGANISER_FILTERS,
    statuses: [],
    hideAllStatuses: true,
    mimeTypes: [],
    statusClasses: [],
    tools: [],
  };
}

export function normalizeOrganiserFilters(raw: unknown): OrganiserFilterState {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_ORGANISER_FILTERS };
  const p = raw as Record<string, unknown>;
  const validMimes = new Set<string>(ORGANISER_MIME_TYPES.map((m) => m.id));
  const validClasses = new Set<string>(ORGANISER_STATUS_CLASSES.map((c) => c.id));
  return {
    ...DEFAULT_ORGANISER_FILTERS,
    statuses: Array.isArray(p.statuses) ? p.statuses.filter(isStatus) : [],
    hideAllStatuses: p.hideAllStatuses === true,
    colors: Array.isArray(p.colors) ? p.colors.filter(isColor) : [],
    method: typeof p.method === "string" ? p.method : "",
    statusCode: typeof p.statusCode === "string" ? p.statusCode : "",
    tool: typeof p.tool === "string" ? p.tool : "",
    onlyWithNotes: p.onlyWithNotes === true,
    onlyWithResponse: p.onlyWithResponse === true,
    onlyInScope: p.onlyInScope === true,
    onlyParameterized: p.onlyParameterized === true,
    onlyHighlighted: p.onlyHighlighted === true,
    mimeTypes: Array.isArray(p.mimeTypes)
      ? (p.mimeTypes.filter((x): x is OrganiserMimeType => typeof x === "string" && validMimes.has(x)))
      : undefined,
    statusClasses: Array.isArray(p.statusClasses)
      ? (p.statusClasses.filter((x): x is OrganiserStatusClass => typeof x === "string" && validClasses.has(x)))
      : undefined,
    tools: Array.isArray(p.tools)
      ? p.tools.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : undefined,
    searchTerm: typeof p.searchTerm === "string" ? p.searchTerm : "",
    searchRegex: p.searchRegex === true,
    searchCaseSensitive: p.searchCaseSensitive === true,
    searchNegative: p.searchNegative === true,
    showExtensionsEnabled: p.showExtensionsEnabled === true,
    showExtensions: typeof p.showExtensions === "string" ? p.showExtensions : DEFAULT_SHOW_EXTENSIONS,
    hideExtensionsEnabled: p.hideExtensionsEnabled === true,
    hideExtensions: typeof p.hideExtensions === "string" ? p.hideExtensions : DEFAULT_HIDE_EXTENSIONS,
  };
}

export function defaultVisibleColumns(): Record<OrganiserColumnKey, boolean> {
  const out = {} as Record<OrganiserColumnKey, boolean>;
  for (const c of ORGANISER_COLUMNS_META) out[c.key] = c.defaultVisible;
  return out;
}

export function defaultOrganiserState(nowIso = new Date().toISOString()): OrganiserState {
  return {
    v: 1,
    nextId: 1,
    activeCollectionId: INBOX_COLLECTION_ID,
    collections: [
      {
        id: INBOX_COLLECTION_ID,
        name: "Inbox",
        createdAt: nowIso,
        system: true,
      },
    ],
    items: [],
  };
}

function isStatus(v: unknown): v is OrganiserStatus {
  return v === "new" || v === "in_progress" || v === "postponed" || v === "done" || v === "ignored";
}

function isColor(v: unknown): v is OrganiserColor {
  return (
    v === "none" ||
    v === "red" ||
    v === "orange" ||
    v === "yellow" ||
    v === "green" ||
    v === "turquoise" ||
    v === "cyan" ||
    v === "blue" ||
    v === "pink" ||
    v === "magenta" ||
    v === "gray"
  );
}

export function normalizeOrganiserColor(c?: string): OrganiserColor {
  if (!c) return "none";
  const lower = c.trim().toLowerCase();
  if (lower === "teal" || lower === "aqua" || lower === "turqoise" || lower === "torquoise") return "turquoise";
  return isColor(lower) ? lower : "none";
}

export function parseRequestSummary(
  rawRequest: string,
  target = "",
  urlOverride?: string,
): {
  method: string;
  target: string;
  url: string;
  host: string;
  path: string;
  query: string;
  paramCount: number;
} {
  const parsed = parseRequestMessage(rawRequest);
  const hostHeader = parsed.headers.find((h) => h.name.toLowerCase() === "host")?.value?.trim() ?? "";

  let resolvedTarget = target.trim();
  if (!resolvedTarget) {
    if (/^https?:\/\//i.test(parsed.target)) {
      try {
        resolvedTarget = new URL(parsed.target).origin;
      } catch {
        resolvedTarget = "";
      }
    } else if (urlOverride) {
      try {
        resolvedTarget = new URL(urlOverride).origin;
      } catch {
        resolvedTarget = "";
      }
    } else if (hostHeader) {
      resolvedTarget = `https://${hostHeader}`;
    }
  }

  let url = (urlOverride ?? "").trim();
  let host = hostHeader;
  let path = parsed.path || "/";
  let query = parsed.queryRaw || "";

  if (!url) {
    if (/^https?:\/\//i.test(parsed.target)) {
      url = parsed.target;
    } else if (resolvedTarget) {
      const cleanRel = parsed.target.startsWith("/") ? parsed.target : `/${parsed.target}`;
      url = `${resolvedTarget.replace(/\/$/, "")}${cleanRel}`;
    } else {
      url = parsed.target || "/";
    }
  }

  if (/^https?:\/\//i.test(url)) {
    try {
      const u = new URL(url);
      if (!host) host = u.host;
      else if (u.host) host = u.host;
      if (!parsed.target.includes("?") && u.search) {
        query = u.search.slice(1);
      }
      if (!rawRequest.trim() && u.pathname) {
        path = u.pathname;
      }
    } catch {
      /* keep header-derived values */
    }
  }

  if (!host && resolvedTarget) {
    host = resolvedTarget.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  }

  // Matches Burp's Param count (query + body + cookies).
  const paramCount = parsed.queryParams.length + parsed.bodyParams.length + parsed.cookies.length;

  return {
    method: (parsed.method || "GET").toUpperCase(),
    target: resolvedTarget,
    url,
    host,
    path,
    query,
    paramCount,
  };
}

export function parseResponseSummary(
  rawResponse = "",
  statusCodeOverride?: number | null,
  lengthOverride?: number | null,
): { statusCode: number | null; length: number | null } {
  const trimmed = rawResponse ?? "";
  let statusCode = statusCodeOverride ?? null;
  let length = lengthOverride ?? null;

  if (trimmed.trim()) {
    const parsed = parseResponseMessage(trimmed);
    if (statusCode == null && parsed.status > 0) statusCode = parsed.status;
    if (length == null) {
      length = utf8ByteLength(trimmed);
    }
  }
  return { statusCode, length };
}

export function normalizeOrganiserState(raw: unknown): OrganiserState {
  const base = defaultOrganiserState();
  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Record<string, unknown>;

  const seenCollections = new Map<string, OrganiserCollection>();
  seenCollections.set(INBOX_COLLECTION_ID, base.collections[0]);

  if (Array.isArray(obj.collections)) {
    for (const entry of obj.collections) {
      if (!entry || typeof entry !== "object") continue;
      const c = entry as Record<string, unknown>;
      const id = typeof c.id === "string" && c.id.trim() ? c.id.trim() : "";
      const name = typeof c.name === "string" && c.name.trim() ? c.name.trim() : "";
      if (!id || !name) continue;
      if (id === INBOX_COLLECTION_ID) {
        seenCollections.set(id, {
          id,
          name: "Inbox",
          createdAt: typeof c.createdAt === "string" && c.createdAt ? c.createdAt : base.collections[0].createdAt,
          system: true,
        });
      } else if (!seenCollections.has(id)) {
        seenCollections.set(id, {
          id,
          name,
          createdAt: typeof c.createdAt === "string" && c.createdAt ? c.createdAt : base.collections[0].createdAt,
        });
      }
    }
  }

  const collections = [...seenCollections.values()];
  const validColIds = new Set(collections.map((c) => c.id));
  const items: OrganiserItem[] = [];
  const usedIds = new Set<number>();
  let maxId = 0;

  if (Array.isArray(obj.items)) {
    for (const rawItem of obj.items) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const it = rawItem as Record<string, unknown>;
      let id = typeof it.id === "number" && Number.isInteger(it.id) && it.id > 0 ? it.id : maxId + 1;
      while (usedIds.has(id)) id++;
      usedIds.add(id);
      if (id > maxId) maxId = id;

      const rawRequest = typeof it.rawRequest === "string" ? it.rawRequest : "";
      const rawResponse = typeof it.rawResponse === "string" ? it.rawResponse : "";
      const target = typeof it.target === "string" ? it.target : "";
      const urlOverride = typeof it.url === "string" ? it.url : undefined;
      const reqSummary = parseRequestSummary(rawRequest, target, urlOverride);
      const respSummary = parseResponseSummary(
        rawResponse,
        typeof it.statusCode === "number" ? it.statusCode : null,
        typeof it.length === "number" ? it.length : null,
      );

      const collectionId =
        typeof it.collectionId === "string" && validColIds.has(it.collectionId)
          ? it.collectionId
          : INBOX_COLLECTION_ID;

      items.push({
        id,
        collectionId,
        status: isStatus(it.status) ? it.status : "new",
        color: isColor(it.color) ? it.color : "none",
        tool: typeof it.tool === "string" && it.tool.trim() ? it.tool.trim() : "Proxy",
        method: typeof it.method === "string" && it.method.trim() ? it.method.trim().toUpperCase() : reqSummary.method,
        target: reqSummary.target,
        url: reqSummary.url,
        host: typeof it.host === "string" && it.host ? it.host : reqSummary.host,
        path: typeof it.path === "string" && it.path ? it.path : reqSummary.path,
        query: typeof it.query === "string" ? it.query : reqSummary.query,
        paramCount: typeof it.paramCount === "number" && it.paramCount >= 0 ? it.paramCount : reqSummary.paramCount,
        length: respSummary.length,
        statusCode: respSummary.statusCode,
        createdAt: typeof it.createdAt === "string" && it.createdAt ? it.createdAt : new Date().toISOString(),
        rawRequest,
        rawResponse,
        ...(it.binary === true ? { binary: true } : {}),
        notes: typeof it.notes === "string" ? it.notes : "",
        ...(typeof it.historyId === "number" ? { historyId: it.historyId } : {}),
        ...(typeof it.inScope === "boolean" ? { inScope: it.inScope } : {}),
      });
    }
  }

  const storedNextId = typeof obj.nextId === "number" && Number.isInteger(obj.nextId) ? obj.nextId : 1;
  const nextId = Math.max(storedNextId, maxId + 1);
  const activeCollectionId =
    typeof obj.activeCollectionId === "string" && validColIds.has(obj.activeCollectionId)
      ? obj.activeCollectionId
      : INBOX_COLLECTION_ID;

  return {
    v: 1,
    nextId,
    activeCollectionId,
    collections,
    items,
  };
}

export function addOrganiserItem(
  state: OrganiserState,
  input: OrganiserItemInput,
): { state: OrganiserState; item: OrganiserItem } {
  const validColIds = new Set(state.collections.map((c) => c.id));
  const collectionId =
    input.collectionId && validColIds.has(input.collectionId) ? input.collectionId : INBOX_COLLECTION_ID;
  const req = parseRequestSummary(input.rawRequest, input.target, input.url);
  const resp = parseResponseSummary(input.rawResponse ?? "", input.statusCode, input.length);
  const id = Math.max(1, state.nextId);
  const item: OrganiserItem = {
    id,
    collectionId,
    status: input.status ?? "new",
    color: input.color ?? "none",
    tool: input.tool?.trim() || "Proxy",
    method: req.method,
    target: req.target,
    url: req.url,
    host: req.host,
    path: req.path,
    query: req.query,
    paramCount: req.paramCount,
    length: resp.length,
    statusCode: resp.statusCode,
    createdAt: input.createdAt ?? new Date().toISOString(),
    rawRequest: input.rawRequest,
    rawResponse: input.rawResponse ?? "",
    ...(input.binary ? { binary: true } : {}),
    notes: input.notes ?? "",
    ...(input.historyId != null ? { historyId: input.historyId } : {}),
    ...(input.inScope != null ? { inScope: input.inScope } : {}),
  };
  return {
    state: {
      ...state,
      nextId: id + 1,
      items: [item, ...state.items],
    },
    item,
  };
}

export function updateOrganiserItem(
  state: OrganiserState,
  id: number,
  patch: Partial<OrganiserItem>,
): OrganiserState {
  let changed = false;
  const items = state.items.map((item) => {
    if (item.id !== id) return item;
    changed = true;
    const nextRawReq = patch.rawRequest ?? item.rawRequest;
    const nextTarget = patch.target ?? item.target;
    const nextRawResp = patch.rawResponse ?? item.rawResponse;
    const reqChanged = patch.rawRequest !== undefined || patch.target !== undefined;
    const respChanged = patch.rawResponse !== undefined || patch.statusCode !== undefined || patch.length !== undefined;
    const reqSummary = reqChanged ? parseRequestSummary(nextRawReq, nextTarget) : null;
    const respSummary = respChanged
      ? parseResponseSummary(nextRawResp, patch.statusCode ?? item.statusCode, patch.length ?? item.length)
      : null;

    return {
      ...item,
      ...patch,
      ...(reqSummary
        ? {
            method: reqSummary.method,
            target: reqSummary.target,
            url: reqSummary.url,
            host: reqSummary.host,
            path: reqSummary.path,
            query: reqSummary.query,
            paramCount: reqSummary.paramCount,
          }
        : {}),
      ...(respSummary
        ? {
            statusCode: respSummary.statusCode,
            length: respSummary.length,
          }
        : {}),
    };
  });
  return changed ? { ...state, items } : state;
}

export function updateOrganiserItems(
  state: OrganiserState,
  ids: number[],
  patch: Partial<Pick<OrganiserItem, "status" | "color" | "collectionId">>,
): OrganiserState {
  const idSet = new Set(ids);
  if (idSet.size === 0) return state;
  let nextCollectionId = patch.collectionId;
  if (nextCollectionId && !state.collections.some((c) => c.id === nextCollectionId)) {
    nextCollectionId = undefined;
  }
  const items = state.items.map((item) =>
    idSet.has(item.id)
      ? {
          ...item,
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.color !== undefined ? { color: patch.color } : {}),
          ...(nextCollectionId !== undefined ? { collectionId: nextCollectionId } : {}),
        }
      : item,
  );
  return { ...state, items };
}

export function deleteOrganiserItems(state: OrganiserState, ids: number[]): OrganiserState {
  const idSet = new Set(ids);
  if (idSet.size === 0) return state;
  return {
    ...state,
    items: state.items.filter((item) => !idSet.has(item.id)),
  };
}

export function copyOrganiserItems(
  state: OrganiserState,
  ids: number[],
  targetCollectionId: string,
): OrganiserState {
  if (!state.collections.some((c) => c.id === targetCollectionId)) return state;
  const idSet = new Set(ids);
  const selected = state.items.filter((item) => idSet.has(item.id));
  if (selected.length === 0) return state;
  let nextId = Math.max(1, state.nextId);
  const clones: OrganiserItem[] = selected.map((item) => ({
    ...item,
    id: nextId++,
    collectionId: targetCollectionId,
    createdAt: new Date().toISOString(),
  }));
  return {
    ...state,
    nextId,
    items: [...clones, ...state.items],
  };
}

function makeCollectionId(name: string, existingIds: Set<string>): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "collection";
  let candidate = slug;
  let n = 2;
  while (existingIds.has(candidate)) {
    candidate = `${slug}-${n++}`;
  }
  return candidate;
}

export function createOrganiserCollection(
  state: OrganiserState,
  name: string,
): { state: OrganiserState; collection: OrganiserCollection | null } {
  const clean = name.trim();
  if (!clean) return { state, collection: null };
  const duplicate = state.collections.find((c) => c.name.toLowerCase() === clean.toLowerCase());
  if (duplicate) return { state, collection: null };
  const existingIds = new Set(state.collections.map((c) => c.id));
  const collection: OrganiserCollection = {
    id: makeCollectionId(clean, existingIds),
    name: clean,
    createdAt: new Date().toISOString(),
  };
  return {
    state: {
      ...state,
      collections: [...state.collections, collection],
      activeCollectionId: collection.id,
    },
    collection,
  };
}

export function renameOrganiserCollection(
  state: OrganiserState,
  id: string,
  name: string,
): OrganiserState {
  const clean = name.trim();
  if (!clean || id === INBOX_COLLECTION_ID) return state;
  if (state.collections.some((c) => c.id !== id && c.name.toLowerCase() === clean.toLowerCase())) {
    return state;
  }
  return {
    ...state,
    collections: state.collections.map((c) => (c.id === id ? { ...c, name: clean } : c)),
  };
}

export function deleteOrganiserCollection(state: OrganiserState, id: string): OrganiserState {
  if (id === INBOX_COLLECTION_ID) return state;
  const collections = state.collections.filter((c) => c.id !== id);
  if (collections.length === state.collections.length) return state;
  return {
    ...state,
    activeCollectionId: state.activeCollectionId === id ? INBOX_COLLECTION_ID : state.activeCollectionId,
    collections,
    items: state.items.filter((item) => item.collectionId !== id),
  };
}

export function clearOrganiserCollection(state: OrganiserState, id: string): OrganiserState {
  return {
    ...state,
    items: state.items.filter((item) => item.collectionId !== id),
  };
}

function matchStatusCodeFilter(statusCode: number | null, expr: string): boolean {
  const clean = expr.trim();
  if (!clean) return true;
  if (statusCode == null) return false;
  const tokens = clean.split(/[,\s]+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const codeStr = String(statusCode);
  return tokens.some((tok) => {
    const t = tok.toLowerCase();
    if (/^\dxx$/.test(t)) return codeStr.startsWith(t[0]);
    const range = /^(\d{3})-(\d{3})$/.exec(t);
    if (range) return statusCode >= Number(range[1]) && statusCode <= Number(range[2]);
    return codeStr === t || codeStr.startsWith(t);
  });
}

function inferOrganiserMime(item: OrganiserItem): OrganiserMimeType {
  const head = splitRaw(item.rawResponse).head;
  const ctMatch = /^content-type:\s*([^;\r\n]+)/im.exec(head);
  const ct = (ctMatch?.[1] ?? "").trim().toLowerCase();
  const ext = extractPathExtension(item.path);

  if (ct) {
    if (ct.includes("html")) return "html";
    if (ct.includes("javascript") || ct.includes("ecmascript") || ct === "application/x-javascript") return "script";
    if (ct.startsWith("image/")) return "images";
    if (ct.includes("xml")) return "xml";
    if (ct.includes("css")) return "css";
    if (ct.includes("shockwave-flash")) return "flash";
    if (ct.startsWith("text/") || ct.includes("json") || ct.includes("x-www-form-urlencoded") || ct.includes("graphql")) {
      return "otherText";
    }
    return "otherBinary";
  }

  if (ext === "html" || ext === "htm" || ext === "xhtml") return "html";
  if (ext === "js" || ext === "mjs" || ext === "cjs" || ext === "jsx" || ext === "ts" || ext === "tsx") return "script";
  if (ext === "xml" || ext === "rss" || ext === "atom" || ext === "xsd") return "xml";
  if (ext === "css") return "css";
  if (["png", "jpg", "jpeg", "gif", "webp", "ico", "bmp", "avif", "svg"].includes(ext)) return "images";
  if (ext === "swf" || ext === "flv") return "flash";
  if (item.binary) return "otherBinary";
  return "otherText";
}

function extractPathExtension(path: string): string {
  const clean = (path || "").split("?")[0].split("#")[0];
  const lastSeg = clean.slice(clean.lastIndexOf("/") + 1);
  const dot = lastSeg.lastIndexOf(".");
  if (dot <= 0 || dot === lastSeg.length - 1) return "";
  return lastSeg.slice(dot + 1).toLowerCase();
}

function parseExtList(raw?: string): Set<string> {
  const out = new Set<string>();
  for (const part of (raw ?? "").split(/[\s,;]+/)) {
    const clean = part.trim().replace(/^\.+/, "").toLowerCase();
    if (clean) out.add(clean);
  }
  return out;
}

function canonicalOrganiserTool(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower === "repeater" || lower === "replay") return "Replay";
  if (lower === "intruder" || lower === "fuzzer") return "Fuzzer";
  if (lower === "proxy" || lower === "traffic" || lower === "http history") return "Proxy";
  if (lower === "target" || lower === "site map" || lower === "sitemap") return "Target";
  if (lower === "scanner" || lower === "scan" || lower === "passive" || lower === "active") return "Scanner";
  if (lower === "auth analyzer" || lower === "auth") return "Auth Analyzer";
  if (lower === "organiser" || lower === "organizer") return "Organiser";
  if (lower === "intercept") return "Intercept";
  if (lower === "findings" || lower === "finding" || lower === "feed") return "Findings";
  if (lower === "js recon" || lower === "js") return "JS Recon";
  const exact = ORGANISER_TOOLS.find((t) => t.id.toLowerCase() === lower);
  return exact ? exact.id : "Extensions";
}

function matchesSearchText(
  item: OrganiserItem,
  term: string,
  opts: { regex?: boolean; caseSensitive?: boolean; negative?: boolean },
): boolean {
  const clean = term.trim();
  if (!clean) return true;
  const reqHead = splitRaw(item.rawRequest).head;
  const respHead = splitRaw(item.rawResponse).head;
  const parts = [
    String(item.id),
    statusLabel(item.status),
    item.tool,
    item.method,
    item.host,
    item.path,
    item.query,
    item.statusCode != null ? String(item.statusCode) : "",
    item.notes,
    reqHead,
    item.rawRequest,
    respHead,
    item.rawResponse,
  ];

  let matched = false;
  if (opts.regex) {
    try {
      const re = new RegExp(clean, opts.caseSensitive ? "" : "i");
      matched = parts.some((p) => p && re.test(p));
    } catch {
      matched = false;
    }
  } else if (opts.caseSensitive) {
    matched = parts.some((p) => p && p.includes(clean));
  } else {
    const needle = clean.toLowerCase();
    matched = parts.some((p) => p && p.toLowerCase().includes(needle));
  }
  return opts.negative ? !matched : matched;
}

export function filterOrganiserItems(
  items: OrganiserItem[],
  collectionId: string,
  filters: OrganiserFilterState,
  search: string,
  isInScope?: (url: string) => boolean,
): OrganiserItem[] {
  if (filters.hideAllStatuses) return [];
  if (filters.mimeTypes && filters.mimeTypes.length === 0) return [];
  if (filters.statusClasses && filters.statusClasses.length === 0) return [];
  if (filters.tools && filters.tools.length === 0) return [];

  const statusSet = filters.statuses.length > 0 ? new Set(filters.statuses) : null;
  const colorSet = filters.colors.length > 0 ? new Set(filters.colors) : null;
  const mimeSet =
    filters.mimeTypes && filters.mimeTypes.length < ORGANISER_MIME_TYPES.length
      ? new Set(filters.mimeTypes)
      : null;
  const statusClassSet =
    filters.statusClasses && filters.statusClasses.length < ORGANISER_STATUS_CLASSES.length
      ? new Set(filters.statusClasses)
      : null;
  const toolSet =
    filters.tools && filters.tools.length < ORGANISER_TOOLS.length
      ? new Set(filters.tools.map((t) => canonicalOrganiserTool(t)))
      : null;

  const methods = filters.method
    .split(/[,\s]+/)
    .map((m) => m.trim().toUpperCase())
    .filter(Boolean);
  const methodSet = methods.length > 0 ? new Set(methods) : null;
  const toolNeedle = filters.tool.trim().toLowerCase();

  const showExtSet = filters.showExtensionsEnabled ? parseExtList(filters.showExtensions) : null;
  const hideExtSet = filters.hideExtensionsEnabled ? parseExtList(filters.hideExtensions) : null;
  const modalSearch = (filters.searchTerm ?? "").trim();
  const quickSearch = search.trim();

  return items.filter((item) => {
    if (item.collectionId !== collectionId) return false;
    if (statusSet && !statusSet.has(item.status)) return false;
    if (colorSet && !colorSet.has(item.color)) return false;
    if (filters.onlyHighlighted && item.color === "none") return false;
    if (methodSet && !methodSet.has(item.method.toUpperCase())) return false;
    if (filters.statusCode.trim() && !matchStatusCodeFilter(item.statusCode, filters.statusCode)) return false;
    if (statusClassSet) {
      if (item.statusCode == null) return false;
      const cls = `${Math.floor(item.statusCode / 100)}xx` as OrganiserStatusClass;
      if (!statusClassSet.has(cls)) return false;
    }
    if (toolNeedle && !item.tool.toLowerCase().includes(toolNeedle)) return false;
    if (toolSet && !toolSet.has(canonicalOrganiserTool(item.tool))) return false;
    if (mimeSet && !mimeSet.has(inferOrganiserMime(item))) return false;
    if (filters.onlyWithNotes && !item.notes.trim()) return false;
    if (filters.onlyWithResponse && !item.rawResponse.trim()) return false;
    if (filters.onlyParameterized && item.paramCount <= 0) return false;
    if (filters.onlyInScope) {
      const targetUrl = item.url || item.target;
      const inScope = isInScope ? isInScope(targetUrl) : item.inScope !== false;
      if (!inScope) return false;
    }

    if (showExtSet && showExtSet.size > 0) {
      const ext = extractPathExtension(item.path);
      if (!ext || !showExtSet.has(ext)) return false;
    }
    if (hideExtSet && hideExtSet.size > 0) {
      const ext = extractPathExtension(item.path);
      if (ext && hideExtSet.has(ext)) return false;
    }

    if (
      modalSearch &&
      !matchesSearchText(item, modalSearch, {
        regex: filters.searchRegex,
        caseSensitive: filters.searchCaseSensitive,
        negative: filters.searchNegative,
      })
    ) {
      return false;
    }

    if (quickSearch && !matchesSearchText(item, quickSearch, {})) {
      return false;
    }
    return true;
  });
}

export function isFilterActive(filters: OrganiserFilterState): boolean {
  return (
    filters.hideAllStatuses === true ||
    filters.statuses.length > 0 ||
    filters.colors.length > 0 ||
    filters.method.trim().length > 0 ||
    filters.statusCode.trim().length > 0 ||
    filters.tool.trim().length > 0 ||
    filters.onlyWithNotes ||
    filters.onlyWithResponse ||
    filters.onlyInScope ||
    filters.onlyParameterized === true ||
    filters.onlyHighlighted === true ||
    (filters.mimeTypes !== undefined && filters.mimeTypes.length < ORGANISER_MIME_TYPES.length) ||
    (filters.statusClasses !== undefined && filters.statusClasses.length < ORGANISER_STATUS_CLASSES.length) ||
    (filters.tools !== undefined && filters.tools.length < ORGANISER_TOOLS.length) ||
    Boolean(filters.searchTerm?.trim()) ||
    (filters.showExtensionsEnabled === true && Boolean(filters.showExtensions?.trim())) ||
    (filters.hideExtensionsEnabled === true && Boolean(filters.hideExtensions?.trim()))
  );
}

export function summarizeFilterSettings(filters: OrganiserFilterState): string {
  if (
    filters.hideAllStatuses ||
    (filters.mimeTypes && filters.mimeTypes.length === 0) ||
    (filters.statusClasses && filters.statusClasses.length === 0) ||
    (filters.tools && filters.tools.length === 0)
  ) {
    return "Hiding all items";
  }
  const parts: string[] = [];
  if (filters.statuses.length > 0) {
    parts.push(`Status: ${filters.statuses.map(statusLabel).join(", ")}`);
  }
  if (filters.colors.length > 0) {
    parts.push(`Colour: ${filters.colors.map(colorLabel).join(", ")}`);
  }
  if (filters.method.trim()) {
    parts.push(`Method: ${filters.method.trim().toUpperCase()}`);
  }
  if (filters.statusCode.trim()) {
    parts.push(`Code: ${filters.statusCode.trim()}`);
  }
  if (filters.statusClasses && filters.statusClasses.length < ORGANISER_STATUS_CLASSES.length) {
    parts.push(`Classes: ${filters.statusClasses.join(", ")}`);
  }
  if (filters.mimeTypes && filters.mimeTypes.length < ORGANISER_MIME_TYPES.length) {
    parts.push(`MIME: ${filters.mimeTypes.length}/${ORGANISER_MIME_TYPES.length}`);
  }
  if (filters.tools && filters.tools.length < ORGANISER_TOOLS.length) {
    parts.push(`Tool: ${filters.tools.join(", ")}`);
  } else if (filters.tool.trim()) {
    parts.push(`Tool: ${filters.tool.trim()}`);
  }
  if (filters.searchTerm?.trim()) {
    const prefix = filters.searchNegative ? "!" : "";
    parts.push(`Search: ${prefix}${filters.searchTerm.trim()}`);
  }
  if (filters.showExtensionsEnabled && filters.showExtensions?.trim()) {
    parts.push(`Only .${filters.showExtensions.trim()}`);
  }
  if (filters.hideExtensionsEnabled && filters.hideExtensions?.trim()) {
    parts.push(`Hide .${filters.hideExtensions.trim()}`);
  }
  if (filters.onlyWithNotes) parts.push("Has notes");
  if (filters.onlyHighlighted) parts.push("Highlighted");
  if (filters.onlyWithResponse) parts.push("Has response");
  if (filters.onlyParameterized) parts.push("Parameterized");
  if (filters.onlyInScope) parts.push("In-scope only");
  return parts.length === 0 ? "Showing all items" : parts.join(" · ");
}

export function statusLabel(status: OrganiserStatus): string {
  return ORGANISER_STATUSES.find((s) => s.id === status)?.label ?? "New";
}

export function statusSymbol(status: OrganiserStatus): string {
  return ORGANISER_STATUSES.find((s) => s.id === status)?.symbol ?? "→";
}

export function colorLabel(color: OrganiserColor): string {
  return ORGANISER_COLORS.find((c) => c.id === color)?.label ?? "None";
}

export function colorHex(color: OrganiserColor): string {
  return ORGANISER_COLORS.find((c) => c.id === color)?.hex ?? "";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatOrganiserTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso || "";
  const pad = (n: number) => String(n).padStart(2, "0");
  const hh = pad(d.getHours());
  const mm = pad(d.getMinutes());
  const ss = pad(d.getSeconds());
  const day = d.getDate();
  const mon = MONTHS[d.getMonth()] ?? "";
  const yr = d.getFullYear();
  return `${hh}:${mm}:${ss} ${day} ${mon} ${yr}`;
}

export function notesPreview(notes: string): string {
  return notes.replace(/\s+/g, " ").trim();
}

export type OrganiserSortKey = OrganiserColumnKey;

export function sortOrganiserItems(
  items: readonly OrganiserItem[],
  key: OrganiserSortKey,
  desc: boolean,
): OrganiserItem[] {
  const valueOf = (item: OrganiserItem): string | number | null => {
    switch (key) {
      case "id":
        return item.id;
      case "status":
        return statusLabel(item.status);
      case "tool":
        return item.tool;
      case "method":
        return item.method;
      case "host":
        return item.host;
      case "path":
        return item.path;
      case "paramCount":
        return item.paramCount;
      case "length":
        return item.length;
      case "statusCode":
        return item.statusCode;
      case "createdAt":
        return item.createdAt;
      case "query":
        return item.query;
      case "notes":
        return item.notes;
    }
  };
  const out = [...items].sort((a, b) => {
    const x = valueOf(a);
    const y = valueOf(b);
    if (x == null) return y == null ? 0 : 1;
    if (y == null) return -1;
    if (typeof x === "number" && typeof y === "number") return x - y;
    const cmp = String(x).localeCompare(String(y), undefined, { sensitivity: "base" });
    return cmp !== 0 ? cmp : a.id - b.id;
  });
  return desc ? out.reverse() : out;
}

export function nextOrganiserSelection(
  orderedIds: readonly number[],
  currentSelected: readonly number[],
  anchorId: number | null,
  clickedId: number,
  opts: { shift?: boolean; ctrl?: boolean },
): { selectedIds: number[]; activeId: number; anchorId: number } {
  if (opts.shift && anchorId != null) {
    const aIdx = orderedIds.indexOf(anchorId);
    const bIdx = orderedIds.indexOf(clickedId);
    if (aIdx >= 0 && bIdx >= 0) {
      const [lo, hi] = aIdx <= bIdx ? [aIdx, bIdx] : [bIdx, aIdx];
      return {
        selectedIds: orderedIds.slice(lo, hi + 1),
        activeId: clickedId,
        anchorId,
      };
    }
  }
  if (opts.ctrl) {
    const has = currentSelected.includes(clickedId);
    const next = has ? currentSelected.filter((id) => id !== clickedId) : [...currentSelected, clickedId];
    const activeId = has ? (next[next.length - 1] ?? clickedId) : clickedId;
    return {
      selectedIds: next.length > 0 ? next : [clickedId],
      activeId,
      anchorId: clickedId,
    };
  }
  return {
    selectedIds: [clickedId],
    activeId: clickedId,
    anchorId: clickedId,
  };
}

export interface OrganiserLayoutPrefs {
  paneLayout: "side" | "stack" | "single";
  drawerDock: "closed" | "tabs" | "stacked";
  drawerPanel: "inspector" | "notes";
  drawerWidth: number;
  sidebarCollapsed: boolean;
  tableCollapsed: boolean;
  visibleColumns: Record<OrganiserColumnKey, boolean>;
  columnWidths: Partial<Record<OrganiserColumnKey, number>>;
}

export const DEFAULT_ORGANISER_COLUMN_WIDTHS: Record<OrganiserColumnKey, number> = {
  id: 52,
  status: 112,
  tool: 82,
  method: 70,
  host: 165,
  path: 270,
  paramCount: 90,
  length: 76,
  statusCode: 88,
  createdAt: 158,
  query: 185,
  notes: 200,
};

const ORGANISER_LAYOUT_KEY = "brainproxy.organiser.layout.v1";

export function defaultOrganiserLayout(): OrganiserLayoutPrefs {
  return {
    paneLayout: "side",
    drawerDock: "tabs",
    drawerPanel: "notes",
    drawerWidth: 320,
    sidebarCollapsed: false,
    tableCollapsed: false,
    visibleColumns: defaultVisibleColumns(),
    columnWidths: { ...DEFAULT_ORGANISER_COLUMN_WIDTHS },
  };
}

export function loadOrganiserLayout(): OrganiserLayoutPrefs {
  const def = defaultOrganiserLayout();
  try {
    const raw = localStorage.getItem(ORGANISER_LAYOUT_KEY);
    if (!raw) return def;
    const p = JSON.parse(raw) as Record<string, unknown>;
    const visibleColumns = defaultVisibleColumns();
    if (p.visibleColumns && typeof p.visibleColumns === "object") {
      for (const col of ORGANISER_COLUMNS_META) {
        const val = (p.visibleColumns as Record<string, unknown>)[col.key];
        if (typeof val === "boolean") visibleColumns[col.key] = val;
      }
    }
    const columnWidths: Partial<Record<OrganiserColumnKey, number>> = { ...DEFAULT_ORGANISER_COLUMN_WIDTHS };
    if (p.columnWidths && typeof p.columnWidths === "object") {
      for (const col of ORGANISER_COLUMNS_META) {
        const val = (p.columnWidths as Record<string, unknown>)[col.key];
        if (typeof val === "number" && Number.isFinite(val) && val >= 36 && val <= 1200) {
          columnWidths[col.key] = Math.round(val);
        }
      }
    }
    return {
      paneLayout: p.paneLayout === "stack" || p.paneLayout === "single" ? p.paneLayout : "side",
      drawerDock: p.drawerDock === "closed" || p.drawerDock === "stacked" ? p.drawerDock : "tabs",
      drawerPanel: p.drawerPanel === "inspector" ? "inspector" : "notes",
      drawerWidth:
        typeof p.drawerWidth === "number" && Number.isFinite(p.drawerWidth)
          ? Math.max(240, Math.min(680, Math.round(p.drawerWidth)))
          : 320,
      sidebarCollapsed: p.sidebarCollapsed === true,
      tableCollapsed: p.tableCollapsed === true,
      visibleColumns,
      columnWidths,
    };
  } catch {
    return def;
  }
}

export function saveOrganiserLayout(prefs: OrganiserLayoutPrefs): void {
  try {
    localStorage.setItem(ORGANISER_LAYOUT_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore storage errors */
  }
}

