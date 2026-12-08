import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyLinePrefix,
  detectLineStyle,
  parseInlineNote,
  parseNoteBlocks,
  safeLinkHref,
  wrapSelectionText,
} from "./notesFormat.ts";

describe("notesFormat", () => {
  it("detects cursor line styles and toggles back to normal", () => {
    const doc = "# Title\n\n## Sub\nnormal line\n```\ncode()\n```\n";
    assert.equal(detectLineStyle(doc, 2), "h1");
    assert.equal(detectLineStyle(doc, 11), "h2");
    assert.equal(detectLineStyle(doc, 18), "normal");
    assert.equal(detectLineStyle(doc, 35), "code");

    const h2Pos = doc.indexOf("## Sub") + 2;
    const converted = applyLinePrefix(doc, h2Pos, h2Pos, "normal");
    assert.ok(converted.next.includes("\nSub\nnormal line"));
    assert.equal(detectLineStyle(converted.next, h2Pos), "normal");
  });

  it("wraps selections, validates safe URLs, and parses blocks and inline spans", () => {
    const wrapped = wrapSelectionText("hello world", 6, 11, "**");
    assert.equal(wrapped.next, "hello **world**");
    assert.equal(safeLinkHref("https://example.test/path"), "https://example.test/path");
    assert.equal(safeLinkHref("javascript:alert(1)"), null);

    const blocks = parseNoteBlocks("# Findings\n- See [ref](https://example.test) and `id=1`");
    assert.equal(blocks[0].kind, "heading");
    assert.equal(blocks[1].kind, "ul");
    const spans = parseInlineNote("See [ref](https://example.test) and `id=1`");
    assert.equal(spans.some((s) => s.kind === "link" && s.href === "https://example.test"), true);
    assert.equal(spans.some((s) => s.kind === "code" && s.text === "id=1"), true);
  });
});
