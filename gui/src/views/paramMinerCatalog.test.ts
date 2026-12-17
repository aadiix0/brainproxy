import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PARAM_MINER_CONFIG,
  PORT_SWIGGER_RESOURCES,
  buildSequentialWordlistStages,
  estimateInbuiltWordCount,
  parseProbeTarget,
} from "./paramMinerEngine.ts";
import {
  defaultCatalogState,
  getCatalogTotalActiveCount,
  parseProgramStatePayload,
  parseWordlistText,
  serializeProgramStatePayload,
} from "./paramMinerCatalog.ts";

test("default catalog enables only inbuilt wordlist by default", () => {
  const def = defaultCatalogState();
  assert.equal(def.inbuiltEnabled, true);
  assert.equal(def.globalCustom.enabled, false);
  assert.equal(def.programCustom.enabled, false);
  assert.equal(def.gap.enabled, false);
});

test("parseWordlistText trims, strips CRLF, drops blanks, and preserves unique order", () => {
  const parsed = parseWordlistText("  alpha  \r\n\r\nbeta\nalpha\n  gamma\r\n");
  assert.deepEqual(parsed, ["alpha", "beta", "gamma"]);
});

test("buildSequentialWordlistStages runs only enabled toggles in priority order and deduplicates across stages", () => {
  const cfg = { ...DEFAULT_PARAM_MINER_CONFIG, skipBoringWords: true, learnObservedWords: false };
  const stages = buildSequentialWordlistStages({
    config: cfg,
    mode: "Guess query params",
    inbuiltEnabled: false,
    globalCustomEnabled: true,
    programCustomEnabled: true,
    gapEnabled: true,
    gapWords: ["gap_token", "shared_param"],
    programWords: ["shared_param", "program_only"],
    globalWords: ["gap_token", "program_only", "global_only"],
  });

  assert.deepEqual(
    stages.map((s) => s.label),
    ["JS Recon GAP", "Program Custom", "Global Custom"],
  );
  assert.deepEqual(stages[0].words, ["gap_token", "shared_param"]);
  assert.deepEqual(stages[1].words, ["program_only"]);
  assert.deepEqual(stages[2].words, ["global_only"]);
});

test("buildSequentialWordlistStages includes Inbuilt when inbuiltEnabled is true and skips disabled custom sources", () => {
  const cfg = { ...DEFAULT_PARAM_MINER_CONFIG, learnObservedWords: false };
  const stages = buildSequentialWordlistStages({
    config: cfg,
    mode: "Guess query params",
    inbuiltEnabled: true,
    globalCustomEnabled: false,
    programCustomEnabled: false,
    gapEnabled: false,
    gapWords: ["should_not_appear"],
    programWords: ["should_not_appear_either"],
    globalWords: ["nope"],
  });

  assert.equal(stages.length, 1);
  assert.equal(stages[0].label, "Inbuilt");
  assert.ok(stages[0].words.length > 0);
  assert.equal(stages[0].words.includes("should_not_appear"), false);
});

test("buildSequentialWordlistStages returns empty list when all 4 toggles are off", () => {
  const cfg = { ...DEFAULT_PARAM_MINER_CONFIG, learnObservedWords: false };
  const stages = buildSequentialWordlistStages({
    config: cfg,
    mode: "Guess query params",
    inbuiltEnabled: false,
    globalCustomEnabled: false,
    programCustomEnabled: false,
    gapEnabled: false,
    gapWords: ["a"],
    programWords: ["b"],
    globalWords: ["c"],
  });
  assert.deepEqual(stages, []);
});

test("O(1) active count matches enabled catalog toggles", () => {
  const catalog = defaultCatalogState();
  const cfg = { ...DEFAULT_PARAM_MINER_CONFIG };
  const expectedInbuilt = PORT_SWIGGER_RESOURCES.params.length;
  assert.equal(estimateInbuiltWordCount(cfg, "Guess query params"), expectedInbuilt);
  assert.equal(getCatalogTotalActiveCount(catalog, "Guess query params", cfg), expectedInbuilt);

  catalog.inbuiltEnabled = false;
  catalog.gap = { enabled: true, count: 12, lastSyncedAt: 1 };
  catalog.programCustom = { enabled: true, fileName: "prog.txt", count: 8, updatedAt: 1 };
  assert.equal(getCatalogTotalActiveCount(catalog, "Guess query params", cfg), 20);
});

test("serializeProgramStatePayload and parseProgramStatePayload support inline and idb fallback", () => {
  const small = serializeProgramStatePayload(
    { enabled: true, fileName: "app.txt", count: 2, updatedAt: 100 },
    "foo\nbar",
  );
  assert.equal(small.storage, "inline");
  const parsedSmall = parseProgramStatePayload(small);
  assert.ok(parsedSmall);
  assert.equal(parsedSmall.meta.enabled, true);
  assert.equal(parsedSmall.meta.fileName, "app.txt");
  assert.deepEqual(parsedSmall.words, ["foo", "bar"]);

  const legacy = parseProgramStatePayload("one\ntwo\n");
  assert.ok(legacy);
  assert.equal(legacy.meta.count, 2);
  assert.deepEqual(legacy.words, ["one", "two"]);
});

test("parseProbeTarget safely extracts method, host, and URL without throwing", () => {
  const res = parseProbeTarget("api.example.com", "POST /v1/login HTTP/1.1\r\nHost: api.example.com\r\n\r\n");
  assert.equal(res.method, "POST");
  assert.equal(res.host, "api.example.com");
  assert.equal(res.url, "https://api.example.com/v1/login");

  const fallback = parseProbeTarget(":::bad-url:::");
  assert.equal(fallback.url, "https://example.com/");
});
