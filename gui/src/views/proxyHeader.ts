// Persistent collapse preferences and active-filter counters for the compact Proxy header bar.

import { DEFAULT_FILTER, type TrafficFilter } from "./trafficFilter.ts";
import type { InterceptSettings } from "./intercept.ts";

export type ProxySubTab = "intercept" | "history" | "ws" | "sse";

export type ProxyExpandedState = Record<ProxySubTab, boolean>;

export const DEFAULT_PROXY_EXPANDED: ProxyExpandedState = {
  intercept: false,
  history: false,
  ws: false,
  sse: false,
};

export const PROXY_EXPANDED_KEY = "brainproxy.proxy.expanded.v1";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function loadProxyExpanded(storage?: StorageLike | null): ProxyExpandedState {
  const s = storage === undefined ? (typeof localStorage !== "undefined" ? localStorage : null) : storage;
  if (!s) return { ...DEFAULT_PROXY_EXPANDED };
  try {
    const raw = s.getItem(PROXY_EXPANDED_KEY);
    if (!raw) return { ...DEFAULT_PROXY_EXPANDED };
    const parsed = JSON.parse(raw) as Partial<Record<ProxySubTab, unknown>>;
    return {
      intercept: typeof parsed.intercept === "boolean" ? parsed.intercept : false,
      history: typeof parsed.history === "boolean" ? parsed.history : false,
      ws: typeof parsed.ws === "boolean" ? parsed.ws : false,
      sse: typeof parsed.sse === "boolean" ? parsed.sse : false,
    };
  } catch {
    return { ...DEFAULT_PROXY_EXPANDED };
  }
}

export function saveProxyExpanded(state: ProxyExpandedState, storage?: StorageLike | null): void {
  const s = storage === undefined ? (typeof localStorage !== "undefined" ? localStorage : null) : storage;
  if (!s) return;
  try {
    s.setItem(PROXY_EXPANDED_KEY, JSON.stringify(state));
  } catch {
    /* ignore storage failures */
  }
}

/** Counts how many Traffic filter settings differ from the default unfiltered view. */
export function countActiveTrafficFilters(filter: TrafficFilter): number {
  let n = 0;
  if (filter.text.trim().length > 0) n += 1;
  if (filter.sources.length > 0) n += 1;
  if (filter.hideErrors !== DEFAULT_FILTER.hideErrors) n += 1;
  if (filter.hideAssets !== DEFAULT_FILTER.hideAssets) n += 1;
  if (filter.hideRefused !== DEFAULT_FILTER.hideRefused) n += 1;
  return n;
}

/** Counts how many non-default Intercept scope/filter options are configured. */
export function countActiveInterceptFilters(settings: InterceptSettings | undefined, draft: string | null): number {
  let n = 0;
  const query = (draft ?? settings?.filter ?? "").trim();
  if (query.length > 0) n += 1;
  if (settings?.responses) n += 1;
  if (settings?.ws_to_server) n += 1;
  if (settings?.ws_to_client) n += 1;
  return n;
}
