import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { bodyText, cancelCli, isBinary, MAX_BODY, run, textBytes, withScheme, type HistoryEntry } from "../api";
import { organiserMenuItems, useApp, type RepeaterTab } from "../store";
import { AnchoredPopover } from "../ui/AnchoredPopover";
import { copyAsCurl, CurlDialog } from "../ui/CurlDialog";
import { DataTable, type Column } from "../ui/DataTable";
import { HttpView, normalize, type SelectionInfo } from "../ui/HttpView";
import { buildMessageContextMenu } from "../ui/httpContextMenu.ts";
import {
  buildSaveItemContent,
  defaultItemFilename,
  dispatchFocusSiteMap,
  downloadTextFile,
  openUrlInBrowser,
  runPassiveScan,
  updateHostScope,
} from "../ui/contextTools.ts";
import { formatHttpStatus, httpStatusTone } from "../ui/httpStatus.ts";
import { splitRaw } from "../ui/message";
import { Menu, useMenu, type MenuItem } from "../ui/Menu";
import { PaneSwitcher } from "../ui/PaneSwitcher";
import { Split } from "../ui/Split";
import { confirm } from "../ui/Confirm";
import { useActions, useKeyLabel, withKey } from "../ui/useActions.ts";
import { define } from "../ui/actions.ts";
import { beginCall, closeQuestion, endCall, failureText, forgetTab, replayCalls, stopCall, tabSlot, useTabSlot } from "./replayCalls";
import { EnvironmentPicker, useEnvironments } from "./Environments.tsx";
import { find as findEnvironment, firstVariable, groupTargetProblem, NEW_VARIABLE, previewNote, setArgs, targetToSend } from "./environments.ts";
import { activeLabels, chosenEnvironment, curlOptions, optionsProblem, requestToSend, sendArgs, sendsAsTyped, sentWithNote } from "./replayOptions";
import { recordLoggerEntry } from "./loggerStore";
import { PocDialog } from "./PocDialog";
import type { PocKind, PocSource } from "./poc.ts";
import {
  firstOpenable,
  openable,
  patchOpen,
  plannedTechnique,
  RACE_MIN,
  raceGroupArgs,
  raceResultForRequest,
  parseGroupRaceCount,
  groupRaceMax,
  racesHttp2,
  raceRows,
  raceSummary,
  sentRequestLine,
  syncNote,
  techniqueLabel,
  type Raced,
  type RaceResult,
  type RaceRow,
} from "./race";
import {
  CONNECTIONS,
  sequenceArgs,
  sequenceProblem,
  sequenceSummary,
  sequenceTag,
  stopText,
  tabOutcome,
  type Connections,
  type SequenceResult,
} from "./sequence";
import { SendSettingsPopover, useSendOptions } from "./SendOptions";
import { draftFromRequest } from "./manualFinding";
import { readSummary, type SseRead } from "./sse";
import { BLANK_HANDSHAKE } from "./ws";
import { WsReplayTab } from "./WebSockets";
import { openVerifyDiff, verifyFinding } from "./PayloadCompare.tsx";
import { markRanges } from "./payloadMarks.ts";
import { verdictLine } from "./verifyFinding.ts";
import { buildTargetUrl, parseTargetParts } from "./httpMessage.ts";
import { RepeaterInspector } from "./RepeaterInspector.tsx";
import { RepeaterNotes } from "./RepeaterNotes.tsx";
import { RepeaterCustomActions, createScopedCliFetch } from "./RepeaterCustomActions.tsx";
import { loadCustomActions, runCustomActionHook } from "./customActions.ts";
import {
  TAB_COLORS,
  buildFolderTree,
  buildTabStrip,
  clampDrawerWidth,
  closeOtherKeys,
  closeRightKeys,
  distinctGroups,
  duplicateTabTitle,
  loadRepeaterLayout,
  moveGroupToFolder,
  moveTabToEndOfFolder,
  moveTabToFolder,
  moveTabToGroup,
  pullTabOutOfGroup,
  reorderGroupInStrip,
  reorderTabsInStrip,
  saveRepeaterLayout,
  searchTabs,
  summarizeSnapshot,
  tabColorCss,
  tabFolderId,
  tabsInFolder,
  type DrawerPanel,
  type RepeaterLayoutPrefs,
} from "./repeaterLayout.ts";
import { INBOX_FOLDER_ID, type ReplayFolder } from "./replayTabs.ts";

export interface RedirectHop {
  id: number | null;
  status: number;
  url: string;
  location: string;
  duration_ms?: number;
}

/** `stream` when the response was an event stream, read for a bounded time. */
type SendResult = Pick<HistoryEntry, "id" | "url" | "duration_ms" | "response"> & {
  stream?: SseRead | null;
  /** Why HTTP/3 wasn't used (sent over TCP instead), or an Alt-Svc endpoint the scope refused. */
  http3_notes?: string[];
  /** Redirect chain when follow_redirects followed 3xx hops. */
  redirects?: RedirectHop[];
};

interface Sent {
  timestamp: number;
  raw: string;
  target: string;
  /** What was actually sent (after auto URL-encoding, or with a CRLF head when sent as typed) and how many characters were encoded. */
  sent: string;
  encoded: number;
  /** The tab's options that weren't the default when this was sent (activeLabels). */
  labels: string[];
  result: SendResult | null;
  error: string | null;
  /** A race (`send --race`): its results and the one open in the response pane. */
  race?: Raced;
  /** A group sent in order (`send --sequence`), and where this tab's request was in it. */
  sequence?: { result: SequenceResult; index: number };
}

const BLANK = "GET / HTTP/1.1\nHost: \nUser-Agent: brainproxy\nAccept: */*\n\n";

function responseText(r: SendResult | null): string {
  const resp = r?.response;
  if (!resp) return "";
  return `HTTP/1.1 ${formatHttpStatus(resp.status, resp.reason)}\n${(resp.headers ?? []).join("\n")}\n\n${bodyText(resp.body)}`;
}

/** scheme://host from the Host header, for requests typed by hand. */
function guessTarget(raw: string, current: string): string {
  if (current) return current;
  const host = /^host:\s*(\S+)/im.exec(raw)?.[1];
  return host ? `${/:443$/.test(host) ? "https" : "http"}://${host.replace(/:443$/, "")}` : "";
}

function compactTargetLabel(target: string, raw: string): string {
  const eff = target.trim() || guessTarget(raw, "");
  return eff || "Not specified";
}

type ReplayDragPayload =
  | { kind: "tab"; key: number }
  | { kind: "group"; name: string; folderId: string };

type ReplayDropHint =
  | { kind: "tab"; key: number; side: "before" | "after" }
  | { kind: "group"; name: string; folderId: string; side?: "before" | "after" }
  | { kind: "folder"; folderId: string }
  | { kind: "strip-end" };

