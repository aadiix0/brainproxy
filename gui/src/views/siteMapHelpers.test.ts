import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildSiteMapIssues,
  classifyLeafResource,
  collectBranchKeys,
  filterSiteMapTree,
  highlightTitleFromTags,
  normalizeSiteMapPrefs,
  normalizeSiteMapViewMode,
  sanitizeHighlightTitle,
  siteMapHighlightArgs,
  siteMapHighlightBadge,
  withSiteMapHighlight,
  type SiteMapTreeNodeLike,
} from "./siteMapHelpers.ts";

describe("siteMapHelpers", () => {
  it("stores, reads, and clears Site map highlight colors and custom titles via tags", () => {
    assert.equal(siteMapHighlightBadge([]), null);
    assert.equal(highlightTitleFromTags(["highlight:blue"]), "");

    // Color without custom title falls back to color label.
    const defaultBadge = siteMapHighlightBadge(["highlight", "highlight:blue"]);
    assert.equal(defaultBadge?.color, "blue");
    assert.equal(defaultBadge?.label, "blue");
    assert.equal(defaultBadge?.customTitle, "");

    // Color with custom title displays the user's title inside the pill.
    const updated = withSiteMapHighlight(["other-tag"], "magenta", "IDOR Candidate\n");
    assert.deepEqual(updated, ["other-tag", "highlight", "highlight:magenta", "hl-title:IDOR Candidate"]);
    const customBadge = siteMapHighlightBadge(updated);
    assert.equal(customBadge?.color, "magenta");
    assert.equal(customBadge?.label, "IDOR Candidate");
    assert.equal(customBadge?.customTitle, "IDOR Candidate");

    // CLI args update color + title atomically and clean up previous ones.
    const args = siteMapHighlightArgs(42, updated, "green", "Verified");
    assert.deepEqual(args, [
      "history",
      "tag",
      "42",
      "--add",
      "highlight",
      "--add",
      "highlight:green",
      "--remove",
      "highlight:magenta",
      "--remove",
      "hl-title:IDOR Candidate",
      "--add",
      "hl-title:Verified",
    ]);

    // Clearing highlight removes both color and custom title tags while keeping unrelated tags.
    const cleared = withSiteMapHighlight(updated, "none");
    assert.deepEqual(cleared, ["other-tag"]);
    assert.equal(siteMapHighlightBadge(cleared), null);

    assert.equal(sanitizeHighlightTitle("  a\tb\nc  "), "a b c");
  });

  it("aggregates and sorts multi-tool Site map issues (Scanner, JS Recon, LinkFinder rollup, Access Control, OOB)", () => {
    const node = { scheme: "https", host: "app.example.com", port: 443, path: "", origin: "https://app.example.com" };
    const issues = buildSiteMapIssues({
      node,
      findings: [
        {
          id: 1,
          source: "active",
          alert_ref: "sqli",
          name: "SQL Injection",
          risk: "high",
          risk_level: 3,
          confidence: "high",
          cwe: 89,
          host: "app.example.com",
          method: "POST",
          url: "https://app.example.com/api/login",
          param: "user",
          evidence: "SQL syntax error",
          other_info: "Time-based",
          history_id: 10,
          last_history_id: 12,
          hits: 2,
          state: "open",
          note: null,
          description: "SQLi description",
          solution: "Use parameterized queries",
        },
        {
          id: 2,
          source: "passive",
          alert_ref: "fp",
          name: "Ignored FP",
          risk: "high",
          risk_level: 3,
          confidence: "low",
          cwe: null,
          host: "app.example.com",
          method: "GET",
          url: "https://app.example.com/",
          param: "",
          evidence: "",
          other_info: "",
          history_id: 11,
          last_history_id: null,
          hits: 1,
          state: "false_positive",
          note: null,
          description: null,
          solution: null,
        },
        {
          id: 3,
          source: "passive",
          alert_ref: "other-host",
          name: "Other Host",
          risk: "critical",
          risk_level: 4,
          confidence: "high",
          cwe: null,
          host: "other.example.com",
          method: "GET",
          url: "https://other.example.com/",
          param: "",
          evidence: "",
          other_info: "",
          history_id: 13,
          last_history_id: null,
          hits: 1,
          state: "open",
          note: null,
          description: null,
          solution: null,
        },
      ],
      jsFindings: [
        {
          id: 101,
          js_file_id: 50,
          history_id: 20,
          host: "app.example.com",
          file_url: "https://app.example.com/assets/chunk.js",
          file_path: "/assets/chunk.js",
          referer: "https://app.example.com/",
          category: "secret",
          rule_id: "aws-key",
          rule_name: "AWS Key",
          severity: "medium",
          confidence: "medium",
          match_value: "AKIA...",
          match_preview: 'accesskey: "AKIA..."',
          entropy: 3.9,
          byte_offset: 120,
          detail_note: "Low entropy secret",
          finding_id: null,
        },
        // Duplicate already synced to finding id 1 should be skipped
        {
          id: 102,
          js_file_id: 50,
          history_id: 20,
          host: "app.example.com",
          file_url: "https://app.example.com/assets/chunk.js",
          file_path: "/assets/chunk.js",
          referer: "",
          category: "secret",
          rule_id: "synced",
          rule_name: "Synced Secret",
          severity: "high",
          confidence: "high",
          match_value: "x",
          match_preview: "x",
          entropy: null,
          byte_offset: 10,
          detail_note: "",
          finding_id: 1,
        },
      ],
      jsFiles: [
        {
          id: 50,
          history_id: 20,
          scheme: "https",
          url: "https://app.example.com/assets/chunk.js",
          host: "app.example.com",
          port: 443,
          path: "/assets/chunk.js",
          referer: "",
          content_type: "application/javascript",
          status: 200,
          body_sha256: "abc",
          is_inline: false,
          inline_index: 0,
          is_vendor: false,
          byte_length: 1024,
          analyzed_at: "2026-01-01T00:00:00Z",
          endpoint_count: 4,
          param_count: 2,
          special_param_count: 0,
          word_count: 10,
          secret_count: 1,
          sink_count: 0,
        },
      ],
      authz: [
        {
          run_id: 1,
          idx: 0,
          source_id: 30,
          method: "GET",
          url: "https://app.example.com/api/admin",
          owner: "admin",
          identity: "user",
          verdict: "bypass",
          confidence: "high",
          status: 200,
          history_id: 31,
          reason: "Returned 200 with admin data",
          evidence: "role: admin",
        },
        {
          run_id: 1,
          idx: 1,
          source_id: 32,
          method: "DELETE",
          url: "https://app.example.com/api/admin",
          owner: "admin",
          identity: "user",
          verdict: "enforced",
          confidence: "high",
          status: 403,
          history_id: 33,
          reason: "403",
          evidence: "",
        },
      ],
      oob: [
        {
          id: 7,
          time: "2026-01-01T00:00:00Z",
          protocol: "dns",
          remote: "1.2.3.4",
          token: "tok123",
          summary: "DNS A lookup",
          source: "active",
          alert_ref: "ssrf",
          param: "url",
          attack: "http://tok123.oob",
          origin: "https://app.example.com/api/fetch",
          history_id: 40,
        },
      ],
    });

    assert.equal(issues.length, 5);
    // High severity items come first (Access Control bypass, OOB callback, SQL Injection), then Medium (JS Miner), then Info (LinkFinder rollup).
    assert.deepEqual(
      issues.map((i) => [i.source, i.severity]),
      [
        ["authz", "high"],
        ["oob", "high"],
        ["scanner", "high"],
        ["js", "medium"],
        ["js", "info"],
      ],
    );
    const linkfinder = issues[4];
    assert.equal(linkfinder.title, "LinkFinder Analysed JS files [1]");
    assert.equal(linkfinder.children?.length, 1);
    assert.equal(linkfinder.children?.[0].label, "/assets/chunk.js");
  });

  it("normalizes 2-way Site map view mode (upgrading legacy issues mode to split) and tree prefs", () => {
    assert.equal(normalizeSiteMapViewMode("contents"), "contents");
    assert.equal(normalizeSiteMapViewMode("split"), "split");
    assert.equal(normalizeSiteMapViewMode("issues"), "split");
    assert.equal(normalizeSiteMapViewMode("unknown"), "contents");

    const prefs = normalizeSiteMapPrefs({
      viewMode: "issues" as unknown as "split",
      singleTab: "issues",
      treeCollapsed: true,
      drawerWidth: 999,
      showTreeBadges: true,
      onlyIssueNodes: true,
    });
    assert.equal(prefs.viewMode, "split");
    assert.equal(prefs.singleTab, "issues");
    assert.equal(prefs.treeCollapsed, true);
    assert.equal(prefs.drawerWidth, 640);
    assert.equal(prefs.showTreeBadges, true);
    assert.equal(prefs.onlyIssueNodes, true);

    const defaults = normalizeSiteMapPrefs(undefined);
    assert.equal(defaults.viewMode, "contents");
    assert.equal(defaults.singleTab, "contents");
    assert.equal(defaults.treeCollapsed, false);
    assert.equal(defaults.showTreeBadges, false);
    assert.equal(defaults.onlyIssueNodes, false);
  });

  it("classifies Site map leaf nodes into JS, CSS, server scripts, images, data docs, API, Auth, Asset, and Page types", () => {
    assert.equal(classifyLeafResource("/static/app.bundle.js", "app.bundle.js"), "js");
    assert.equal(classifyLeafResource("/assets/chunk.mjs?v=2", "chunk.mjs?v=2"), "js");
    assert.equal(classifyLeafResource("/static/app.js.map", "app.js.map"), "js");

    assert.equal(classifyLeafResource("/css/theme.css", "theme.css"), "css");
    assert.equal(classifyLeafResource("/admin/index.php", "index.php"), "php");
    assert.equal(classifyLeafResource("/portal/login.jsp", "login.jsp"), "jsp");
    assert.equal(classifyLeafResource("/legacy/default.asp", "default.asp"), "asp");
    assert.equal(classifyLeafResource("/app/Account.aspx", "Account.aspx"), "aspx");
    assert.equal(classifyLeafResource("/index.html", "index.html", ["GET"]), "html");
    assert.equal(classifyLeafResource("/config.json", "config.json"), "json");
    assert.equal(classifyLeafResource("/sitemap.xml", "sitemap.xml"), "xml");
    assert.equal(classifyLeafResource("/img/banner.png", "banner.png"), "png");
    assert.equal(classifyLeafResource("/img/photo.jpg", "photo.jpg"), "jpg");
    assert.equal(classifyLeafResource("/img/avatar.jpeg", "avatar.jpeg"), "jpg");
    assert.equal(classifyLeafResource("/img/spinner.gif", "spinner.gif"), "gif");
    assert.equal(classifyLeafResource("/assets/logo.svg", "logo.svg"), "svg");
    assert.equal(classifyLeafResource("/docs/report.pdf", "report.pdf"), "pdf");
    assert.equal(classifyLeafResource("/fonts/geist.woff2", "geist.woff2"), "asset");

    assert.equal(classifyLeafResource("/oauth/token", "token"), "auth");
    assert.equal(classifyLeafResource("/api/v1/login", "login"), "auth");
    assert.equal(classifyLeafResource("/admin/users", "users"), "auth");

    assert.equal(classifyLeafResource("/api/v2/orders", "orders"), "api");
    assert.equal(classifyLeafResource("/graphql", "graphql"), "api");
    assert.equal(classifyLeafResource("/items/submit", "submit", ["POST"]), "api");

    assert.equal(classifyLeafResource("/dashboard", "dashboard", ["GET"]), "page");
  });

  it("filters Site map trees while preserving matching ancestor chains and collects branch keys", () => {
    const mk = (
      key: string,
      origin: string,
      path: string,
      name: string,
      risk: number,
      kids: SiteMapTreeNodeLike[] = [],
    ): SiteMapTreeNodeLike => ({
      key,
      origin,
      path,
      name,
      risk,
      children: new Map(kids.map((k) => [k.name, k])),
    });

    const jsLeaf = mk("https://a.test|/static/app.js", "https://a.test", "/static/app.js", "app.js", -1);
    const staticDir = mk("https://a.test|/static", "https://a.test", "/static", "static", -1, [jsLeaf]);
    const loginLeaf = mk("https://a.test|/api/login", "https://a.test", "/api/login", "login", 3);
    const apiDir = mk("https://a.test|/api", "https://a.test", "/api", "api", 3, [loginLeaf]);
    const rootA = mk("https://a.test|", "https://a.test", "", "https://a.test", 3, [staticDir, apiDir]);
    const rootB = mk("https://b.test|", "https://b.test", "", "https://b.test", -1);

    // Search query keeps ancestor chain and forces expansion
    const byQuery = filterSiteMapTree([rootA, rootB], { query: "app.js", onlyIssues: false });
    assert.equal(byQuery.forceExpand, true);
    assert.equal(byQuery.roots.length, 1);
    assert.equal(byQuery.roots[0].key, rootA.key);
    assert.deepEqual([...byQuery.roots[0].children.keys()], ["static"]);
    assert.deepEqual([...byQuery.roots[0].children.get("static")!.children.keys()], ["app.js"]);

    // Issues-only keeps branches with findings
    const byIssues = filterSiteMapTree([rootA, rootB], { query: "", onlyIssues: true });
    assert.equal(byIssues.forceExpand, false);
    assert.equal(byIssues.roots.length, 1);
    assert.deepEqual([...byIssues.roots[0].children.keys()], ["api"]);

    // Branch key collection separates roots from nested directories
    const keys = collectBranchKeys([rootA, rootB]);
    assert.deepEqual(keys.rootKeys, [rootA.key]);
    assert.deepEqual(keys.nestedBranchKeys, [staticDir.key, apiDir.key]);
  });
});

