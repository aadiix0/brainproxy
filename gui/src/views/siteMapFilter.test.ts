import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BUILT_IN_SITEMAP_SCRIPTS,
  convertSettingsToBambdaScript,
  countActiveSiteMapFilters,
  DEFAULT_SITEMAP_FILTER,
  DEFAULT_SITEMAP_FILTER_SETTINGS,
  evaluateSiteMapFilterRows,
  filterNeedsDeepColumns,
  normalizeSiteMapFilter,
  summarizeSiteMapFilter,
  transpileBambdaToJs,
  type SiteMapCandidateRow,
  type SiteMapFilter,
} from "./siteMapFilter.ts";

const SAMPLE_ROWS: SiteMapCandidateRow[] = [
  {
    id: 1,
    scheme: "https",
    host: "api.example.com",
    port: 443,
    path: "/v1/projects",
    query: "limit=10",
    url: "https://api.example.com/v1/projects?limit=10",
    method: "GET",
    status: 200,
    resp_content_type: "application/json; charset=utf-8",
    resp_body_length: 128,
    title: null,
    source: "proxy",
    error: null,
    note: "Check visibility field",
    tags: JSON.stringify(["highlight:orange"]),
    req_headers: JSON.stringify([["Authorization", "Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig"]]),
    resp_headers: JSON.stringify([["Content-Type", "application/json"]]),
    req_body_text: "",
    resp_body_text: '{"items":[{"id":1,"visibility=workspace":true}]}',
  },
  {
    id: 2,
    scheme: "https",
    host: "cdn.example.com",
    port: 443,
    path: "/assets/app.js",
    query: null,
    url: "https://cdn.example.com/assets/app.js",
    method: "GET",
    status: 200,
    resp_content_type: "application/javascript",
    resp_body_length: 2048,
    title: null,
    source: "proxy",
    error: null,
    note: null,
    tags: "[]",
    req_headers: "[]",
    resp_headers: "[]",
    req_body_text: "",
    resp_body_text: 'const apiKey = "AIzaSyD12345678901234567890123456789012";',
  },
  {
    id: 3,
    scheme: "https",
    host: "api.example.com",
    port: 443,
    path: "/v1/admin",
    query: null,
    url: "https://api.example.com/v1/admin",
    method: "POST",
    status: 403,
    resp_content_type: "application/json",
    resp_body_length: 42,
    title: null,
    source: "proxy",
    error: null,
    note: null,
    tags: "[]",
    req_headers: "[]",
    resp_headers: "[]",
    req_body_text: '{"role":"admin"}',
    resp_body_text: '{"error":"forbidden","visibility=public":false}',
  },
  {
    id: 4,
    scheme: "https",
    host: "api.example.com",
    port: 443,
    path: "/missing",
    query: null,
    url: "https://api.example.com/missing",
    method: "GET",
    status: 404,
    resp_content_type: "text/html",
    resp_body_length: 20,
    title: "Not Found",
    source: "scan",
    error: null,
    note: null,
    tags: "[]",
    req_headers: "[]",
    resp_headers: "[]",
    req_body_text: "",
    resp_body_text: "<h1>404</h1>",
  },
  {
    id: 5,
    scheme: "https",
    host: "outside.other.com",
    port: 443,
    path: "/track.png",
    query: null,
    url: "https://outside.other.com/track.png",
    method: "GET",
    status: null,
    resp_content_type: "image/png",
    resp_body_length: 0,
    title: null,
    source: "proxy",
    error: "out of scope: host not allowed",
    note: null,
    tags: "[]",
    req_headers: "[]",
    resp_headers: "[]",
    req_body_text: "",
    resp_body_text: "",
  },
];