export function RepeaterView() {
  const app = useApp();
  const tabs = app.repeater;
  const folders = app.replayFolders;
  const activeFolderId = app.replayActiveFolder || INBOX_FOLDER_ID;
  const activeFolderObj = folders.find((f) => f.id === activeFolderId) ?? folders[0] ?? { id: INBOX_FOLDER_ID, name: "Inbox" };
  const folderTabs = useMemo(() => tabsInFolder(tabs, activeFolderObj.id), [tabs, activeFolderObj.id]);
  const active = useMemo(
    () => folderTabs.find((t) => t.key === app.repeaterActive) ?? folderTabs[folderTabs.length - 1],
    [folderTabs, app.repeaterActive],
  );
  // The other HTTP tabs selected for Race / Send in order.
  const [grouped, setGrouped] = useState<number[]>([]);
  const manualBatchRef = useRef(false);
  const [authProfiles, setAuthProfiles] = useState<string[]>([]);
  const [pasting, setPasting] = useState(false);
  const [layoutPrefs, setLayoutPrefs] = useState<RepeaterLayoutPrefs>(loadRepeaterLayout);
  const [renamingKey, setRenamingKey] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [dragPayload, setDragPayload] = useState<ReplayDragPayload | null>(null);
  const [dragGhost, setDragGhost] = useState<{ x: number; y: number; label: string; kind: "tab" | "group" } | null>(null);
  const [dropHint, setDropHint] = useState<ReplayDropHint | null>(null);
  const dragRef = useRef<{
    payload: ReplayDragPayload;
    label: string;
    startX: number;
    startY: number;
    active: boolean;
    pointerId: number;
  } | null>(null);
  const dropHintRef = useRef<ReplayDropHint | null>(null);
  const suppressClickUntilRef = useRef(0);
  const setDropHintSynced = useCallback((next: ReplayDropHint | null) => {
    dropHintRef.current = next;
    setDropHint(next);
  }, []);

  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [tabSearchOpen, setTabSearchOpen] = useState(false);
  const [tabSearchQuery, setTabSearchQuery] = useState("");
  const [treeSearch, setTreeSearch] = useState("");
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [collapsedTreeGroups, setCollapsedTreeGroups] = useState<Record<string, boolean>>({});
  const [folderDialog, setFolderDialog] = useState<{ mode: "create" | "rename"; id?: string; draft: string } | null>(null);
  const [groupDialog, setGroupDialog] = useState<{ keys: number[]; initial: string; folderId?: string } | null>(null);
  const [groupDraft, setGroupDraft] = useState("");

  const curlButton = useRef<HTMLButtonElement>(null);
  const tabSearchBtnRef = useRef<HTMLButtonElement>(null);
  const tabStripRef = useRef<HTMLDivElement>(null);
  const commitActiveRef = useRef<(() => void) | null>(null);
  const { menu: tabMenu, open: openTabMenu, close: closeTabMenu } = useMenu();

  // Keep the active tab scrolled into view when the tab strip is in single-row scroll mode.
  useEffect(() => {
    if (layoutPrefs.tabsExpanded || !active || !tabStripRef.current) return;
    const btn = tabStripRef.current.querySelector<HTMLElement>(`[data-tab-key="${active.key}"]`);
    btn?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }, [active?.key, layoutPrefs.tabsExpanded]);

  // Keep repeaterActive pointing inside the selected folder when switching folders.
  useEffect(() => {
    if (active && app.repeaterActive !== active.key) {
      app.setRepeaterActive(active.key);
    }
  }, [active?.key, activeFolderObj.id]);

  useEffect(() => {
    setGrouped([]);
    manualBatchRef.current = false;
  }, [app.project]);

  useEffect(() => {
    let live = true;
    run<{ profiles?: { name: string }[] }>(["auth", "list"], { project: app.project })
      .then((d) => {
        if (live) setAuthProfiles((d.profiles ?? []).map((p) => p.name).filter(Boolean));
      })
      .catch(() => {
        if (live) setAuthProfiles([]);
      });
    return () => {
      live = false;
    };
  }, [app.project, app.tab]);

  // Keep auto-batch synced with named tab group within the active folder unless manually overridden.
  useEffect(() => {
    if (manualBatchRef.current || !active) return;
    if (active.ws) {
      setGrouped([]);
      return;
    }
    const g = active.group?.trim();
    if (!g) {
      setGrouped([]);
      return;
    }
    const peers = folderTabs.filter((t) => !t.ws && t.key !== active.key && t.group?.trim() === g).map((t) => t.key);
    setGrouped(peers);
  }, [active?.key, active?.group, active?.ws, folderTabs]);

  const updateLayout = useCallback((patch: Partial<RepeaterLayoutPrefs>) => {
    setLayoutPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveRepeaterLayout(next);
      return next;
    });
  }, []);

  const toggleGroupCollapsed = (groupName: string) => {
    updateLayout({
      collapsedGroups: {
        ...layoutPrefs.collapsedGroups,
        [groupName]: !layoutPrefs.collapsedGroups[groupName],
      },
    });
  };

  const selectFolder = (folderId: string) => {
    commitActiveRef.current?.();
    app.setReplayActiveFolder(folderId);
    const inFolder = tabsInFolder(tabs, folderId);
    if (inFolder.length > 0 && !inFolder.some((t) => t.key === app.repeaterActive)) {
      app.setRepeaterActive(inFolder[0].key);
    }
  };

  const createFolder = (rawName: string) => {
    const clean = rawName.trim();
    if (!clean) return;
    const id = `fld-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    app.setReplayFolders((prev) => [...prev, { id, name: clean }]);
    app.setReplayActiveFolder(id);
    setCollapsedFolders((cur) => ({ ...cur, [id]: false }));
  };

  const renameFolder = (id: string, rawName: string) => {
    const clean = rawName.trim();
    if (!clean || id === INBOX_FOLDER_ID) return;
    app.setReplayFolders((prev) => prev.map((f) => (f.id === id ? { ...f, name: clean } : f)));
  };

  const deleteFolder = async (folder: ReplayFolder) => {
    if (folder.id === INBOX_FOLDER_ID) return;
    const inside = tabsInFolder(tabs, folder.id);
    if (inside.length > 0) {
      const ok = await confirm(
        `Delete folder "${folder.name}"?`,
        `${inside.length} tab${inside.length === 1 ? "" : "s"} inside this folder will be moved to Inbox.`,
        "Delete folder",
        "Cancel",
      );
      if (!ok) return;
      app.setRepeater((ts) => ts.map((t) => (tabFolderId(t) === folder.id ? { ...t, folder: undefined } : t)));
    }
    app.setReplayFolders((prev) => prev.filter((f) => f.id !== folder.id));
    if (activeFolderObj.id === folder.id) {
      app.setReplayActiveFolder(INBOX_FOLDER_ID);
    }
  };

  const newTabIn = (folderId = activeFolderObj.id) =>
    app.sendToRepeater({ raw: BLANK, target: "", folder: folderId === INBOX_FOLDER_ID ? undefined : folderId });
  const newTab = () => newTabIn(activeFolderObj.id);
  const newWsTab = (folderId = activeFolderObj.id) =>
    app.sendToRepeater({
      raw: BLANK_HANDSHAKE,
      target: "",
      ws: [],
      title: `WS ${tabs.length + 1}`,
      folder: folderId === INBOX_FOLDER_ID ? undefined : folderId,
    });

  // Sync live responses fetched via MCP replay_send straight into each Replay tab's Response pane.
  const appliedMcpRespRef = useRef<Record<number, number>>({});
  useEffect(() => {
    const entries = Object.entries(app.replayTabResponses);
    if (entries.length === 0) return;
    for (const [keyStr, resp] of entries) {
      const tabKey = Number(keyStr);
      if (!Number.isFinite(tabKey)) continue;
      if ((appliedMcpRespRef.current[tabKey] ?? 0) >= resp.timestamp) continue;
      appliedMcpRespRef.current[tabKey] = resp.timestamp;
      const sendResult: SendResult | null = resp.error
        ? null
        : {
            id: resp.historyId ?? 0,
            url: resp.url,
            duration_ms: resp.duration_ms,
            response: {
              status: resp.status,
              reason: resp.reason ?? (resp.status >= 400 ? "Error" : "OK"),
              headers: resp.headers,
              body: {
                encoding: "utf8",
                content: resp.body,
                length: resp.body.length,
                truncated: false,
              },
            },
          };
      const entry: Sent = {
        timestamp: resp.timestamp,
        raw: resp.rawRequest,
        target: resp.target,
        sent: resp.rawRequest,
        encoded: 0,
        labels: ["MCP"],
        result: sendResult,
        error: resp.error ?? null,
      };
      sentByTab.update(tabKey, (s) => {
        const nextList = [...s.list, entry].slice(-MAX_PERSISTED_HIST);
        return { list: nextList, at: nextList.length - 1, draft: null };
      });
    }
  }, [app.replayTabResponses]);

  const sendTabToOrganiser = (src: RepeaterTab, collectionId?: string) => {
    if (active && src.key === active.key) commitActiveRef.current?.();
    const latest = app.repeater.find((t) => t.key === src.key) ?? src;
    const hist = sentByTab.get(latest.key);
    const curSent = hist.at >= 0 && hist.at < hist.list.length ? hist.list[hist.at] : undefined;
    const respText = responseText(curSent?.result ?? null);
    app.sendToOrganiser({
      rawRequest: latest.raw,
      rawResponse: respText,
      binary: latest.binary,
      target: withScheme(guessTarget(latest.raw, latest.target)),
      tool: "Replay",
      statusCode: curSent?.result?.response?.status ?? null,
      length: (curSent?.result?.response as any)?.raw_length ?? null,
      notes: latest.notes ?? "",
      historyId: curSent?.result?.id ?? null,
      collectionId,
    });
  };

  const duplicateTab = (src: RepeaterTab, cleanClone: boolean) => {
    if (active && src.key === active.key) commitActiveRef.current?.();
    const latest = app.repeater.find((t) => t.key === src.key) ?? src;
    app.sendToRepeater({
      raw: latest.raw,
      target: latest.target,
      ws: latest.ws ? [...latest.ws] : undefined,
      binary: latest.binary,
      title: duplicateTabTitle(latest.title),
      options: latest.options ? { ...latest.options } : undefined,
      color: cleanClone ? undefined : latest.color,
      group: cleanClone ? undefined : latest.group,
      folder: latest.folder,
      notes: cleanClone ? "" : latest.notes,
    });
  };

  const closeManyTabs = async (keys: number[]) => {
    if (keys.length === 0) return;
    for (const k of keys) {
      const q = closeQuestion(k);
      if (q && !(await confirm(q.title, q.message, "Stop and close", "Keep open"))) return;
    }
    for (const k of keys) forgetTab(k, cancelCli);
    const killSet = new Set(keys);
    setGrouped((cur) => cur.filter((k) => !killSet.has(k)));
    app.setRepeater((ts) => {
      const rest = ts.filter((t) => !killSet.has(t.key));
      if (active && killSet.has(active.key)) {
        const sameFolder = tabsInFolder(rest, activeFolderObj.id);
        app.setRepeaterActive(sameFolder[sameFolder.length - 1]?.key ?? rest[rest.length - 1]?.key ?? 0);
      }
      return rest;
    });
  };

  const closeTab = async (key: number) => {
    await closeManyTabs([key]);
  };

  const startRename = (t: RepeaterTab) => {
    setRenamingKey(t.key);
    setRenameDraft(t.title);
  };

  const commitRename = () => {
    if (renamingKey == null) return;
    const clean = renameDraft.trim();
    if (clean) {
      app.setRepeater((ts) => ts.map((t) => (t.key === renamingKey ? { ...t, title: clean } : t)));
    }
    setRenamingKey(null);
  };

  const updateTabMeta = (keys: number[], patch: Partial<Pick<RepeaterTab, "color" | "group" | "folder">>) => {
    const keySet = new Set(keys);
    app.setRepeater((ts) => ts.map((t) => (keySet.has(t.key) ? { ...t, ...patch } : t)));
    if (typeof patch.group === "string" && patch.group.trim()) {
      const g = patch.group.trim();
      if (layoutPrefs.emptyGroups.includes(g)) {
        updateLayout({ emptyGroups: layoutPrefs.emptyGroups.filter((x) => x !== g) });
      }
    }
  };

  // Next and previous tab within the active folder, round the ends.
  const step = (d: number) => {
    const i = folderTabs.findIndex((t) => t.key === active?.key);
    if (folderTabs.length > 1) app.setRepeaterActive(folderTabs[(i + d + folderTabs.length) % folderTabs.length].key);
  };
  const noTabs = folderTabs.length > 1 ? false : "Only one tab is open";
  const inReplay = (f: () => void) => () => {
    app.setTab("repeater");
    f();
  };
  useActions([
    { id: "replay.new", title: "New Replay tab", group: "Replay", keywords: "blank request", run: inReplay(newTab) },
    { id: "replay.newWs", title: "New WebSocket tab in Replay", group: "Replay", keywords: "ws websocket", run: inReplay(() => newWsTab()) },
    { id: "replay.curl", title: "New Replay tab from a cURL command…", group: "Replay", keywords: "paste curl import", run: inReplay(() => setPasting(true)) },
    { id: "replay.close", title: "Close this Replay tab", group: "Replay", where: "repeater", disabled: active ? false : "No tab is open", run: () => active && closeTab(active.key) },
    { id: "replay.next", title: "Next Replay tab", group: "Replay", where: "repeater", keys: "Mod+PageDown", disabled: noTabs, run: () => step(1) },
    { id: "replay.previous", title: "Previous Replay tab", group: "Replay", where: "repeater", keys: "Mod+PageUp", disabled: noTabs, run: () => step(-1) },
  ]);

  const stripItems = useMemo(
    () => buildTabStrip(folderTabs, layoutPrefs.collapsedGroups, layoutPrefs.emptyGroups),
    [folderTabs, layoutPrefs.collapsedGroups, layoutPrefs.emptyGroups],
  );
  const filteredTabs = useMemo(() => searchTabs(tabs, tabSearchQuery), [tabs, tabSearchQuery]);

  const clearDrag = useCallback(() => {
    dragRef.current = null;
    document.body.classList.remove("replay-dragging");
    setDragPayload(null);
    setDragGhost(null);
    setDropHintSynced(null);
  }, [setDropHintSynced]);

  const executeDrop = useCallback(
    (payload: ReplayDragPayload, hint: ReplayDropHint | null) => {
      if (!hint) return;
      if (hint.kind === "tab") {
        const targetTab = tabs.find((t) => t.key === hint.key);
        if (!targetTab) return;
        if (payload.kind === "tab") {
          if (payload.key !== targetTab.key) {
            app.setRepeater((ts) => reorderTabsInStrip(ts, payload.key, targetTab.key, hint.side));
          }
        } else {
          const targetFolder = tabFolderId(targetTab);
          app.setRepeater((ts) => {
            let next = payload.folderId !== targetFolder
              ? moveGroupToFolder(ts, payload.name, payload.folderId, targetFolder)
              : ts;
            next = reorderGroupInStrip(next, targetFolder, payload.name, { tabKey: targetTab.key }, hint.side);
            return next;
          });
        }
        return;
      }
      if (hint.kind === "group") {
        const side = hint.side ?? "before";
        if (payload.kind === "tab") {
          const draggedTab = tabs.find((t) => t.key === payload.key);
          const alreadyInThisGroup =
            draggedTab?.group?.trim() === hint.name && tabFolderId(draggedTab) === hint.folderId;
          if (alreadyInThisGroup && side === "before") {
            app.setRepeater((ts) => pullTabOutOfGroup(ts, payload.key, hint.folderId, hint.name, "before"));
          } else {
            app.setRepeater((ts) => moveTabToGroup(ts, payload.key, hint.name, hint.folderId));
            if (layoutPrefs.emptyGroups.includes(hint.name)) {
              updateLayout({ emptyGroups: layoutPrefs.emptyGroups.filter((g) => g !== hint.name) });
            }
          }
        } else if (payload.name !== hint.name || payload.folderId !== hint.folderId) {
          app.setRepeater((ts) => {
            let next = payload.folderId !== hint.folderId
              ? moveGroupToFolder(ts, payload.name, payload.folderId, hint.folderId)
              : ts;
            next = reorderGroupInStrip(next, hint.folderId, payload.name, { groupName: hint.name }, side);
            return next;
          });
        }
        return;
      }
      if (hint.kind === "folder") {
        if (payload.kind === "tab") {
          app.setRepeater((ts) => moveTabToFolder(ts, payload.key, hint.folderId, null));
        } else {
          app.setRepeater((ts) => moveGroupToFolder(ts, payload.name, payload.folderId, hint.folderId));
        }
        return;
      }
      if (hint.kind === "strip-end") {
        if (payload.kind === "tab") {
          app.setRepeater((ts) => moveTabToEndOfFolder(ts, payload.key, activeFolderObj.id, true));
        } else {
          app.setRepeater((ts) => {
            let next = payload.folderId !== activeFolderObj.id
              ? moveGroupToFolder(ts, payload.name, payload.folderId, activeFolderObj.id)
              : ts;
            next = reorderGroupInStrip(next, activeFolderObj.id, payload.name, { toEnd: true });
            return next;
          });
        }
      }
    },
    [tabs, app, activeFolderObj.id, layoutPrefs.emptyGroups, updateLayout],
  );

  const dropExecutorRef = useRef(executeDrop);
  dropExecutorRef.current = executeDrop;

  const beginPointerDrag = useCallback(
    (e: React.PointerEvent, payload: ReplayDragPayload, label: string) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest(".x, .replay-tree-chevron, input, textarea, [data-no-drag]")) return;
      dragRef.current = {
        payload,
        label,
        startX: e.clientX,
        startY: e.clientY,
        active: false,
        pointerId: e.pointerId,
      };
    },
    [],
  );

  useEffect(() => {
    const computeHint = (clientX: number, clientY: number, payload: ReplayDragPayload): ReplayDropHint | null => {
      const stack = document.elementsFromPoint(clientX, clientY);
      for (const el of stack) {
        if (!(el instanceof HTMLElement)) continue;
        const dropEl = el.closest<HTMLElement>("[data-replay-drop]");
        if (!dropEl) continue;
        const kind = dropEl.dataset.replayDrop;
        if (kind === "tab") {
          const key = Number(dropEl.dataset.tabKey);
          if (!Number.isFinite(key)) continue;
          if (payload.kind === "tab" && payload.key === key) return null;
          const rect = dropEl.getBoundingClientRect();
          const axis = dropEl.dataset.dropAxis === "y" ? "y" : "x";
          const side: "before" | "after" =
            axis === "y"
              ? clientY < rect.top + rect.height / 2 ? "before" : "after"
              : clientX < rect.left + rect.width / 2 ? "before" : "after";
          return { kind: "tab", key, side };
        }
        if (kind === "group") {
          const name = dropEl.dataset.groupName ?? "";
          const folderId = dropEl.dataset.folderId ?? INBOX_FOLDER_ID;
          if (!name) continue;
          if (payload.kind === "group" && payload.name === name && payload.folderId === folderId) return null;
          const rect = dropEl.getBoundingClientRect();
          const axis = dropEl.dataset.dropAxis === "y" ? "y" : "x";
          const side: "before" | "after" =
            axis === "y"
              ? clientY < rect.top + rect.height / 2 ? "before" : "after"
              : clientX < rect.left + rect.width / 2 ? "before" : "after";
          return { kind: "group", name, folderId, side };
        }
        if (kind === "folder") {
          const folderId = dropEl.dataset.folderId ?? INBOX_FOLDER_ID;
          return { kind: "folder", folderId };
        }
        if (kind === "strip-end") {
          return { kind: "strip-end" };
        }
      }
      return null;
    };

    const sameHint = (a: ReplayDropHint | null, b: ReplayDropHint | null): boolean => {
      if (a === b) return true;
      if (!a || !b || a.kind !== b.kind) return false;
      if (a.kind === "tab" && b.kind === "tab") return a.key === b.key && a.side === b.side;
      if (a.kind === "group" && b.kind === "group") {
        return a.name === b.name && a.folderId === b.folderId && a.side === b.side;
      }
      if (a.kind === "folder" && b.kind === "folder") return a.folderId === b.folderId;
      return true;
    };

    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      if (!d.active) {
        if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 5) return;
        d.active = true;
        commitActiveRef.current?.();
        document.body.classList.add("replay-dragging");
        setDragPayload(d.payload);
      }
      e.preventDefault();
      setDragGhost({ x: e.clientX, y: e.clientY, label: d.label, kind: d.payload.kind });
      const nextHint = computeHint(e.clientX, e.clientY, d.payload);
      if (!sameHint(dropHintRef.current, nextHint)) {
        setDropHintSynced(nextHint);
      }
    };

    const onUp = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      const wasActive = d.active;
      const payload = d.payload;
      const hint = dropHintRef.current;
      clearDrag();
      if (wasActive) {
        suppressClickUntilRef.current = Date.now() + 140;
        dropExecutorRef.current(payload, hint);
      }
    };

    const onCancel = () => {
      if (dragRef.current) clearDrag();
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && dragRef.current) {
        e.preventDefault();
        clearDrag();
      }
    };

    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey);
      document.body.classList.remove("replay-dragging");
    };
  }, [clearDrag, setDropHintSynced]);

  const openContextForFolder = (e: React.MouseEvent, folder: ReplayFolder) => {
    e.preventDefault();
    const isInbox = folder.id === INBOX_FOLDER_ID;
    openTabMenu(e, [
      { label: `New HTTP request in "${folder.name}"`, action: () => newTabIn(folder.id) },
      { label: `New WebSocket tab in "${folder.name}"`, action: () => newWsTab(folder.id) },
      {
        label: "New Tab Group…",
        action: () => {
          app.setReplayActiveFolder(folder.id);
          setGroupDraft("");
          setGroupDialog({ keys: [], initial: "", folderId: folder.id });
        },
      },
      ...(!isInbox
        ? [
            "-" as const,
            { label: "Rename folder…", action: () => setFolderDialog({ mode: "rename", id: folder.id, draft: folder.name }) },
            { label: "Delete folder", action: () => void deleteFolder(folder) },
          ]
        : []),
    ]);
  };

  const openContextForTab = (e: React.MouseEvent, t: RepeaterTab) => {
    e.preventDefault();
    const isGrouped = grouped.includes(t.key);
    const curFolder = tabFolderId(t);
    const sameFolderGroups = distinctGroups(tabsInFolder(tabs, curFolder), curFolder === activeFolderObj.id ? layoutPrefs.emptyGroups : []);
    const items: (MenuItem | "-")[] = [
      { label: "Rename tab", action: () => startRename(t) },
      { label: "Duplicate tab", action: () => duplicateTab(t, false) },
      { label: "Clone to new tab (clean)", action: () => duplicateTab(t, true) },
      {
        label: "Send to Auth Analyzer",
        action: () => {
          const hid = t.historyId;
          if (hid) app.sendToAuthAnalyzer(hid);
          else app.toast("Send the request first to test with Auth Analyzer", "error");
        },
      },
      ...organiserMenuItems(app.organiser.collections, (colId) => sendTabToOrganiser(t, colId)),
      {
        label: "Tab color",
        children: TAB_COLORS.map((c) => ({
          label: (t.color ?? "") === c.id ? `✓ ${c.label}` : c.label,
          action: () => updateTabMeta([t.key], { color: c.id || undefined }),
        })),
      },
      {
        label: "Move to folder",
        children: [
          ...folders.map((f) => ({
            label: curFolder === f.id ? `✓ ${f.name}` : f.name,
            action: () => app.setRepeater((ts) => moveTabToFolder(ts, t.key, f.id, t.group)),
          })),
          "-",
          {
            label: "+ New folder…",
            action: () => setFolderDialog({ mode: "create", draft: "" }),
          },
        ],
      },
      {
        label: "Group",
        children: [
          ...sameFolderGroups.map((g) => ({
            label: t.group === g ? `✓ ${g}` : `Move to "${g}"`,
            action: () => app.setRepeater((ts) => moveTabToGroup(ts, t.key, g, curFolder)),
          })),
          ...(sameFolderGroups.length > 0 ? ["-" as const] : []),
          {
            label: "New group…",
            action: () => {
              setGroupDraft(t.group ?? "");
              setGroupDialog({ keys: [t.key], initial: t.group ?? "", folderId: curFolder });
            },
          },
          ...(t.group
            ? [{ label: "Remove from group", action: () => updateTabMeta([t.key], { group: undefined }) }]
            : []),
        ],
      },
      ...(!t.ws && active && t.key !== active.key && curFolder === activeFolderObj.id
        ? [{
            label: isGrouped ? "✓ Include in Race / Order group" : "Include in Race / Order group",
            action: () => {
              manualBatchRef.current = true;
              setGrouped((cur) => (cur.includes(t.key) ? cur.filter((k) => k !== t.key) : [...cur, t.key]));
            },
          }]
        : []),
      "-",
      { label: "Close tab", action: () => void closeTab(t.key) },
      {
        label: "Close other tabs in folder",
        disabled: folderTabs.length <= 1,
        action: () => void closeManyTabs(closeOtherKeys(folderTabs, t.key)),
      },
      {
        label: "Close tabs to the right",
        disabled: closeRightKeys(folderTabs, t.key).length === 0,
        action: () => void closeManyTabs(closeRightKeys(folderTabs, t.key)),
      },
    ];
    openTabMenu(e, items);
  };

  const openContextForGroup = (e: React.MouseEvent, groupName: string, keys: number[], folderId = activeFolderObj.id) => {
    e.preventDefault();
    const httpKeys = tabs.filter((t) => keys.includes(t.key) && !t.ws).map((t) => t.key);
    openTabMenu(e, [
      {
        label: layoutPrefs.collapsedGroups[groupName] ? "Expand group" : "Collapse group",
        action: () => toggleGroupCollapsed(groupName),
      },
      {
        label: "Select group for Race / Sequence",
        disabled: httpKeys.length === 0,
        action: () => {
          if (httpKeys.length === 0) return;
          app.setReplayActiveFolder(folderId);
          manualBatchRef.current = false;
          const nextActive = active && httpKeys.includes(active.key) ? active.key : httpKeys[0];
          if (!active || active.key !== nextActive) app.setRepeaterActive(nextActive);
          setGrouped(httpKeys.filter((k) => k !== nextActive));
        },
      },
      ...(keys.length > 0
        ? [
            {
              label: "Move group to folder",
              children: folders.map((f) => ({
                label: folderId === f.id ? `✓ ${f.name}` : f.name,
                action: () => app.setRepeater((ts) => moveGroupToFolder(ts, groupName, folderId, f.id)),
              })),
            },
            {
              label: "Group color",
              children: TAB_COLORS.map((c) => ({
                label: c.label,
                action: () => updateTabMeta(keys, { color: c.id || undefined }),
              })),
            },
          ]
        : []),
      {
        label: "Rename group…",
        action: () => {
          setGroupDraft(groupName);
          setGroupDialog({ keys, initial: groupName, folderId });
        },
      },
      "-",
      keys.length > 0
        ? {
            label: "Ungroup tabs",
            action: () => {
              updateTabMeta(keys, { group: undefined });
              if (layoutPrefs.emptyGroups.includes(groupName)) {
                updateLayout({ emptyGroups: layoutPrefs.emptyGroups.filter((g) => g !== groupName) });
              }
            },
          }
        : {
            label: "Delete empty group",
            action: () => updateLayout({ emptyGroups: layoutPrefs.emptyGroups.filter((g) => g !== groupName) }),
          },
    ]);
  };

  const treeQuery = treeSearch.trim().toLowerCase();

  return (
    <div className="col fill replay-root">
      <Split id="replay-folders" dir="row" initial={0.18} hideFirst={!layoutPrefs.sidebarOpen}>
        {/* Left: Inbox & Folders Tree Sidebar */}
        <aside className="org-sidebar replay-sidebar" aria-label="Replay Folders">
          <div className="org-sidebar-head">
            <span className="org-sidebar-title">Folders</span>
            <button
              type="button"
              className="btn small"
              onClick={() => setFolderDialog({ mode: "create", draft: "" })}
            >
              + Folder
            </button>
          </div>
          <div className="org-col-search-wrap">
            <span className="org-search-icon" aria-hidden="true">⌕</span>
            <input
              className="input org-col-search"
              placeholder="Filter folders & tabs"
              aria-label="Filter Replay folders and tabs"
              value={treeSearch}
              onChange={(e) => setTreeSearch(e.target.value)}
            />
            {treeSearch && (
              <button
                type="button"
                className="icon-btn tiny org-search-clear"
                aria-label="Clear filter"
                onClick={() => setTreeSearch("")}
              >
                ×
              </button>
            )}
          </div>
          <div className="org-col-list replay-tree-list" role="tree" aria-label="Replay folders and tabs">
            {folders.map((folder) => {
              const isInbox = folder.id === INBOX_FOLDER_ID;
              const tree = buildFolderTree(
                tabs,
                folder.id,
                folder.id === activeFolderObj.id ? layoutPrefs.emptyGroups : [],
              );
              const folderMatches = !treeQuery || folder.name.toLowerCase().includes(treeQuery);
              const visibleGroups = tree.groups
                .map((g) => ({
                  ...g,
                  tabs: treeQuery && !folderMatches && !g.name.toLowerCase().includes(treeQuery)
                    ? g.tabs.filter((t) => t.title.toLowerCase().includes(treeQuery) || t.target.toLowerCase().includes(treeQuery))
                    : g.tabs,
                }))
                .filter((g) => folderMatches || g.name.toLowerCase().includes(treeQuery) || g.tabs.length > 0);
              const visibleUngrouped = treeQuery && !folderMatches
                ? tree.ungrouped.filter((t) => t.title.toLowerCase().includes(treeQuery) || t.target.toLowerCase().includes(treeQuery))
                : tree.ungrouped;
              if (treeQuery && !folderMatches && visibleGroups.length === 0 && visibleUngrouped.length === 0) {
                return null;
              }
              const expanded = treeQuery ? true : !collapsedFolders[folder.id];
              const isActiveFolder = folder.id === activeFolderObj.id;
              const isFolderDrop = dropHint?.kind === "folder" && dropHint.folderId === folder.id;

              const hasCustomFoldersAfterInbox = isInbox && folders.some((f) => f.id !== INBOX_FOLDER_ID);

              return (
                <div key={folder.id} className="replay-tree-folder-entry">
                  <div
                    data-replay-drop="folder"
                    data-folder-id={folder.id}
                    className="replay-tree-folder-block"
                    role="treeitem"
                    aria-expanded={expanded}
                  >
                    <div
                      data-replay-drop="folder"
                      data-folder-id={folder.id}
                      className={`org-col-item replay-tree-folder${isActiveFolder ? " active" : ""}${isFolderDrop ? " drag-over" : ""}`}
                      onClick={() => {
                        if (Date.now() < suppressClickUntilRef.current) return;
                        selectFolder(folder.id);
                      }}
                      onContextMenu={(e) => openContextForFolder(e, folder)}
                      title={`${folder.name} (${tree.totalCount} tab${tree.totalCount === 1 ? "" : "s"}) — drop a tab or group here to move`}
                    >
                      <button
                        type="button"
                        className="replay-tree-chevron"
                        aria-label={expanded ? `Collapse ${folder.name}` : `Expand ${folder.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setCollapsedFolders((cur) => ({ ...cur, [folder.id]: !cur[folder.id] }));
                        }}
                      >
                        {expanded ? "▾" : "▸"}
                      </button>
                      <span className="org-col-icon" aria-hidden="true">
                        {isInbox ? (
                          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                            <path d="M2 9.5L4 3.5h8l2 6v3.5H2V9.5z" />
                            <path d="M2 9.5h3.5l1 1.8h3l1-1.8H14" />
                          </svg>
                        ) : (
                          <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
                            <path d="M1.5 3A1.5 1.5 0 0 0 0 4.5v7A1.5 1.5 0 0 0 1.5 13h13a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H8.207l-1.5-1.5H1.5z" />
                          </svg>
                        )}
                      </span>
                      <span className="org-col-name">{folder.name}</span>
                      <span className="org-col-count">{tree.totalCount}</span>
                    </div>

                    {expanded && (
                      <div className="replay-tree-children" role="group">
                        {visibleGroups.map((grp) => {
                          const grpKey = `${folder.id}::${grp.name}`;
                          const grpOpen = treeQuery ? true : !collapsedTreeGroups[grpKey];
                          const isGrpDrop = dropHint?.kind === "group" && dropHint.folderId === folder.id && dropHint.name === grp.name;
                          return (
                            <div key={grpKey} className="replay-tree-group-block">
                              <div
                                data-replay-drop="group"
                                data-group-name={grp.name}
                                data-folder-id={folder.id}
                                data-drop-axis="y"
                                className={`replay-tree-group${isGrpDrop ? " drag-over" : ""}${dragPayload?.kind === "group" && dragPayload.name === grp.name && dragPayload.folderId === folder.id ? " dragging-source" : ""}`}
                                onPointerDown={(e) => beginPointerDrag(e, { kind: "group", name: grp.name, folderId: folder.id }, `${grp.name} (${grp.tabs.length})`)}
                                onClick={() => {
                                  if (Date.now() < suppressClickUntilRef.current) return;
                                  app.setReplayActiveFolder(folder.id);
                                  setCollapsedTreeGroups((cur) => ({ ...cur, [grpKey]: !cur[grpKey] }));
                                }}
                                onContextMenu={(e) => openContextForGroup(e, grp.name, grp.tabs.map((x) => x.key), folder.id)}
                                title={`Group "${grp.name}" (${grp.tabs.length}) — drag to reorder or move across folders`}
                              >
                                <span className="replay-tree-chevron">{grpOpen ? "▾" : "▸"}</span>
                                <span className="replay-tree-group-dot" style={{ background: grp.colorCss }} />
                                <span className="replay-tree-group-name">{grp.name}</span>
                                <span className="org-col-count">{grp.tabs.length}</span>
                              </div>

                              {grpOpen && (
                                <div className="replay-tree-group-tabs">
                                  {grp.tabs.map((t) => {
                                    const dot = tabColorCss(t.color);
                                    const isTabDrop = dropHint?.kind === "tab" && dropHint.key === t.key;
                                    const isDraggingThis = dragPayload?.kind === "tab" && dragPayload.key === t.key;
                                    return (
                                      <div
                                        key={t.key}
                                        data-replay-drop="tab"
                                        data-tab-key={t.key}
                                        data-drop-axis="y"
                                        className={`replay-tree-tab${active?.key === t.key ? " active" : ""}${isDraggingThis ? " dragging-source" : ""}${isTabDrop ? (dropHint.side === "after" ? " drag-after-y" : " drag-before-y") : ""}`}
                                        onPointerDown={(e) => beginPointerDrag(e, { kind: "tab", key: t.key }, t.title)}
                                        onClick={() => {
                                          if (Date.now() < suppressClickUntilRef.current) return;
                                          commitActiveRef.current?.();
                                          app.setReplayActiveFolder(folder.id);
                                          app.setRepeaterActive(t.key);
                                        }}
                                        onContextMenu={(e) => openContextForTab(e, t)}
                                        title={t.target ? `${t.title} — ${t.target}` : t.title}
                                      >
                                        {dot && <span className="tab-color-dot" style={{ background: dot }} />}
                                        <span className="replay-tree-tab-title">{t.title}</span>
                                        {t.ws && <span className="replay-tree-ws">WS</span>}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}

                        {visibleUngrouped.map((t) => {
                          const dot = tabColorCss(t.color);
                          const isTabDrop = dropHint?.kind === "tab" && dropHint.key === t.key;
                          const isDraggingThis = dragPayload?.kind === "tab" && dragPayload.key === t.key;
                          return (
                            <div
                              key={t.key}
                              data-replay-drop="tab"
                              data-tab-key={t.key}
                              data-drop-axis="y"
                              className={`replay-tree-tab standalone${active?.key === t.key ? " active" : ""}${isDraggingThis ? " dragging-source" : ""}${isTabDrop ? (dropHint.side === "after" ? " drag-after-y" : " drag-before-y") : ""}`}
                              onPointerDown={(e) => beginPointerDrag(e, { kind: "tab", key: t.key }, t.title)}
                              onClick={() => {
                                if (Date.now() < suppressClickUntilRef.current) return;
                                commitActiveRef.current?.();
                                app.setReplayActiveFolder(folder.id);
                                app.setRepeaterActive(t.key);
                              }}
                              onContextMenu={(e) => openContextForTab(e, t)}
                              title={t.target ? `${t.title} — ${t.target}` : t.title}
                            >
                              {dot && <span className="tab-color-dot" style={{ background: dot }} />}
                              <span className="replay-tree-tab-title">{t.title}</span>
                              {t.ws && <span className="replay-tree-ws">WS</span>}
                            </div>
                          );
                        })}

                        {visibleGroups.length === 0 && visibleUngrouped.length === 0 && (
                          <div className="replay-tree-empty muted small">Empty</div>
                        )}
                      </div>
                    )}
                  </div>
                  {hasCustomFoldersAfterInbox && <div className="sidebar-inbox-sep" role="separator" />}
                </div>
              );
            })}
          </div>
        </aside>

        {/* Right: Active Folder Tab Strip + Request/Response Workspace */}
        <div className="col fill replay-main">
          <div className={`subtabs repeater-subtabs${layoutPrefs.tabsExpanded ? " expanded" : ""}`}>
            <div className="replay-folder-crumb">
              <button
                type="button"
                className={`replay-sidebar-toggle${layoutPrefs.sidebarOpen ? " on" : ""}`}
                onClick={() => updateLayout({ sidebarOpen: !layoutPrefs.sidebarOpen })}
                title={layoutPrefs.sidebarOpen ? "Collapse folders & inbox sidebar" : `Expand folders & inbox (${activeFolderObj.name})`}
                aria-label={layoutPrefs.sidebarOpen ? "Hide Replay folders sidebar" : "Show Replay folders sidebar"}
                aria-expanded={layoutPrefs.sidebarOpen}
              >
                <span className="replay-sidebar-arrow" aria-hidden="true">{layoutPrefs.sidebarOpen ? "◂" : "▸"}</span>
              </button>
              <button
                type="button"
                className="replay-active-folder-label"
                onClick={() => updateLayout({ sidebarOpen: !layoutPrefs.sidebarOpen })}
                title={`Active folder: ${activeFolderObj.name} (${folderTabs.length} tab${folderTabs.length === 1 ? "" : "s"}) — click to toggle sidebar`}
              >
                <span className="replay-active-folder-icon" aria-hidden="true">
                  {activeFolderObj.id === INBOX_FOLDER_ID ? (
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M2 9.5L4 3.5h8l2 6v3.5H2V9.5z" />
                      <path d="M2 9.5h3.5l1 1.8h3l1-1.8H14" />
                    </svg>
                  ) : (
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
                      <path d="M1.5 3A1.5 1.5 0 0 0 0 4.5v7A1.5 1.5 0 0 0 1.5 13h13a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H8.207l-1.5-1.5H1.5z" />
                    </svg>
                  )}
                </span>
                <span className="replay-active-folder-name">{activeFolderObj.name}</span>
              </button>
            </div>

            <div
              ref={tabStripRef}
              className={`subtabs-scroll${layoutPrefs.tabsExpanded ? " expanded" : ""}`}
              onWheel={(e) => {
                if (layoutPrefs.tabsExpanded) return;
                const el = tabStripRef.current;
                if (!el || el.scrollWidth <= el.clientWidth) return;
                if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                  e.preventDefault();
                  el.scrollLeft += e.deltaY;
                }
              }}
            >
              {stripItems.map((entry) => {
                if (entry.kind === "group") {
                  const isGrpOver = dropHint?.kind === "group" && dropHint.name === entry.name && dropHint.folderId === activeFolderObj.id;
                  const draggingTabInThisGroup =
                    dragPayload?.kind === "tab" && entry.keys.includes(dragPayload.key);
                  const grpSideClass = isGrpOver && (dragPayload?.kind === "group" || (draggingTabInThisGroup && dropHint.side === "before"))
                    ? dropHint.side === "after" ? " drag-after" : " drag-before"
                    : isGrpOver ? " drag-over" : "";
                  const isDraggingThisGroup =
                    dragPayload?.kind === "group" && dragPayload.name === entry.name && dragPayload.folderId === activeFolderObj.id;
                  return (
                    <button
                      key={`grp-${entry.name}`}
                      type="button"
                      data-replay-drop="group"
                      data-group-name={entry.name}
                      data-folder-id={activeFolderObj.id}
                      data-drop-axis="x"
                      className={`subtab-group${entry.collapsed ? " collapsed" : ""}${isDraggingThisGroup ? " dragging-source" : ""}${grpSideClass}`}
                      style={
                        {
                          "--group-accent": entry.colorCss || undefined,
                          "--group-bg": entry.bgCss || undefined,
                        } as React.CSSProperties
                      }
                      onPointerDown={(e) =>
                        beginPointerDrag(e, { kind: "group", name: entry.name, folderId: activeFolderObj.id }, `${entry.name} (${entry.keys.length})`)
                      }
                      onClick={() => {
                        if (Date.now() < suppressClickUntilRef.current) return;
                        toggleGroupCollapsed(entry.name);
                      }}
                      onContextMenu={(e) => openContextForGroup(e, entry.name, entry.keys, activeFolderObj.id)}
                      title={`Group "${entry.name}" (${entry.keys.length} tabs) — click to ${entry.collapsed ? "expand" : "collapse"}, drag to reorder or move to a folder, drop a tab here to add`}
                    >
                      <span className="group-folder-icon" aria-hidden="true">
                        <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
                          <path d="M1.5 3A1.5 1.5 0 0 0 0 4.5v7A1.5 1.5 0 0 0 1.5 13h13a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H8.207l-1.5-1.5H1.5z" />
                        </svg>
                      </span>
                      <span className="subtab-group-name">{entry.name}</span>
                      <span className="subtab-group-count">{entry.keys.length}</span>
                      <span className="subtab-group-caret">{entry.collapsed ? "›" : "‹"}</span>
                    </button>
                  );
                }
                const t = entry.tab;
                const dotColor = tabColorCss(t.color);
                const inBatch = grouped.includes(t.key);
                const isRenaming = renamingKey === t.key;
                const isTabOver = dropHint?.kind === "tab" && dropHint.key === t.key;
                const isDraggingThis = dragPayload?.kind === "tab" && dragPayload.key === t.key;
                const dragClass = isTabOver
                  ? dropHint.side === "after" ? " drag-after" : " drag-before"
                  : "";
                return (
                  <div
                    key={t.key}
                    data-replay-drop="tab"
                    data-tab-key={t.key}
                    data-drop-axis="x"
                    className={`subtab-item${entry.inGroup ? " in-group" : ""}${isDraggingThis ? " dragging-source" : ""}${dragClass}`}
                    style={
                      entry.inGroup && entry.groupColorCss
                        ? ({
                            "--group-border": entry.groupColorCss,
                            "--group-bg": entry.groupBgCss,
                          } as React.CSSProperties)
                        : undefined
                    }
                    onPointerDown={(e) => {
                      if (!isRenaming) beginPointerDrag(e, { kind: "tab", key: t.key }, t.title);
                    }}
                  >
                    {isRenaming ? (
                      <input
                        className="subtab-rename-input"
                        autoFocus
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={commitRename}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commitRename();
                          if (e.key === "Escape") setRenamingKey(null);
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        className={`${t.key === active?.key ? "on" : ""}${inBatch ? " in-batch" : ""}`}
                        style={
                          t.key === active?.key && (dotColor || entry.groupColorCss)
                            ? { borderBottomColor: dotColor || entry.groupColorCss }
                            : undefined
                        }
                        title={[t.title, activeLabels(t.options, t.ws ? "ws" : "http").join(", "), t.group ? `Group: ${t.group}` : ""].filter(Boolean).join(" · ")}
                        onClick={() => {
                          if (Date.now() < suppressClickUntilRef.current) return;
                          app.setRepeaterActive(t.key);
                        }}
                        onDoubleClick={() => startRename(t)}
                        onAuxClick={(e) => e.button === 1 && void closeTab(t.key)}
                        onContextMenu={(e) => openContextForTab(e, t)}
                      >
                        {dotColor && <span className="tab-color-dot" style={{ background: dotColor }} />}
                        {inBatch && <span className="tab-batch-dot" title="Included in Race / Order group" />}
                        <span className="subtab-title">{t.title}</span>
                        <span
                          className="x"
                          title="Close"
                          onClick={(e) => {
                            e.stopPropagation();
                            void closeTab(t.key);
                          }}
                        >
                          ×
                        </span>
                      </button>
                    )}
                  </div>
                );
              })}

              <div className="popover-anchor">
                <button
                  ref={curlButton}
                  type="button"
                  className={`subtab-plus${newMenuOpen ? " on" : ""}`}
                  onClick={() => setNewMenuOpen((v) => !v)}
                  title="New Replay tab (HTTP Request, WebSocket, cURL, or Group)"
                  aria-expanded={newMenuOpen}
                >
                  + ▾
                </button>
                <AnchoredPopover
                  open={newMenuOpen}
                  anchorRef={curlButton}
                  onClose={() => setNewMenuOpen(false)}
                  className="new-tab-popover"
                  role="menu"
                  ariaLabel="New tab options"
                >
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      newTab();
                      setNewMenuOpen(false);
                    }}
                  >
                    New HTTP Request
                  </button>
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      newWsTab();
                      setNewMenuOpen(false);
                    }}
                  >
                    New WebSocket Tab
                  </button>
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      setPasting(true);
                      setNewMenuOpen(false);
                    }}
                  >
                    Paste cURL Command…
                  </button>
                  <div className="menu-sep" />
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      setNewMenuOpen(false);
                      setGroupDraft("");
                      setGroupDialog({ keys: [], initial: "", folderId: activeFolderObj.id });
                    }}
                  >
                    New Tab Group…
                  </button>
                </AnchoredPopover>
              </div>

              {/* Trailing drop zone: drop a tab here to move it to the end and pull it out of any group */}
              <div
                data-replay-drop="strip-end"
                className={`subtabs-end-drop${dropHint?.kind === "strip-end" ? " drag-over" : ""}`}
                aria-hidden="true"
              />
            </div>

            <div className="subtabs-tools">
              {layoutPrefs.headerCollapsed && active && (
                <>
                  {active.target && (
                    <span className="compact-target-chip" title={active.target}>
                      {compactTargetLabel(active.target, active.raw)}
                    </span>
                  )}
                  <button
                    type="button"
                    className="btn primary tiny compact-send-btn"
                    onClick={() => {
                      commitActiveRef.current?.();
                      window.dispatchEvent(new CustomEvent("brainproxy:replay:send"));
                    }}
                    title="Send active request (⌘/Ctrl+Enter)"
                  >
                    Send
                  </button>
                </>
              )}

              <div className="popover-anchor">
                <button
                  ref={tabSearchBtnRef}
                  type="button"
                  className={`icon-btn tiny${tabSearchOpen ? " active-accent" : ""}`}
                  onClick={() => {
                    if (!tabSearchOpen) commitActiveRef.current?.();
                    setTabSearchOpen((v) => !v);
                    setTabSearchQuery("");
                  }}
                  title="Search & switch open Replay tabs"
                  aria-label="Search Replay tabs"
                  aria-expanded={tabSearchOpen}
                >
                  ⌕
                </button>
                <AnchoredPopover
                  open={tabSearchOpen}
                  anchorRef={tabSearchBtnRef}
                  onClose={() => setTabSearchOpen(false)}
                  align="right"
                  className="tab-search-popover"
                  role="dialog"
                  ariaLabel="Search Replay tabs"
                >
                  <input
                    className="input tab-search-input"
                    autoFocus
                    placeholder="Filter tabs by title, target, group, notes, or request…"
                    value={tabSearchQuery}
                    onChange={(e) => setTabSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && filteredTabs.length > 0) {
                        const hit = filteredTabs[0];
                        app.setReplayActiveFolder(tabFolderId(hit));
                        app.setRepeaterActive(hit.key);
                        setTabSearchOpen(false);
                      }
                    }}
                  />
                  <div className="tab-search-list">
                    {filteredTabs.length === 0 ? (
                      <div className="muted small italic tab-search-empty">No matching tabs</div>
                    ) : (
                      filteredTabs.map((t) => {
                        const dot = tabColorCss(t.color);
                        const fName = folders.find((f) => f.id === tabFolderId(t))?.name ?? "Inbox";
                        return (
                          <button
                            key={t.key}
                            type="button"
                            className={`tab-search-row${t.key === active?.key ? " active" : ""}`}
                            onClick={() => {
                              app.setReplayActiveFolder(tabFolderId(t));
                              app.setRepeaterActive(t.key);
                              setTabSearchOpen(false);
                            }}
                          >
                            <div className="tab-search-row-top">
                              {dot && <span className="tab-color-dot" style={{ background: dot }} />}
                              <span className="tab-search-title">{t.title}</span>
                              {fName !== "Inbox" && <span className="tag">{fName}</span>}
                              {t.group && <span className="tag">{t.group}</span>}
                              {t.ws && <span className="tag">WS</span>}
                            </div>
                            <div className="muted small mono tab-search-sub">{t.target || "(no target)"}</div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </AnchoredPopover>
              </div>

              <button
                type="button"
                className={`icon-btn tiny${layoutPrefs.tabsExpanded ? " active-accent" : ""}`}
                onClick={() => updateLayout({ tabsExpanded: !layoutPrefs.tabsExpanded })}
                title={layoutPrefs.tabsExpanded ? "Collapse tabs to a single scrollable row" : "Expand all tabs across rows"}
                aria-label={layoutPrefs.tabsExpanded ? "Collapse tabs" : "Expand tabs"}
                aria-expanded={layoutPrefs.tabsExpanded}
              >
                {layoutPrefs.tabsExpanded ? "⌃" : "⌄"}
              </button>
            </div>
          </div>

          {active ? (
            active.ws ? (
              <WsReplayTab
                key={active.key}
                tab={active}
                authProfiles={authProfiles}
                layoutPrefs={layoutPrefs}
                updateLayout={updateLayout}
                registerCommit={(fn) => { commitActiveRef.current = fn; }}
              />
            ) : (
              <RepeaterTabView
                key={active.key}
                tab={active}
                grouped={grouped}
                setGrouped={(next) => {
                  manualBatchRef.current = true;
                  setGrouped(next);
                }}
                resetManualBatch={() => {
                  manualBatchRef.current = false;
                }}
                authProfiles={authProfiles}
                layoutPrefs={layoutPrefs}
                updateLayout={updateLayout}
                registerCommit={(fn) => { commitActiveRef.current = fn; }}
              />
            )
          ) : (
            <div className="blank">
              <p>
                {activeFolderObj.id === INBOX_FOLDER_ID
                  ? "Send a request here from Traffic (right-click → Send to Replay, or double-click), or"
                  : `Folder "${activeFolderObj.name}" has no tabs yet. Drag tabs or groups into it from the sidebar, or`}
              </p>
              <button className="btn primary" onClick={newTab}>
                Start a blank request
              </button>
              <button className="btn" onClick={() => newWsTab()}>
                Start a WebSocket connection
              </button>
              <button className="btn" onClick={() => setPasting(true)}>
                Paste a cURL command
              </button>
            </div>
          )}
        </div>
      </Split>

      {dragGhost && (
        <div
          className={`replay-drag-ghost${dragGhost.kind === "group" ? " is-group" : ""}`}
          style={{ left: dragGhost.x + 12, top: dragGhost.y + 12 }}
          aria-hidden="true"
        >
          {dragGhost.kind === "group" && (
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
              <path d="M1.5 3A1.5 1.5 0 0 0 0 4.5v7A1.5 1.5 0 0 0 1.5 13h13a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H8.207l-1.5-1.5H1.5z" />
            </svg>
          )}
          <span>{dragGhost.label}</span>
        </div>
      )}

      {pasting && <CurlDialog close={() => setPasting(false)} opener={curlButton} />}

      {folderDialog && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={folderDialog.mode === "create" ? "Create Replay folder" : "Rename Replay folder"} onMouseDown={() => setFolderDialog(null)}>
          <div className="modal-box" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <span>{folderDialog.mode === "create" ? "New Replay Folder" : "Rename Folder"}</span>
              <button type="button" className="icon-btn tiny" onClick={() => setFolderDialog(null)} aria-label="Close">×</button>
            </div>
            <div className="modal-body">
              <label className="label" htmlFor="replay-folder-name-input">Folder name</label>
              <input
                id="replay-folder-name-input"
                className="input"
                autoFocus
                placeholder="e.g. Auth Flows, API v2, IDOR Checks…"
                value={folderDialog.draft}
                onChange={(e) => setFolderDialog({ ...folderDialog, draft: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    if (folderDialog.mode === "create") createFolder(folderDialog.draft);
                    else if (folderDialog.id) renameFolder(folderDialog.id, folderDialog.draft);
                    setFolderDialog(null);
                  }
                  if (e.key === "Escape") setFolderDialog(null);
                }}
              />
            </div>
            <div className="modal-foot">
              <button type="button" className="btn small" onClick={() => setFolderDialog(null)}>Cancel</button>
              <button
                type="button"
                className="btn primary small"
                disabled={!folderDialog.draft.trim()}
                onClick={() => {
                  if (folderDialog.mode === "create") createFolder(folderDialog.draft);
                  else if (folderDialog.id) renameFolder(folderDialog.id, folderDialog.draft);
                  setFolderDialog(null);
                }}
              >
                {folderDialog.mode === "create" ? "Create Folder" : "Save Name"}
              </button>
            </div>
          </div>
        </div>
      )}

      {groupDialog && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Tab group" onMouseDown={() => setGroupDialog(null)}>
          <div className="modal-box" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <span>{groupDialog.initial ? "Rename Tab Group" : groupDialog.keys.length === 0 ? "Create Tab Group" : "Assign Tab Group"}</span>
              <button type="button" className="icon-btn tiny" onClick={() => setGroupDialog(null)} aria-label="Close">×</button>
            </div>
            <div className="modal-body">
              <label className="label" htmlFor="group-name-input">Group name</label>
              <input
                id="group-name-input"
                className="input"
                autoFocus
                placeholder="e.g. Auth Flow, Admin Endpoints, Checkout…"
                value={groupDraft}
                onChange={(e) => setGroupDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const clean = groupDraft.trim();
                    if (groupDialog.keys.length === 0) {
                      if (clean && !layoutPrefs.emptyGroups.includes(clean)) {
                        updateLayout({
                          emptyGroups: [...layoutPrefs.emptyGroups, clean],
                          collapsedGroups: { ...layoutPrefs.collapsedGroups, [clean]: false },
                        });
                      }
                    } else {
                      if (groupDialog.initial && clean && groupDialog.initial !== clean && layoutPrefs.collapsedGroups[groupDialog.initial]) {
                        const { [groupDialog.initial]: was, ...rest } = layoutPrefs.collapsedGroups;
                        updateLayout({ collapsedGroups: { ...rest, [clean]: was } });
                      }
                      updateTabMeta(groupDialog.keys, { group: clean || undefined });
                    }
                    setGroupDialog(null);
                  }
                }}
              />
            </div>
            <div className="modal-foot">
              <button type="button" className="btn small" onClick={() => setGroupDialog(null)}>Cancel</button>
              <button
                type="button"
                className="btn primary small"
                onClick={() => {
                  const clean = groupDraft.trim();
                  if (groupDialog.keys.length === 0) {
                    if (clean && !layoutPrefs.emptyGroups.includes(clean)) {
                      updateLayout({
                        emptyGroups: [...layoutPrefs.emptyGroups, clean],
                        collapsedGroups: { ...layoutPrefs.collapsedGroups, [clean]: false },
                      });
                    }
                  } else {
                    if (groupDialog.initial && clean && groupDialog.initial !== clean && layoutPrefs.collapsedGroups[groupDialog.initial]) {
                      const { [groupDialog.initial]: was, ...rest } = layoutPrefs.collapsedGroups;
                      updateLayout({ collapsedGroups: { ...rest, [clean]: was } });
                    }
                    updateTabMeta(groupDialog.keys, { group: clean || undefined });
                  }
                  setGroupDialog(null);
                }}
              >
                Save Group
              </button>
            </div>
          </div>
        </div>
      )}

      <Menu menu={tabMenu} close={closeTabMenu} />
    </div>
  );
}

