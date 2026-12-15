// Welcome screen: start a new engagement (project file + write-once scope), a temporary one
// (desktop app only: no file to pick; deleted when discarded), or open an existing project.
// Temporary ones a closed or crashed app left behind are offered here, never deleted unasked.
// In the desktop app a Recent project can be deleted here, after asking.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { deleteProject, inTauri, run, setProject, tempProjects, type TempLeftover } from "../api";
import type { TempInfo } from "../store";
import { confirm } from "../ui/Confirm";
import { Icon } from "../ui/Icons";
import { Logo } from "../ui/Logo";
import { MadeBy } from "../ui/Brand";
import { baseName, deletedNotice, forgetProject } from "./deleteProject";
import { copySaved } from "./trafficFilter";
import { isAbsolute } from "./recentProjects";
import {
  loadNewProjectPrefs,
  parentDirOf,
  projectFileName,
  resolveProjectPath,
  saveNewProjectPrefs,
  type ProgramKind,
  type ProgramVisibility,
} from "./projectPath";

const RECENT = "recent-projects";

export function recent(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT) ?? "[]");
  } catch {
    return [];
  }
}

/** Takes the project off Recent and drops what the app kept about it (saved filters, ...). */
function forget(path: string) {
  try {
    localStorage.setItem(RECENT, JSON.stringify(recent().filter((p) => p !== path)));
    forgetProject(localStorage, path);
  } catch {
    /* storage unavailable */
  }
}

export function remember(path: string) {
  try {
    localStorage.setItem(RECENT, JSON.stringify([path, ...recent().filter((p) => p !== path)].slice(0, 8)));
  } catch {
    /* storage unavailable */
  }
}

export const FILTERS = [{ name: "brainproxy project", extensions: ["bpdb"] }];

/** A file name from an engagement name: "Acme Web (Q4)" -> "acme-web-q4.bpdb". */
function fileName(name: string): string {
  return projectFileName(name);
}

const FULL_PATH = "Use a full path, e.g. /home/you/engagements";

/** Where to save a project named after the engagement; null if the user cancels. */
export async function chooseProjectFile(name: string): Promise<string | null> {
  let p: string | null;
  if (inTauri) {
    const dialog = await import("@tauri-apps/plugin-dialog");
    p = await dialog.save({ filters: FILTERS, defaultPath: fileName(name) });
  } else {
    const dir = parentDirOf(recent()[0] ?? "");
    p = window.prompt("Save the engagement as (full path):", dir ? `${dir}/${fileName(name)}` : "")?.trim() || null;
    if (p && !isAbsolute(p)) throw new Error(`${FULL_PATH}/${fileName(name)}.`);
  }
  if (typeof p !== "string") return null;
  return p.endsWith(".bpdb") ? p : `${p}.bpdb`;
}

const TARGET = /^(\*\.)?([a-z0-9-]+\.)*[a-z0-9-]+(\/\d{1,3})?(:\d{1,5})?$|^\[[0-9a-f:]+\](:\d{1,5})?$/i;

/** One scope entry from a line: pasted URLs become host[:port]; returns null for blanks. */
export function parseTarget(line: string): { value: string; ok: boolean } | null {
  let t = line.trim();
  if (!t || t.startsWith("#")) return null;
  if (t === "*") return { value: "0.0.0.0/0", ok: true };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) {
    try {
      const u = new URL(t);
      t = u.port ? `${u.hostname}:${u.port}` : u.hostname;
    } catch {
      return { value: t, ok: false };
    }
  }
  t = t.replace(/\/$/, "");
  return { value: t, ok: TARGET.test(t) };
}

/** `notice` is shown in the project once it is open (e.g. what Save as… couldn't take along). */
type Open = (path: string, temp?: TempInfo | null, notice?: string) => Promise<void>;

