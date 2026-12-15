import assert from "node:assert/strict";
import test from "node:test";
import type { HistoryItem } from "../api.ts";
import {
  compileTrafficHistoryScript,
  convertTrafficSettingsToBambdaScript,
  countActiveTrafficHistoryFilters,
  DEFAULT_TRAFFIC_HISTORY_FILTER,
  DEFAULT_TRAFFIC_HISTORY_SETTINGS,
  evaluateTrafficHistoryRows,
  hideAllTrafficSettings,
  normalizeTrafficHistoryFilter,
  showAllTrafficSettings,
  summarizeTrafficHistoryFilter,
  type TrafficDeepColumns,
  type TrafficHistoryFilter,
} from "./trafficHistoryFilter.ts";

function makeRow(overrides: Partial<HistoryItem> = {}): HistoryItem {
  return {
    id: 1,
    time: "2026-12-15T10:00:00Z",
    source: "proxy",
    method: "GET",
    url: "https://app.example.com:8443/api/users?role=admin",
    status: 200,
    resp_content_type: "application/json",
    resp_body_length: 128,
    title: "Users API",
    duration_ms: 42,
    error: null,
    note: null,
    tags: [],
    ...overrides,
  };
}

test("default HTTP history filter shows all items with 0 active filters", () => {
  const rows = [
    makeRow({ id: 1 }),
    makeRow({ id: 2, status: null, error: "out of scope: external.cdn" }),
    makeRow({ id: 3, url: "https://app.example.com/logo.png", resp_content_type: "image/png" }),
  ];
  assert.equal(countActiveTrafficHistoryFilters(DEFAULT_TRAFFIC_HISTORY_FILTER), 0);
  assert.equal(summarizeTrafficHistoryFilter(DEFAULT_TRAFFIC_HISTORY_FILTER), "Showing all items");
  const res = evaluateTrafficHistoryRows(rows, DEFAULT_TRAFFIC_HISTORY_FILTER);
  assert.equal(res.error, null);
  assert.equal(res.matched.length, 3);
});

test("Settings mode filters by request type, MIME (including Flash/JSON), status, extension, annotation, listener port, and search", () => {
  const rows: HistoryItem[] = [
    makeRow({ id: 1, url: "https://app.example.com:8443/api/users?id=1", status: 200, resp_content_type: "application/json", note: "check IDOR", tags: ["pwnfox:turquoise"] }),
    makeRow({ id: 2, url: "https://out.example.net/track", status: null, error: "out of scope: out.example.net" }),
    makeRow({ id: 3, url: "https://app.example.com/movie.swf", status: 200, resp_content_type: "application/x-shockwave-flash" }),
    makeRow({ id: 4, url: "https://app.example.com/app.js", status: 200, resp_content_type: "application/javascript" }),
    makeRow({ id: 5, url: "https://app.example.com/admin", status: 403, resp_content_type: "text/html" }),
  ];

  // In-scope + hide without responses + parameterized
  const f1: TrafficHistoryFilter = {
    ...DEFAULT_TRAFFIC_HISTORY_FILTER,
    settings: {
      ...DEFAULT_TRAFFIC_HISTORY_SETTINGS,
      onlyInScope: true,
      hideWithoutResponses: true,
      onlyParameterized: true,
    },
  };
  assert.deepEqual(evaluateTrafficHistoryRows(rows, f1).matched.map((r) => r.id), [1]);

  // Hide Flash + hide JS extension
  const f2: TrafficHistoryFilter = {
    ...DEFAULT_TRAFFIC_HISTORY_FILTER,
    settings: {
      ...DEFAULT_TRAFFIC_HISTORY_SETTINGS,
      mimeFlash: false,
      extHideEnabled: true,
      extHide: "js,gif,jpg,png",
    },
  };
  assert.deepEqual(evaluateTrafficHistoryRows(rows, f2).matched.map((r) => r.id), [1, 2, 5]);

  // Annotation (notes + highlighted) + Listener port 8443
  const f3: TrafficHistoryFilter = {
    ...DEFAULT_TRAFFIC_HISTORY_FILTER,
    settings: {
      ...DEFAULT_TRAFFIC_HISTORY_SETTINGS,
      onlyWithNotes: true,
      onlyHighlighted: true,
      listenerPort: "8443",
    },
  };
  assert.deepEqual(evaluateTrafficHistoryRows(rows, f3).matched.map((r) => r.id), [1]);

  // Search term with negative search & deep body
  const deep = new Map<number, TrafficDeepColumns>([
    [1, { resp_body_text: '{"secretToken":"abc123"}' }],
    [5, { resp_body_text: "<h1>Forbidden</h1>" }],
  ]);
  const f4: TrafficHistoryFilter = {
    ...DEFAULT_TRAFFIC_HISTORY_FILTER,
    settings: {
      ...DEFAULT_TRAFFIC_HISTORY_SETTINGS,
      searchTerm: "secretToken",
      searchCaseSensitive: true,
      searchNegative: false,
    },
  };
  assert.deepEqual(evaluateTrafficHistoryRows(rows, f4, deep).matched.map((r) => r.id), [1]);

  const f5: TrafficHistoryFilter = {
    ...DEFAULT_TRAFFIC_HISTORY_FILTER,
    settings: {
      ...f4.settings,
      searchNegative: true,
    },
  };
  assert.deepEqual(evaluateTrafficHistoryRows(rows, f5, deep).matched.map((r) => r.id), [2, 3, 4, 5]);
});