// Each HTTP tab adds these while it shows; listed (hidden) without one, for Settings › Keyboard.
const SEND = { id: "replay.send", title: "Send the request", group: "Replay", where: "repeater", keys: "Mod+Enter", typing: true } as const;
const STOP = { id: "replay.stop", title: "Stop waiting for the response", group: "Replay", where: "repeater" } as const;
const IN_ORDER: Record<Connections, { id: string; title: string; group: string; where: "repeater"; keywords: string }> = {
  single: { id: "replay.inOrderSingle", title: "Send the group in order over one connection", group: "Replay", where: "repeater", keywords: "sequence keep-alive smuggling group tabs" },
  separate: { id: "replay.inOrderSeparate", title: "Send the group in order over separate connections", group: "Replay", where: "repeater", keywords: "sequence group tabs" },
};
// Proof-of-concept pages of the tab's request (views/PocDialog.tsx): nothing is sent.
const CSRF_POC = { id: "replay.csrfPoc", title: "CSRF proof of concept of this request…", group: "Replay", where: "repeater", keywords: "poc page form" } as const;
const CLICKJACKING_POC = { id: "replay.clickjackingPoc", title: "Clickjacking proof of concept of this request's URL…", group: "Replay", where: "repeater", keywords: "poc page frame" } as const;
const INSPECTOR_TOGGLE = { id: "replay.inspector", title: "Toggle Inspector drawer", group: "Replay", where: "repeater", keywords: "headers params cookies decoder" } as const;
const NOTES_TOGGLE = { id: "replay.notes", title: "Toggle Notes drawer", group: "Replay", where: "repeater", keywords: "markdown annotations" } as const;
const ACTIONS_TOGGLE = { id: "replay.actions", title: "Toggle Custom Actions drawer", group: "Replay", where: "repeater", keywords: "script hook transform" } as const;
const HIST_BACK = { id: "replay.historyBack", title: "Previous request snapshot", group: "Replay", where: "repeater", keywords: "history back" } as const;
const HIST_FWD = { id: "replay.historyFwd", title: "Next request snapshot", group: "Replay", where: "repeater", keywords: "history forward" } as const;
define([
  { ...SEND, hidden: true },
  { ...STOP, hidden: true },
  { ...CSRF_POC, hidden: true },
  { ...CLICKJACKING_POC, hidden: true },
  ...CONNECTIONS.map((c) => ({ ...IN_ORDER[c], hidden: true })),
  { ...INSPECTOR_TOGGLE, hidden: true },
  { ...NOTES_TOGGLE, hidden: true },
  { ...ACTIONS_TOGGLE, hidden: true },
  { ...HIST_BACK, hidden: true },
  { ...HIST_FWD, hidden: true },
]);

