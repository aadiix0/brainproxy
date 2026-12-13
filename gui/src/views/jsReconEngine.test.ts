import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeScriptText,
  buildEndpointReplayRequest,
  classifySuspectedParam,
  decodeInlineSourcemapSources,
  defaultJsConfig,
  extractInlineScripts,
  formatJsContextLines,
  isVendorScript,
  maskSecretPreview,
  shannonEntropy,
} from "./jsReconEngine.ts";
import {
  aggregateEndpoints,
  aggregateParams,
  exportParamsWordlist,
  filterSecurityFindings,
  formatSourcesBadge,
} from "./jsRecon.ts";

test("combines LinkFinder and GAP endpoints with inferred HTTP methods and dedup attribution", () => {
  const script = `
    const cfg = { apiUrl: "/api/v2/users?redirect_url=/home&user_id=42" };
    axios.post("/api/v2/orders", { account_id: 1, next: "/done", role: "member" });
    fetch("https://cdn.example.com/v1/profile?search=abc");
    const ws = new WebSocket("wss://api.example.com/ws/events");
    const img = "/assets/logo.png";
  `;
  const res = analyzeScriptText(script, "https://app.example.com/static/app.js", "app.example.com", null, null);
  const users = res.endpoints.find((e) => e.value.includes("/api/v2/users"));
  assert.ok(users, "users endpoint extracted");
  assert.equal(users.sources, "both");

  const orders = res.endpoints.find((e) => e.value === "/api/v2/orders");
  assert.ok(orders, "orders endpoint extracted");
  assert.equal(orders.http_method, "POST");

  assert.ok(res.endpoints.some((e) => e.kind === "websocket"));
  assert.ok(!res.endpoints.some((e) => e.value.endsWith(".png")), "static asset image extension excluded");
});

test("GAP parameter extraction classifies suspected/special security review categories and headers", () => {
  const script = `
    const q = "/search?redirect_url=/next&user_id=9&file_path=report.pdf&query=hello";
    const body = { "is_admin": false, "webhook_url": "https://hook.test", "cmd": "ls" };
  `;
  const res = analyzeScriptText(
    script,
    "https://app.example.com/static/admin.js",
    "app.example.com",
    "debug=1",
    { Cookie: "session_id=abc; role=user", "X-Tenant-Id": "42" },
  );
  const byName = new Map(res.params.map((p) => [`${p.name}:${p.context}`, p]));
  assert.ok(byName.get("redirect_url:query")?.suspected_tags.includes("redirect"));
  assert.ok(byName.get("user_id:query")?.suspected_tags.includes("idor"));
  assert.ok(byName.get("file_path:query")?.suspected_tags.includes("lfi"));
  assert.ok(byName.get("webhook_url:json")?.suspected_tags.includes("ssrf"));
  assert.ok(byName.get("is_admin:json")?.suspected_tags.includes("auth"));
  assert.ok(byName.get("cmd:json")?.suspected_tags.includes("rce"));
  assert.ok(byName.get("role:cookie")?.suspected_tags.includes("auth"));
  assert.ok(byName.has("X-Tenant-Id:header"));
  assert.ok(classifySuspectedParam("returnTo").includes("redirect"));
});

test("JS Miner detects secrets with Shannon entropy, cloud URLs, subdomains, and inline/external source maps", () => {
  const mapPayload = Buffer.from(JSON.stringify({ version: 3, sources: ["src/App.tsx", "src/auth.ts"] }), "utf8").toString("base64");
  const script = `
    const awsKey = "AKIAIOSFODNN7EXAMPLE";
    const clientSecret = "x9K2mP8qR4vW7zL1nB5tC3yF6hJ0dS";
    const bucket = "https://acme-backups.s3.amazonaws.com/export.json";
    const staging = "https://staging-api.example.com/v1/health";
    //# sourceMappingURL=data:application/json;base64,${mapPayload}
    //# sourceMappingURL=app.bundle.js.map
  `;
  const res = analyzeScriptText(script, "https://app.example.com/static/app.js", "app.example.com", null, null);
  assert.ok(shannonEntropy("x9K2mP8qR4vW7zL1nB5tC3yF6hJ0dS") > 4.2);
  assert.ok(res.findings.some((f) => f.category === "secret" && f.rule_id === "aws_access_key"));
  assert.ok(res.findings.some((f) => f.category === "secret" && f.rule_id === "generic_high_entropy_secret"));
  assert.ok(res.findings.some((f) => f.category === "cloud" && f.match_value.includes("s3.amazonaws.com")));
  assert.ok(res.findings.some((f) => f.category === "subdomain" && f.match_value === "staging-api.example.com"));
  assert.ok(res.findings.some((f) => f.category === "sourcemap" && f.rule_id === "inline_sourcemap" && f.detail_note.includes("src/App.tsx")));
  assert.ok(res.findings.some((f) => f.category === "sourcemap" && f.rule_id === "external_sourcemap" && f.match_value === "https://app.example.com/static/app.bundle.js.map"));
  assert.deepEqual(decodeInlineSourcemapSources(`data:application/json;base64,${mapPayload}`), ["src/App.tsx", "src/auth.ts"]);
  assert.equal(maskSecretPreview("secret", "AKIAIOSFODNN7EXAMPLE"), "AKIAIO••••MPLE");
});

