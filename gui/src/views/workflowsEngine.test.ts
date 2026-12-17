import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createNode,
  parseRawHttpMessage,
  rebuildRawHttpMessage,
  evaluateCondition,
  applyMatchReplace,
  applyHeaderMod,
  applyEncodeDecode,
  executeWorkflow,
  generateWorkflowFromPrompt,
  type Workflow,
  type ExecutionContext,
} from "./workflowsEngine.ts";

test("parseRawHttpMessage correctly parses HTTP request and response", () => {
  const rawReq = "GET /api/v1/users HTTP/1.1\r\nHost: example.com\r\nAuthorization: Bearer test123\r\n\r\n{\"query\":\"admin\"}";
  const parsed = parseRawHttpMessage(rawReq, false);
  assert.equal(parsed.method, "GET");
  assert.equal(parsed.url, "/api/v1/users");
  assert.equal(parsed.headers["host"], "example.com");
  assert.equal(parsed.headers["authorization"], "Bearer test123");
  assert.equal(parsed.body, "{\"query\":\"admin\"}");

  const rawResp = "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\n\r\nAccess denied";
  const parsedResp = parseRawHttpMessage(rawResp, true);
  assert.equal(parsedResp.status, 403);
  assert.equal(parsedResp.headers["content-type"], "application/json");
  assert.equal(parsedResp.body, "Access denied");

  const rebuilt = rebuildRawHttpMessage(parsed);
  assert.ok(rebuilt.includes("GET /api/v1/users HTTP/1.1"));
  assert.ok(rebuilt.includes("Authorization: Bearer test123"));
});

test("evaluateCondition evaluates regex, contains, equals, and exists", () => {
  const ctx: ExecutionContext = {
    type: "request",
    raw: "GET /api/admin/secrets HTTP/1.1\r\nHost: target.internal\r\nX-Custom: secret_token\r\n\r\n{\"role\":\"admin\"}",
    url: "/api/admin/secrets",
    method: "GET",
    headers: { host: "target.internal", "x-custom": "secret_token" },
    body: "{\"role\":\"admin\"}",
  };

  assert.equal(evaluateCondition({ target: "url", operator: "contains", value: "admin" }, ctx), true);
  assert.equal(evaluateCondition({ target: "url", operator: "contains", value: "billing" }, ctx), false);
  assert.equal(evaluateCondition({ target: "header:host", operator: "matches_regex", value: "\\.internal$" }, ctx), true);
  assert.equal(evaluateCondition({ target: "header:x-custom", operator: "exists", value: "" }, ctx), true);
  assert.equal(evaluateCondition({ target: "body", operator: "contains", value: "\"admin\"" }, ctx), true);
});

test("applyMatchReplace updates body or headers without breaking HTTP format", () => {
  const raw = "POST /submit HTTP/1.1\r\nHost: dev.local\r\nContent-Length: 13\r\n\r\nfoo=bar&debug=0";
  const replaced = applyMatchReplace(raw, { location: "body", matchRegex: "debug=0", replaceText: "debug=1" });
  assert.ok(replaced.includes("foo=bar&debug=1"));
  assert.ok(replaced.includes("Content-Length: 15"));
});

test("applyHeaderMod adds, updates, and removes headers", () => {
  const raw = "GET / HTTP/1.1\r\nHost: target.com\r\nX-Bad: 1\r\n\r\n";
  const withHdr = applyHeaderMod(raw, "set", "Authorization", "Bearer abc123");
  assert.ok(withHdr.includes("Authorization: Bearer abc123"));

  const withoutHdr = applyHeaderMod(withHdr, "remove", "X-Bad");
  assert.ok(!withoutHdr.includes("X-Bad:"));
});