test("Script mode runs Burp Bambda Java syntax with ProxyHttpRequestResponse requestResponse and utilities", () => {
  const rows: HistoryItem[] = [
    makeRow({ id: 1, method: "POST", status: 201, tags: ["pwnfox:turquoise"] }),
    makeRow({ id: 2, method: "GET", status: 403, tags: [] }),
  ];
  const deep = new Map<number, TrafficDeepColumns>([
    [1, { resp_body_text: '{"token":"eyJhbGciOiJIUzI1NiJ9.payload.sig"}' }],
    [2, { resp_body_text: "Access denied" }],
  ]);

  const script = `
    if (!requestResponse.hasResponse()) return false;
    String body = requestResponse.response().bodyToString();
    boolean isPost = requestResponse.request().method().equals("POST");
    return isPost && body.contains("eyJ") && requestResponse.pwnfoxColor().equals("turquoise");
  `;
  const compiled = compileTrafficHistoryScript(script);
  assert.equal(compiled.error, null);

  const res = evaluateTrafficHistoryRows(
    rows,
    { ...DEFAULT_TRAFFIC_HISTORY_FILTER, mode: "script", script },
    deep,
  );
  assert.equal(res.error, null);
  assert.deepEqual(res.matched.map((r) => r.id), [1]);
});

test("convertTrafficSettingsToBambdaScript produces runnable Bambda script matching Settings behavior", () => {
  const settings = {
    ...DEFAULT_TRAFFIC_HISTORY_SETTINGS,
    onlyInScope: true,
    hideWithoutResponses: true,
    status4xx: false,
    status5xx: false,
    extHideEnabled: true,
    extHide: "js,png",
    listenerPort: "8443",
    methods: ["POST"],
  };
  const script = convertTrafficSettingsToBambdaScript(settings);
  assert.match(script, /requestResponse\.request\(\)/);
  assert.match(script, /requestResponse\.hasResponse\(\)/);
  assert.match(script, /StatusCodeClass\.CLASS_2XX_SUCCESS/);

  const rows: HistoryItem[] = [
    makeRow({ id: 1, method: "POST", url: "https://app.example.com:8443/api/save", status: 200 }),
    makeRow({ id: 2, method: "GET", url: "https://app.example.com:8443/api/save", status: 200 }),
    makeRow({ id: 3, method: "POST", url: "https://app.example.com:8443/api/save", status: 500 }),
  ];
  const settingsRes = evaluateTrafficHistoryRows(rows, { ...DEFAULT_TRAFFIC_HISTORY_FILTER, mode: "settings", settings });
  const scriptRes = evaluateTrafficHistoryRows(rows, { ...DEFAULT_TRAFFIC_HISTORY_FILTER, mode: "script", script });
  assert.equal(scriptRes.error, null);
  assert.deepEqual(scriptRes.matched.map((r) => r.id), [1]);
  assert.deepEqual(scriptRes.matched.map((r) => r.id), settingsRes.matched.map((r) => r.id));
});

test("showAllTrafficSettings, hideAllTrafficSettings, and normalizeTrafficHistoryFilter behave safely", () => {
  const hidden = hideAllTrafficSettings(DEFAULT_TRAFFIC_HISTORY_SETTINGS);
  assert.equal(hidden.mimeHtml, false);
  assert.equal(hidden.mimeFlash, false);
  assert.equal(hidden.status2xx, false);

  const shown = showAllTrafficSettings(hidden);
  assert.equal(shown.mimeHtml, true);
  assert.equal(shown.mimeFlash, true);
  assert.equal(shown.status2xx, true);
  assert.equal(shown.onlyInScope, false);

  const normalized = normalizeTrafficHistoryFilter({ mode: "script", settings: { onlyInScope: true, methods: ["POST", 123] } });
  assert.equal(normalized.mode, "script");
  assert.equal(normalized.settings.onlyInScope, true);
  assert.deepEqual(normalized.settings.methods, ["POST"]);
});
