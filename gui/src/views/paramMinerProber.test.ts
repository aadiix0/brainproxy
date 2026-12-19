import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PARAM_MINER_CONFIG } from "./paramMinerEngine.ts";
import {
  analyzeProbeAgainstBaseline,
  buildBaselineProfile,
  buildMultiParamProbeRequest,
  getEffectiveBucketSize,
  getEffectiveWorkerCount,
  makeCanaryToken,
  shouldAttachCachebuster,
  type ProbeHttpResponse,
} from "./paramMinerProber.ts";

function makeResp(partial: Partial<ProbeHttpResponse>): ProbeHttpResponse {
  const body = partial.body ?? "<html>ok</html>";
  const headers = partial.headers ?? ["Content-Type: text/html"];
  return {
    status: partial.status ?? 200,
    reason: partial.reason ?? "OK",
    headers,
    body,
    length: partial.length ?? body.length,
    durationMs: partial.durationMs ?? 12,
    rawText: `HTTP/1.1 ${partial.status ?? 200} OK\r\n${headers.join("\r\n")}\r\n\r\n${body}`,
  };
}

test("getEffectiveBucketSize batches up to 100 query params and 64 headers by default", () => {
  const cfg = { ...DEFAULT_PARAM_MINER_CONFIG };
  assert.equal(getEffectiveBucketSize(cfg, "Guess query params"), 100);
  assert.equal(getEffectiveBucketSize(cfg, "Guess headers"), 64);
  assert.equal(getEffectiveBucketSize({ ...cfg, forceBucketsize: 120 }, "Guess query params"), 120);
});

test("buildMultiParamProbeRequest injects 100 query params in a single HTTP request", () => {
  const entries = Array.from({ length: 100 }, (_, i) => ({
    name: `p_${i}`,
    value: makeCanaryToken("zwrtxqva", i),
  }));
  const req = buildMultiParamProbeRequest({
    rawRequest: "GET /api/items?existing=1 HTTP/1.1\r\nHost: target.test\r\n\r\n",
    targetUrl: "https://target.test/api/items?existing=1",
    method: "GET",
    host: "target.test",
    mode: "Guess query params",
    entries,
    config: DEFAULT_PARAM_MINER_CONFIG,
  });

  assert.ok(req.startsWith("GET /api/items?existing=1&p_0="));
  assert.ok(req.includes("&p_99="));
});

test("buildMultiParamProbeRequest injects headers, cookies, and JSON/form body params properly", () => {
  const entries = [
    { name: "X-Debug-Mode", value: "abc1" },
    { name: "X-Forwarded-Host", value: "abc2" },
  ];
  const hdrReq = buildMultiParamProbeRequest({
    targetUrl: "https://target.test/",
    method: "GET",
    host: "target.test",
    mode: "Guess headers",
    entries,
    config: DEFAULT_PARAM_MINER_CONFIG,
  });
  assert.ok(hdrReq.includes("X-Debug-Mode: abc1\r\n"));
  assert.ok(hdrReq.includes("X-Forwarded-Host: abc2\r\n"));

  const cookieReq = buildMultiParamProbeRequest({
    rawRequest: "GET / HTTP/1.1\r\nHost: target.test\r\nCookie: sid=xyz\r\n\r\n",
    targetUrl: "https://target.test/",
    method: "GET",
    host: "target.test",
    mode: "Guess cookies",
    entries: [{ name: "admin_flag", value: "true" }],
    config: DEFAULT_PARAM_MINER_CONFIG,
  });
  assert.ok(cookieReq.includes("Cookie: sid=xyz; admin_flag=true\r\n"));

  const jsonReq = buildMultiParamProbeRequest({
    rawRequest: "POST /api HTTP/1.1\r\nHost: target.test\r\nContent-Type: application/json\r\n\r\n{\"a\":1}",
    targetUrl: "https://target.test/api",
    method: "POST",
    host: "target.test",
    mode: "Guess body params",
    entries: [{ name: "role", value: "admin" }],
    config: DEFAULT_PARAM_MINER_CONFIG,
  });
  assert.ok(jsonReq.includes('{"a":1,"role":"admin"}'));
  assert.ok(jsonReq.includes("Content-Length: 22"));
});

test("analyzeProbeAgainstBaseline detects reflected canary, status shift, length variance, and 414 shrink", () => {
  const baseline = buildBaselineProfile([
    { response: makeResp({ status: 200, body: "hello world", length: 11 }), cachebusterToken: "cb_1" },
    { response: makeResp({ status: 200, body: "hello world", length: 11 }), cachebusterToken: "cb_2" },
  ]);

  const entries = [
    { name: "alpha", value: "zwrtxqvap0" },
    { name: "debug", value: "zwrtxqvap1" },
  ];

  const okRes = analyzeProbeAgainstBaseline(baseline, makeResp({ status: 200, body: "hello world", length: 11 }), entries);
  assert.equal(okRes.kind, "ok");

  const refRes = analyzeProbeAgainstBaseline(
    baseline,
    makeResp({ status: 200, body: "hello zwrtxqvap1 world", length: 22 }),
    entries,
  );
  assert.equal(refRes.kind, "anomaly");
  assert.equal(refRes.reflected, true);
  assert.deepEqual(refRes.reflectedNames, ["debug"]);

  const statusRes = analyzeProbeAgainstBaseline(baseline, makeResp({ status: 403, body: "forbidden", length: 9 }), entries);
  assert.equal(statusRes.kind, "anomaly");

  const shrinkRes = analyzeProbeAgainstBaseline(baseline, makeResp({ status: 414, body: "uri too long", length: 12 }), entries);
  assert.equal(shrinkRes.kind, "too_large");

  // Case-folded reflection check
  const upperRef = analyzeProbeAgainstBaseline(
    baseline,
    makeResp({ status: 200, body: "VAL=ZWRTXQVAP1", length: 14 }),
    entries,
  );
  assert.equal(upperRef.kind, "anomaly");
  assert.deepEqual(upperRef.reflectedNames, ["debug"]);

  // Line-count anomaly when byte length stays within jitter threshold
  const lineRes = analyzeProbeAgainstBaseline(
    baseline,
    makeResp({ status: 200, body: "a\nb\nc\nd\ne\nf", length: 11 }),
    entries,
  );
  assert.equal(lineRes.kind, "anomaly");
  assert.match(lineRes.evidence, /line count/i);
});

test("getEffectiveWorkerCount and shouldAttachCachebuster respect bounds and header/query flags", () => {
  assert.equal(getEffectiveWorkerCount({ ...DEFAULT_PARAM_MINER_CONFIG, threadPoolSize: 10 }), 10);
  assert.equal(getEffectiveWorkerCount({ ...DEFAULT_PARAM_MINER_CONFIG, threadPoolSize: 0 }), 1);
  assert.equal(getEffectiveWorkerCount({ ...DEFAULT_PARAM_MINER_CONFIG, threadPoolSize: 50 }), 16);

  assert.equal(shouldAttachCachebuster(DEFAULT_PARAM_MINER_CONFIG), false);
  assert.equal(shouldAttachCachebuster({ ...DEFAULT_PARAM_MINER_CONFIG, includeQueryParamInCachebusters: true }), true);
  assert.equal(shouldAttachCachebuster({ ...DEFAULT_PARAM_MINER_CONFIG, customHeaderCachebuster: "X-CB" }), true);
});