test("applyEncodeDecode supports base64, url, hex, and jwt decoding", () => {
  const b64 = applyEncodeDecode("Hello World", "base64_encode");
  assert.equal(b64, "SGVsbG8gV29ybGQ=");
  assert.equal(applyEncodeDecode(b64, "base64_decode"), "Hello World");

  const hex = applyEncodeDecode("ABC", "hex_encode");
  assert.equal(hex, "414243");
  assert.equal(applyEncodeDecode("414243", "hex_decode"), "ABC");

  // Sample JWT (header: {"alg":"none"}, payload: {"sub":"1234567890","name":"John Doe"})
  const sampleJwt = "eyJhbGciOiJub25lIn0.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIn0.";
  const decodedJwt = applyEncodeDecode(sampleJwt, "jwt_decode");
  assert.ok(decodedJwt.includes("John Doe"));
});

test("executeWorkflow traverses nodes, evaluates condition branches, and runs JavaScript", () => {
  const trigger = createNode("on_intercept_request", "$start", 0, 0);
  const condition = createNode("condition", "$check_api", 0, 100);
  condition.config = { target: "url", operator: "contains", value: "api" };

  const setHdr = createNode("set_header", "$add_auth", 0, 200);
  setHdr.config = { headerName: "X-Workflow-Injected", headerValue: "Active" };

  const jsNode = createNode("javascript", "$custom_js", 0, 300);
  jsNode.config = {
    code: "function run(data, context) { return data + '\\r\\n// Transformed by JS'; }",
  };

  const wf: Workflow = {
    id: "wf_test_1",
    name: "Test Flow",
    groupId: "grp_test",
    type: "passive",
    enabled: true,
    description: "Flow test",
    nodes: [trigger, condition, setHdr, jsNode],
    connections: [
      { id: "c1", fromNodeId: trigger.id, fromSocket: "request", toNodeId: condition.id, toSocket: "input" },
      { id: "c2", fromNodeId: condition.id, fromSocket: "true", toNodeId: setHdr.id, toSocket: "input" },
      { id: "c3", fromNodeId: setHdr.id, fromSocket: "output", toNodeId: jsNode.id, toSocket: "input" },
    ],
    stats: { totalRuns: 0, matches: 0, errors: 0, lastRunAt: null },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const req = "GET /api/data HTTP/1.1\r\nHost: test.com\r\n\r\n";
  const result = executeWorkflow(wf, { type: "request", raw: req, url: "/api/data", method: "GET" });

  assert.equal(result.dropped, false);
  assert.ok(result.output.includes("X-Workflow-Injected: Active"));
  assert.ok(result.output.includes("// Transformed by JS"));
  assert.equal(result.steps.length, 4);
  assert.equal(result.steps[1].branch, "true");
});

test("executeWorkflow handles drop_request properly", () => {
  const trigger = createNode("on_intercept_request", "$start", 0, 0);
  const drop = createNode("drop_request", "$block", 0, 100);
  drop.config = { reason: "Blocked malicious IP" };

  const wf: Workflow = {
    id: "wf_drop_test",
    name: "Drop Flow",
    groupId: "grp_test",
    type: "passive",
    enabled: true,
    description: "Drop test",
    nodes: [trigger, drop],
    connections: [
      { id: "c1", fromNodeId: trigger.id, fromSocket: "request", toNodeId: drop.id, toSocket: "input" },
    ],
    stats: { totalRuns: 0, matches: 0, errors: 0, lastRunAt: null },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const req = "GET /tracking HTTP/1.1\r\nHost: analytics.com\r\n\r\n";
  const result = executeWorkflow(wf, { type: "request", raw: req });
  assert.equal(result.dropped, true);
  assert.ok(result.steps[1].outputSummary.includes("Request dropped"));
});

test("generateWorkflowFromPrompt generates working nodes from description", () => {
  const wf = generateWorkflowFromPrompt("drop requests to google analytics", "passive", "grp_security");
  assert.equal(wf.type, "passive");
  assert.ok(wf.nodes.some((n) => n.type === "drop_request"));
  assert.ok(wf.connections.length >= 2);
});