const RACE_COUNT = "repeater-race-count";
const IN_ORDER_OVER = "repeater-in-order-connections";
const MAX_PERSISTED_HIST = 25;

const RACE_COLUMNS: Column<RaceRow>[] = [
  { key: "idx", label: "#", width: 50, value: (r) => r.idx + 1, align: "right" },
  { key: "status", label: "Status", width: 70, value: (r) => r.status ?? r.error, render: (r) => r.status ?? <span className="error">{r.error}</span> },
  { key: "length", label: "Length", width: 80, value: (r) => r.length, align: "right" },
  { key: "time", label: "Time (ms)", width: 80, value: (r) => r.duration_ms, align: "right" },
  { key: "id", label: "History", width: 70, value: (r) => r.id, render: (r) => (r.id == null ? "" : `#${r.id}`) },
  { key: "differs", label: "", width: 120, value: (r) => (r.differs ? 1 : 0), render: (r) => (r.differs ? <span className="race-differs-tag">differs</span> : "") },
];

interface SentHistoryState {
  list: Sent[];
  at: number;
  draft: { raw: string; target: string } | null;
}

function legacyHistoryStorageKey(project: string, tab: RepeaterTab): string {
  return `brainproxy.repeater.history.v1:${project || "_default"}:${tab.id ?? tab.key}`;
}

