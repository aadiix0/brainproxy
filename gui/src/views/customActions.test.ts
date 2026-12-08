import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BUILTIN_CUSTOM_ACTIONS,
  duplicateCustomAction,
  runCustomAction,
  runCustomActionHook,
  type CustomAction,
} from "./customActions.ts";

describe("customActions (zero-eval engine)", () => {
  it("runs built-in HMAC-SHA256 signing without Function/eval", async () => {
    const signAct = BUILTIN_CUSTOM_ACTIONS.find((a) => a.id === "builtin-hmac-sha256")!;
    const res = await runCustomAction(signAct, {
      rawRequest: "POST /v1/orders HTTP/1.1\nHost: api.example.test\n\n{\"amount\":10}",
      rawResponse: "",
      target: "https://api.example.test",
      env: { SIGNING_SECRET: "top-secret-key" },
    });
    assert.equal(res.ok, true, res.error ?? "HMAC signing failed");
    assert.match(res.rawRequest, /X-Signature: [0-9a-f]{64}/);
    assert.match(res.logs[0] ?? "", /Signed payload/);
  });

  it("handles single-line requests, skipLengthUpdate, loops, destructuring, and scoped fetch", async () => {
    const act: CustomAction = {
      id: "test-1",
      name: "Transform & Fetch",
      description: "Tests zero-eval script features",
      hook: "pre-send",
      code: [
        "const r = await fetch('https://api.example.test/nonce', { method: 'GET' });",
        "const { token } = JSON.parse(r.body);",
        "let tag = '';",
        "for (const c of ['a', 'b']) { tag += c; }",
        "setHeader('X-Nonce', `${token}-${tag}`);",
        "setMethod('post');",
        "log('done', token);",
      ].join("\n"),
    };

    const res = await runCustomAction(act, {
      rawRequest: "GET /submit HTTP/1.1",
      rawResponse: "",
      target: "https://api.example.test",
      skipLengthUpdate: true,
      onFetch: async () => ({
        ok: true,
        status: 200,
        headers: {},
        body: JSON.stringify({ token: "tok42" }),
      }),
    });
    assert.equal(res.ok, true, res.error ?? "Transform action failed");
    assert.ok(res.rawRequest.startsWith("post /submit HTTP/1.1\nX-Nonce: tok42-ab\n\n"));
    assert.ok(!res.rawRequest.includes("Content-Length:"));
    assert.deepEqual(res.logs, ["done tok42"]);
  });

  it("extracts Bearer JWT payloads and runs pre-send hooks in order", async () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig";
    const inspect = BUILTIN_CUSTOM_ACTIONS.find((a) => a.id === "builtin-decode-bearer")!;
    const res = await runCustomAction(inspect, {
      rawRequest: `GET /me HTTP/1.1\nHost: x\nAuthorization: Bearer ${jwt}\n\n`,
      rawResponse: "",
      target: "https://x",
    });
    assert.equal(res.ok, true, res.error ?? "JWT decode action failed");
    assert.ok(res.logs.some((l) => l.includes('"sub":"123"')));

    const dup = duplicateCustomAction(inspect);
    assert.equal(dup.builtIn, false);
    assert.ok(dup.name.includes("(copy)"));

    const hookRes = await runCustomActionHook(
      "pre-send",
      [
        { id: "h1", name: "H1", description: "", code: "setHeader('X-A', '1');", hook: "pre-send" },
        { id: "h2", name: "H2", description: "", code: "setHeader('X-B', getHeader('X-A') + '2');", hook: "pre-send" },
        { id: "h3", name: "H3", description: "", code: "setHeader('X-Ignore', '1');", hook: "manual" },
      ],
      { rawRequest: "GET / HTTP/1.1\nHost: x\n\n", rawResponse: "", target: "https://x" },
    );
    assert.equal(hookRes.ok, true);
    assert.ok(hookRes.rawRequest.includes("X-B: 12"));
    assert.ok(!hookRes.rawRequest.includes("X-Ignore"));
  });
});
