import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadPaneLayout, nextSinglePane, normalizePaneLayout, savePaneLayout } from "./paneLayout.ts";

describe("paneLayout", () => {
  it("normalizes valid layout values and falls back for unknown inputs", () => {
    assert.equal(normalizePaneLayout("side"), "side");
    assert.equal(normalizePaneLayout("stack"), "stack");
    assert.equal(normalizePaneLayout("single"), "single");
    assert.equal(normalizePaneLayout("invalid"), "side");
    assert.equal(normalizePaneLayout(null, "stack"), "stack");
    assert.equal(normalizePaneLayout(undefined, "single"), "single");
  });

  it("restricts pane layouts to allowed modes when specified", () => {
    assert.equal(normalizePaneLayout("stack", "side", ["side", "single"]), "side");
    assert.equal(normalizePaneLayout("side", "side", ["side", "single"]), "side");
    assert.equal(normalizePaneLayout("single", "side", ["side", "single"]), "single");
    assert.equal(normalizePaneLayout("invalid", "stack", ["side", "single"]), "side");
  });

  it("toggles single pane side between req and resp", () => {
    assert.equal(nextSinglePane("req"), "resp");
    assert.equal(nextSinglePane("resp"), "req");
  });

  it("handles unavailable localStorage safely in non-browser environments", () => {
    assert.doesNotThrow(() => savePaneLayout("sitemap", "stack"));
    assert.equal(loadPaneLayout("sitemap", "side"), "side");
  });
});
