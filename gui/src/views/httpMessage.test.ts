import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildTargetUrl,
  canonicalizeHeaderName,
  convertBodyFormat,
  decodeCodec,
  describeHeader,
  digestHex,
  encodeCodec,
  extractRequestUrl,
  findSearchMatches,
  gzipDecodeFromText,
  gzipEncodeBase64,
  inspectSelection,
  md5Hex,
  moveHeader,
  moveQueryParam,
  parseRequestMessage,
  parseResponseMessage,
  parseTargetParts,
  prettyFormatMessage,
  removeBodyParamAt,
  removeCookieAt,
  removeHeaderAt,
  removeQueryParam,
  requestFromUrl,
  setRequestAttributes,
  stripConnectionHeader,
  titleCaseHttpHeaders,
  toFetchSnippet,
  toHttpieSnippet,
  toPythonRequestsSnippet,
  toggleRequestMethod,
  updateContentLengthHeader,
  upsertBodyParam,
  upsertCookie,
  upsertHeader,
  upsertQueryParam,
} from "./httpMessage.ts";

describe("httpMessage", () => {
  it("parses request query, headers, cookies, and json/form body parameters", () => {
    const raw = [
      "POST /items?q=hello%20world&sort=asc HTTP/1.1",
      "Host: app.example.test",
      "Cookie: sid=abc123; theme=dark",
      "Content-Type: application/x-www-form-urlencoded",
      "",
      "user=alice&role=admin",
    ].join("\n");
    const parsed = parseRequestMessage(raw);
    assert.equal(parsed.method, "POST");
    assert.equal(parsed.path, "/items");
    assert.deepEqual(parsed.queryParams.map((p) => [p.name, p.value]), [["q", "hello world"], ["sort", "asc"]]);
    assert.deepEqual(parsed.cookies.map((c) => [c.name, c.value]), [["sid", "abc123"], ["theme", "dark"]]);
    assert.equal(parsed.bodyKind, "urlencoded");
    assert.deepEqual(parsed.bodyParams.map((b) => [b.name, b.value]), [["user", "alice"], ["role", "admin"]]);
  });

  it("supports bidirectional query, cookie, header, and json/form body mutations", () => {
    let raw = "GET /search?q=one HTTP/1.1\nHost: a.test\nCookie: a=1\n\n";
    raw = setRequestAttributes(raw, { method: "PUT", version: "HTTP/2" });
    assert.ok(raw.startsWith("PUT /search?q=one HTTP/2"));

    raw = upsertQueryParam(raw, 0, "q", "two three");
    raw = upsertQueryParam(raw, null, "page", "2");
    assert.ok(raw.includes("/search?q=two%20three&page=2"));
    raw = removeQueryParam(raw, 0);
    assert.ok(raw.includes("/search?page=2"));

    raw = upsertCookie(raw, null, "csrf", "xyz");
    assert.ok(raw.includes("Cookie: a=1; csrf=xyz"));
    raw = removeCookieAt(raw, 0);
    assert.ok(raw.includes("Cookie: csrf=xyz"));

    raw = upsertHeader(raw, null, "X-Test", "ok");
    assert.ok(raw.includes("X-Test: ok"));
    raw = removeHeaderAt(raw, 2);
    assert.ok(!raw.includes("X-Test: ok"));

    let jsonReq = "POST /api HTTP/1.1\nHost: a.test\nContent-Type: application/json\n\n{\"user\":{\"id\":1,\"active\":true}}";
    jsonReq = upsertBodyParam(jsonReq, 0, "user.id", "42");
    assert.ok(jsonReq.includes("\"id\": 42"));
    jsonReq = removeBodyParamAt("POST /api HTTP/1.1\nHost: a.test\nContent-Type: application/json\n\n{\"a\":1,\"b\":2}", 0);
    assert.ok(!jsonReq.includes("\"a\""));
  });

  it("toggles method GET <-> POST, converts body formats, updates Content-Length, and strips Connection", () => {
    const getReq = "GET /login?user=alice&next=%2Fhome HTTP/1.1\nHost: a.test\nConnection: keep-alive\n\n";
    const postReq = toggleRequestMethod(stripConnectionHeader(getReq));
    assert.ok(!postReq.includes("Connection:"));
    assert.ok(postReq.startsWith("POST /login HTTP/1.1"));
    assert.ok(postReq.includes("Content-Type: application/x-www-form-urlencoded"));
    assert.ok(postReq.endsWith("user=alice&next=%2Fhome"));

    const jsonReq = convertBodyFormat(postReq, "json");
    assert.ok(jsonReq.includes("Content-Type: application/json"));
    assert.ok(jsonReq.includes("\"user\": \"alice\""));

    const mpReq = convertBodyFormat(jsonReq, "multipart");
    assert.ok(mpReq.includes("multipart/form-data; boundary="));
    assert.ok(mpReq.includes("name=\"user\""));

    const backToGet = toggleRequestMethod(convertBodyFormat(jsonReq, "urlencoded"));
    assert.ok(backToGet.startsWith("GET /login?user=alice&next=%2Fhome HTTP/1.1"));

    const lenFixed = updateContentLengthHeader("POST / HTTP/1.1\nHost: a.test\nContent-Length: 99\n\nhello");
    assert.ok(lenFixed.includes("Content-Length: 5"));
  });

  it("parses responses including Set-Cookie and builds URLs/snippets", () => {
    const resp = parseResponseMessage("HTTP/1.1 302 Found\r\nLocation: /next\r\nSet-Cookie: sid=z9; Path=/; HttpOnly\r\n\r\nhi");
    assert.equal(resp.status, 302);
    assert.equal(resp.cookies[0].name, "sid");
    assert.equal(resp.cookies[0].value, "z9");
    assert.equal(resp.cookies[0].attributes, "Path=/; HttpOnly");
    assert.equal(resp.cookies[0].path, "/");
    assert.equal(resp.cookies[0].httpOnly, true);
    assert.equal(resp.cookies[0].secure, false);

    const richCookieResp = parseResponseMessage(
      "HTTP/1.1 200 OK\nSet-Cookie: tok=1; Domain=example.test; Path=/app; Max-Age=3600; Secure; HttpOnly; SameSite=Strict\n\n",
    );
    assert.equal(richCookieResp.cookies[0].domain, "example.test");
    assert.equal(richCookieResp.cookies[0].maxAge, "3600");
    assert.equal(richCookieResp.cookies[0].sameSite, "Strict");
    assert.equal(richCookieResp.cookies[0].secure, true);

    const fromUrl = requestFromUrl("https://api.example.test:8443/v1/users?active=1");
    assert.ok(fromUrl);
    assert.equal(fromUrl.target, "https://api.example.test:8443");
    assert.equal(extractRequestUrl(fromUrl.request, fromUrl.target), "https://api.example.test:8443/v1/users?active=1");
    assert.ok(toFetchSnippet(fromUrl.request, fromUrl.target).includes("fetch(\"https://api.example.test:8443/v1/users?active=1\""));
    assert.ok(toPythonRequestsSnippet(fromUrl.request, fromUrl.target).includes("import requests"));
    assert.ok(toHttpieSnippet(fromUrl.request, fromUrl.target).includes("http --verify=no GET"));

    const parts = parseTargetParts("https://api.example.test:8443");
    assert.deepEqual(parts, { scheme: "https", host: "api.example.test", port: "8443", valid: true });
    assert.equal(buildTargetUrl("https", "api.example.test", "443"), "https://api.example.test");
    assert.equal(buildTargetUrl("http", "localhost", "8080"), "http://localhost:8080");
    assert.ok(describeHeader("Set-Cookie"));
  });

  it("supports XML, multipart, and parameter/header reordering", () => {
    let xmlReq = "POST /xml HTTP/1.1\nHost: a.test\nContent-Type: application/xml\n\n<root><user>alice</user></root>";
    const parsedXml = parseRequestMessage(xmlReq);
    assert.equal(parsedXml.bodyKind, "xml");
    assert.deepEqual(parsedXml.bodyParams.map((p) => [p.name, p.value]), [["user", "alice"]]);
    xmlReq = upsertBodyParam(xmlReq, 0, "user", "bob");
    assert.ok(xmlReq.includes("<user>bob</user>"));
    xmlReq = upsertBodyParam(xmlReq, null, "role", "admin");
    assert.ok(xmlReq.includes("<role>admin</role>"));
    xmlReq = removeBodyParamAt(xmlReq, 0);
    assert.ok(!xmlReq.includes("<user>"));

    let req = "GET /items?a=1&b=2 HTTP/1.1\nHost: a.test\nX-One: 1\nX-Two: 2\n\n";
    req = moveQueryParam(req, 0, 1);
    assert.ok(req.startsWith("GET /items?b=2&a=1 HTTP/1.1"));
    req = moveHeader(req, 1, 1);
    assert.ok(req.includes("X-Two: 2\nX-One: 1"));
  });

  it("encodes, decodes, hashes, inspects selections, pretty-formats, and searches", async () => {
    assert.equal(decodeCodec("base64url", encodeCodec("base64url", "hello+world/test")), "hello+world/test");
    assert.equal(decodeCodec("hex", encodeCodec("hex", "brainproxy")), "brainproxy");
    assert.equal(decodeCodec("ascii-hex", encodeCodec("ascii-hex", "hi")), "hi");
    assert.equal(encodeCodec("ascii-hex", "AB"), "\\x41\\x42");
    assert.equal(decodeCodec("html", encodeCodec("html", "<script>'x'</script>")), "<script>'x'</script>");
    assert.equal(decodeCodec("unicode", encodeCodec("unicode", "hi!")), "hi!");
    if (typeof CompressionStream !== "undefined") {
      const gz = await gzipEncodeBase64("hello brainproxy");
      assert.equal(await gzipDecodeFromText(gz), "hello brainproxy");
    }
    assert.equal(md5Hex("abc"), "900150983cd24fb0d6963f7d28e17f72");
    assert.equal(await digestHex("SHA-256", "abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");

    const jwt = `${encodeCodec("base64url", "{\"alg\":\"HS256\"}")}.${encodeCodec("base64url", "{\"sub\":\"123\"}")}.sig`;
    const candidates = inspectSelection(jwt);
    assert.ok(candidates.some((c) => c.id === "jwt" && c.value.includes("\"sub\": \"123\"")));

    const prettyJson = prettyFormatMessage("HTTP/1.1 200 OK\nContent-Type: application/json\n\n{\"a\":1,\"b\":[2,3]}");
    assert.ok(prettyJson.includes("{\n  \"a\": 1,"));
    const prettyCssMsg = prettyFormatMessage("HTTP/1.1 200 OK\nContent-Type: text/css\n\nbody{color:red;margin:0}");
    assert.ok(prettyCssMsg.includes("body {\n  color:red;"));
    const prettyXmlMsg = prettyFormatMessage("HTTP/1.1 200 OK\nContent-Type: text/xml\n\n<a><b>1</b></a>");
    assert.ok(prettyXmlMsg.includes("<a>\n  <b>1</b>\n</a>"));

    const m1 = findSearchMatches("Hello hello HELLO", "hello", { caseSensitive: true });
    assert.equal(m1.ranges.length, 1);
    const m2 = findSearchMatches("user_12 and user_99", "user_\\d+", { regex: true });
    assert.equal(m2.ranges.length, 2);
    const mBad = findSearchMatches("abc", "[", { regex: true });
    assert.ok(mBad.error);
  });

  it("preserves leading-zero and 64-bit JSON ids, supports nested JSON deletes & renames, {{envVar}} encoding, skipLengthUpdate, and multi-header cookies", () => {
    const jsonReq = "POST /api HTTP/1.1\nHost: a.test\nContent-Type: application/json\nContent-Length: 45\n\n{\"user\":{\"id\":1,\"code\":\"00123\"},\"items\":[10,20]}";
    const leadZero = upsertBodyParam(jsonReq, 1, "user.code", "00123");
    assert.ok(leadZero.includes('"code": "00123"'));
    const bigInt = upsertBodyParam(jsonReq, 0, "user.id", "9007199254740993");
    assert.ok(bigInt.includes('"id": "9007199254740993"'));
    const renamed = upsertBodyParam(jsonReq, 0, "user.uid", "42");
    assert.ok(!renamed.includes('"id"') && renamed.includes('"uid": 42'));
    const delNested = removeBodyParamAt(jsonReq, 0);
    assert.ok(!delNested.includes('"id"') && delNested.includes('"code": "00123"'));
    const delArr = removeBodyParamAt(jsonReq, 2);
    assert.ok(delArr.includes("[\n    20\n  ]") || delArr.includes("[20]"));

    // Preserve {{envVar}} in query and form body updates
    const envQuery = upsertQueryParam("GET /?a=1 HTTP/1.1\nHost: a\n\n", null, "token", "{{api_token}}");
    assert.ok(envQuery.includes("token={{api_token}}"));
    const envBody = upsertBodyParam("POST / HTTP/1.1\nHost: a\nContent-Type: application/x-www-form-urlencoded\n\na=1", 0, "a", "{{secret}}");
    assert.ok(envBody.endsWith("a={{secret}}"));

    // skipLengthUpdate preserves deliberate Content-Length for smuggling tests
    const smuggle = upsertBodyParam(
      "POST / HTTP/1.1\nHost: a\nContent-Type: application/x-www-form-urlencoded\nContent-Length: 999\n\na=1",
      0,
      "a",
      "longervalue",
      { skipLengthUpdate: true },
    );
    assert.ok(smuggle.includes("Content-Length: 999"));

    // Multiple HTTP/2 lowercase cookie headers consolidate cleanly
    const multiCookie = "GET / HTTP/2\nHost: a\ncookie: a=1\ncookie: b=2; c=3\n\n";
    const deletedCookie = removeCookieAt(multiCookie, 0);
    assert.ok(deletedCookie.includes("cookie: b=2; c=3"));
    assert.equal(deletedCookie.match(/cookie:/gi)?.length, 1);

    // JS pretty formatter preserves regex literals and template literals
    const prettyJsMsg = prettyFormatMessage(
      "HTTP/1.1 200 OK\nContent-Type: application/javascript\n\nconst r=/a\\/b/gi;const x=`hi ${n+1}`;const f=(a)=>a*2;",
    );
    assert.ok(prettyJsMsg.includes("/a\\/b/gi"));
    assert.ok(prettyJsMsg.includes("`hi ${n+1}`"));
  });

  it("titleCaseHttpHeaders capitalizes HTTP/2 header names like Burp while preserving exact length and body", () => {
    assert.equal(canonicalizeHeaderName("host"), "Host");
    assert.equal(canonicalizeHeaderName("authorization"), "Authorization");
    assert.equal(canonicalizeHeaderName("sec-fetch-mode"), "Sec-Fetch-Mode");
    assert.equal(canonicalizeHeaderName("etag"), "ETag");
    assert.equal(canonicalizeHeaderName("x-pwnfox-color"), "X-PwnFox-Color");
    assert.equal(canonicalizeHeaderName("X-CustomHeader"), "X-CustomHeader");

    const raw = [
      "GET /api/v1/me HTTP/2",
      "host: api.example.com",
      "authorization: Bearer lower-case-value",
      "content-type: application/json",
      "sec-ch-ua: \"Chromium\"",
      ":authority: api.example.com",
      "",
      '{"content-type":"untouched"}',
    ].join("\r\n");

    const out = titleCaseHttpHeaders(raw);
    assert.equal(out.length, raw.length);
    assert.ok(out.startsWith("GET /api/v1/me HTTP/2\r\n"));
    assert.ok(out.includes("Host: api.example.com\r\n"));
    assert.ok(out.includes("Authorization: Bearer lower-case-value\r\n"));
    assert.ok(out.includes("Content-Type: application/json\r\n"));
    assert.ok(out.includes("Sec-Ch-Ua: \"Chromium\"\r\n"));
    assert.ok(out.includes(":authority: api.example.com\r\n"));
    assert.ok(out.endsWith('{"content-type":"untouched"}'));
    assert.equal(titleCaseHttpHeaders(out), out);
  });
});