describe("siteMapFilter Settings mode", () => {
  it("applies default in-scope and non-scan/fuzz filtering", () => {
    const res = evaluateSiteMapFilterRows(SAMPLE_ROWS, DEFAULT_SITEMAP_FILTER);
    assert.deepEqual(
      res.matched.map((r) => r.id),
      [1, 2, 3],
    );
    assert.equal(countActiveSiteMapFilters(DEFAULT_SITEMAP_FILTER), 0);
    assert.equal(filterNeedsDeepColumns(DEFAULT_SITEMAP_FILTER), false);
  });

  it("filters by parameterized, hide 404, MIME, extension, annotation, and negative regex search", () => {
    const f1: SiteMapFilter = {
      ...DEFAULT_SITEMAP_FILTER,
      settings: {
        ...DEFAULT_SITEMAP_FILTER_SETTINGS,
        onlyParameterized: true,
        onlyHighlighted: true,
        onlyWithNotes: true,
      },
    };
    const r1 = evaluateSiteMapFilterRows(SAMPLE_ROWS, f1);
    assert.deepEqual(
      r1.matched.map((r) => r.id),
      [1],
    );

    const f2: SiteMapFilter = {
      ...DEFAULT_SITEMAP_FILTER,
      settings: {
        ...DEFAULT_SITEMAP_FILTER_SETTINGS,
        extHideEnabled: true,
        extHide: "js,png",
        status4xx: false,
      },
    };
    const r2 = evaluateSiteMapFilterRows(SAMPLE_ROWS, f2);
    assert.deepEqual(
      r2.matched.map((r) => r.id),
      [1],
    );

    const f3: SiteMapFilter = {
      ...DEFAULT_SITEMAP_FILTER,
      settings: {
        ...DEFAULT_SITEMAP_FILTER_SETTINGS,
        searchTerm: "forbidden",
        searchNegative: true,
      },
    };
    const r3 = evaluateSiteMapFilterRows(SAMPLE_ROWS, f3);
    assert.deepEqual(
      r3.matched.map((r) => r.id),
      [1, 2],
    );
    assert.equal(filterNeedsDeepColumns(f3), true);
  });

  it("produces readable summaries and converts Settings to executable Bambda script", () => {
    const settings = {
      ...DEFAULT_SITEMAP_FILTER_SETTINGS,
      hideNotFound: true,
      onlyHighlighted: true,
      status4xx: false,
      searchTerm: "workspace",
    };
    const summary = summarizeSiteMapFilter({ mode: "settings", settings, script: "" });
    assert.match(summary, /Hide 404s/);
    assert.match(summary, /Highlighted/);
    assert.match(summary, /workspace/);

    const generated = convertSettingsToBambdaScript(settings);
    const scriptFilter: SiteMapFilter = {
      mode: "script",
      settings,
      script: generated,
    };
    const evalSettings = evaluateSiteMapFilterRows(SAMPLE_ROWS, { mode: "settings", settings, script: "" });
    const evalScript = evaluateSiteMapFilterRows(SAMPLE_ROWS, scriptFilter);
    assert.equal(evalScript.error, null);
    assert.deepEqual(
      evalScript.matched.map((r) => r.id),
      evalSettings.matched.map((r) => r.id),
    );
  });

  it("normalizes corrupted persisted payloads safely", () => {
    const norm = normalizeSiteMapFilter({ mode: "unknown", settings: { onlyInScope: "nope", hideNotFound: true } });
    assert.equal(norm.mode, "settings");
    assert.equal(norm.settings.onlyInScope, true);
    assert.equal(norm.settings.hideNotFound, true);
  });
});

describe("siteMapFilter Burp Bambda Java + JS Script mode", () => {
  it("runs real Burp Suite Bambda Java filter expressions directly", () => {
    const bambda = `
      return node.requestResponse().hasResponse()
        && node.requestResponse().response().bodyToString().contains("visibility=")
        && !node.requestResponse().response().bodyToString().contains("visibility=public");
    `;
    const res = evaluateSiteMapFilterRows(SAMPLE_ROWS, {
      ...DEFAULT_SITEMAP_FILTER,
      mode: "script",
      script: bambda,
    });
    assert.equal(res.error, null);
    assert.deepEqual(
      res.matched.map((r) => r.id),
      [1],
    );
  });

  it("transpiles Java typed locals, imports, Pattern.compile().matcher().find(), and String.length()", () => {
    const javaScript = `
      import java.util.regex.Pattern;
      if (!node.requestResponse().hasResponse()) return false;
      String body = node.requestResponse().response().bodyToString();
      int len = body.length();
      Pattern pat = Pattern.compile("AIza[0-9A-Za-z_-]{35}");
      return len > 10 && pat.matcher(body).find();
    `;
    const transpiled = transpileBambdaToJs(javaScript);
    assert.ok(!transpiled.includes("import java.util.regex.Pattern"));
    assert.ok(transpiled.includes("let body ="));
    assert.ok(transpiled.includes("body.length"));

    const res = evaluateSiteMapFilterRows(SAMPLE_ROWS, {
      ...DEFAULT_SITEMAP_FILTER,
      mode: "script",
      script: javaScript,
    });
    assert.equal(res.error, null);
    assert.deepEqual(
      res.matched.map((r) => r.id),
      [2],
    );
  });

  it("supports JavaScript syntax and utilities.stringUtils()", () => {
    const js = `
      const rr = node.requestResponse();
      return rr.hasResponse() && utilities.stringUtils().containsIgnoreCase(rr.request().url(), "ADMIN");
    `;
    const res = evaluateSiteMapFilterRows(SAMPLE_ROWS, {
      ...DEFAULT_SITEMAP_FILTER,
      mode: "script",
      script: js,
    });
    assert.equal(res.error, null);
    assert.deepEqual(
      res.matched.map((r) => r.id),
      [3],
    );
  });

  it("runs all built-in preset scripts cleanly without errors", () => {
    for (const preset of BUILT_IN_SITEMAP_SCRIPTS) {
      const res = evaluateSiteMapFilterRows(SAMPLE_ROWS, {
        ...DEFAULT_SITEMAP_FILTER,
        mode: "script",
        script: preset.code,
        activeScriptName: preset.name,
      });
      assert.equal(res.error, null, `Preset "${preset.name}" failed: ${res.error}`);
      assert.ok(res.matched.length >= 1, `Preset "${preset.name}" should match at least 1 sample row`);
    }
  });

  it("reports clear syntax errors without throwing", () => {
    const res = evaluateSiteMapFilterRows(SAMPLE_ROWS, {
      ...DEFAULT_SITEMAP_FILTER,
      mode: "script",
      script: "return ((unclosed;",
    });
    assert.ok(res.error && res.error.length > 0);
    assert.equal(res.matched.length, 0);
  });
});
