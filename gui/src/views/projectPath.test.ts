import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyProgramSuffix,
  displayEngagementTitle,
  loadNewProjectPrefs,
  parentDirOf,
  projectFileName,
  resolveProjectPath,
  saveNewProjectPrefs,
} from "./projectPath.ts";

describe("projectPath", () => {
  it("appends optional platform and private/public subfolders to both default and custom paths", () => {
    const unix = resolveProjectPath({
      baseDir: "/home/alice/bounties",
      name: "myengagement",
      platformSlug: "hackerone",
      visibility: "private",
      programKind: "BBP",
    });
    assert.equal(unix.displayName, "myengagement-BBP");
    assert.equal(unix.fileName, "myengagement-BBP.bpdb");
    assert.equal(unix.fullPath, "/home/alice/bounties/hackerone/private/myengagement-BBP.bpdb");
    assert.deepEqual(unix.addedFolders, ["hackerone", "private"]);

    const win = resolveProjectPath({
      baseDir: "C:\\Users\\alice\\Engagements",
      name: "mylovely",
      platformSlug: "bugcrowd",
      visibility: "public",
      programKind: "VDP",
    });
    assert.equal(win.displayName, "mylovely-VDP");
    assert.equal(win.fullPath, "C:\\Users\\alice\\Engagements\\bugcrowd\\public\\mylovely-VDP.bpdb");
  });

  it("does not duplicate platform or visibility folders when already present in the chosen path", () => {
    const hasPlatform = resolveProjectPath({
      baseDir: "/home/alice/bounties/HackerOne",
      name: "acme",
      platformSlug: "hackerone",
      visibility: "private",
      programKind: "",
    });
    assert.equal(hasPlatform.fullPath, "/home/alice/bounties/HackerOne/private/acme.bpdb");
    assert.deepEqual(hasPlatform.addedFolders, ["private"]);

    const hasBoth = resolveProjectPath({
      baseDir: "/home/alice/bounties/hackerone/private",
      name: "acme",
      platformSlug: "hackerone",
      visibility: "private",
      programKind: "BBP",
    });
    assert.equal(hasBoth.fullPath, "/home/alice/bounties/hackerone/private/acme-BBP.bpdb");
    assert.deepEqual(hasBoth.addedFolders, []);
  });

  it("keeps visibility and program kind strictly optional and avoids double suffixes", () => {
    const plain = resolveProjectPath({
      baseDir: "/work",
      name: "Acme Portal",
      platformSlug: "",
      visibility: "",
      programKind: "",
    });
    assert.equal(plain.displayName, "Acme Portal");
    assert.equal(plain.fullPath, "/work/acme-portal.bpdb");

    assert.equal(applyProgramSuffix("mylovely-VDP", "VDP"), "mylovely-VDP");
    assert.equal(applyProgramSuffix("mylovely-vdp", "BBP"), "mylovely-BBP");
    assert.equal(projectFileName("mylovely-VDP", "VDP"), "mylovely-VDP.bpdb");
  });

  it("normalizes .bpdb file paths back to their parent directory", () => {
    assert.equal(parentDirOf("C:\\work\\test.bpdb"), "C:\\work");
    assert.equal(parentDirOf("/home/u/test.bpdb"), "/home/u");
    const fromFile = resolveProjectPath({
      baseDir: "/home/u/custom/old.bpdb",
      name: "target",
      platformSlug: "hackerone",
      visibility: "public",
      programKind: "VDP",
    });
    assert.equal(fromFile.fullPath, "/home/u/custom/hackerone/public/target-VDP.bpdb");
  });

  it("always returns only the engagement name for the top header bar", () => {
    assert.equal(displayEngagementTitle("Lovable-Dev-BBP", "C:\\Users\\me\\h1\\Lovable-Dev-BBP.bpdb", false), "Lovable-Dev-BBP");
    assert.equal(displayEngagementTitle("Quick Test", "/tmp/bp-123/temp.bpdb", true), "Quick Test");
    assert.equal(displayEngagementTitle("", "C:\\Users\\me\\h1\\acme-BBP.bpdb", false), "acme-BBP");
    assert.equal(displayEngagementTitle("", "/home/me/h1/acme.bpdb", false), "acme");
    assert.equal(displayEngagementTitle("", "/tmp/bp-123/temp.bpdb", true), "Temporary engagement");
  });

  it("persists and reloads last base folder and platform preferences", () => {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
    };
    assert.deepEqual(loadNewProjectPrefs(storage), { baseDir: "", platform: "none", customPlatform: "" });
    saveNewProjectPrefs({ baseDir: "/home/me/bounties", platform: "hackerone" }, storage);
    assert.deepEqual(loadNewProjectPrefs(storage), {
      baseDir: "/home/me/bounties",
      platform: "hackerone",
      customPlatform: "",
    });
  });
});
