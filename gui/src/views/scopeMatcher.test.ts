import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_TARGET_SCOPE,
  explainUrlScope,
  exportBurpScopeJson,
  isUrlInTargetScope,
  parseImportedScopeFile,
  parseUrlToScopeRule,
  type TargetScopeData,
} from "./scopeMatcher.ts";

describe("scopeMatcher", () => {
  const scope: TargetScopeData = {
    ...EMPTY_TARGET_SCOPE,
    include_rules: [
      { enabled: true, protocol: "any", host: "lovable", port: "", file: "" },
      { enabled: true, protocol: "https", host: "identitytoolkit\\.googleapis", port: "", file: "" },
      { enabled: false, protocol: "https", host: "disabled\\.example", port: "", file: "" },
    ],
    exclude_rules: [
      { enabled: true, protocol: "https", host: "^lovable\\.dev$", port: "^443$", file: "^/app-data/e/.*" },
    ],
  };

  it("matches protocol, host, port, and file rules identically to Burp", () => {
    assert.equal(isUrlInTargetScope("https://api.lovable.dev/projects/123", scope), true);
    assert.equal(isUrlInTargetScope("https://lovable.dev/app-data/e/ping", scope), false);
    assert.equal(isUrlInTargetScope("http://lovable.dev/app-data/e/ping", scope), true);
    assert.equal(isUrlInTargetScope("https://identitytoolkit.googleapis.com/v1/accounts", scope), true);
    assert.equal(isUrlInTargetScope("http://identitytoolkit.googleapis.com/v1/accounts", scope), false);
    assert.equal(isUrlInTargetScope("https://disabled.example.com/", scope), false);
    assert.equal(isUrlInTargetScope("https://unrelated.org/", scope), false);
  });

  it("explains why a URL is included or excluded", () => {
    const exc = explainUrlScope("https://lovable.dev/app-data/e/track", scope);
    assert.equal(exc.inScope, false);
    assert.match(exc.reason, /Excluded/);

    const inc = explainUrlScope("https://api.lovable.dev/cloud/config", scope);
    assert.equal(inc.inScope, true);
    assert.match(inc.reason, /Matched include/);
  });

  it("parses pasted URLs and round-trips Burp JSON exports", () => {
    const r = parseUrlToScopeRule("https://lovable.dev/app-data/e/", true);
    assert.deepEqual(r, {
      enabled: true,
      protocol: "https",
      host: "^lovable\\.dev$",
      port: "^443$",
      file: "^/app-data/e/.*",
    });

    const json = exportBurpScopeJson(scope);
    const reimported = parseImportedScopeFile(json, "include", true);
    assert.equal(reimported.include.length, 3);
    assert.equal(reimported.exclude.length, 1);
    assert.equal(reimported.exclude[0].file, "^/app-data/e/.*");
  });
});