test("DOM XSS sinks and postMessage handlers detect nearby sources and origin checks", () => {
  const script = `
    const msg = new URLSearchParams(location.search).get("msg");
    banner.innerHTML = msg;
    window.addEventListener("message", function(ev) {
      document.getElementById("out").innerHTML = ev.data;
    });
    window.addEventListener("message", function(ev) {
      if (ev.origin !== "https://trusted.example.com") return;
      handle(ev.data);
    });
    window.parent.postMessage({ ok: true }, "*");
  `;
  const res = analyzeScriptText(script, "https://app.example.com/static/widget.js", "app.example.com", null, null);
  assert.ok(res.findings.some((f) => f.category === "dom_sink" && f.severity === "high" && f.detail_note.includes("location.search")));
  assert.ok(res.findings.some((f) => f.category === "postmessage" && f.rule_id === "postmessage_listener" && f.severity === "high"));
  assert.ok(res.findings.some((f) => f.category === "postmessage" && f.rule_id === "postmessage_listener" && f.severity === "low"));
  assert.ok(res.findings.some((f) => f.category === "postmessage" && f.rule_id === "postmessage_wildcard_sender"));
});

test("inline script extraction, vendor filtering, context formatting, and Replay handoff with Referer", () => {
  const html = `<html><body><script src="/app.js"></script><script>const api = "/api/v1/me"; console.log(api);</script></body></html>`;
  const inline = extractInlineScripts(html);
  assert.equal(inline.length, 1);
  assert.ok(inline[0].includes("/api/v1/me"));

  assert.equal(isVendorScript("https://cdn.example.com/jquery-3.7.min.js", defaultJsConfig()), true);
  assert.equal(isVendorScript("https://app.example.com/static/checkout.js", defaultJsConfig()), false);

  const minified = "function init(){const x=1;node.innerHTML=location.hash;return x;}";
  const ctx = formatJsContextLines(minified, minified.indexOf("innerHTML"), 200);
  assert.ok(ctx.lines.some((l) => l.is_match && l.text.includes("innerHTML")));

  const req = buildEndpointReplayRequest({
    value: "/api/v2/orders",
    http_method: "POST",
    scheme: "https",
    host: "app.example.com",
    port: 443,
    referer: "https://app.example.com/checkout",
    file_url: "https://app.example.com/static/checkout.js",
  });
  assert.equal(req.target, "https://app.example.com");
  assert.ok(req.raw.startsWith("POST /api/v2/orders HTTP/1.1\r\n"));
  assert.ok(req.raw.includes("Referer: https://app.example.com/checkout\r\n"));
});

test("aggregation and export helpers merge across files cleanly", () => {
  const eps = aggregateEndpoints([
    {
      id: 1, js_file_id: 1, value: "/api/v1/me", kind: "api", http_method: null, sources: "linkfinder",
      byte_offset: 10, occurrences: 2, file_url: "https://a.test/1.js", file_path: "/1.js", host: "a.test",
      scheme: "https", port: 443, referer: null, history_id: 1,
    },
    {
      id: 2, js_file_id: 2, value: "/api/v1/me", kind: "api", http_method: "POST", sources: "gap",
      byte_offset: 20, occurrences: 3, file_url: "https://a.test/2.js", file_path: "/2.js", host: "a.test",
      scheme: "https", port: 443, referer: null, history_id: 2,
    },
  ]);
  assert.equal(eps.length, 1);
  assert.equal(eps[0].sources, "both");
  assert.equal(eps[0].http_method, "POST");
  assert.equal(eps[0].occurrences, 5);
  assert.equal(formatSourcesBadge(eps[0].sources), "LinkFinder · GAP");

  const params = aggregateParams([
    {
      id: 1, js_file_id: 1, name: "redirect_url", context: "query", suspected_tags: ["redirect", "ssrf"],
      sources: "gap", byte_offset: 0, occurrences: 1, file_url: "https://a.test/1.js", file_path: "/1.js",
      host: "a.test", referer: null, history_id: 1,
    },
    {
      id: 2, js_file_id: 1, name: "theme", context: "json", suspected_tags: [],
      sources: "gap", byte_offset: 0, occurrences: 4, file_url: "https://a.test/1.js", file_path: "/1.js",
      host: "a.test", referer: null, history_id: 1,
    },
  ]);
  assert.equal(params[0].name, "redirect_url");
  assert.equal(exportParamsWordlist(params, true), "redirect_url");
  assert.equal(
    filterSecurityFindings(
      [
        {
          id: 1, js_file_id: 1, category: "sourcemap", rule_id: "x", rule_name: "Map", severity: "low",
          confidence: "high", entropy: null, match_value: "a.map", match_preview: "a.map", detail_note: "",
          byte_offset: 0, finding_id: null, file_url: "", file_path: "", host: "", referer: null, history_id: 1,
        },
        {
          id: 2, js_file_id: 1, category: "postmessage", rule_id: "y", rule_name: "PM", severity: "high",
          confidence: "high", entropy: null, match_value: "addEventListener", match_preview: "addEventListener",
          detail_note: "", byte_offset: 0, finding_id: null, file_url: "", file_path: "", host: "", referer: null, history_id: 1,
        },
      ],
      "all",
    ).length,
    1,
  );
});
