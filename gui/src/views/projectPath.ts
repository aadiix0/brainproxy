// Pure cross-platform project path, engagement naming, and preference helpers.
// Handles default and custom paths on Unix ("/") and Windows ("\"), optional platform
// and visibility (private/public) subfolders without duplicating existing segments,
// optional VDP/BBP suffixes, and clean engagement-only header titles.

export type ProgramVisibility = "" | "private" | "public";
export type ProgramKind = "" | "VDP" | "BBP";

export interface NewProjectPrefs {
  baseDir: string;
  platform: string;
  customPlatform: string;
}

const PREFS_KEY = "brainproxy.new-project-prefs.v1";

/** Extracts the directory part of a file path across "/" and "\". */
export function parentDirOf(path: string): string {
  const trimmed = path.trim();
  if (!trimmed) return "";
  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (idx <= 0) return "";
  // Preserve Windows drive root like "C:\"
  if (idx === 2 && /^[a-z]:/i.test(trimmed)) return trimmed.slice(0, 3);
  return trimmed.slice(0, idx);
}

/** Strips a trailing `.bpdb` filename if the user typed or picked a full file path instead of a folder. */
export function normalizeBaseDir(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return "";
  if (/\.bpdb$/i.test(trimmed)) {
    return parentDirOf(trimmed);
  }
  return trimmed;
}

/** Appends `-VDP` or `-BBP` to an engagement name without duplicating an existing suffix. */
export function applyProgramSuffix(rawName: string, kind: ProgramKind): string {
  const base = rawName.trim();
  if (!base) return "";
  if (!kind) return base;
  const withoutExisting = base.replace(/-(?:VDP|BBP)$/i, "").trim();
  return `${withoutExisting || base}-${kind}`;
}

/** Turns a display name (and optional VDP/BBP suffix) into a safe `.bpdb` file name. */
export function projectFileName(rawName: string, kind: ProgramKind = ""): string {
  const baseNoSuffix = rawName.trim().replace(/-(?:VDP|BBP)$/i, "").trim();
  const slug = baseNoSuffix
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const stem = slug || "engagement";
  return kind ? `${stem}-${kind}.bpdb` : `${stem}.bpdb`;
}

/** Turns a platform/program label into a clean folder name. */
export function slugifyFolder(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function detectSep(path: string): "/" | "\\" {
  return path.includes("\\") && !path.includes("/") ? "\\" : "/";
}

function splitCleanSegments(dir: string): string[] {
  return dir.split(/[\\/]+/).filter(Boolean);
}

function trimTrailingSeps(dir: string): string {
  if (/^[a-z]:[\\/]$/i.test(dir) || dir === "/") return dir;
  return dir.replace(/[\\/]+$/, "");
}

function joinPath(base: string, segments: string[], sep: "/" | "\\"): string {
  if (!base) return segments.join(sep);
  const cleanBase = trimTrailingSeps(base);
  const needsSep = !cleanBase.endsWith("/") && !cleanBase.endsWith("\\");
  if (segments.length === 0) return cleanBase;
  return `${cleanBase}${needsSep ? sep : ""}${segments.join(sep)}`;
}

export interface ResolveProjectPathInput {
  baseDir: string;
  name: string;
  platformSlug?: string;
  visibility?: ProgramVisibility;
  programKind?: ProgramKind;
  fallbackDir?: string;
}

export interface ResolvedProjectPath {
  displayName: string;
  fileName: string;
  folderDir: string;
  fullPath: string;
  addedFolders: string[];
}

/**
 * Resolves the final engagement display name and `.bpdb` path by appending optional
 * `<platform>` and `<private|public>` subfolders when not already present at the tail
 * of the chosen directory (works identically for default and custom paths).
 */
export function resolveProjectPath(input: ResolveProjectPathInput): ResolvedProjectPath {
  const kind: ProgramKind = input.programKind ?? "";
  const vis: ProgramVisibility = input.visibility ?? "";
  const plat = slugifyFolder(input.platformSlug ?? "");
  const displayName = applyProgramSuffix(input.name || "My Engagement", kind);
  const fileName = projectFileName(input.name || "engagement", kind);

  const rawDir = normalizeBaseDir(input.baseDir) || normalizeBaseDir(input.fallbackDir ?? "");
  const sep = detectSep(rawDir);
  const existing = splitCleanSegments(rawDir).map((s) => s.toLowerCase());
  const tail = existing[existing.length - 1] ?? "";
  const prevTail = existing[existing.length - 2] ?? "";

  const addedFolders: string[] = [];
  if (plat) {
    // Avoid duplicating `<platform>` if the chosen folder is already `<platform>` or `<platform>/<private|public>`.
    const alreadyHasPlatform =
      tail === plat || (prevTail === plat && (tail === "private" || tail === "public"));
    if (!alreadyHasPlatform) {
      addedFolders.push(plat);
    }
  }
  if (vis) {
    const alreadyHasVis = tail === vis;
    if (!alreadyHasVis) {
      addedFolders.push(vis);
    }
  }

  const folderDir = joinPath(rawDir, addedFolders, sep);
  const fullPath = folderDir ? joinPath(folderDir, [fileName], sep) : fileName;

  return { displayName, fileName, folderDir, fullPath, addedFolders };
}

/**
 * Returns only the clean engagement name for the top app bar — never a full path,
 * domain, or IP address — for both temporary and saved engagements across all OSes.
 */
export function displayEngagementTitle(
  engName: string | null | undefined,
  projectPath: string,
  isTemp: boolean,
): string {
  const clean = (engName ?? "").trim();
  if (clean) return clean;
  if (isTemp) return "Temporary engagement";
  const base = projectPath.split(/[\\/]/).pop() || projectPath;
  return base.replace(/\.bpdb$/i, "") || "Engagement";
}

export function loadNewProjectPrefs(storage?: Pick<Storage, "getItem">): NewProjectPrefs {
  try {
    const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
    const raw = store?.getItem(PREFS_KEY);
    if (!raw) return { baseDir: "", platform: "none", customPlatform: "" };
    const parsed = JSON.parse(raw);
    return {
      baseDir: typeof parsed.baseDir === "string" ? parsed.baseDir : "",
      platform: typeof parsed.platform === "string" ? parsed.platform : "none",
      customPlatform: typeof parsed.customPlatform === "string" ? parsed.customPlatform : "",
    };
  } catch {
    return { baseDir: "", platform: "none", customPlatform: "" };
  }
}

export function saveNewProjectPrefs(
  prefs: Partial<NewProjectPrefs>,
  storage?: Pick<Storage, "getItem" | "setItem">,
): void {
  try {
    const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
    if (!store) return;
    const prev = loadNewProjectPrefs(store);
    const next: NewProjectPrefs = {
      baseDir: prefs.baseDir !== undefined ? prefs.baseDir : prev.baseDir,
      platform: prefs.platform !== undefined ? prefs.platform : prev.platform,
      customPlatform: prefs.customPlatform !== undefined ? prefs.customPlatform : prev.customPlatform,
    };
    store.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
}