export function Welcome({ open, notice }: { open: Open; notice?: string }) {
  const [mode, setMode] = useState<"home" | "new" | "temp">("home");
  const [error, setError] = useState("");
  const [path, setPath] = useState("");
  // Whether new temporary engagements go to RAM.
  const [ramBacked, setRamBacked] = useState<boolean | null>(null);
  useEffect(() => {
    if (inTauri) tempProjects.location().then((d) => setRamBacked(d.ram_backed), () => {});
  }, []);
  // Re-read after a delete changes the list.
  const [recents, setRecents] = useState(recent);
  const [deleting, setDeletingState] = useState<string | null>(null);
  // Also read by callbacks that started before the delete (a file dialog still open).
  const deletingRef = useRef<string | null>(null);
  const setDeleting = (p: string | null) => {
    deletingRef.current = p;
    setDeletingState(p);
  };
  const [info, setInfo] = useState("");
  const remove = async (p: string) => {
    const name = baseName(p);
    const yes = await confirm(
      `Delete ${name}?`,
      `${p} is deleted for good, with its traffic, findings, settings, logs and browser profiles. Its proxy, OOB listener, scans and fuzz runs are stopped first. Close any browser opened for it, and close it wherever else it is open (another window, the CLI, an agent): their next step would make a new, empty project here. Reports and copies saved elsewhere are kept. This can't be undone.`,
      "Delete",
      "Keep",
    );
    if (!yes) return;
    setError("");
    setInfo("");
    setDeleting(p);
    try {
      let done = await deleteProject(p);
      // A damaged project, or one from a newer brainproxy, can't be opened to stop what runs for it.
      if (
        done.state === "not_stopped" &&
        (await confirm(
          `Delete ${name} anyway?`,
          `What runs for it couldn't be stopped, or it couldn't be opened: ${done.error}. Deleting it anyway may leave its proxy, OOB listener or scans running, and files still in use may not be deleted.`,
          "Delete anyway",
          "Keep",
        ))
      )
        done = await deleteProject(p, true);
      if (done.state !== "not_stopped") {
        forget(p);
        setRecents(recent());
      }
      const { text, problem } = deletedNotice(p, done);
      (problem ? setError : setInfo)(text);
    } catch (e: any) {
      setError(`${baseName(p)} wasn't deleted: ${String(e?.message ?? e)}`);
    } finally {
      setDeleting(null);
    }
  };
  // Nothing opens or starts while a delete runs: it could be the project being deleted.
  const tryOpen = (p: string) =>
    deletingRef.current != null
      ? undefined
      : isAbsolute(p)
        ? open(p).catch((e) => setError(String(e.message ?? e)))
        : setError(`${FULL_PATH}/project.bpdb.`);

  const browse = async () => {
    const dialog = await import("@tauri-apps/plugin-dialog");
    const p = await dialog.open({ filters: FILTERS, multiple: false });
    if (typeof p === "string") tryOpen(p);
  };

  return (
    <div className="picker">
      <div className="picker-madeby">
        <MadeBy />
      </div>
      <div className={`picker-card ${mode !== "home" ? "wide" : ""}`}>
        <div className="picker-brand">
          <Logo size={40} />
          <div>
            <h1>brainproxy</h1>
            <p className="muted">Web security testing workbench</p>
          </div>
        </div>
        {mode !== "home" ? (
          <NewEngagement open={open} cancel={() => setMode("home")} temp={mode === "temp" ? { ramBacked } : null} />
        ) : (
          <>
            {inTauri && <Leftovers open={open} />}
            <div className="welcome-actions">
              <button className="welcome-action primary" onClick={() => setMode("new")} disabled={deleting != null}>
                <span className="welcome-action-title">New engagement</span>
                <span className="welcome-action-sub">Create a project and set the targets you're allowed to test</span>
              </button>
              {inTauri && (
                <button className="welcome-action" onClick={() => setMode("temp")} disabled={deleting != null}>
                  <span className="welcome-action-title">Temporary engagement</span>
                  <span className="welcome-action-sub">
                    No file: {ramBacked == null ? "" : ramBacked ? "kept in memory and " : "kept in the temp folder and "}deleted
                    when you close it
                  </span>
                </button>
              )}
              {inTauri && (
                <button className="welcome-action" onClick={browse} disabled={deleting != null}>
                  <span className="welcome-action-title">Open project…</span>
                  <span className="welcome-action-sub">Continue an existing .bpdb file</span>
                </button>
              )}
            </div>
            {!inTauri && (
              <form
                className="row gap"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (path) tryOpen(path);
                }}
              >
                <input className="input grow" placeholder="Open an existing project: /path/to/engagement.bpdb" value={path} onChange={(e) => setPath(e.target.value)} />
                <button className="btn" disabled={deleting != null}>
                  Open
                </button>
              </form>
            )}
            {error && <div className="error">{error}</div>}
            {info && <div className="hint">{info}</div>}
            {notice && <div className="error">{notice}</div>}
            {recents.length > 0 && (
              <div className="recent">
                <div className="label">Recent</div>
                {recents.map((p) => (
                  <div key={p} className="recent-row">
                    <button className="recent-item" onClick={() => tryOpen(p)} title={p} disabled={deleting != null}>
                      <span>{baseName(p)}</span>
                      <span className="muted">{deleting === p ? "Deleting…" : p}</span>
                    </button>
                    {inTauri && (
                      <button
                        className="icon-btn recent-delete"
                        onClick={() => remove(p)}
                        disabled={deleting != null}
                        title={`Delete ${p}`}
                        aria-label={`Delete ${baseName(p)}`}
                      >
                        <Icon name="trash" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            <p className="muted small">
              A project is one SQLite file holding history, findings, and settings. Requests are only sent to targets in the
              project's engagement scope.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

const COPY_FAILED = "Saved, but the saved Traffic filters couldn't be copied to this file (this app's storage is full or unavailable), so they aren't here.";

/**
 * Saves a temporary engagement's project to a file the user picks: the saved path, and a notice
 * to show once it is open ("" for none); null if cancelled.
 */
export async function saveTempAs(project: string, name: string): Promise<{ dest: string; notice: string } | null> {
  const dest = await chooseProjectFile(name);
  if (!dest) return null;
  if (await tempProjects.isInside(dest)) throw new Error(`${dest} is inside a temporary engagement's folder, which is deleted with it`);
  await run(["project", "save", `--output=${dest}`], { project });
  // Saved Traffic filters are kept by the app per project path, so they move with it.
  const notice = copySaved(project, dest) ? "" : COPY_FAILED;
  return { dest, notice };
}

/** Temporary engagements an app left without discarding (closed while one couldn't be deleted, or crashed). */
function Leftovers({ open }: { open: Open }) {
  const [items, setItems] = useState<(TempLeftover & { name: string })[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const found = await tempProjects.leftovers().catch(() => []);
    const named = await Promise.all(
      found.map(async (l) => {
        const eng = await run<{ engagement: { name: string | null } | null }>(["engagement", "show"], { project: l.path }).catch(() => null);
        return { ...l, name: eng?.engagement?.name ?? "" };
      }),
    );
    setItems(named);
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  if (items.length === 0) return null;

  const act = (f: () => Promise<void>) => () => {
    setError("");
    f().catch((e) => setError(String(e?.message ?? e)));
  };
  // Saved, the copy is opened and the temporary one deleted, as Save as… does in an open one.
  const saveAs = (l: TempLeftover & { name: string }) =>
    act(async () => {
      const saved = await saveTempAs(l.path, l.name);
      if (!saved) return;
      await tempProjects.discard(l.path).catch(() => {});
      await open(saved.dest, null, saved.notice);
    });
  const remove = (l: TempLeftover) =>
    act(async () => {
      const yes = await confirm(
        "Delete this temporary engagement?",
        "Its traffic, findings and settings are deleted for good. Save as… keeps them.",
        "Delete",
        "Keep",
      );
      if (!yes) return;
      await tempProjects.discard(l.path);
      await load();
    });

  return (
    <div className="leftovers">
      {items.map((l) => (
        <div key={l.path} className="leftover">
          <div className="grow">
            <div>Unsaved temporary engagement{l.name ? `: ${l.name}` : ""}</div>
            <div className="muted small">
              From {new Date(l.created * 1000).toLocaleString()}, {l.ram_backed ? "in memory" : "in the temp folder"}
            </div>
          </div>
          <button className="btn" onClick={saveAs(l)}>
            Save as…
          </button>
          <button className="btn danger" onClick={remove(l)}>
            Delete
          </button>
        </div>
      ))}
      {error && <div className="error">{error}</div>}
    </div>
  );
}

/** Where a temporary project will live; `ramBacked` is null until the shell has said. */
type TempPlace = { ramBacked: boolean | null };

const PLATFORMS = [
  { id: "none", label: "None", slug: "" },
  { id: "hackerone", label: "HackerOne", slug: "hackerone" },
  { id: "bugcrowd", label: "Bugcrowd", slug: "bugcrowd" },
  { id: "intigriti", label: "Intigriti", slug: "intigriti" },
  { id: "yeswehack", label: "YesWeHack", slug: "yeswehack" },
  { id: "custom", label: "Custom…", slug: "" },
] as const;

const VISIBILITIES: readonly { id: ProgramVisibility; label: string }[] = [
  { id: "", label: "None" },
  { id: "private", label: "Private" },
  { id: "public", label: "Public" },
];

const PROGRAM_KINDS: readonly { id: ProgramKind; label: string }[] = [
  { id: "", label: "None" },
  { id: "VDP", label: "VDP" },
  { id: "BBP", label: "BBP" },
];

function NewEngagement({ open, cancel, temp }: { open: Open; cancel: () => void; temp: TempPlace | null }) {
  const savedPrefs = useMemo(() => loadNewProjectPrefs(), []);
  const [name, setName] = useState("My Engagement");
  const [platform, setPlatform] = useState<string>(savedPrefs.platform || "none");
  const [customPlatform, setCustomPlatform] = useState<string>(savedPrefs.customPlatform || "");
  const [visibility, setVisibility] = useState<ProgramVisibility>("");
  const [programKind, setProgramKind] = useState<ProgramKind>("");
  const [dir, setDir] = useState(() => savedPrefs.baseDir || parentDirOf(recent()[0] ?? "") || "/app/applet");
  const [targets, setTargets] = useState("0.0.0.0/0\nlocalhost");
  const [excludes, setExcludes] = useState("");
  const [showExcludes, setShowExcludes] = useState(false);
  const [authorized, setAuthorized] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const effectivePlatform = platform === "custom"
    ? customPlatform.trim()
    : (PLATFORMS.find((p) => p.id === platform)?.slug || "");

  const included = useMemo(() => (targets.trim() ? targets.split("\n").map(parseTarget).filter((t) => t != null) : [{ value: "0.0.0.0/0", ok: true }]), [targets]);
  const excluded = useMemo(() => excludes.split("\n").map(parseTarget).filter((t) => t != null), [excludes]);
  const bad = [...included, ...excluded].filter((t) => !t.ok);
  const valid = included.filter((t) => t.ok).length;

  const resolved = useMemo(
    () =>
      resolveProjectPath({
        baseDir: dir,
        name,
        platformSlug: effectivePlatform,
        visibility,
        programKind,
        fallbackDir: "/app/applet",
      }),
    [dir, name, effectivePlatform, visibility, programKind],
  );
  const projectPath = resolved.fullPath;
  const fullName = resolved.displayName;
  const relative = !inTauri ? false : (!!projectPath && !isAbsolute(projectPath));
  const ready = bad.length === 0 && (temp ? true : !!projectPath && !relative) && authorized && !busy;

  const updateDir = (nextDir: string) => {
    setDir(nextDir);
    saveNewProjectPrefs({ baseDir: nextDir });
  };

  const updatePlatform = (nextPlatform: string, nextCustom?: string) => {
    setPlatform(nextPlatform);
    const customVal = nextCustom !== undefined ? nextCustom : nextPlatform === "custom" ? customPlatform : "";
    if (nextPlatform !== "custom") setCustomPlatform("");
    saveNewProjectPrefs({ platform: nextPlatform, customPlatform: customVal });
  };

  const chooseLocation = async () => {
    const dialog = await import("@tauri-apps/plugin-dialog");
    const picked = await dialog.open({
      directory: true,
      multiple: false,
      defaultPath: dir || undefined,
    });
    if (typeof picked === "string" && picked.trim()) {
      updateDir(picked.trim());
    }
  };

  const engagementStart = () =>
    run([
      "engagement",
      "start",
      ...(fullName ? [`--name=${fullName}`] : []),
      ...included.map((t) => `--target=${t.value}`),
      ...excluded.map((t) => `--exclude=${t.value}`),
    ]);

  const createTemp = async () => {
    setBusy(true);
    setError("");
    try {
      // The shell makes the folder and locks it for this app; a crash leaves it to be offered on the next launch.
      const t = await tempProjects.create();
      setProject(t.path);
      try {
        await engagementStart();
      } catch (e) {
        await tempProjects.discard(t.path).catch(() => {});
        throw e;
      }
      await open(t.path, { ramBacked: t.ram_backed });
    } catch (e: any) {
      setError(String(e?.message ?? e));
      setBusy(false);
    }
  };

  const create = async () => {
    if (temp) return createTemp();
    setBusy(true);
    setError("");
    saveNewProjectPrefs({ baseDir: dir, platform, customPlatform });
    setProject(projectPath);
    try {
      await engagementStart();
      remember(projectPath);
      await open(projectPath);
    } catch (e: any) {
      setError(
        /already|write-once|locked/i.test(e.message)
          ? `${projectPath} already has an engagement, and its scope can't be changed. Choose another file name, or open that project instead.`
          : e.message,
      );
      setBusy(false);
    }
  };

  return (
    <div className="engage">
      <div className="engage-step">
        <span className="step-n">1</span>
        <div className="grow">
          <div className="row spread" style={{ alignItems: "center", marginBottom: 4 }}>
            <label className="label" style={{ margin: 0 }}>Engagement name</label>
            {programKind && fullName && (
              <span className="small muted mono" title="Final engagement name">
                → {fullName}
              </span>
            )}
          </div>
          <input className="input full" autoFocus placeholder="e.g. Acme customer portal, Q4 retest" value={name} onChange={(e) => setName(e.target.value)} />

          <div className="engage-tag-grid">
            <div>
              <label className="label" style={{ marginBottom: 4 }}>Platform / Program (optional)</label>
              <div className="row gap" style={{ flexWrap: "wrap", alignItems: "center" }}>
                {PLATFORMS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`btn small ${platform === p.id ? "primary" : ""}`}
                    onClick={() => updatePlatform(p.id)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {platform === "custom" && (
                <input
                  className="input full"
                  style={{ marginTop: 6 }}
                  placeholder="Custom platform or client name (e.g. Synack, Cobalt)"
                  value={customPlatform}
                  onChange={(e) => {
                    setCustomPlatform(e.target.value);
                    saveNewProjectPrefs({ platform: "custom", customPlatform: e.target.value });
                  }}
                />
              )}
            </div>

            <div className="engage-opt-row">
              {!temp && (
                <div>
                  <label className="label" style={{ marginBottom: 4 }}>Visibility folder (optional)</label>
                  <div className="row gap" style={{ flexWrap: "wrap", alignItems: "center" }}>
                    {VISIBILITIES.map((v) => (
                      <button
                        key={v.id || "none"}
                        type="button"
                        className={`btn small ${visibility === v.id ? "primary" : ""}`}
                        onClick={() => setVisibility(v.id)}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="label" style={{ marginBottom: 4 }}>Program type suffix (optional)</label>
                <div className="row gap" style={{ flexWrap: "wrap", alignItems: "center" }}>
                  {PROGRAM_KINDS.map((k) => (
                    <button
                      key={k.id || "none"}
                      type="button"
                      className={`btn small ${programKind === k.id ? "primary" : ""}`}
                      onClick={() => setProgramKind(k.id)}
                    >
                      {k.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {temp ? (
        <div className="engage-step">
          <span className="step-n">2</span>
          <div className="grow">
            <label className="label">Storage</label>
            <div className="hint">
              No file to choose.{" "}
              {temp.ramBacked == null
                ? ""
                : temp.ramBacked
                  ? "The project is kept in memory (a RAM-backed folder, not a disk filesystem). "
                  : "The project goes in the system temp folder, on disk, as this OS has no memory-backed folder. "}
              It is deleted when you switch project or close brainproxy, after asking. Use Save as… to keep it.
            </div>
          </div>
        </div>
      ) : (
      <div className="engage-step">
        <span className="step-n">2</span>
        <div className="grow">
          <label className="label">Project folder</label>
          <div className="row gap">
            <input
              className="input grow mono"
              placeholder="Base folder, e.g. /Users/me/engagements"
              value={dir}
              onChange={(e) => updateDir(e.target.value)}
            />
            {inTauri && (
              <button type="button" className="btn" onClick={chooseLocation}>
                Choose folder…
              </button>
            )}
          </div>
          {projectPath && (
            <div className="engage-path-preview" title="Missing folders are created automatically when you start the engagement">
              <span className="engage-path-preview-label">Saved to</span>
              <span className="mono engage-path-preview-val">{projectPath}</span>
              {resolved.addedFolders.length > 0 && (
                <span className="engage-path-preview-badge">
                  + {resolved.addedFolders.join(" / ")}
                </span>
              )}
            </div>
          )}
          {relative && <div className="error">{FULL_PATH} (missing folders are created).</div>}
        </div>
      </div>
      )}

      <div className="engage-step">
        <span className="step-n">3</span>
        <div className="grow">
          <div className="row spread" style={{ alignItems: "center", marginBottom: 6 }}>
            <label className="label" style={{ margin: 0 }}>Targets in scope</label>
            <div className="row gap">
              <button
                type="button"
                className="btn small"
                onClick={() => setTargets("0.0.0.0/0\nlocalhost")}
                title="Allow all Internet and local web traffic (Burp Suite mode)"
              >
                Allow all (0.0.0.0/0)
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => setTargets("")}
                title="Clear targets"
              >
                Clear
              </button>
            </div>
          </div>
          <textarea
            className="input full multiline mono"
            rows={4}
            spellCheck={false}
            placeholder={"0.0.0.0/0 (allows all web traffic, like Burp Suite)\nlocalhost\napp.example.com\n*.api.example.com\nhttps://shop.example.com/login"}
            value={targets}
            onChange={(e) => setTargets(e.target.value)}
          />
          <div className="chips">
            {included.map((t, i) => (
              <span key={i} className={`chip ${t.ok ? "in" : "bad"}`} title={t.ok ? "In scope" : "Not a valid target"}>
                {t.value}
              </span>
            ))}
          </div>
          <div className="hint">
            <strong>0.0.0.0/0</strong> allows all Internet traffic (Burp Suite mode). You can also use exact hosts, <span className="mono">*.domain</span> for subdomains, or IP ranges. Use exclusions below to prevent contacting sensitive hosts.
          </div>
          {showExcludes ? (
            <>
              <label className="label" style={{ marginTop: 10, display: "block" }}>
                Never contact (exclusions)
              </label>
              <textarea
                className="input full multiline mono"
                rows={2}
                autoFocus
                spellCheck={false}
                placeholder={"e.g. payments.example.com\n10.0.0.1"}
                value={excludes}
                onChange={(e) => setExcludes(e.target.value)}
              />
              <div className="chips">
                {excluded.map((t, i) => (
                  <span key={i} className={`chip ${t.ok ? "out" : "bad"}`}>
                    {t.value}
                  </span>
                ))}
              </div>
            </>
          ) : (
            <button className="link" onClick={() => setShowExcludes(true)}>
              + Add exclusions
            </button>
          )}
        </div>
      </div>

      <div className="engage-confirm">
        <p>
          <strong>The scope is locked when the project is created.</strong> brainproxy will refuse to contact anything outside
          it, and it can't be widened or changed later. A different scope means a new engagement.
        </p>
        <label className="check">
          <input type="checkbox" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} />I have permission to test
          these targets.
        </label>
      </div>

      {error && <div className="error">{error}</div>}
      {bad.length > 0 && <div className="error">Fix or remove: {bad.map((t) => t.value).join(", ")}</div>}

      <div className="row gap">
        <button className="btn" onClick={cancel} disabled={busy}>
          Back
        </button>
        <span className="grow" />
        <button className="btn primary" disabled={!ready} onClick={create}>
          {busy ? "Creating…" : `Create ${temp ? "temporary " : ""}engagement${valid ? ` · ${valid} target${valid === 1 ? "" : "s"}` : ""}`}
        </button>
      </div>
    </div>
  );
}
