import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_PWNFOX,
  pwnfoxColor,
  pwnfoxColorFromTags,
  pwnfoxFrom,
  pwnfoxRowClass,
  pwnfoxSetArgs,
  pwnfoxTagLabel,
} from "./pwnfox.ts";

test("pwnfoxFrom parses defaults and explicit values", () => {
  assert.deepEqual(pwnfoxFrom(null), DEFAULT_PWNFOX);
  assert.deepEqual(pwnfoxFrom({}), DEFAULT_PWNFOX);
  assert.deepEqual(pwnfoxFrom({ enabled: true, strip_header: false }), { enabled: true, strip_header: false });
  assert.deepEqual(pwnfoxFrom({ enabled: true }), { enabled: true, strip_header: true });
});

test("pwnfoxSetArgs builds CLI arguments for partial and full updates", () => {
  assert.deepEqual(pwnfoxSetArgs({ enabled: true }), ["proxy", "pwnfox", "set", "--enabled=true"]);
  assert.deepEqual(pwnfoxSetArgs({ strip_header: false }), ["proxy", "pwnfox", "set", "--strip-header=false"]);
  assert.deepEqual(pwnfoxSetArgs({ enabled: true, strip_header: true }), [
    "proxy",
    "pwnfox",
    "set",
    "--enabled=true",
    "--strip-header=true",
  ]);
});

test("pwnfoxColor and pwnfoxColorFromTags validate known colors", () => {
  assert.equal(pwnfoxColor("Blue"), "blue");
  assert.equal(pwnfoxColor(" turquoise "), "turquoise");
  assert.equal(pwnfoxColor("evil-class"), null);
  assert.equal(pwnfoxColorFromTags(["highlight", "pwnfox:red"]), "red");
  assert.equal(pwnfoxColorFromTags(["pwnfox:unknown", "other"]), null);
});

test("pwnfoxRowClass and pwnfoxTagLabel format rows and tags", () => {
  assert.equal(pwnfoxRowClass(null, false), undefined);
  assert.equal(pwnfoxRowClass("blue", false), "pwnfox-blue");
  assert.equal(pwnfoxRowClass("blue", true), "hl pwnfox-blue");
  assert.equal(pwnfoxRowClass("bad", true), "hl");

  assert.deepEqual(pwnfoxTagLabel("highlight"), { text: "highlight", color: null });
  assert.deepEqual(pwnfoxTagLabel("pwnfox:green"), {
    text: "green",
    color: "green",
    title: "PwnFox container: green (filter: tag:pwnfox:green)",
  });
  assert.deepEqual(pwnfoxTagLabel("highlight:red"), {
    text: "red",
    color: "red",
    title: "Highlight: red (filter: tag:highlight:red)",
  });
});