function tabHistoryId(tab: RepeaterTab): string {
  return String(tab.id ?? tab.key);
}

function compactSentForStorage(list: Sent[]): Sent[] {
  return list.slice(-MAX_PERSISTED_HIST).map((s) => {
    const resp = s.result?.response;
    const rawContent = resp?.body?.content;
    if (typeof rawContent === "string" && rawContent.length > 60_000) {
      return {
        ...s,
        result: s.result
          ? {
              ...s.result,
              response: {
                ...resp!,
                body: { ...resp!.body, content: rawContent.slice(0, 60_000), truncated: true },
              },
            }
          : null,
      };
    }
    return s;
  });
}

// Per-project cache of Replay send history backed by `.bpdb` (`project state replay_history`).
type ReplayHistoryMap = Record<string, SentHistoryState>;
const projectHistoryCache = new Map<string, ReplayHistoryMap>();
const projectHistoryLoaded = new Map<string, Promise<ReplayHistoryMap>>();
const projectHistoryTimers = new Map<string, ReturnType<typeof setTimeout>>();

function parseHistoryEntry(raw: unknown): SentHistoryState | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as { list?: unknown; at?: unknown; draft?: { raw?: unknown; target?: unknown } | null };
  if (!Array.isArray(p.list)) return null;
  return {
    list: p.list as Sent[],
    at: typeof p.at === "number" ? Math.max(-1, Math.min(p.at, p.list.length)) : p.list.length - 1,
    draft: p.draft && typeof p.draft.raw === "string" ? { raw: p.draft.raw, target: typeof p.draft.target === "string" ? p.draft.target : "" } : null,
  };
}

