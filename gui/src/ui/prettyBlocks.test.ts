import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectBodyLanguage, findFoldableBlocks, tokenizeBodyLine } from "./prettyBlocks.ts";

describe("prettyBlocks", () => {
  it("detects body languages from headers and body shape", () => {
    assert.equal(detectBodyLanguage("HTTP/1.1 200 OK\nContent-Type: application/json", '{"a":1}'), "json");
    assert.equal(detectBodyLanguage("HTTP/1.1 200 OK\nContent-Type: text/html", "<html></html>"), "xml");
    assert.equal(detectBodyLanguage("HTTP/1.1 200 OK\nContent-Type: text/css", "a{color:red}"), "css");
    assert.equal(detectBodyLanguage("HTTP/1.1 200 OK\nContent-Type: application/javascript", "const x = 1;"), "js");
    assert.equal(detectBodyLanguage("POST / HTTP/1.1\nContent-Type: multipart/form-data; boundary=abc", "--abc"), "multipart");
  });

  it("finds foldable blocks for JSON, XML, and multipart bodies", () => {
    const jsonLines = ["{", '  "user": {', '    "id": 1', "  }", "}"];
    const jsonBlocks = findFoldableBlocks(jsonLines, "json");
    assert.equal(jsonBlocks.get(0)?.endLine, 4);
    assert.equal(jsonBlocks.get(1)?.endLine, 3);

    const xmlLines = ["<root>", "  <item>", "    val", "  </item>", "</root>"];
    const xmlBlocks = findFoldableBlocks(xmlLines, "xml");
    assert.equal(xmlBlocks.get(0)?.endLine, 4);
    assert.equal(xmlBlocks.get(1)?.endLine, 3);

    const mpLines = ["--b", 'Content-Disposition: form-data; name="a"', "", "1", "--b--"];
    const mpBlocks = findFoldableBlocks(mpLines, "multipart");
    assert.ok(mpBlocks.get(0)?.summary.includes('part "a"'));
  });

  it("tokenizes JSON keys, strings, booleans, and numbers", () => {
    const tokens = tokenizeBodyLine('  "ok": true, "n": 42', "json");
    assert.ok(tokens.some((t) => t.cls === "tok-key" && t.text === '"ok"'));
    assert.ok(tokens.some((t) => t.cls === "tok-bool" && t.text === "true"));
    assert.ok(tokens.some((t) => t.cls === "tok-num" && t.text === "42"));
  });

  it("tokenizes raw application/x-www-form-urlencoded pairs for live Pretty editing", () => {
    const tokens = tokenizeBodyLine("user=alice&role=admin", "urlencoded");
    assert.deepEqual(tokens, [
      { text: "user", cls: "tok-key" },
      { text: "=", cls: "tok-punct" },
      { text: "alice", cls: "tok-str" },
      { text: "&", cls: "tok-punct" },
      { text: "role", cls: "tok-key" },
      { text: "=", cls: "tok-punct" },
      { text: "admin", cls: "tok-str" },
    ]);
  });
});
