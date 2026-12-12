import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  countActiveInterceptFilters,
  countActiveTrafficFilters,
  DEFAULT_PROXY_EXPANDED,
  loadProxyExpanded,
  PROXY_EXPANDED_KEY,
  saveProxyExpanded,
  type StorageLike,
} from "./proxyHeader.ts";
import { DEFAULT_FILTER } from "./trafficFilter.ts";

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

describe("proxyHeader", () => {
  it("starts collapsed by default and persists per-subtab state", () => {
    const store = memoryStorage();
    assert.deepEqual(loadProxyExpanded(store), DEFAULT_PROXY_EXPANDED);

    const next = { ...DEFAULT_PROXY_EXPANDED, history: true, intercept: false };
    saveProxyExpanded(next, store);
    assert.deepEqual(loadProxyExpanded(store), next);

    store.setItem(PROXY_EXPANDED_KEY, "not-json{");
    assert.deepEqual(loadProxyExpanded(store), DEFAULT_PROXY_EXPANDED);
  });

  it("counts active Traffic filters against DEFAULT_FILTER", () => {
    assert.equal(countActiveTrafficFilters(DEFAULT_FILTER), 0);
    assert.equal(
      countActiveTrafficFilters({
        ...DEFAULT_FILTER,
        text: "api/v1",
        sources: ["proxy", "send"],
        hideErrors: true,
        hideAssets: true,
        hideRefused: false,
      }),
      5,
    );
  });

  it("counts active Intercept filters and secondary toggles", () => {
    assert.equal(countActiveInterceptFilters(undefined, null), 0);
    assert.equal(
      countActiveInterceptFilters(
        {
          enabled: true,
          requests: true,
          responses: true,
          ws_to_server: true,
          ws_to_client: false,
          filter: "method=POST",
          timeout_secs: 60,
          timeout_action: "forward",
        },
        null,
      ),
      3,
    );
    assert.equal(countActiveInterceptFilters(undefined, "path:/admin"), 1);
  });
});