function loadLegacyHistory(project: string, tab: RepeaterTab): SentHistoryState | null {
  try {
    const raw = localStorage.getItem(legacyHistoryStorageKey(project, tab));
    if (!raw) return null;
    return parseHistoryEntry(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function ensureProjectHistory(project: string): Promise<ReplayHistoryMap> {
  if (projectHistoryCache.has(project)) return projectHistoryCache.get(project)!;
  const inflight = projectHistoryLoaded.get(project);
  if (inflight) return inflight;
  const p = (async () => {
    const out: ReplayHistoryMap = {};
    if (project) {
      try {
        const res = await run<{ value?: Record<string, unknown> | null }>(["project", "state", "replay_history"], { project });
        if (res.value && typeof res.value === "object") {
          for (const [k, v] of Object.entries(res.value)) {
            const parsed = parseHistoryEntry(v);
            if (parsed) out[k] = parsed;
          }
        }
      } catch {
        /* fallback to empty map */
      }
    }
    projectHistoryCache.set(project, out);
    projectHistoryLoaded.delete(project);
    return out;
  })();
  projectHistoryLoaded.set(project, p);
  return p;
}

function flushProjectHistory(project: string): Promise<void> {
  if (!project) return Promise.resolve();
  const timer = projectHistoryTimers.get(project);
  if (timer) {
    clearTimeout(timer);
    projectHistoryTimers.delete(project);
  }
  const map = projectHistoryCache.get(project);
  if (!map) return Promise.resolve();
  return run(["project", "state", "replay_history", "--set"], { project, stdin: JSON.stringify(map) })
    .then(() => {})
    .catch(() => {});
}

if (typeof window !== "undefined") {
  window.addEventListener("brainproxy:flush-project", ((e: CustomEvent<{ project?: string; promises?: Promise<unknown>[] }>) => {
    const p = e.detail?.project;
    if (p) {
      const done = flushProjectHistory(p);
      e.detail?.promises?.push(done);
    }
  }) as EventListener);
}

function persistHistoryToProject(project: string, tab: RepeaterTab, state: SentHistoryState): void {
  if (!project) return;
  const map = projectHistoryCache.get(project) ?? {};
  map[tabHistoryId(tab)] = {
    list: compactSentForStorage(state.list),
    at: state.at,
    draft: state.draft,
  };
  projectHistoryCache.set(project, map);
  const existing = projectHistoryTimers.get(project);
  if (existing) clearTimeout(existing);
  projectHistoryTimers.set(
    project,
    setTimeout(() => {
      projectHistoryTimers.delete(project);
      flushProjectHistory(project);
    }, 650),
  );
}

// Send history survives switching tabs (the tab view remounts), keyed by tab; so does a send
// or race in flight, so its result lands in its tab and Stop stays (replayCalls.ts).
const sentByTab = tabSlot<SentHistoryState>({ list: [], at: -1, draft: null });
const verdictByTab = tabSlot<"reproduced" | "not_reproduced" | null>(null);
const singlePaneByTab = tabSlot<"req" | "resp">("req");

function RepeaterTabView({
  tab,
  grouped,
  setGrouped,
  resetManualBatch,
  authProfiles,
  layoutPrefs,
  updateLayout,
  registerCommit,
}: {
  tab: RepeaterTab;
  grouped: number[];
  setGrouped: (next: number[] | ((cur: number[]) => number[])) => void;
  resetManualBatch: () => void;
  authProfiles: string[];
  layoutPrefs: RepeaterLayoutPrefs;
  updateLayout: (patch: Partial<RepeaterLayoutPrefs>) => void;
  registerCommit: (fn: (() => void) | null) => void;
}) {
  const app = useApp();
  const { project } = app;
  const [raw, setRaw] = useState(tab.raw);
  const [target, setTarget] = useState(tab.target);
  const [notes, setNotes] = useState(tab.notes ?? "");
  const [options, setOptions] = useSendOptions(tab);
  const autoEncode = options.autoEncode;
  const optionsId = useId();
  const [environments, refreshEnvironments] = useEnvironments();
  const environment = chosenEnvironment(options);
  const variable = environment ? firstVariable(`${raw}\n${target}`) : undefined;
  const [sent, setSent] = useTabSlot(sentByTab, tab.key);
  const [verdictBadge] = useTabSlot(verdictByTab, tab.key);
  const [singlePane, setSinglePane] = useTabSlot(singlePaneByTab, tab.key);
  const [actionsRevision, setActionsRevision] = useState(0);
  const [inspectedHop, setInspectedHop] = useState<{ hop: RedirectHop; entry: HistoryEntry } | null>(null);

  // Hydrate persisted snapshot history from `.bpdb` (with one-time legacy localStorage import).
  useEffect(() => {
    let live = true;
    const cur = sentByTab.get(tab.key);
    if (cur.list.length > 0) return;
    ensureProjectHistory(project).then((map) => {
      if (!live) return;
      if (sentByTab.get(tab.key).list.length > 0) return;
      const key = tabHistoryId(tab);
      const fromProject = map[key];
      if (fromProject && fromProject.list.length > 0) {
        sentByTab.update(tab.key, () => fromProject);
        return;
      }
      const legacy = loadLegacyHistory(project, tab);
      if (legacy && legacy.list.length > 0) {
        sentByTab.update(tab.key, () => legacy);
        persistHistoryToProject(project, tab, legacy);
      }
    });
    return () => {
      live = false;
    };
  }, [project, tab.key, tab.id]);

  // Persist snapshot history into `.bpdb` when updated.
  useEffect(() => {
    if (sent.list.length > 0 || sent.draft) {
      persistHistoryToProject(project, tab, sent);
    }
  }, [project, tab.key, tab.id, sent]);

  const current = sent.at >= 0 && sent.at < sent.list.length ? sent.list[sent.at] : undefined;
  const [call] = useTabSlot(replayCalls, tab.key);
  const busy = call != null;
  const racing = busy && call.startsWith("replay-race-");
  const sequencing = busy && call.startsWith("replay-sequence-");
  const [sendMode, setSendMode] = useState<"single" | "seq-single" | "seq-separate" | "parallel">("single");
  const [raceCount, setRaceCount] = useState(() => {
    try {
      return localStorage.getItem(RACE_COUNT) || "20";
    } catch {
      return "20";
    }
  });

  // Popover & pane state
  const [showSendSettings, setShowSendSettings] = useState(false);
  const [showSendMenu, setShowSendMenu] = useState(false);
  const [showTargetPop, setShowTargetPop] = useState(false);
  const [showHelpPop, setShowHelpPop] = useState(false);
  const [showBackHist, setShowBackHist] = useState(false);
  const [showFwdHist, setShowFwdHist] = useState(false);
  const [showRailSettings, setShowRailSettings] = useState(false);
  const [targetDraft, setTargetDraft] = useState(() => parseTargetParts(target || guessTarget(raw, "")));
  const [selState, setSelState] = useState<{
    req: SelectionInfo;
    resp: SelectionInfo;
    active: "req" | "resp";
  }>({
    req: { text: "", start: 0, end: 0, chars: 0, bytes: 0 },
    resp: { text: "", start: 0, end: 0, chars: 0, bytes: 0 },
    active: "req",
  });
  const applyReqSelectionRef = useRef<((replacement: string) => void) | null>(null);

  const sendSettingsBtnRef = useRef<HTMLButtonElement>(null);
  const sendMenuBtnRef = useRef<HTMLButtonElement>(null);
  const targetPopBtnRef = useRef<HTMLButtonElement>(null);
  const helpPopBtnRef = useRef<HTMLButtonElement>(null);
  const backHistBtnRef = useRef<HTMLButtonElement>(null);
  const fwdHistBtnRef = useRef<HTMLButtonElement>(null);
  const railSetBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!showTargetPop) {
      setTargetDraft(parseTargetParts(target || guessTarget(raw, "")));
    }
  }, [target, raw, showTargetPop]);

  // Keep edited request, target, and notes synced to shared tab list.
  const { setRepeater, addReplayEditor } = app;
  const edits = useRef({ raw, target, notes });
  edits.current = { raw, target, notes };
  const commit = useCallback(() => {
    const { raw, target, notes } = edits.current;
    setRepeater((ts) => {
      const cur = ts.find((x) => x.key === tab.key);
      if (!cur || (cur.raw === raw && cur.target === target && (cur.notes ?? "") === notes)) return ts;
      return ts.map((x) => (x.key === tab.key ? { ...x, raw, target, notes } : x));
    });
  }, [tab.key, setRepeater]);
  useEffect(() => {
    registerCommit(commit);
    return () => registerCommit(null);
  }, [registerCommit, commit]);
  useEffect(() => {
    const t = setTimeout(commit, 300);
    return () => clearTimeout(t);
  }, [raw, target, notes, commit]);
  useEffect(() => {
    const remove = addReplayEditor(commit);
    return () => {
      remove();
      commit();
    };
  }, [addReplayEditor, commit]);

  // Environment dict & setter for Custom Actions (available to pre-send / post-response hooks too)
  const activeEnvName = environment || environments?.in_use || "";
  const envDict = useMemo(() => {
    const found = activeEnvName ? findEnvironment(environments, activeEnvName) : undefined;
    const dict: Record<string, string> = {};
    for (const v of found?.variables ?? []) {
      if (!v.secret && v.value !== undefined) dict[v.name] = v.value;
    }
    return dict;
  }, [environments, activeEnvName]);

  const handleSetEnv = useCallback(async (name: string, value: string) => {
    if (!activeEnvName) {
      app.toast("Select an environment in Target settings first to store variables", "error");
      return;
    }
    const built = setArgs(activeEnvName, { ...NEW_VARIABLE, name, value });
    await run(built.args, { project, ...(built.env ? { env: built.env } : {}) });
    refreshEnvironments();
  }, [activeEnvName, app, project, refreshEnvironments]);

  const send = async () => {
    commit();
    setInspectedHop(null);
    let effRaw = raw;
    let effTarget = targetToSend(guessTarget(effRaw, target), environment);
    if (!effTarget) return app.toast("Set a target (scheme://host[:port]) or a Host header", "error");
    const problem = optionsProblem(options);
    if (problem) return app.toast(problem, "error");

    const customActions = loadCustomActions(project);
    if (customActions.some((a) => a.hook === "pre-send")) {
      const preRes = await runCustomActionHook("pre-send", customActions, {
        rawRequest: effRaw,
        rawResponse: responseText(current?.result ?? null),
        target: effTarget,
        env: envDict,
        onSetEnv: handleSetEnv,
        onFetch: createScopedCliFetch(project),
        skipLengthUpdate: options.noUpdateLength || sendsAsTyped(options),
      });
      if (!preRes.ok) {
        return app.toast(`Pre-send action failed: ${preRes.error}`, "error");
      }
      if (preRes.changed) {
        effRaw = preRes.rawRequest;
        if (preRes.target) effTarget = preRes.target;
        setRaw(effRaw);
      }
    }

    setTarget(effTarget);
    const { text: sentText, encoded } = requestToSend(effRaw, { binary: tab.binary, autoEncode, options });
    const labels = activeLabels(options, "http");
    const key = tab.key;
    const id = beginCall(key, "replay-send");
    let entry: Sent;
    try {
      const result = await run<SendResult>(sendArgs(effTarget, options), { stdin: textBytes(sentText, tab.binary), call: id, project });
      entry = { timestamp: Date.now(), raw: effRaw, target: effTarget, sent: sentText, encoded, labels, result, error: null };
      recordLoggerEntry({
        historyId: result?.id ?? null,
        tool: "Repeater",
        url: result?.url || effTarget,
        status: result?.response?.status ?? 0,
        length: result?.response ? bodyText(result.response.body).length : 0,
        durationMs: result?.duration_ms ?? 0,
        inScope: app.isUrlInScope(result?.url || effTarget),
        comment: tab.title ? `Tab: ${tab.title}` : "",
        rawRequest: sentText,
        rawResponse: responseText(result),
      });
      for (const note of result?.http3_notes ?? []) app.toast(`HTTP/3: ${note}`, "info");
    } catch (e: any) {
      entry = { timestamp: Date.now(), raw: effRaw, target: effTarget, sent: sentText, encoded, labels, result: null, error: failureText(e, "http") };
    }
    if (endCall(key, id)) {
      // Branch cleanly when sending from an earlier snapshot index so linear order stays coherent.
      sentByTab.update(key, (s) => {
        const base = s.at >= 0 && s.at < s.list.length - 1 ? s.list.slice(0, s.at + 1) : s.list;
        const nextList = [...base, entry].slice(-MAX_PERSISTED_HIST);
        return { list: nextList, at: nextList.length - 1, draft: null };
      });
      if (layoutPrefs.paneLayout === "single") setSinglePane(() => "resp");

      if (entry.result && customActions.some((a) => a.hook === "post-response")) {
        const postRes = await runCustomActionHook("post-response", customActions, {
          rawRequest: effRaw,
          rawResponse: responseText(entry.result),
          target: effTarget,
          env: envDict,
          onSetEnv: handleSetEnv,
          onFetch: createScopedCliFetch(project),
          skipLengthUpdate: options.noUpdateLength || sendsAsTyped(options),
        });
        if (!postRes.ok) {
          app.toast(`Post-response action failed: ${postRes.error}`, "error");
        } else if (postRes.changed) {
          setRaw(postRes.rawRequest);
          if (postRes.target && postRes.target !== effTarget) setTarget(postRes.target);
        }
      }
    }
  };

  const runSelectedSendRef = useRef<() => void>(() => {});
  useEffect(() => {
    const handleReplaySend = () => {
      if (!busy) runSelectedSendRef.current();
    };
    window.addEventListener("brainproxy:replay:send", handleReplaySend);
    return () => window.removeEventListener("brainproxy:replay:send", handleReplaySend);
  }, [busy]);

  const ranges = useMemo(() => markRanges(normalize(raw), tab.marks), [raw, tab.marks]);

  const [comparing, setComparing] = useState(false);
  const compare = async () => {
    if (tab.finding == null) return;
    if (variable) return app.toast(`Compare with baseline doesn't replace variables (${variable}): write the value in, or choose no environment`, "error");
    const problem = optionsProblem(options);
    if (problem) return app.toast(problem, "error");
    const { text } = requestToSend(raw, { binary: tab.binary, autoEncode, options });
    setComparing(true);
    try {
      const v = await verifyFinding(tab.finding, { stdin: textBytes(text, tab.binary), project });
      if (!v) return;
      const reproduced = v.proof
        ? v.proof.reproduced === true
        : v.differences.evidence_only_with_payload != null
          ? v.differences.evidence_only_with_payload
          : v.differences.summary.length > 0;
      verdictByTab.update(tab.key, () => (reproduced ? "reproduced" : "not_reproduced"));
      app.toast(`Finding #${v.id}: ${verdictLine(v)}`);
      await openVerifyDiff(app, v);
    } catch (e: any) {
      app.toast(e.message, "error");
    } finally {
      setComparing(false);
    }
  };

  const copyCurl = () => {
    const problem = optionsProblem(options);
    if (problem) return app.toast(problem, "error");
    if (variable) app.toast(`The command has ${variable} as typed: variables aren't replaced in it`);
    copyAsCurl(requestToSend(raw, { binary: tab.binary, autoEncode, options }).text, withScheme(guessTarget(raw, target)), tab.binary, app.toast, curlOptions(options));
  };

  const [poc, setPoc] = useState<{ kind: PocKind; source: PocSource } | null>(null);
  const openPoc = (kind: PocKind) => {
    if (variable) app.toast(`The page has ${variable} as typed: variables aren't replaced in it`);
    setPoc({ kind, source: { raw: requestToSend(raw, { binary: tab.binary, autoEncode, options }).text, target: withScheme(guessTarget(raw, target)), binary: tab.binary } });
  };

  const otherHttpTabs = app.repeater.filter((t) => t.key !== tab.key && !t.ws);
  const selectedSet = useMemo(() => new Set([tab.key, ...grouped]), [tab.key, grouped]);
  // Preserve visual tab order so active-tab selection does not jump ahead of earlier tabs in a batch.
  const groupTabs = useMemo(() => app.repeater.filter((t) => !t.ws && selectedSet.has(t.key)), [app.repeater, selectedSet]);
  const groupLines = groupTabs.map((t) => sentRequestLine(t.key === tab.key ? raw : t.raw, autoEncode && !sendsAsTyped(options)));
  const groupMax = groupRaceMax(groupLines, options.http2);
  const groupHttp2 = groupLines.some((line) => racesHttp2(line, options.http2));

  const groupMembers = (list = groupTabs) =>
    list.map((t) => {
      const source = t.key === tab.key ? raw : t.raw;
      return {
        tab: t,
        raw: source,
        to: targetToSend(guessTarget(source, t.key === tab.key ? target : t.target), environment),
        ...requestToSend(source, { binary: t.binary, autoEncode, options }),
      };
    });

  const groupProblem = (members: ReturnType<typeof groupMembers>, what: string): string | null => {
    const to = members[0].to;
    if (!to || members.some((m) => !m.to)) return "Set a target (scheme://host[:port]) or a Host header for every tab";
    const named = environment && groupTargetProblem(members.map((m) => m.to));
    if (named) return named;
    if (!(environment && firstVariable(to))) try {
      const origin = new URL(to).origin;
      const other = members.find((m) => new URL(m.to).origin !== origin);
      if (other) return `${what} must have the same origin: ${origin} and ${new URL(other.to).origin}`;
    } catch {
      return "Set a valid target for every tab";
    }
    if (members.some((m) => replayCalls.get(m.tab.key) != null)) return "A selected tab already has a send running";
    return optionsProblem(options);
  };

  const race = async () => {
    commit();
    setInspectedHop(null);
    const members = groupMembers(groupTabs);
    const n = parseGroupRaceCount(raceCount, members.map((m) => m.text), options.http2);
    if (n == null) return app.toast(`Race takes ${members.length > 1 ? 1 : RACE_MIN} to ${groupMax} copies per tab`, "error");
    const problem = groupProblem(members, "Race tabs");
    if (problem) return app.toast(problem, "error");
    const to = members[0].to;
    setTarget(members.find((m) => m.tab.key === tab.key)?.to ?? to);
    try {
      localStorage.setItem(RACE_COUNT, String(n));
    } catch {}
    const labels = activeLabels(options, "http");
    const id = beginCall(tab.key, "replay-race");
    for (const member of members) if (member.tab.key !== tab.key) replayCalls.update(member.tab.key, () => id);
    let result: RaceResult | null = null;
    let error: string | null = null;
    try {
      result = await run<RaceResult>(raceGroupArgs(to, n, members.length - 1, options), {
        stdin: textBytes(members[0].text, members[0].tab.binary),
        requestFiles: members.slice(1).map((m) => textBytes(m.text, m.tab.binary)),
        call: id,
        project,
      });
    } catch (e: any) {
      error = failureText(e, "race");
      if (Array.isArray(e.data?.results)) result = e.data as RaceResult;
    }
    members.forEach((member, index) => {
      if (!endCall(member.tab.key, id)) return;
      const perTab = result ? raceResultForRequest(result, index) : null;
      const entry: Sent = {
        timestamp: Date.now(),
        raw: member.raw,
        target: member.to,
        sent: member.text,
        encoded: member.encoded,
        labels,
        result: null,
        error,
        ...(perTab ? { race: { result: perTab, open: null } } : {}),
      };
      sentByTab.update(member.tab.key, (s) => {
        const base = s.at >= 0 && s.at < s.list.length - 1 ? s.list.slice(0, s.at + 1) : s.list;
        const nextList = [...base, entry].slice(-MAX_PERSISTED_HIST);
        return { list: nextList, at: nextList.length - 1, draft: null };
      });
      if (member.tab.key === tab.key && perTab) {
        const first = firstOpenable(raceRows(perTab));
        if (first != null) openRaced(first, perTab);
      }
    });
  };

  const sendInOrder = async (over: Connections) => {
    commit();
    setInspectedHop(null);
    const tooFew = sequenceProblem(groupTabs.length);
    if (tooFew) return app.toast(tooFew, "error");
    const members = groupMembers(groupTabs);
    const problem = groupProblem(members, "Tabs sent in order");
    if (problem) return app.toast(problem, "error");
    const to = members[0].to;
    setTarget(members.find((m) => m.tab.key === tab.key)?.to ?? target);
    setSendMode(over === "single" ? "seq-single" : "seq-separate");
    try {
      localStorage.setItem(IN_ORDER_OVER, over);
    } catch {}
    const labels = activeLabels(options, "http");
    const id = beginCall(tab.key, "replay-sequence");
    for (const member of members) if (member.tab.key !== tab.key) replayCalls.update(member.tab.key, () => id);
    let result: SequenceResult | null = null;
    let error: string | null = null;
    try {
      result = await run<SequenceResult>(sequenceArgs(to, over, members.length - 1, options), {
        stdin: textBytes(members[0].text, members[0].tab.binary),
        requestFiles: members.slice(1).map((m) => textBytes(m.text, m.tab.binary)),
        call: id,
        project,
      });
    } catch (e: any) {
      error = failureText(e, "sequence");
      if (Array.isArray(e.data?.results)) result = e.data as SequenceResult;
    }
    const titles = members.map((m) => m.tab.title);
    members.forEach((member, index) => {
      if (!endCall(member.tab.key, id)) return;
      const outcome = result ? tabOutcome(result, index, titles, error ?? undefined) : null;
      const entry: Sent = {
        timestamp: Date.now(),
        raw: member.raw,
        target: member.to,
        sent: member.text,
        encoded: member.encoded,
        labels,
        result: outcome?.result ?? null,
        error: outcome ? outcome.error : error,
        ...(result ? { sequence: { result, index } } : {}),
      };
      sentByTab.update(member.tab.key, (s) => {
        const base = s.at >= 0 && s.at < s.list.length - 1 ? s.list.slice(0, s.at + 1) : s.list;
        const nextList = [...base, entry].slice(-MAX_PERSISTED_HIST);
        return { list: nextList, at: nextList.length - 1, draft: null };
      });
    });
    const stopped = result && result.stopped?.cause !== "cancelled" && stopText(result, titles);
    if (stopped) app.toast(`The group stopped: ${stopped}`, "error");
    if (result?.platform_auth_warning) app.toast(result.platform_auth_warning, "info");
  };

  const openRaced = async (idx: number, result: RaceResult) => {
    const key = tab.key;
    const item = raceRows(result)[idx];
    sentByTab.update(key, (s) => ({ ...s, list: s.list.map((e) => (e.race?.result === result ? { ...e, race: { result, open: idx }, result: null, error: item.error } : e)) }));
    if (!openable(item)) return;
    const patch = (p: Partial<Sent>) => sentByTab.update(key, (s) => ({ ...s, list: patchOpen(s.list, result, idx, p) }));
    try {
      const entry = await run<HistoryEntry>(["history", "show", String(item.id), MAX_BODY], { project });
      patch({ result: entry, error: null });
    } catch (e: any) {
      patch({ error: e.message });
    }
  };

  const jumpToHistory = (nextAt: number) => {
    setInspectedHop(null);
    const maxAt = sent.draft ? sent.list.length : sent.list.length - 1;
    if (nextAt < 0 || nextAt > maxAt) return;
    const curSnap = sent.at >= 0 && sent.at < sent.list.length ? sent.list[sent.at] : null;
    const isDirty = curSnap ? raw !== curSnap.raw || target !== curSnap.target : false;

    setSent((s) => {
      let draft = s.draft;
      if (isDirty) draft = { raw, target };
      return { ...s, at: nextAt, draft };
    });

    if (nextAt === sent.list.length && (isDirty ? { raw, target } : sent.draft)) {
      const d = isDirty ? { raw, target } : sent.draft!;
      setRaw(d.raw);
      if (d.target) setTarget(d.target);
    } else if (nextAt < sent.list.length) {
      setRaw(sent.list[nextAt].raw);
      if (sent.list[nextAt].target) setTarget(sent.list[nextAt].target);
    }
    setShowBackHist(false);
    setShowFwdHist(false);
  };

  const maxStepAt = sent.draft ? sent.list.length : sent.list.length - 1;
  const sendKey = useKeyLabel("replay.send");
  const inOrderDisabled: string | false = busy ? "Sending…" : sequenceProblem(groupTabs.length) ?? false;

  const openOrToggleDrawer = (panel: DrawerPanel) => {
    if (layoutPrefs.drawerDock === "closed") {
      updateLayout({ drawerDock: "tabs", drawerPanel: panel });
    } else if (layoutPrefs.drawerDock === "tabs" && layoutPrefs.drawerPanel === panel) {
      updateLayout({ drawerDock: "closed" });
    } else {
      updateLayout({ drawerPanel: panel });
    }
  };

  const runSelectedSend = () => {
    if (sendMode === "single") {
      void send();
    } else if (sendMode === "seq-single") {
      if (groupTabs.length < 2) {
        app.toast("Add at least 2 HTTP tabs to a group (or select batch tabs in Send ▾) to send in sequence", "error");
        setShowSendMenu(true);
        return;
      }
      void sendInOrder("single");
    } else if (sendMode === "seq-separate") {
      if (groupTabs.length < 2) {
        app.toast("Add at least 2 HTTP tabs to a group (or select batch tabs in Send ▾) to send in sequence", "error");
        setShowSendMenu(true);
        return;
      }
      void sendInOrder("separate");
    } else {
      void race();
    }
  };
  runSelectedSendRef.current = runSelectedSend;

  useActions([
    { ...SEND, disabled: busy ? "Sending…" : false, run: runSelectedSend },
    ...CONNECTIONS.map((over) => ({
      ...IN_ORDER[over],
      disabled: inOrderDisabled,
      run: () => sendInOrder(over),
    })),
    { ...CSRF_POC, run: () => openPoc("csrf") },
    { ...CLICKJACKING_POC, run: () => openPoc("clickjacking") },
    {
      ...STOP,
      title: racing ? "Stop the race" : sequencing ? "Stop the group sent in order" : STOP.title,
      disabled: busy ? false : "Nothing is being sent",
      run: () => stopCall(tab.key, cancelCli),
    },
    { ...INSPECTOR_TOGGLE, run: () => openOrToggleDrawer("inspector") },
    { ...NOTES_TOGGLE, run: () => openOrToggleDrawer("notes") },
    { ...ACTIONS_TOGGLE, run: () => openOrToggleDrawer("actions") },
    { ...HIST_BACK, disabled: sent.at <= 0 ? "At earliest snapshot" : false, run: () => jumpToHistory(sent.at - 1) },
    { ...HIST_FWD, disabled: sent.at >= maxStepAt ? "At latest snapshot" : false, run: () => jumpToHistory(sent.at + 1) },
    {
      id: "replay.flipPane",
      title: "Flip Request / Response pane",
      group: "Replay",
      where: "repeater",
      keys: "Alt+P",
      run: () => setSinglePane((p) => (p === "req" ? "resp" : "req")),
    },
  ]);

  const r = current?.result ?? null;
  const shownResult: SendResult | null = inspectedHop ? inspectedHop.entry : r;
  const respRawStr = responseText(shownResult);
  const note = current ? sentWithNote(current.labels, activeLabels(options, "http")) : null;
  const currentActiveLabels = activeLabels(options, "http");
  const raced = current?.race;
  const line = sentRequestLine(raw, autoEncode && !sendsAsTyped(options));
  const rows = raced ? raceRows(raced.result) : [];
  const summary = raced ? raceSummary(raced.result) : null;
  const partial = raced ? syncNote(raced.result) : null;

  const backItems = useMemo(
    () => (sent.at > 0 ? sent.list.slice(0, Math.min(sent.at, sent.list.length)).map((e, i) => summarizeSnapshot(i, e)).reverse() : []),
    [sent],
  );
  const fwdItems = useMemo(() => {
    const out =
      sent.at >= 0 && sent.at < sent.list.length - 1
        ? sent.list.slice(sent.at + 1).map((e, i) => summarizeSnapshot(sent.at + 1 + i, e))
        : [];
    if (sent.draft && sent.at < sent.list.length) {
      out.push({
        index: sent.list.length,
        timeText: "Draft",
        method: (sent.draft.raw.split(/\s+/, 1)[0] || "REQ").slice(0, 12),
        path: sent.draft.raw.split(/\r?\n/, 1)[0]?.split(/\s+/)[1] || "/",
        statusText: "unsaved",
        bytes: textBytes(sent.draft.raw).length,
        durationMs: null,
      });
    }
    return out;
  }, [sent]);

  // Drag resize for right drawer
  const startDrawerResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = layoutPrefs.drawerWidth;
    const onMove = (ev: MouseEvent) => {
      updateLayout({ drawerWidth: clampDrawerWidth(startWidth + (startX - ev.clientX)) });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const paneSwitcher = (
    <PaneSwitcher
      layout={layoutPrefs.paneLayout}
      onChange={(next) => updateLayout({ paneLayout: next })}
      singlePane={singlePane}
      onFlipSingle={() => setSinglePane((p) => (p === "req" ? "resp" : "req"))}
    />
  );

  const repeaterMsgContext = (isResponse: boolean) => {
    const effTarget = withScheme(guessTarget(raw, target));
    const hid = shownResult?.id ?? current?.result?.id ?? null;
    const reqLine = raw.split(/\r?\n/, 1)[0] ?? "";
    const reqParts = reqLine.trim().split(/\s+/);
    const reqUrl = effTarget ? `${effTarget.replace(/\/$/, "")}${reqParts[1] || "/"}` : reqParts[1] || "";
    return buildMessageContextMenu({
      isResponse,
      mcpConnected: app.mcpConnected,
      mcpHasResponse: Boolean(respRawStr),
      onSendToMcp: (mode) =>
        app.sendToMcp({
          sourceView: "Replay",
          payloadMode: mode,
          method: reqParts[0] || "GET",
          url: reqUrl || effTarget || "unknown",
          statusCode: shownResult?.response?.status ?? null,
          rawRequest: current?.sent ?? raw,
          rawResponse: respRawStr,
          targetOrigin: effTarget,
        }),
      extraTop: tab.finding != null
        ? [{
            label: comparing ? "Comparing with baseline…" : "Compare with baseline",
            disabled: comparing,
            action: () => void compare(),
          }]
        : undefined,
      onSendToOrganiser: (collectionId) =>
        app.sendToOrganiser({
          rawRequest: current?.sent ?? raw,
          rawResponse: respRawStr,
          binary: tab.binary,
          target: effTarget,
          url: reqUrl || undefined,
          tool: "Replay",
          statusCode: shownResult?.response?.status ?? null,
          length: (shownResult?.response as any)?.raw_length ?? null,
          notes,
          historyId: hid,
          collectionId,
        }),
      organiserCollections: app.organiser.collections,
      onSendToFuzzer: () => app.sendToFuzzer({ raw, binary: tab.binary, target: effTarget }),
      onSendToParamMiner: (mode) => app.sendToParamMiner(mode, { raw, binary: tab.binary, target: reqUrl || effTarget }),
      onSendToAuthAnalyzer: () => {
        if (hid) app.sendToAuthAnalyzer(hid);
        else app.toast("Send the request first to test with Auth Analyzer", "error");
      },
      onPassiveScan: () => void runPassiveScan(app.toast),
      onCreateFinding: () =>
        app.newFinding(
          draftFromRequest(raw, effTarget, hid ?? undefined),
        ),
      onCsrfPoc: () => openPoc("csrf"),
      onClickjackingPoc: () => openPoc("clickjacking"),
      onRequestInBrowser: reqUrl ? () => void openUrlInBrowser(reqUrl, app.toast) : undefined,
      onAddHostToScope: effTarget ? () => void updateHostScope(effTarget, "include", app.toast) : undefined,
      onExcludeHostFromScope: effTarget ? () => void updateHostScope(effTarget, "exclude", app.toast) : undefined,
      onRevealInSiteMap: reqUrl
        ? () => {
            app.setTab("target");
            setTimeout(() => dispatchFocusSiteMap({ url: reqUrl, historyId: hid ?? undefined }), 0);
          }
        : undefined,
      onCopyUrl: reqUrl ? () => navigator.clipboard?.writeText(reqUrl).then(() => app.toast("URL copied")) : undefined,
      onCopyAsCurl: () => copyCurl(),
      onSaveItem: () => {
        const fname = defaultItemFilename(reqUrl || effTarget, "replay-item.http");
        downloadTextFile(fname, buildSaveItemContent(current?.sent ?? raw, respRawStr));
        app.toast(`Saved ${fname}`);
      },
    });
  };

  const requestPane = (
    <HttpView
      title="Request"
      value={raw}
      onChange={setRaw}
      binary={tab.binary}
      ranges={ranges}
      target={withScheme(guessTarget(raw, target))}
      onTargetFromUrl={(nextTarget) => setTarget(nextTarget)}
      onSendToDecoder={app.sendToDecoder}
      onSendToComparer={app.sendToComparer}
      contextMenu={() => repeaterMsgContext(false)}
      allowRequestTools={true}
      onToast={app.toast}
      onSelectionChange={(info) =>
        setSelState((s) => ({
          ...s,
          req: info,
          ...(info.chars > 0 ? { active: "req" } : s.resp.chars > 0 ? { active: "resp" } : { active: "req" }),
        }))
      }
      applySelectionRef={applyReqSelectionRef}
      headerExtra={layoutPrefs.paneLayout === "single" ? paneSwitcher : undefined}
    />
  );

  const inspectRedirectHop = async (hop: RedirectHop) => {
    if (hop.id == null) return app.toast("This redirect hop was not recorded in history", "info");
    if (inspectedHop?.hop.id === hop.id) {
      setInspectedHop(null);
      return;
    }
    try {
      const entry = await run<HistoryEntry>(["history", "show", String(hop.id), MAX_BODY], { project });
      setInspectedHop({ hop, entry });
    } catch (e: any) {
      app.toast(e.message, "error");
    }
  };

  const responseView = (
    <HttpView
      isResponse
      title={
        inspectedHop
          ? `Redirect Hop ${inspectedHop.hop.status}`
          : raced?.open != null
          ? `Response #${raced.open + 1} of ${rows.length}`
          : "Response"
      }
      value={respRawStr}
      binary={isBinary(shownResult?.response?.body)}
      placeholder={current?.error ?? (busy ? "Waiting for the response…" : raced ? (raced.open != null ? "Loading the response…" : "Select a response above") : "Send the request to see the response")}
      onSendToDecoder={app.sendToDecoder}
      onSendToComparer={app.sendToComparer}
      contextMenu={() => repeaterMsgContext(true)}
      allowRequestTools={false}
      onToast={app.toast}
      onSelectionChange={(info) =>
        setSelState((s) => ({
          ...s,
          resp: info,
          ...(info.chars > 0 ? { active: "resp" } : s.req.chars > 0 ? { active: "req" } : { active: "resp" }),
        }))
      }
      headerExtra={paneSwitcher}
    />
  );

  const redirectChainBar = r?.redirects?.length ? (
    <div className="redirect-chain-bar">
      <span className="muted">Redirects ({r.redirects.length}):</span>
      {r.redirects.map((hop, idx) => (
        <button
          key={`${hop.status}-${idx}`}
          type="button"
          className={`redirect-hop${inspectedHop?.hop === hop ? " active" : ""}`}
          onClick={() => void inspectRedirectHop(hop)}
          title={`${hop.status} → ${hop.location || hop.url}${hop.duration_ms != null ? ` (${hop.duration_ms} ms)` : ""}${hop.id != null ? ` · History #${hop.id}` : ""}`}
        >
          <span className="s3">{hop.status}</span>
          <span>{hop.location || hop.url}</span>
          {hop.duration_ms != null && <span className="muted">{hop.duration_ms}ms</span>}
        </button>
      ))}
      {inspectedHop && (
        <button type="button" className="btn small" onClick={() => setInspectedHop(null)}>
          Final response
        </button>
      )}
    </div>
  ) : null;

  const responsePane = (
    <div className="col fill">
      {redirectChainBar}
      <div className="fill" style={{ minHeight: 0, display: "flex", flexDirection: "column" }}>
        {raced ? (
          <Split id="repeater-race" dir="col" initial={0.35}>
            <DataTable
              rows={rows}
              columns={RACE_COLUMNS}
              rowKey={(x) => x.idx}
              selected={raced.open}
              onSelect={(x) => openRaced(x.idx, raced.result)}
              rowClass={(x) => (x.differs ? "race-differs" : undefined)}
              initialSort={{ key: "idx", desc: false }}
            />
            {responseView}
          </Split>
        ) : (
          responseView
        )}
      </div>
    </div>
  );

  const envNote = previewNote(
    environments,
    environment,
    [tab.binary ? splitRaw(raw).head : raw, target],
    targetToSend(guessTarget(raw, target), environment),
  );

  const toggleDock = () => updateLayout({ drawerDock: layoutPrefs.drawerDock === "stacked" ? "tabs" : "stacked" });
  const closeDrawer = () => updateLayout({ drawerDock: "closed" });

  return (
    <div className="col fill">
      {!layoutPrefs.headerCollapsed && (
        <div className="toolbar repeater-toolbar">
          {/* Burp-style Send split button + Group send options dropdown */}
          <div className="popover-anchor">
            <div className="send-split">
              <button
                type="button"
                className="btn primary send-split-main"
                disabled={busy}
                onClick={runSelectedSend}
                title={withKey(
                  sendMode === "single"
                    ? "Send (current tab)"
                    : sendMode === "seq-single"
                    ? "Send group in sequence (single connection)"
                    : sendMode === "seq-separate"
                    ? "Send group in sequence (separate connections)"
                    : `Send group in parallel (${plannedTechnique(line, groupHttp2)})`,
                  sendKey,
                )}
              >
                {racing
                  ? "Racing…"
                  : sequencing
                  ? "Sending group…"
                  : busy
                  ? "Sending…"
                  : sendMode === "single"
                  ? "Send"
                  : sendMode === "parallel"
                  ? groupTabs.length > 1
                    ? `Send parallel (${groupTabs.length})`
                    : `Send parallel ×${raceCount || "20"}`
                  : `Send group (${groupTabs.length})`}
              </button>
              <button
                ref={sendMenuBtnRef}
                type="button"
                className={`btn primary send-split-caret${showSendMenu ? " open" : ""}`}
                disabled={busy}
                onClick={() => setShowSendMenu((v) => !v)}
                aria-expanded={showSendMenu}
                aria-haspopup="menu"
                aria-label="Group send options"
                title="Group send options"
              >
                ▾
              </button>
            </div>
            <AnchoredPopover
              open={showSendMenu}
              anchorRef={sendMenuBtnRef}
              onClose={() => setShowSendMenu(false)}
              className="send-mode-popover"
              role="menu"
              ariaLabel="Group send options"
            >
              <div className="send-mode-head">
                <span className="send-mode-help-icon" title="Choose how Send executes: current tab, sequential group, or single-packet parallel race">?</span>
                <span>Group send options</span>
              </div>

              <button
                type="button"
                role="menuitemradio"
                aria-checked={sendMode === "single"}
                className={`send-mode-item${sendMode === "single" ? " selected" : ""}`}
                onClick={() => {
                  setSendMode("single");
                  setShowSendMenu(false);
                }}
              >
                <span className="send-mode-check" aria-hidden="true">{sendMode === "single" ? "✓" : ""}</span>
                <span className="send-mode-label">Send (current tab)</span>
                {sendKey && <span className="send-mode-shortcut">{sendKey}</span>}
              </button>

              <button
                type="button"
                role="menuitemradio"
                aria-checked={sendMode === "seq-single"}
                className={`send-mode-item${sendMode === "seq-single" ? " selected" : ""}`}
                onClick={() => {
                  setSendMode("seq-single");
                  setShowSendMenu(false);
                }}
              >
                <span className="send-mode-check" aria-hidden="true">{sendMode === "seq-single" ? "✓" : ""}</span>
                <span className="send-mode-label">Send group in sequence (single connection)</span>
              </button>

              <button
                type="button"
                role="menuitemradio"
                aria-checked={sendMode === "seq-separate"}
                className={`send-mode-item${sendMode === "seq-separate" ? " selected" : ""}`}
                onClick={() => {
                  setSendMode("seq-separate");
                  setShowSendMenu(false);
                }}
              >
                <span className="send-mode-check" aria-hidden="true">{sendMode === "seq-separate" ? "✓" : ""}</span>
                <span className="send-mode-label">Send group in sequence (separate connections)</span>
              </button>

              <button
                type="button"
                role="menuitemradio"
                aria-checked={sendMode === "parallel"}
                className={`send-mode-item${sendMode === "parallel" ? " selected" : ""}`}
                onClick={() => {
                  setSendMode("parallel");
                  setShowSendMenu(false);
                }}
              >
                <span className="send-mode-check" aria-hidden="true">{sendMode === "parallel" ? "✓" : ""}</span>
                <span className="send-mode-label">Send group in parallel (single-packet attack)</span>
              </button>

              <div className="send-mode-divider" />

              <div className="send-mode-config">
                <div className="popover-field-row">
                  <label className="label" htmlFor={`${optionsId}-race`} title={`Race technique: ${plannedTechnique(line, groupHttp2)}`}>
                    Parallel count
                  </label>
                  <input
                    id={`${optionsId}-race`}
                    className="input mono send-mode-count-input"
                    type="number"
                    min={groupTabs.length > 1 ? 1 : RACE_MIN}
                    max={groupMax}
                    value={raceCount}
                    onChange={(e) => setRaceCount(e.target.value)}
                  />
                  <span className="muted small">{plannedTechnique(line, groupHttp2)}</span>
                </div>

                {otherHttpTabs.length > 0 && (
                  <div className="send-mode-batch">
                    <div className="row spread" style={{ alignItems: "center", marginBottom: 4 }}>
                      <span className="popover-section-title" style={{ margin: 0 }}>
                        Group tabs ({groupTabs.length} selected)
                      </span>
                      {grouped.length > 0 && (
                        <button
                          type="button"
                          className="btn tiny"
                          onClick={() => {
                            resetManualBatch();
                            setGrouped([]);
                          }}
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div className="group-tab-checklist">
                      {otherHttpTabs.map((ot) => (
                        <label key={ot.key} className="check popover-check">
                          <input
                            type="checkbox"
                            checked={grouped.includes(ot.key)}
                            onChange={(e) => {
                              setGrouped((cur) => (e.target.checked ? [...cur, ot.key] : cur.filter((k) => k !== ot.key)));
                            }}
                          />
                          <span className="ellipsis-text">{ot.title}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </AnchoredPopover>
          </div>

          {/* Send Settings Popover */}
          <div className="popover-anchor">
            <button
              ref={sendSettingsBtnRef}
              type="button"
              className={`btn icon-square${currentActiveLabels.length > 0 || showSendSettings ? " on-accent" : ""}`}
              onClick={() => setShowSendSettings((v) => !v)}
              aria-expanded={showSendSettings}
              aria-controls={optionsId}
              title={currentActiveLabels.length > 0 ? `Send Settings (${currentActiveLabels.join(", ")})` : "Send Settings"}
            >
              ⚙
              {currentActiveLabels.length > 0 && <span className="btn-dot" />}
            </button>
            <SendSettingsPopover
              id={optionsId}
              open={showSendSettings}
              anchorRef={sendSettingsBtnRef}
              kind="http"
              options={options}
              set={setOptions}
              authProfiles={authProfiles}
              binary={tab.binary}
              onClose={() => setShowSendSettings(false)}
            />
          </div>

          {/* Cancel always rendered, disabled when idle */}
          <button
            type="button"
            className="btn"
            disabled={!busy}
            onClick={() => stopCall(tab.key, cancelCli)}
            title={
              !busy
                ? "Nothing is sending right now"
                : racing
                ? "Cancel the active race"
                : sequencing
                ? "Cancel the active sequence"
                : "Cancel the request in flight"
            }
          >
            Cancel
          </button>

          {/* Split Back / Forward History Controls (< ▾ | > ▾) */}
          <div className="split-nav" role="group" aria-label="Request history">
            <div className="popover-anchor">
              <div className="seg">
                <button type="button" disabled={sent.at <= 0} onClick={() => jumpToHistory(sent.at - 1)} title="Previous request snapshot">
                  ‹
                </button>
                <button
                  ref={backHistBtnRef}
                  type="button"
                  className="split-arrow"
                  disabled={backItems.length === 0}
                  onClick={() => {
                    setShowFwdHist(false);
                    setShowBackHist((v) => !v);
                  }}
                  title="Back history list"
                  aria-label="Back history list"
                >
                  ▾
                </button>
              </div>
              <AnchoredPopover
                open={showBackHist && backItems.length > 0}
                anchorRef={backHistBtnRef}
                onClose={() => setShowBackHist(false)}
                className="hist-popover"
                role="menu"
                ariaLabel="Back history"
              >
                <div className="popover-head"><span>Back History ({backItems.length})</span></div>
                <div className="hist-list">
                  {backItems.map((h) => (
                    <button key={h.index} type="button" className="hist-row" onClick={() => jumpToHistory(h.index)}>
                      <span className="muted mono">{h.timeText}</span>
                      <span className="method">{h.method}</span>
                      <span className="hist-path mono">{h.path}</span>
                      <span className="tag">{h.statusText}</span>
                      <span className="muted mono">{h.bytes}B</span>
                    </button>
                  ))}
                </div>
              </AnchoredPopover>
            </div>

            <div className="popover-anchor">
              <div className="seg">
                <button type="button" disabled={sent.at >= maxStepAt} onClick={() => jumpToHistory(sent.at + 1)} title="Next request snapshot">
                  ›
                </button>
                <button
                  ref={fwdHistBtnRef}
                  type="button"
                  className="split-arrow"
                  disabled={fwdItems.length === 0}
                  onClick={() => {
                    setShowBackHist(false);
                    setShowFwdHist((v) => !v);
                  }}
                  title="Forward history list"
                  aria-label="Forward history list"
                >
                  ▾
                </button>
              </div>
              <AnchoredPopover
                open={showFwdHist && fwdItems.length > 0}
                anchorRef={fwdHistBtnRef}
                onClose={() => setShowFwdHist(false)}
                className="hist-popover"
                role="menu"
                ariaLabel="Forward history"
              >
                <div className="popover-head"><span>Forward History ({fwdItems.length})</span></div>
                <div className="hist-list">
                  {fwdItems.map((h) => (
                    <button key={h.index} type="button" className="hist-row" onClick={() => jumpToHistory(h.index)}>
                      <span className="muted mono">{h.timeText}</span>
                      <span className="method">{h.method}</span>
                      <span className="hist-path mono">{h.path}</span>
                      <span className="tag">{h.statusText}</span>
                      <span className="muted mono">{h.bytes}B</span>
                    </button>
                  ))}
                </div>
              </AnchoredPopover>
            </div>
          </div>

          <div className="toolbar-end">
            {tab.origin && (
              <button
                type="button"
                className="chip origin-chip"
                onClick={() => {
                  const v = tab.origin!.view;
                  app.setTab(v === "ws" || v === "sse" ? "proxy" : v);
                }}
                title={`Originated from ${tab.origin.label} — click to jump back`}
              >
                ← {tab.origin.label}
              </button>
            )}
            {verdictBadge && (
              <span className={`chip verdict-chip ${verdictBadge === "reproduced" ? "reproduced" : "not-reproduced"}`}>
                {verdictBadge === "reproduced" ? "Reproduced" : "Not reproduced"}
              </span>
            )}
            {note && (
              <span className="tag" title="Sent with different options than active now">
                {note}
              </span>
            )}
            {environment && (
              <span className="chip" title={envNote?.text}>
                Env: {environment}
              </span>
            )}

            {/* Compact Target indicator + Edit Pencil Popover */}
            <div className="popover-anchor">
              <button
                ref={targetPopBtnRef}
                type="button"
                className={`btn target-btn${!targetDraft.valid && !guessTarget(raw, target) ? " warn-border" : ""}`}
                onClick={() => {
                  if (!showTargetPop) setTargetDraft(parseTargetParts(target || guessTarget(raw, "")));
                  setShowTargetPop((v) => !v);
                }}
                aria-expanded={showTargetPop}
                title="Configure Target Host, Port, HTTPS, SNI, and Environment"
              >
                <span className="muted">Target:</span>{" "}
                <span className="mono">{compactTargetLabel(target, raw)}</span>{" "}
                <span aria-hidden>✎</span>
              </button>
              <AnchoredPopover
                open={showTargetPop}
                anchorRef={targetPopBtnRef}
                onClose={() => setShowTargetPop(false)}
                align="right"
                className="target-popover"
                role="dialog"
                ariaLabel="Target configuration"
              >
                <div className="popover-head">
                  <span>Configure Target</span>
                  <button type="button" className="icon-btn tiny" onClick={() => setShowTargetPop(false)} aria-label="Close">×</button>
                </div>
                <div className="popover-section">
                  <div className="popover-field-row">
                    <label className="label" htmlFor={`${optionsId}-tgt-url`}>Target URL</label>
                    <input
                      id={`${optionsId}-tgt-url`}
                      className="input mono"
                      placeholder="https://example.com"
                      value={target}
                      onChange={(e) => {
                        setTarget(e.target.value);
                        setTargetDraft(parseTargetParts(e.target.value));
                      }}
                    />
                  </div>
                  <div className="popover-field-row">
                    <label className="label" htmlFor={`${optionsId}-tgt-host`}>Host</label>
                    <input
                      id={`${optionsId}-tgt-host`}
                      className="input mono"
                      placeholder="example.com"
                      value={targetDraft.host}
                      onChange={(e) => {
                        const next = { ...targetDraft, host: e.target.value };
                        setTargetDraft(next);
                        setTarget(buildTargetUrl(next.scheme, next.host, next.port));
                      }}
                    />
                  </div>
                  <div className="popover-field-row">
                    <label className="label" htmlFor={`${optionsId}-tgt-port`}>Port</label>
                    <input
                      id={`${optionsId}-tgt-port`}
                      className="input mono"
                      placeholder={targetDraft.scheme === "https" ? "443" : "80"}
                      value={targetDraft.port}
                      onChange={(e) => {
                        const next = { ...targetDraft, port: e.target.value };
                        setTargetDraft(next);
                        if (next.host.trim()) {
                          setTarget(buildTargetUrl(next.scheme, next.host, next.port));
                        }
                      }}
                    />
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={targetDraft.scheme === "https"}
                        onChange={(e) => {
                          const scheme: "http" | "https" = e.target.checked ? "https" : "http";
                          const next = { ...targetDraft, scheme };
                          setTargetDraft(next);
                          if (next.host.trim()) {
                            setTarget(buildTargetUrl(scheme, next.host, next.port));
                          }
                        }}
                      />
                      Use HTTPS
                    </label>
                  </div>
                  <div className="popover-field-row">
                    <label className="label" htmlFor={`${optionsId}-tgt-sni`}>SNI</label>
                    <input
                      id={`${optionsId}-tgt-sni`}
                      className="input mono"
                      placeholder="Defaults to host"
                      value={options.sni}
                      onChange={(e) => setOptions({ sni: e.target.value })}
                    />
                  </div>
                  <div className="target-pop-actions">
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        const guessed = guessTarget(raw, "");
                        if (guessed) {
                          setTarget(guessed);
                          setTargetDraft(parseTargetParts(guessed));
                        }
                      }}
                    >
                      Infer from Host header
                    </button>
                  </div>
                </div>
                <div className="popover-section">
                  <div className="popover-section-title">Environment Variables</div>
                  <div className="target-env-wrap">
                    <EnvironmentPicker
                      all={environments}
                      refresh={refreshEnvironments}
                      value={options.environment}
                      onChange={(name) => setOptions({ environment: name })}
                      note={envNote}
                      unavailable={sendsAsTyped(options) ? "Disabled while sending as typed" : undefined}
                    />
                  </div>
                </div>
              </AnchoredPopover>
            </div>

            {/* Help Popover */}
            <div className="popover-anchor">
              <button
                ref={helpPopBtnRef}
                type="button"
                className="icon-btn tiny"
                onClick={() => setShowHelpPop((v) => !v)}
                title="Replay shortcuts and tips"
                aria-label="Replay help"
              >
                ?
              </button>
              <AnchoredPopover
                open={showHelpPop}
                anchorRef={helpPopBtnRef}
                onClose={() => setShowHelpPop(false)}
                align="right"
                className="help-popover"
                role="dialog"
                ariaLabel="Replay help"
              >
                <div className="popover-head">
                  <span>Replay Shortcuts &amp; Tips</span>
                  <button type="button" className="icon-btn tiny" onClick={() => setShowHelpPop(false)} aria-label="Close">×</button>
                </div>
                <div className="popover-section small muted">
                  <div><code>{sendKey || "⌘/Ctrl+Enter"}</code> — Send active request</div>
                  <div><code>⌘/Ctrl+U</code> / <code>⌘/Ctrl+Shift+U</code> — URL encode / decode selection</div>
                  <div><code>⌘/Ctrl+F</code> — Focus message search bar</div>
                  <div>Double-click any tab to rename; drag tabs onto tabs or group chips to organize; right-click for context actions.</div>
                </div>
              </AnchoredPopover>
            </div>
          </div>
        </div>
      )}

      {/* Main Split + Right Sidebar Drawer + Vertical Rail */}
      <div className="repeater-workspace">
        <div className="repeater-panes">
          {layoutPrefs.paneLayout === "single" ? (
            singlePane === "req" ? requestPane : responsePane
          ) : (
            <Split
              id={layoutPrefs.paneLayout === "stack" ? "repeater-stack" : "repeater"}
              dir={layoutPrefs.paneLayout === "stack" ? "col" : "row"}
            >
              {requestPane}
              {responsePane}
            </Split>
          )}
        </div>

        {layoutPrefs.drawerDock !== "closed" && (
          <>
            <div className="drawer-resize" onMouseDown={startDrawerResize} title="Drag to resize sidebar" />
            <aside className="repeater-drawer" style={{ width: layoutPrefs.drawerWidth }} aria-label="Replay side panel">
              {layoutPrefs.drawerDock === "tabs" ? (
                layoutPrefs.drawerPanel === "inspector" ? (
                  <RepeaterInspector
                    requestRaw={raw}
                    onRequestChange={setRaw}
                    responseRaw={respRawStr}
                    target={target}
                    onTargetChange={setTarget}
                    selectedText={selState.active === "resp" && selState.resp.text ? selState.resp.text : selState.req.text}
                    selectionOrigin={selState.active === "resp" && selState.resp.text ? "resp" : "req"}
                    canApplySelection={selState.active === "req" && selState.req.chars > 0}
                    onApplySelection={(rep) => applyReqSelectionRef.current?.(rep)}
                    skipLengthUpdate={options.noUpdateLength || sendsAsTyped(options)}
                    dockLayout="tabs"
                    onToggleDock={toggleDock}
                    onClose={closeDrawer}
                  />
                ) : layoutPrefs.drawerPanel === "notes" ? (
                  <RepeaterNotes
                    notes={notes}
                    onChange={setNotes}
                    tabTitle={tab.title}
                    onToast={app.toast}
                    dockLayout="tabs"
                    onToggleDock={toggleDock}
                    onClose={closeDrawer}
                  />
                ) : (
                  <RepeaterCustomActions
                    project={project}
                    requestRaw={raw}
                    responseRaw={respRawStr}
                    onRequestChange={setRaw}
                    target={target}
                    onTargetChange={setTarget}
                    env={envDict}
                    onSetEnv={handleSetEnv}
                    skipLengthUpdate={options.noUpdateLength || sendsAsTyped(options)}
                    onActionsChange={() => setActionsRevision((v) => v + 1)}
                    dockLayout="tabs"
                    onToggleDock={toggleDock}
                    onClose={closeDrawer}
                  />
                )
              ) : (
                <div className="drawer-stacked-col">
                  <div className="drawer-stack-slot">
                    <RepeaterInspector
                      requestRaw={raw}
                      onRequestChange={setRaw}
                      responseRaw={respRawStr}
                      target={target}
                      onTargetChange={setTarget}
                      selectedText={selState.active === "resp" && selState.resp.text ? selState.resp.text : selState.req.text}
                      selectionOrigin={selState.active === "resp" && selState.resp.text ? "resp" : "req"}
                      canApplySelection={selState.active === "req" && selState.req.chars > 0}
                      onApplySelection={(rep) => applyReqSelectionRef.current?.(rep)}
                      skipLengthUpdate={options.noUpdateLength || sendsAsTyped(options)}
                      dockLayout="stacked"
                      onToggleDock={toggleDock}
                      onClose={closeDrawer}
                    />
                  </div>
                  <div className="drawer-stack-slot">
                    <RepeaterNotes
                      notes={notes}
                      onChange={setNotes}
                      tabTitle={tab.title}
                      onToast={app.toast}
                      dockLayout="stacked"
                      onToggleDock={toggleDock}
                    />
                  </div>
                  <div className="drawer-stack-slot">
                    <RepeaterCustomActions
                      project={project}
                      requestRaw={raw}
                      responseRaw={respRawStr}
                      onRequestChange={setRaw}
                      target={target}
                      onTargetChange={setTarget}
                      env={envDict}
                      onSetEnv={handleSetEnv}
                      skipLengthUpdate={options.noUpdateLength || sendsAsTyped(options)}
                      onActionsChange={() => setActionsRevision((v) => v + 1)}
                      dockLayout="stacked"
                      onToggleDock={toggleDock}
                    />
                  </div>
                </div>
              )}
            </aside>
          </>
        )}

        {/* Right Edge Rail */}
        <nav className="repeater-rail" aria-label="Replay sidebar rail">
          <button
            type="button"
            className={`rail-btn${layoutPrefs.drawerDock !== "closed" && (layoutPrefs.drawerDock === "stacked" || layoutPrefs.drawerPanel === "inspector") ? " on" : ""}`}
            onClick={() => openOrToggleDrawer("inspector")}
            title="Toggle Inspector"
          >
            <span className="rail-icon" aria-hidden>
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="2" y="2" width="12" height="12" rx="2" />
                <line x1="10" y1="2" x2="10" y2="14" />
              </svg>
            </span>
            <span className="rail-label">Inspector</span>
          </button>
          <button
            type="button"
            className={`rail-btn${layoutPrefs.drawerDock !== "closed" && (layoutPrefs.drawerDock === "stacked" || layoutPrefs.drawerPanel === "notes") ? " on" : ""}`}
            onClick={() => openOrToggleDrawer("notes")}
            title="Toggle Notes"
          >
            <span className="rail-icon" aria-hidden>
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M3 2h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
                <line x1="5" y1="5" x2="11" y2="5" />
                <line x1="5" y1="8" x2="11" y2="8" />
                <line x1="5" y1="11" x2="9" y2="11" />
              </svg>
            </span>
            <span className="rail-label">
              Notes
              {notes.trim().length > 0 && <span className="rail-dot" />}
            </span>
          </button>
          <button
            type="button"
            className={`rail-btn${layoutPrefs.drawerDock !== "closed" && (layoutPrefs.drawerDock === "stacked" || layoutPrefs.drawerPanel === "actions") ? " on" : ""}`}
            onClick={() => openOrToggleDrawer("actions")}
            title="Toggle Custom Actions"
          >
            <span className="rail-icon" aria-hidden>
              <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
                <path d="M9 1.5L3 8.5h5l-1 6 6-7H8l1-6z" />
              </svg>
            </span>
            <span className="rail-label">
              Custom actions
              {actionsRevision >= 0 && loadCustomActions(project).some((a) => a.hook && a.hook !== "manual") && <span className="rail-dot" />}
            </span>
          </button>

          <div className="rail-spacer" />

          <div className="rail-bottom">
            <div className="popover-anchor">
              <button
                ref={railSetBtnRef}
                type="button"
                className={`rail-gear${showRailSettings ? " on" : ""}`}
                onClick={() => setShowRailSettings((v) => !v)}
                title="Sidebar layout settings"
                aria-label="Sidebar layout settings"
              >
                ⚙
              </button>
            <AnchoredPopover
              open={showRailSettings}
              anchorRef={railSetBtnRef}
              onClose={() => setShowRailSettings(false)}
              preferSide="left"
              className="rail-settings-popover"
              role="dialog"
              ariaLabel="Sidebar layout settings"
            >
              <div className="popover-section-title">Drawer View Mode</div>
              <label className="check popover-check">
                <input
                  type="radio"
                  name="drawer-dock"
                  checked={layoutPrefs.drawerDock === "tabs"}
                  onChange={() => updateLayout({ drawerDock: "tabs" })}
                />
                Tabbed drawer (single panel)
              </label>
              <label className="check popover-check">
                <input
                  type="radio"
                  name="drawer-dock"
                  checked={layoutPrefs.drawerDock === "stacked"}
                  onChange={() => updateLayout({ drawerDock: "stacked" })}
                />
                Stacked drawer (Inspector + Notes + Actions)
              </label>
              <div className="rail-settings-btns">
                <button type="button" className="btn small" onClick={() => { updateLayout({ drawerWidth: 360 }); setShowRailSettings(false); }}>
                  Reset width
                </button>
                <button type="button" className="btn small" onClick={() => { closeDrawer(); setShowRailSettings(false); }}>
                  Hide drawer
                </button>
              </div>
            </AnchoredPopover>
          </div>
        </div>
      </nav>
      </div>

      {/* Compact Repeater Status Footer (no telemetry/memory) */}
      <footer className="repeater-footer">
        <span className="footer-status">
          <span className={`footer-dot${busy ? " busy" : current?.error ? " err" : ""}`} />
          {racing
            ? `Racing ${groupTabs.length} tab${groupTabs.length > 1 ? "s" : ""}…`
            : sequencing
            ? `Sending ${groupTabs.length} tabs in order…`
            : busy
            ? "Sending…"
            : current?.error
            ? current.error
            : "Ready"}
        </span>

        {!!current?.encoded && (
          <span className="tag">{current.encoded} URL-encoded</span>
        )}
        {raced && summary && (
          <span className="tag" title={partial ?? undefined}>
            race ×{raced.result.race} · {techniqueLabel(raced.result.sync)}
            {summary.spread != null ? ` · spread ${summary.spread} ms` : ""}
          </span>
        )}
        {current?.sequence && (
          <span className="tag" title={sequenceSummary(current.sequence.result)}>
            {sequenceTag(current.sequence.result, current.sequence.index)}
          </span>
        )}
        {currentActiveLabels.length > 0 && (
          <span className="footer-opts muted">{currentActiveLabels.join(" · ")}</span>
        )}

        <div className="footer-right">
          {(selState.active === "resp" ? selState.resp.chars : selState.req.chars) > 0 && (
            <span className="muted mono">
              Sel {selState.active === "resp" ? `${selState.resp.chars}c / ${selState.resp.bytes}B` : `${selState.req.chars}c / ${selState.req.bytes}B`}
            </span>
          )}
          {shownResult?.response && (
            <div className="footer-resp-meta">
              <span
                className={`http-status-pill tone-${httpStatusTone(shownResult.response.status)}`}
                title={`HTTP ${formatHttpStatus(shownResult.response.status, shownResult.response.reason)}`}
              >
                {formatHttpStatus(shownResult.response.status, shownResult.response.reason)}
              </span>
              <span className="muted mono">
                {shownResult.response.body.length ?? textBytes(bodyText(shownResult.response.body), isBinary(shownResult.response.body)).length} bytes · {shownResult.duration_ms} ms · {shownResult.id != null ? `#${shownResult.id}` : "not recorded"}
                {shownResult.stream ? ` · ${readSummary(shownResult.stream)}` : ""}
              </span>
            </div>
          )}
        </div>
      </footer>

      {poc && <PocDialog kind={poc.kind} source={poc.source} close={() => setPoc(null)} />}
    </div>
  );
}
