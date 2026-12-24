// App-wide state: the open project, the active tool tab, cross-tool "send to" actions,
// and toasts. Each view keeps its own data and fetches it through api.ts.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cancelCli, run } from "./api";
import type { FindingDraft } from "./views/manualFinding";
import type { Mark } from "./views/payloadMarks";
import { proxyControl, type ProxyControl } from "./views/proxyPort";
import { clearReplayTabs } from "./views/replayCalls";
import type { ReplayOptions } from "./views/replayOptions";
import type { WsOut } from "./views/ws";
import {
  INBOX_FOLDER_ID,
  LIST_ARGS,
  NEWER,
  closingSaves,
  defaultReplayFolders,
  fromSaved,
  mergeNote,
  newerFormat,
  revisions,
  saver,
  toSaved,
  withIds,
  type ReplayFolder,
} from "./views/replayTabs";
import type { HistoryPick } from "./views/trafficActions";
import type { MenuItem } from "./ui/Menu";
import {
  INBOX_COLLECTION_ID,
  addOrganiserItem,
  defaultOrganiserState,
  normalizeOrganiserState,
  type OrganiserCollection,
  type OrganiserItemInput,
  type OrganiserState,
} from "./views/organiser.ts";
import { appendFeedEvent, inferEventSource, type FeedEvent } from "./views/feedEvents.ts";
import type { ParamMinerMode, ParamMinerConfig } from "./views/paramMinerEngine.ts";
import { EMPTY_UI_PREFS, normalizeUiPrefs, type TablePref, type UiPrefs } from "./ui/tablePrefs";
import {
  EMPTY_TARGET_SCOPE,
  SCOPE_CHANGED,
  hasActiveScopeRules,
  isUrlInTargetScope,
  normalizeTargetScope,
  type TargetScopeData,
} from "./views/scopeMatcher";
import {
  DEFAULT_MCP_PROMPT_DRAFT,
  DEFAULT_MCP_TARGET_SETTINGS,
  MCP_TARGET_STORAGE_KEY,
  buildOriginOpenHint,
  computeInboxItemFingerprint,
  projectBaseName,
  resolveEffectiveMcpProject,
  slugFolderId,
  type McpAgentBatch,
  type McpInboxInput,
  type McpInboxItem,
  type McpPromptDraft,
  type McpTargetSettings,
} from "./views/mcpHelpers.ts";

export interface BackupConfig {
  enabled: boolean;
  intervalMinutes: number;
  inScopeOnly: boolean;
  showProgressDialog: boolean;
  deleteOnCleanShutdown: boolean;
  lastBackupAt: string | null;
  lastBackupBytes: number | null;
}

export const DEFAULT_BACKUP_CONFIG: BackupConfig = {
  enabled: false,
  intervalMinutes: 30,
  inScopeOnly: false,
  showProgressDialog: true,
  deleteOnCleanShutdown: true,
  lastBackupAt: null,
  lastBackupBytes: null,
};

export type Tab =
  | "dashboard"
  | "target"
  | "proxy"
  | "repeater"
  | "authAnalyzer"
  | "organiser"
  | "logger"
  | "fuzzer"
  | "scanner"
  | "access"
  | "findings"
  | "oob"
  | "workflow"
  | "mcp"
  | "decoder"
  | "comparer"
  | "sequencer"
  | "paramMiner"
  | "settings";

export interface HandoffOrigin {
  view: "proxy" | "target" | "findings" | "fuzzer" | "ws" | "sse";
  label: string;
}

/** A request handed from one tool to another: raw HTTP text plus where to send it. */
export interface Handoff {
  raw: string;
  target: string; // scheme://host[:port]
  title?: string;
  /** `raw` holds a binary body, one char per byte (see `bodyText`); send it with `textBytes(raw, true)`. */
  binary?: boolean;
  /** A WebSocket handshake: Replay opens it in WebSocket mode with these messages to send. */
  ws?: WsOut[];
  /** Parts of `raw` Replay highlights: a finding's payload (see payloadMarks.ts). */
  marks?: Mark[];
  /** The finding the request is the attack of: Replay can compare it with its baseline. */
  finding?: number;
  /** Send options (HTTP/2, as typed, SNI, ...); missing means the CLI's defaults. */
  options?: Partial<ReplayOptions>;
  /** Accent color preset or hex value shown on the Replay tab. */
  color?: string;
  /** Group name for organizing Replay tabs within a folder. */
  group?: string;
  /** Folder id (defaults to "inbox") for organizing Replay tabs and groups. */
  folder?: string;
  /** Per-tab persistent notes. */
  notes?: string;
  /** Session-only origin badge so Replay can jump back to where the request came from. */
  origin?: HandoffOrigin;
}

export interface RepeaterTab extends Handoff {
  key: number;
  /** Stays the same wherever the tab is open (saved with it), so changes made elsewhere merge by it. */
  id?: string;
  title: string;
  /** A WebSocket tab's Listen seconds and Until regex. */
  wsWait?: number;
  wsUntil?: string;
  historyId?: number | null;
}

/** Live response fetched by MCP replay_send / replay_share_batch so Replay tab panes show it immediately. */
export interface McpReplayTabResponse {
  timestamp: number;
  url: string;
  status: number;
  reason?: string;
  headers: string[];
  body: string;
  duration_ms: number;
  historyId?: number | null;
  rawRequest: string;
  target: string;
  error?: string | null;
}

interface Toast {
  id: number;
  text: string;
  kind: "info" | "error";
  /** Runs when the toast is clicked. */
  onClick?: () => void;
}

/** An open temporary project: deleted when the user discards it. Not RAM-backed where the OS has no RAM folder. */
export interface TempInfo {
  ramBacked: boolean;
}

interface State {
  project: string;
  /** Set when the project is temporary. */
  temp: TempInfo | null;
  /** Saves a temporary project to a file the user picks, then switches to it. */
  saveAs: () => Promise<void>;
  /**
   * Saves Replay's tabs (and folders) to the project now instead of after the usual pause.
   */
  flushReplayTabs: () => Promise<void>;
  /** Flushes all pending project workspace saves (Replay, Organiser, Feed, Comparer) into .bpdb. */
  flushAllProjectData: () => Promise<void>;
  /** Removes the sibling .backup file on clean shutdown when configured. */
  cleanupBackupOnQuit: () => Promise<void>;
  tab: Tab;
  setTab: (t: Tab) => void;
  /** Sidebar tabs currently showing the circling neon-blue send-to glow (value increments per send). */
  glowingTabs: Partial<Record<Tab, number>>;
  /** Triggers the circling neon-blue sidebar glow for a destination tab when not currently active. */
  pulseTab: (t: Tab) => void;
  dashboardSub: "dash" | "scan" | "findings";
  setDashboardSub: (sub: "dash" | "scan" | "findings") => void;
  repeater: RepeaterTab[];
  setRepeater: (f: (tabs: RepeaterTab[]) => RepeaterTab[]) => void;
  replayFolders: ReplayFolder[];
  setReplayFolders: (f: (folders: ReplayFolder[]) => ReplayFolder[]) => void;
  replayActiveFolder: string;
  setReplayActiveFolder: (folderId: string) => void;
  /**
   * An open Replay editor's way to pass its text up at once (it does so 300 ms after typing
   * otherwise), called before Replay's tabs are saved on close. Returns the undo.
   */
  addReplayEditor: (commit: () => void) => () => void;
  repeaterActive: number;
  setRepeaterActive: (key: number) => void;
  sendToRepeater: (h: Handoff) => void;
  organiser: OrganiserState;
  setOrganiser: (f: (cur: OrganiserState) => OrganiserState) => void;
  sendToOrganiser: (h: OrganiserItemInput) => void;
  fuzzerInput: Handoff | null;
  sendToFuzzer: (h: Handoff) => void;
  /** Requests handed to Access to test as other users; a new array each time. */
  accessInput: HistoryPick[] | null;
  sendToAccess: (picks: HistoryPick[]) => void;
  /** A job to show in Scans › Tasks; a new object each time, so the same job can be shown again. */
  jobFocus: { id: number } | null;
  showJob: (id: number) => void;
  comparer: string[];
  sendToComparer: (text: string) => void;
  setComparer: (items: string[]) => void;
  decoderInput: { text: string; key: number } | null;
  sendToDecoder: (text: string) => void;
  authAnalyzerInput: { historyId: number; key: number } | null;
  sendToAuthAnalyzer: (historyId: number) => void;
  /** A finding being written up by hand; Findings shows its form while one is set. */
  findingDraft: FindingDraft | null;
  /** Opens Findings with the "New finding" form, prefilled from `d` (null closes it). */
  newFinding: (d: FindingDraft | null) => void;
  toasts: Toast[];
  toast: (text: string, kind?: Toast["kind"], onClick?: () => void) => void;
  /** The guided scan on the Overview, opened on request (it also shows by itself until a project has a scan). */
  wizardOpen: boolean;
  openWizard: (open: boolean) => void;
  /** Import API, opened in the Site map from elsewhere (the guided API scan) with the definition typed there. */
  apiImport: { source: string; graphql: boolean; key: number } | null;
  openApiImport: (source: string, graphql: boolean) => void;
  /** Proxy › Traffic, opened from elsewhere showing one source's requests (an import's). */
  traffic: { source: string; key: number } | null;
  openTraffic: (source: string) => void;
  /** Finding ID to focus when jumping into Findings from the Feed overlay. */
  focusFinding: { id: number; key: number } | null;
  openFinding: (id: number) => void;
  /** Param Miner attack modal and launch state */
  paramMinerModal: { open: boolean; mode: ParamMinerMode; targetUrl: string; raw?: string; targetOrigin?: string } | null;
  openParamMinerModal: (mode: ParamMinerMode, targetUrl: string, raw?: string, targetOrigin?: string) => void;
  closeParamMinerModal: () => void;
  paramMinerShowDialog: boolean;
  setParamMinerShowDialog: (show: boolean) => void;
  sendToParamMiner: (mode: ParamMinerMode, handoff: Handoff) => void;
  paramMinerLaunchTrigger: { mode: ParamMinerMode; targetUrl: string; raw?: string; targetOrigin?: string; config?: ParamMinerConfig; key: number } | null;
  triggerParamMinerLaunch: (payload: { mode: ParamMinerMode; targetUrl: string; raw?: string; targetOrigin?: string; config?: ParamMinerConfig }) => void;
  /** Feed overlay (All Issues & Event Log) state and recorded app events. */
  feedOpen: boolean;
  setFeedOpen: (open: boolean) => void;
  feedTab: "issues" | "events";
  setFeedTab: (tab: "issues" | "events") => void;
  openFeed: (tab?: "issues" | "events") => void;
  feedEvents: FeedEvent[];
  recordFeedEvent: (event: Omit<FeedEvent, "id" | "time"> & { id?: string; time?: string }) => void;
  clearFeedEvents: () => void;
  /** Project automatic backup configuration and actions. */
  backupConfig: BackupConfig;
  backupPath: string;
  backupExists: boolean;
  backupRunning: boolean;
  backupProgressVisible: boolean;
  updateBackupConfig: (patch: Partial<BackupConfig>) => Promise<void>;
  runBackupNow: (opts?: { showDialog?: boolean; silent?: boolean }) => Promise<void>;
  /** The proxy the app started in this project (stopped when it closes); pass it to proxyPort.ts's helpers. */
  proxy: ProxyControl;
  /** Per-project persisted UI preferences (table column order/widths/visibility/sort & view filters). */
  uiPrefs: UiPrefs;
  uiPrefsLoaded: boolean;
  getTablePref: (id: string) => TablePref | undefined;
  setTablePref: (id: string, patch: Partial<TablePref> | ((cur: TablePref) => TablePref)) => void;
  resetTablePref: (id: string) => void;
  getViewPref: <T extends Record<string, unknown>>(id: string) => Partial<T> | undefined;
  setViewPref: (id: string, patch: Record<string, unknown>) => void;
  /** Unified Burp-style Target Scope shared across all views. */
  targetScope: TargetScopeData;
  hasScopeRules: boolean;
  refreshTargetScope: () => Promise<void>;
  isUrlInScope: (urlOrHost: string) => boolean;
  /** Live pending MCP approval count displayed as a sidebar badge. */
  mcpPendingCount: number;
  setMcpPendingCount: (count: number) => void;
  /** Whether the MCP server is currently running/connected (gates Send to MCP context menu). */
  mcpConnected: boolean;
  setMcpConnected: (connected: boolean) => void;
  /** Live client connection state: stopped, waiting (listening with no client), or connected. */
  mcpConnectionStatus: "stopped" | "waiting" | "connected";
  setMcpConnectionStatus: (status: "stopped" | "waiting" | "connected") => void;
  /** Name of the most recently active connected AI client, if any. */
  mcpActiveClient: string | null;
  setMcpActiveClient: (name: string | null) => void;
  /** Global MCP Inbox target DB preference ("project" or "shared") persisted across project switches. */
  mcpTargetSettings: McpTargetSettings;
  setMcpTargetSettings: (next: McpTargetSettings) => void;
  /** The single effective DB path used for MCP Inbox persistence and client config snippets. */
  effectiveMcpProject: string;
  /** Reloads workspace.mcp_inbox from the currently selected effectiveMcpProject DB. */
  reloadMcpInbox: () => Promise<void>;
  /** Shared MCP Inbox queue fed by right-click "Send to MCP / AI" across all views. */
  mcpInbox: McpInboxItem[];
  setMcpInbox: (f: (cur: McpInboxItem[]) => McpInboxItem[]) => void;
  sendToMcp: (input: McpInboxInput | McpInboxInput[]) => void;
  /** Shared live prompt composer state for MCP › Inbox. */
  mcpPromptDraft: McpPromptDraft;
  setMcpPromptDraft: (f: (cur: McpPromptDraft) => McpPromptDraft) => void;
  /** Signal counter telling McpView to switch directly to the Inbox sub-tab. */
  mcpFocusInboxKey: number;
  openMcpInbox: () => void;
  /** Agent-created Replay / Organiser folder batches supporting one-click Undo. */
  mcpBatches: McpAgentBatch[];
  recordMcpBatch: (batch: McpAgentBatch) => void;
  undoMcpBatch: (batchId: string) => void;
  /** Adds request tabs into a Replay folder (find-or-create) with unique tab keys. */
  addReplayTabsInFolder: (
    folderName: string,
    tabs: Omit<RepeaterTab, "key" | "folder">[],
  ) => { folderId: string; folderName: string; createdFolder: boolean; tabKeys: number[] };
  /** Latest live responses written back into Replay tabs from MCP replay_send. */
  replayTabResponses: Record<number, McpReplayTabResponse>;
  recordReplayTabResponse: (tabKey: number, resp: McpReplayTabResponse) => void;
}

const Ctx = createContext<State | null>(null);

/** How long Replay's tabs stay unchanged before they are saved to the project. */
const SAVE_TABS_AFTER_MS = 1000;
/** How often Replay's tabs are checked for changes made elsewhere, while Replay is shown. */
const REPLAY_POLL_MS = 2000;

// Replay tabs being saved by projects that just closed; one opened again reads its tabs after.
const closing = closingSaves();

export function useApp(): State {
  const s = useContext(Ctx);
  if (!s) throw new Error("useApp outside AppProvider");
  return s;
}

export function useOptionalApp(): State | null {
  return useContext(Ctx);
}

export function AppProvider({
  project,
  temp,
  saveAs,
  notice,
  children,
}: {
  project: string;
  temp: TempInfo | null;
  saveAs: () => Promise<void>;
  /** Toasted once when the project opens, e.g. what Save as… couldn't take along. */
  notice?: string;
  children: ReactNode;
}) {
  const [tabState, setTabState] = useState<Tab>("dashboard");
  const [dashboardSub, setDashboardSub] = useState<"dash" | "scan" | "findings">("dash");
  const [glowingTabs, setGlowingTabs] = useState<Partial<Record<Tab, number>>>({});
  const resolveSidebarTab = useCallback((t: Tab): Tab => (t === "scanner" || t === "findings" ? "dashboard" : t), []);
  const setTab = useCallback(
    (t: Tab) => {
      const navTarget = resolveSidebarTab(t);
      if (t === "scanner") {
        setTabState("dashboard");
        setDashboardSub("scan");
      } else if (t === "findings") {
        setTabState("dashboard");
        setDashboardSub("findings");
      } else {
        setTabState(t);
      }
      setGlowingTabs((prev) => {
        if (!prev[navTarget]) return prev;
        const next = { ...prev };
        delete next[navTarget];
        return next;
      });
    },
    [resolveSidebarTab],
  );
  const tab = tabState;
  const tabRef = useRef<Tab>(tab);
  tabRef.current = tab;
  const pulseTab = useCallback(
    (t: Tab) => {
      const navTarget = resolveSidebarTab(t);
      if (tabRef.current === navTarget) return;
      setGlowingTabs((prev) => ({ ...prev, [navTarget]: (prev[navTarget] ?? 0) + 1 }));
    },
    [resolveSidebarTab],
  );
  const [repeater, setRepeaterState] = useState<RepeaterTab[]>([]);
  const [repeaterActive, setRepeaterActiveState] = useState(0);
  const [replayFolders, setReplayFoldersState] = useState<ReplayFolder[]>(() => defaultReplayFolders());
  const [replayActiveFolder, setReplayActiveFolderState] = useState<string>(INBOX_FOLDER_ID);
  const [organiser, setOrganiserState] = useState<OrganiserState>(() => defaultOrganiserState());
  const [fuzzerInput, setFuzzerInput] = useState<Handoff | null>(null);
  const [accessInput, setAccessInput] = useState<HistoryPick[] | null>(null);
  const [jobFocus, setJobFocus] = useState<{ id: number } | null>(null);
  const [comparer, setComparerState] = useState<string[]>([]);
  const comparerRef = useRef<string[]>([]);
  const comparerLoadedRef = useRef(false);
  const comparerSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [decoderInput, setDecoderInput] = useState<{ text: string; key: number } | null>(null);
  const [findingDraft, setFindingDraft] = useState<FindingDraft | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [apiImport, setApiImport] = useState<State["apiImport"]>(null);
  const [traffic, setTraffic] = useState<State["traffic"]>(null);
  const [focusFinding, setFocusFinding] = useState<State["focusFinding"]>(null);
  const [feedOpen, setFeedOpen] = useState(false);
  const [feedTab, setFeedTab] = useState<"issues" | "events">("issues");
  const feedStorageKey = `brainproxy.feed.events.v1:${project || "_default"}`;
  const [feedEvents, setFeedEvents] = useState<FeedEvent[]>([]);
  const feedEventsRef = useRef<FeedEvent[]>([]);
  const feedLoadedRef = useRef(false);
  const feedSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [backupConfig, setBackupConfigState] = useState<BackupConfig>(() => ({ ...DEFAULT_BACKUP_CONFIG }));
  const backupConfigRef = useRef<BackupConfig>(backupConfig);
  backupConfigRef.current = backupConfig;
  const [backupPath, setBackupPath] = useState<string>("");
  const [backupExists, setBackupExists] = useState<boolean>(false);
  const [backupRunning, setBackupRunning] = useState<boolean>(false);
  const [backupProgressVisible, setBackupProgressVisible] = useState<boolean>(false);
  const backupRunningRef = useRef(false);
  const [uiPrefs, setUiPrefsState] = useState<UiPrefs>(() => ({ ...EMPTY_UI_PREFS }));
  const [uiPrefsLoaded, setUiPrefsLoaded] = useState<boolean>(false);
  const uiPrefsRef = useRef<UiPrefs>({ ...EMPTY_UI_PREFS });
  const uiPrefsLoadedRef = useRef(false);
  const uiPrefsSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [targetScope, setTargetScope] = useState<TargetScopeData>(() => ({ ...EMPTY_TARGET_SCOPE }));
  const targetScopeRef = useRef<TargetScopeData>(targetScope);
  targetScopeRef.current = targetScope;
  const [mcpPendingCount, setMcpPendingCount] = useState(0);
  const [mcpConnected, setMcpConnected] = useState(true);
  const mcpConnectedRef = useRef(mcpConnected);
  mcpConnectedRef.current = mcpConnected;
  const [mcpConnectionStatus, setMcpConnectionStatus] = useState<"stopped" | "waiting" | "connected">("waiting");
  const [mcpActiveClient, setMcpActiveClient] = useState<string | null>(null);
  const [mcpTargetSettings, setMcpTargetSettingsState] = useState<McpTargetSettings>(() => {
    try {
      const raw = localStorage.getItem(MCP_TARGET_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<McpTargetSettings>;
        return {
          mode: parsed.mode === "shared" ? "shared" : "project",
          sharedProjectPath: typeof parsed.sharedProjectPath === "string" ? parsed.sharedProjectPath : "",
        };
      }
    } catch {}
    return DEFAULT_MCP_TARGET_SETTINGS;
  });
  const mcpTargetSettingsRef = useRef<McpTargetSettings>(mcpTargetSettings);
  const setMcpTargetSettings = useCallback((next: McpTargetSettings) => {
    const clean: McpTargetSettings = {
      mode: next.mode === "shared" && next.sharedProjectPath.trim() ? "shared" : "project",
      sharedProjectPath: next.sharedProjectPath.trim(),
    };
    mcpTargetSettingsRef.current = clean;
    setMcpTargetSettingsState(clean);
    try {
      localStorage.setItem(MCP_TARGET_STORAGE_KEY, JSON.stringify(clean));
    } catch {}
  }, []);
  const effectiveMcpProject = useMemo(
    () => resolveEffectiveMcpProject(project, mcpTargetSettings),
    [mcpTargetSettings, project],
  );
  const mcpInboxStorageKey = `brainproxy.mcp_inbox.v1:${effectiveMcpProject || "_default"}`;
  const [mcpInbox, setMcpInboxState] = useState<McpInboxItem[]>([]);
  const mcpInboxRef = useRef<McpInboxItem[]>([]);
  const [mcpPromptDraft, setMcpPromptDraftState] = useState<McpPromptDraft>(DEFAULT_MCP_PROMPT_DRAFT);
  const mcpPromptDraftRef = useRef<McpPromptDraft>(DEFAULT_MCP_PROMPT_DRAFT);
  const [mcpBatches, setMcpBatchesState] = useState<McpAgentBatch[]>([]);
  const mcpBatchesRef = useRef<McpAgentBatch[]>([]);
  const [mcpFocusInboxKey, setMcpFocusInboxKey] = useState(0);
  const mcpInboxLoadedRef = useRef(false);
  const [replayTabResponses, setReplayTabResponses] = useState<Record<number, McpReplayTabResponse>>({});
  // Mutated in place: the views read it when they act, nothing renders from it.
  const proxy = useRef(proxyControl()).current;
  // Keys of tabs and toasts, from 1 in each project. Replay keeps sends in flight and results
  // outside its views, keyed by tab; the next project's tabs reuse the keys, so they go (and
  // the sends stop) with this project. The shell keys the provider by project, so a project
  // change always unmounts it.
  const nextKey = useRef(1);
  const newKey = useRef(() => nextKey.current++).current;
  useEffect(() => () => clearReplayTabs(cancelCli), []);

  const persistFeedNow = useCallback(
    (list: FeedEvent[]) =>
      run(["project", "state", "feed_events", "--set"], { project, stdin: JSON.stringify(list) }).catch(() => {}),
    [project],
  );

  const scheduleFeedSave = useCallback(
    (_list?: FeedEvent[]) => {
      if (!feedLoadedRef.current) return;
      if (feedSaveTimer.current) clearTimeout(feedSaveTimer.current);
      feedSaveTimer.current = setTimeout(() => {
        feedSaveTimer.current = null;
        void persistFeedNow(feedEventsRef.current);
      }, 600);
    },
    [persistFeedNow],
  );

  // Load persisted Feed Event Log from project .bpdb (migrating legacy sessionStorage once).
  useEffect(() => {
    let cancelled = false;
    feedLoadedRef.current = false;
    run<{ present?: boolean; data?: unknown }>(["project", "state", "feed_events"], { project })
      .then((res) => {
        if (cancelled) return;
        let restored: FeedEvent[] = [];
        if (res?.present && Array.isArray(res.data)) {
          restored = res.data as FeedEvent[];
        } else {
          try {
            const legacy = sessionStorage.getItem(feedStorageKey);
            if (legacy) {
              const parsed = JSON.parse(legacy);
              if (Array.isArray(parsed)) restored = parsed as FeedEvent[];
              sessionStorage.removeItem(feedStorageKey);
            }
          } catch {}
        }
        // Merge any events recorded before load finished.
        let merged = restored;
        for (const ev of [...feedEventsRef.current].reverse()) {
          merged = appendFeedEvent(merged, ev);
        }
        feedEventsRef.current = merged;
        setFeedEvents(merged);
        feedLoadedRef.current = true;
        if (merged.length > 0 && !res?.present) {
          void persistFeedNow(merged);
        }
      })
      .catch(() => {
        if (!cancelled) feedLoadedRef.current = true;
      });
    return () => {
      cancelled = true;
      if (feedSaveTimer.current) {
        clearTimeout(feedSaveTimer.current);
        feedSaveTimer.current = null;
      }
      if (feedLoadedRef.current && !tempRef.current) {
        void persistFeedNow(feedEventsRef.current);
      }
    };
  }, [project, feedStorageKey, persistFeedNow]);

  const recordFeedEvent = useCallback(
    (event: Omit<FeedEvent, "id" | "time"> & { id?: string; time?: string }) => {
      const full: FeedEvent = {
        id: event.id ?? `ev-${Date.now()}-${newKey()}`,
        time: event.time ?? new Date().toISOString(),
        level: event.level,
        source: event.source,
        title: event.title,
        detail: event.detail,
        historyId: event.historyId,
        jobId: event.jobId,
      };
      const next = appendFeedEvent(feedEventsRef.current, full);
      if (next === feedEventsRef.current) return;
      feedEventsRef.current = next;
      setFeedEvents(next);
      scheduleFeedSave(next);
    },
    [scheduleFeedSave],
  );

  const clearFeedEvents = useCallback(() => {
    feedEventsRef.current = [];
    setFeedEvents([]);
    if (feedSaveTimer.current) {
      clearTimeout(feedSaveTimer.current);
      feedSaveTimer.current = null;
    }
    void persistFeedNow([]);
    try {
      sessionStorage.removeItem(feedStorageKey);
    } catch {}
  }, [feedStorageKey, persistFeedNow]);

  // Persist Comparer / Diff items per project in .bpdb.
  const persistComparerNow = useCallback(
    (items: string[]) =>
      run(["project", "state", "comparer", "--set"], { project, stdin: JSON.stringify(items) }).catch(() => {}),
    [project],
  );

  const setComparer = useCallback(
    (items: string[]) => {
      const capped = items.slice(-12);
      comparerRef.current = capped;
      setComparerState(capped);
      if (!comparerLoadedRef.current) return;
      if (comparerSaveTimer.current) clearTimeout(comparerSaveTimer.current);
      comparerSaveTimer.current = setTimeout(() => {
        comparerSaveTimer.current = null;
        void persistComparerNow(comparerRef.current);
      }, 400);
    },
    [persistComparerNow],
  );

  useEffect(() => {
    let cancelled = false;
    comparerLoadedRef.current = false;
    run<{ present?: boolean; data?: unknown }>(["project", "state", "comparer"], { project })
      .then((res) => {
        if (cancelled) return;
        if (res?.present && Array.isArray(res.data)) {
          const restored = res.data.filter((x): x is string => typeof x === "string").slice(-12);
          const merged = [...restored, ...comparerRef.current].slice(-12);
          comparerRef.current = merged;
          setComparerState(merged);
        }
        comparerLoadedRef.current = true;
      })
      .catch(() => {
        if (!cancelled) comparerLoadedRef.current = true;
      });
    return () => {
      cancelled = true;
      if (comparerSaveTimer.current) {
        clearTimeout(comparerSaveTimer.current);
        comparerSaveTimer.current = null;
      }
      if (comparerLoadedRef.current && !tempRef.current) {
        void persistComparerNow(comparerRef.current);
      }
    };
  }, [project, persistComparerNow]);

  // Persist per-project table layouts & view preferences in `.bpdb` via `project state ui_prefs`.
  const uiPrefsStorageKey = `brainproxy.ui_prefs.v1:${project || "_default"}`;
  const persistUiPrefsNow = useCallback(
    (snapshot: UiPrefs) => {
      try {
        localStorage.setItem(uiPrefsStorageKey, JSON.stringify(snapshot));
      } catch {}
      return run(["project", "state", "ui_prefs", "--set"], { project, stdin: JSON.stringify(snapshot) }).catch(() => {});
    },
    [project, uiPrefsStorageKey],
  );

  const scheduleUiPrefsSave = useCallback(
    (snapshot: UiPrefs) => {
      try {
        localStorage.setItem(uiPrefsStorageKey, JSON.stringify(snapshot));
      } catch {}
      if (!uiPrefsLoadedRef.current) return;
      if (uiPrefsSaveTimer.current) clearTimeout(uiPrefsSaveTimer.current);
      uiPrefsSaveTimer.current = setTimeout(() => {
        uiPrefsSaveTimer.current = null;
        void persistUiPrefsNow(uiPrefsRef.current);
      }, 400);
    },
    [persistUiPrefsNow, uiPrefsStorageKey],
  );

  useEffect(() => {
    let cancelled = false;
    uiPrefsLoadedRef.current = false;
    setUiPrefsLoaded(false);
    run<{ present?: boolean; data?: unknown }>(["project", "state", "ui_prefs"], { project })
      .then((res) => {
        if (cancelled) return;
        let restored: UiPrefs | null = null;
        if (res?.present && res.data) {
          restored = normalizeUiPrefs(res.data);
        } else {
          try {
            const raw = localStorage.getItem(uiPrefsStorageKey);
            if (raw) restored = normalizeUiPrefs(JSON.parse(raw));
          } catch {}
        }
        if (restored) {
          const merged: UiPrefs = {
            tables: { ...restored.tables, ...uiPrefsRef.current.tables },
            views: { ...restored.views, ...uiPrefsRef.current.views },
          };
          uiPrefsRef.current = merged;
          setUiPrefsState(merged);
        }
        uiPrefsLoadedRef.current = true;
        setUiPrefsLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        try {
          const raw = localStorage.getItem(uiPrefsStorageKey);
          if (raw) {
            const restored = normalizeUiPrefs(JSON.parse(raw));
            uiPrefsRef.current = restored;
            setUiPrefsState(restored);
          }
        } catch {}
        uiPrefsLoadedRef.current = true;
        setUiPrefsLoaded(true);
      });
    return () => {
      cancelled = true;
      if (uiPrefsSaveTimer.current) {
        clearTimeout(uiPrefsSaveTimer.current);
        uiPrefsSaveTimer.current = null;
      }
      if (uiPrefsLoadedRef.current && !tempRef.current) {
        void persistUiPrefsNow(uiPrefsRef.current);
      }
    };
  }, [project, uiPrefsStorageKey, persistUiPrefsNow]);

  const getTablePref = useCallback((id: string): TablePref | undefined => uiPrefsRef.current.tables[id], []);

  const setTablePref = useCallback(
    (id: string, patch: Partial<TablePref> | ((cur: TablePref) => TablePref)) => {
      const cur = uiPrefsRef.current.tables[id] ?? {};
      const nextEntry = typeof patch === "function" ? patch(cur) : { ...cur, ...patch };
      const next: UiPrefs = {
        ...uiPrefsRef.current,
        tables: { ...uiPrefsRef.current.tables, [id]: nextEntry },
      };
      uiPrefsRef.current = next;
      setUiPrefsState(next);
      scheduleUiPrefsSave(next);
    },
    [scheduleUiPrefsSave],
  );

  const resetTablePref = useCallback(
    (id: string) => {
      if (!(id in uiPrefsRef.current.tables)) return;
      const nextTables = { ...uiPrefsRef.current.tables };
      delete nextTables[id];
      const next: UiPrefs = { ...uiPrefsRef.current, tables: nextTables };
      uiPrefsRef.current = next;
      setUiPrefsState(next);
      scheduleUiPrefsSave(next);
    },
    [scheduleUiPrefsSave],
  );

  const getViewPref = useCallback(
    <T extends Record<string, unknown>>(id: string): Partial<T> | undefined =>
      uiPrefsRef.current.views[id] as Partial<T> | undefined,
    [],
  );

  const setViewPref = useCallback(
    (id: string, patch: Record<string, unknown>) => {
      const cur = uiPrefsRef.current.views[id] ?? {};
      const next: UiPrefs = {
        ...uiPrefsRef.current,
        views: { ...uiPrefsRef.current.views, [id]: { ...cur, ...patch } },
      };
      uiPrefsRef.current = next;
      setUiPrefsState(next);
      scheduleUiPrefsSave(next);
    },
    [scheduleUiPrefsSave],
  );

  // Unified Burp-style Target Scope loaded from the project and refreshed on SCOPE_CHANGED.
  const refreshTargetScope = useCallback(async () => {
    try {
      const raw = await run<unknown>(["scope", "show"], { project });
      const norm = normalizeTargetScope(raw);
      targetScopeRef.current = norm;
      setTargetScope(norm);
    } catch {}
  }, [project]);

  useEffect(() => {
    void refreshTargetScope();
    const onChanged = () => void refreshTargetScope();
    window.addEventListener(SCOPE_CHANGED, onChanged);
    return () => window.removeEventListener(SCOPE_CHANGED, onChanged);
  }, [refreshTargetScope]);

  const hasScopeRules = useMemo(() => hasActiveScopeRules(targetScope), [targetScope]);

  const isUrlInScope = useCallback(
    (urlOrHost: string) => isUrlInTargetScope(urlOrHost, targetScopeRef.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [targetScope],
  );

  const openFeed = useCallback((target?: "issues" | "events") => {
    if (target) setFeedTab(target);
    setFeedOpen(true);
  }, []);

  const toast = useCallback((text: string, kind: Toast["kind"] = "info", onClick?: () => void) => {
    const id = newKey();
    setToasts((t) => [...t, { id, text, kind, onClick }]);
    const firstLine = text.split("\n")[0] || text;
    recordFeedEvent({
      level: kind === "error" ? "error" : "info",
      source: inferEventSource(text),
      title: firstLine.length > 120 ? `${firstLine.slice(0, 117)}…` : firstLine,
      detail: text,
    });
    // Long messages (instructions) stay up long enough to read.
    const ms = Math.max(kind === "error" ? 7000 : 3500, text.length * 60);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms);
  }, [recordFeedEvent]);

  const noticed = useRef("");
  useEffect(() => {
    if (notice && noticed.current !== notice) {
      noticed.current = notice;
      toast(notice, "error");
    }
  }, [notice, toast]);

  // Replay's tabs & folders as of the last change, before React renders it: a save on close reads them
  // right after the editors pass their text up.
  const repeaterRef = useRef<RepeaterTab[]>([]);
  const activeRef = useRef(0);
  const replayFoldersRef = useRef<ReplayFolder[]>(replayFolders);
  const replayActiveFolderRef = useRef<string>(replayActiveFolder);
  const setRepeater = useCallback((f: (tabs: RepeaterTab[]) => RepeaterTab[]) => {
    repeaterRef.current = withIds(f(repeaterRef.current));
    setRepeaterState(repeaterRef.current);
  }, []);
  const setRepeaterActive = useCallback((key: number) => {
    activeRef.current = key;
    setRepeaterActiveState(key);
  }, []);
  const setReplayFolders = useCallback((f: (folders: ReplayFolder[]) => ReplayFolder[]) => {
    const next = f(replayFoldersRef.current);
    const hasInbox = next.some((x) => x.id === INBOX_FOLDER_ID);
    const normalized = hasInbox ? next : [{ id: INBOX_FOLDER_ID, name: "Inbox", system: true }, ...next];
    replayFoldersRef.current = normalized;
    setReplayFoldersState(normalized);
  }, []);
  const setReplayActiveFolder = useCallback((folderId: string) => {
    const clean = folderId?.trim() || INBOX_FOLDER_ID;
    replayActiveFolderRef.current = clean;
    setReplayActiveFolderState(clean);
  }, []);
  const editors = useRef(new Set<() => void>());
  const addReplayEditor = useCallback((commit: () => void) => {
    editors.current.add(commit);
    return () => void editors.current.delete(commit);
  }, []);

  // Replay's tabs live in the project file (`replay tabs list/save`): restored when it opens,
  // saved a moment after they change and when it closes. Nothing is saved until they have been
  // read, so a failed read never replaces the saved ones. Changes saved elsewhere meanwhile (an
  // agent's, another window's) are merged in by tab id when a save finds them, every 2 s while
  // Replay is shown, and when the window comes back to the front.
  const [tabsLoaded, setTabsLoaded] = useState(false);
  const tabsLoadedRef = useRef(false);
  const toastRef = useRef(toast);
  toastRef.current = toast;
  // Made only when a save is due, not on every change: it can be large.
  const tabsBody = useCallback(
    () => JSON.stringify(toSaved(repeaterRef.current, activeRef.current, replayFoldersRef.current, replayActiveFolderRef.current)),
    [],
  );
  const revsRef = useRef<ReturnType<typeof revisions> | null>(null);
  revsRef.current ??= revisions({
    cli: (args, stdin) => run(args, stdin == null ? { project } : { stdin, project }),
    body: tabsBody,
    tabs: () => repeaterRef.current,
    apply: (m) => {
      setRepeater(() => m.tabs);
      if (activeRef.current && !m.tabs.some((t) => t.key === activeRef.current)) setRepeaterActive(m.tabs.at(-1)?.key ?? 0);
      const note = mergeNote(m);
      if (note) toastRef.current(note);
    },
    nextKey: newKey,
  });
  const tabRevs = revsRef.current;
  const saverRef = useRef<ReturnType<typeof saver> | null>(null);
  saverRef.current ??= saver({
    save: tabRevs.save,
    delay: SAVE_TABS_AFTER_MS,
    onError: (e) => toastRef.current(`Replay tabs weren't saved to the project: ${e.message}. They stay open here.`, "error"),
  });
  const tabSaver = saverRef.current;
  const tempRef = useRef(temp);
  tempRef.current = temp;
  // Closing, switching project, or Save as: the editors' last keystrokes first, then save.
  const flushReplayTabs = useCallback(() => {
    editors.current.forEach((commit) => commit());
    if (tabsLoadedRef.current) tabSaver.schedule(tabsBody);
    return tabSaver.flush();
  }, [tabSaver, tabsBody]);
  useEffect(() => {
    let cancelled = false;
    closing
      .wait(project)
      .then(() => (cancelled ? null : run(LIST_ARGS, { project })))
      .then((data) => {
        if (cancelled) return;
        const saved = fromSaved(data, newKey);
        replayFoldersRef.current = saved.folders;
        setReplayFoldersState(saved.folders);
        replayActiveFolderRef.current = saved.activeFolder;
        setReplayActiveFolderState(saved.activeFolder);
        tabSaver.loaded(JSON.stringify(toSaved(saved.tabs, saved.activeKey ?? 0, saved.folders, saved.activeFolder)));
        tabRevs.loaded(data);
        // Tabs sent here while they loaded stay, after the saved ones.
        setRepeater((cur) => [...saved.tabs, ...cur]);
        if (saved.activeKey != null && !activeRef.current) setRepeaterActive(saved.activeKey);
        // Shown, but saving would drop what the newer version keeps.
        if (newerFormat(data)) return toastRef.current(`Replay tabs aren't saved to this project: ${NEWER}.`, "error");
        tabsLoadedRef.current = true;
        setTabsLoaded(true);
      })
      .catch((e) => {
        if (!cancelled) toastRef.current(`Replay tabs weren't restored: ${e.message}. Changes to them aren't saved until the project is opened again.`, "error");
      });
    return () => {
      cancelled = true;
      // A temporary project is being discarded, or was just saved elsewhere (which saves first).
      // Otherwise saved, and reopening it waits for that (switching project already asked
      // if the tabs couldn't be saved).
      if (tempRef.current) tabSaver.cancel();
      else closing.add(project, flushReplayTabs());
    };
  }, [project, tabSaver, tabRevs, setRepeater, setRepeaterActive, flushReplayTabs]);
  useEffect(() => {
    if (tabsLoaded) tabSaver.schedule(tabsBody);
  }, [tabsLoaded, repeater, repeaterActive, replayFolders, replayActiveFolder, tabSaver, tabsBody]);
  // Back from the terminal where an agent saved tabs: they show up without waiting for a save.
  // A failure here is left to the next save, which reports it.
  useEffect(() => {
    if (!tabsLoaded) return;
    const check = () => void tabRevs.check().catch(() => {});
    window.addEventListener("focus", check);
    const poll = tab === "repeater" ? setInterval(() => document.visibilityState === "visible" && check(), REPLAY_POLL_MS) : null;
    return () => {
      window.removeEventListener("focus", check);
      if (poll) clearInterval(poll);
    };
  }, [tabsLoaded, tabRevs, tab]);
  // The copy holds what the project holds, and the temporary one is deleted after: with tabs
  // that couldn't be saved it stays open, so they aren't lost.
  const saveAsWithTabs = useCallback(async () => {
    await flushReplayTabs().catch((e) => {
      throw new Error(`Replay tabs couldn't be saved first (${e.message}), so the temporary engagement stays open`);
    });
    await saveAs();
  }, [flushReplayTabs, saveAs]);

  // Organiser state: persisted in project (`organiser show/save`) with a localStorage backup
  // keyed by project so dev-server restarts or quick navigation never drop saved collections/items.
  const organiserRef = useRef<OrganiserState>(organiser);
  const organiserLoadedRef = useRef(false);
  const organiserSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const organiserStorageKey = `brainproxy.organiser.v1:${project || "_default"}`;

  const persistOrganiserNow = useCallback(
    (snapshot: OrganiserState) => {
      try {
        localStorage.setItem(organiserStorageKey, JSON.stringify(snapshot));
      } catch {}
      return run(["organiser", "save"], { stdin: JSON.stringify(snapshot), project }).catch(() => {});
    },
    [organiserStorageKey, project],
  );

  const scheduleOrganiserSave = useCallback(
    (snapshot: OrganiserState) => {
      try {
        localStorage.setItem(organiserStorageKey, JSON.stringify(snapshot));
      } catch {}
      if (!organiserLoadedRef.current) return;
      if (organiserSaveTimer.current) clearTimeout(organiserSaveTimer.current);
      organiserSaveTimer.current = setTimeout(() => {
        organiserSaveTimer.current = null;
        void run(["organiser", "save"], { stdin: JSON.stringify(organiserRef.current), project }).catch(() => {});
      }, 450);
    },
    [organiserStorageKey, project],
  );

  const setOrganiser = useCallback(
    (f: (cur: OrganiserState) => OrganiserState) => {
      const next = f(organiserRef.current);
      organiserRef.current = next;
      setOrganiserState(next);
      scheduleOrganiserSave(next);
    },
    [scheduleOrganiserSave],
  );

  useEffect(() => {
    let cancelled = false;
    organiserLoadedRef.current = false;
    run<{ present?: boolean; data?: unknown }>(["organiser", "show"], { project })
      .then((res) => {
        if (cancelled) return;
        let restored: OrganiserState | null = null;
        if (res?.present && res.data) {
          restored = normalizeOrganiserState(res.data);
        } else {
          try {
            const raw = localStorage.getItem(organiserStorageKey);
            if (raw) restored = normalizeOrganiserState(JSON.parse(raw));
          } catch {}
        }
        if (restored) {
          // Keep any items queued before initial load completed.
          const pending = organiserRef.current.items;
          let merged = restored;
          if (pending.length > 0) {
            for (const p of [...pending].reverse()) {
              merged = addOrganiserItem(merged, {
                rawRequest: p.rawRequest,
                rawResponse: p.rawResponse,
                target: p.target,
                binary: p.binary,
                tool: p.tool,
                status: p.status,
                color: p.color,
                statusCode: p.statusCode,
                length: p.length,
                url: p.url,
                notes: p.notes,
                collectionId: p.collectionId,
                historyId: p.historyId,
                inScope: p.inScope,
                createdAt: p.createdAt,
              }).state;
            }
          }
          organiserRef.current = merged;
          setOrganiserState(merged);
        }
        organiserLoadedRef.current = true;
        if (organiserRef.current.items.length > 0 && !(res?.present && res.data)) {
          void persistOrganiserNow(organiserRef.current);
        }
      })
      .catch(() => {
        if (cancelled) return;
        try {
          const raw = localStorage.getItem(organiserStorageKey);
          if (raw) {
            const restored = normalizeOrganiserState(JSON.parse(raw));
            organiserRef.current = restored;
            setOrganiserState(restored);
          }
        } catch {}
        organiserLoadedRef.current = true;
      });
    return () => {
      cancelled = true;
      if (organiserSaveTimer.current) {
        clearTimeout(organiserSaveTimer.current);
        organiserSaveTimer.current = null;
      }
      if (organiserLoadedRef.current && !tempRef.current) {
        void persistOrganiserNow(organiserRef.current);
      }
    };
  }, [project, organiserStorageKey, persistOrganiserNow]);

  const flushAllProjectData = useCallback(async () => {
    if (tempRef.current) return;
    const viewFlushes: Promise<unknown>[] = [];
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("brainproxy:flush-project", { detail: { project, promises: viewFlushes } }),
      );
    }
    await Promise.all([
      flushReplayTabs().catch(() => {}),
      organiserLoadedRef.current ? persistOrganiserNow(organiserRef.current) : Promise.resolve(),
      feedLoadedRef.current ? persistFeedNow(feedEventsRef.current) : Promise.resolve(),
      comparerLoadedRef.current ? persistComparerNow(comparerRef.current) : Promise.resolve(),
      uiPrefsLoadedRef.current ? persistUiPrefsNow(uiPrefsRef.current) : Promise.resolve(),
      ...viewFlushes.map((p) => Promise.resolve(p).catch(() => {})),
    ]);
  }, [project, flushReplayTabs, persistOrganiserNow, persistFeedNow, persistComparerNow, persistUiPrefsNow]);

  // Load Automatic Backup configuration for this project.
  useEffect(() => {
    let cancelled = false;
    run<{ config?: Partial<BackupConfig>; backupPath?: string; backupExists?: boolean }>(
      ["project", "backup-config"],
      { project },
    )
      .then((res) => {
        if (cancelled) return;
        if (res?.config) {
          const next: BackupConfig = {
            ...DEFAULT_BACKUP_CONFIG,
            ...res.config,
            intervalMinutes: Math.max(1, Math.min(1440, Number(res.config.intervalMinutes) || 30)),
          };
          backupConfigRef.current = next;
          setBackupConfigState(next);
        }
        if (res?.backupPath) setBackupPath(res.backupPath);
        if (typeof res?.backupExists === "boolean") setBackupExists(res.backupExists);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [project]);

  const updateBackupConfig = useCallback(
    async (patch: Partial<BackupConfig>) => {
      const merged: BackupConfig = {
        ...backupConfigRef.current,
        ...patch,
        intervalMinutes: Math.max(
          1,
          Math.min(1440, Number(patch.intervalMinutes ?? backupConfigRef.current.intervalMinutes) || 30),
        ),
      };
      backupConfigRef.current = merged;
      setBackupConfigState(merged);
      try {
        const res = await run<{ config?: BackupConfig; backupPath?: string; backupExists?: boolean }>(
          ["project", "backup-config", "--set"],
          { project, stdin: JSON.stringify(merged) },
        );
        if (res?.config) {
          backupConfigRef.current = { ...DEFAULT_BACKUP_CONFIG, ...res.config };
          setBackupConfigState(backupConfigRef.current);
        }
        if (res?.backupPath) setBackupPath(res.backupPath);
        if (typeof res?.backupExists === "boolean") setBackupExists(res.backupExists);
      } catch (e: any) {
        toastRef.current(`Could not save backup settings: ${e?.message ?? e}`, "error");
      }
    },
    [project],
  );

  const runBackupNow = useCallback(
    async (opts?: { showDialog?: boolean; silent?: boolean }) => {
      if (tempRef.current || backupRunningRef.current) return;
      backupRunningRef.current = true;
      setBackupRunning(true);
      const cfg = backupConfigRef.current;
      const showDlg = opts?.showDialog ?? cfg.showProgressDialog;
      if (showDlg) setBackupProgressVisible(true);
      try {
        await flushAllProjectData();
        const args = ["project", "backup", ...(cfg.inScopeOnly ? ["--in-scope-only"] : [])];
        const res = await run<{ path: string; bytes: number; time: string }>(args, { project });
        const nextCfg: BackupConfig = {
          ...backupConfigRef.current,
          lastBackupAt: res.time,
          lastBackupBytes: res.bytes,
        };
        backupConfigRef.current = nextCfg;
        setBackupConfigState(nextCfg);
        setBackupPath(res.path);
        setBackupExists(true);
        if (!opts?.silent) {
          toastRef.current(`Project backed up to ${res.path}`);
        }
      } catch (e: any) {
        toastRef.current(`Automatic backup failed: ${e?.message ?? e}`, "error");
      } finally {
        backupRunningRef.current = false;
        setBackupRunning(false);
        setBackupProgressVisible(false);
      }
    },
    [project, flushAllProjectData],
  );

  const cleanupBackupOnQuit = useCallback(async () => {
    if (tempRef.current) return;
    await flushAllProjectData();
    if (backupConfigRef.current.deleteOnCleanShutdown) {
      await run(["project", "backup", "--cleanup"], { project }).catch(() => {});
    }
  }, [project, flushAllProjectData]);

  // Automatic backup interval timer (active for saved project files only).
  useEffect(() => {
    if (temp || !backupConfig.enabled) return;
    const ms = Math.max(1, backupConfig.intervalMinutes) * 60_000;
    const id = setInterval(() => {
      void runBackupNow({ showDialog: backupConfigRef.current.showProgressDialog, silent: true });
    }, ms);
    return () => clearInterval(id);
  }, [temp, backupConfig.enabled, backupConfig.intervalMinutes, runBackupNow]);

  const sendToRepeater = useCallback((h: Handoff) => {
    const key = newKey();
    const title = h.title ?? String(repeaterRef.current.length + 1);
    const targetFolder = h.folder?.trim() || INBOX_FOLDER_ID;
    const tabFolder = targetFolder === INBOX_FOLDER_ID ? undefined : targetFolder;
    setRepeater((tabs) => [...tabs, { ...h, folder: tabFolder, key, title: h.title ?? String(tabs.length + 1) }]);
    setReplayActiveFolder(targetFolder);
    setRepeaterActive(key);
    pulseTab("repeater");
    if (tabRef.current !== "repeater") {
      toast(`Sent "${title}" to Replay`, "info", () => setTab("repeater"));
    }
  }, [pulseTab, setRepeater, setReplayActiveFolder, setRepeaterActive, setTab, toast]);

  const sendToOrganiser = useCallback(
    (h: OrganiserItemInput) => {
      let addedId = 0;
      let colName = "Inbox";
      setOrganiser((cur) => {
        const res = addOrganiserItem(cur, h);
        addedId = res.item.id;
        colName = res.state.collections.find((c) => c.id === res.item.collectionId)?.name ?? "Inbox";
        return res.state;
      });
      pulseTab("organiser");
      toast(`Sent #${addedId} to Organiser (${colName})`, "info", () => setTab("organiser"));
    },
    [pulseTab, setOrganiser, setTab, toast],
  );

  const persistMcpInboxNow = useCallback(
    (items: McpInboxItem[], draft: McpPromptDraft, batches: McpAgentBatch[]) => {
      const payload = { items, draft, batches };
      try {
        localStorage.setItem(mcpInboxStorageKey, JSON.stringify(payload));
      } catch {}
      return run(["project", "state", "mcp_inbox", "--set"], {
        project: effectiveMcpProject,
        stdin: JSON.stringify(payload),
      }).catch(() => {});
    },
    [effectiveMcpProject, mcpInboxStorageKey],
  );

  const applyMcpInboxSnapshot = useCallback((data: { items?: unknown; draft?: unknown; batches?: unknown }) => {
    const nextItems = Array.isArray(data.items) ? (data.items as McpInboxItem[]) : [];
    mcpInboxRef.current = nextItems;
    setMcpInboxState(nextItems);
    const nextDraft =
      data.draft && typeof data.draft === "object"
        ? { ...DEFAULT_MCP_PROMPT_DRAFT, ...(data.draft as Partial<McpPromptDraft>) }
        : DEFAULT_MCP_PROMPT_DRAFT;
    mcpPromptDraftRef.current = nextDraft;
    setMcpPromptDraftState(nextDraft);
    const nextBatches = Array.isArray(data.batches) ? (data.batches as McpAgentBatch[]) : [];
    mcpBatchesRef.current = nextBatches;
    setMcpBatchesState(nextBatches);
  }, []);

  const reloadMcpInbox = useCallback(async () => {
    mcpInboxLoadedRef.current = false;
    try {
      const res = await run<{ present?: boolean; data?: { items?: unknown; draft?: unknown; batches?: unknown } }>(
        ["project", "state", "mcp_inbox"],
        { project: effectiveMcpProject },
      );
      if (res?.present && res.data) {
        applyMcpInboxSnapshot(res.data);
      } else {
        let loaded = false;
        try {
          const raw = localStorage.getItem(mcpInboxStorageKey);
          if (raw) {
            applyMcpInboxSnapshot(JSON.parse(raw));
            loaded = true;
          }
        } catch {}
        if (!loaded) applyMcpInboxSnapshot({ items: [], draft: DEFAULT_MCP_PROMPT_DRAFT, batches: [] });
      }
    } catch {
      let loaded = false;
      try {
        const raw = localStorage.getItem(mcpInboxStorageKey);
        if (raw) {
          applyMcpInboxSnapshot(JSON.parse(raw));
          loaded = true;
        }
      } catch {}
      if (!loaded) applyMcpInboxSnapshot({ items: [], draft: DEFAULT_MCP_PROMPT_DRAFT, batches: [] });
    } finally {
      mcpInboxLoadedRef.current = true;
    }
  }, [applyMcpInboxSnapshot, effectiveMcpProject, mcpInboxStorageKey]);

  useEffect(() => {
    let cancelled = false;
    mcpInboxLoadedRef.current = false;
    run<{ present?: boolean; data?: { items?: unknown; draft?: unknown; batches?: unknown } }>(
      ["project", "state", "mcp_inbox"],
      { project: effectiveMcpProject },
    )
      .then((res) => {
        if (cancelled) return;
        if (res?.present && res.data) {
          applyMcpInboxSnapshot(res.data);
        } else {
          let loaded = false;
          try {
            const raw = localStorage.getItem(mcpInboxStorageKey);
            if (raw) {
              applyMcpInboxSnapshot(JSON.parse(raw));
              loaded = true;
            }
          } catch {}
          if (!loaded) applyMcpInboxSnapshot({ items: [], draft: DEFAULT_MCP_PROMPT_DRAFT, batches: [] });
        }
        mcpInboxLoadedRef.current = true;
      })
      .catch(() => {
        if (cancelled) return;
        let loaded = false;
        try {
          const raw = localStorage.getItem(mcpInboxStorageKey);
          if (raw) {
            applyMcpInboxSnapshot(JSON.parse(raw));
            loaded = true;
          }
        } catch {}
        if (!loaded) applyMcpInboxSnapshot({ items: [], draft: DEFAULT_MCP_PROMPT_DRAFT, batches: [] });
        mcpInboxLoadedRef.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, [applyMcpInboxSnapshot, effectiveMcpProject, mcpInboxStorageKey]);

  const setMcpInbox = useCallback(
    (f: (cur: McpInboxItem[]) => McpInboxItem[]) => {
      const next = f(mcpInboxRef.current).slice(0, 120);
      mcpInboxRef.current = next;
      setMcpInboxState(next);
      void persistMcpInboxNow(next, mcpPromptDraftRef.current, mcpBatchesRef.current);
    },
    [persistMcpInboxNow],
  );

  const setMcpPromptDraft = useCallback(
    (f: (cur: McpPromptDraft) => McpPromptDraft) => {
      const next = f(mcpPromptDraftRef.current);
      mcpPromptDraftRef.current = next;
      setMcpPromptDraftState(next);
      void persistMcpInboxNow(mcpInboxRef.current, next, mcpBatchesRef.current);
    },
    [persistMcpInboxNow],
  );

  const recordMcpBatch = useCallback(
    (batch: McpAgentBatch) => {
      const next = [batch, ...mcpBatchesRef.current].slice(0, 40);
      mcpBatchesRef.current = next;
      setMcpBatchesState(next);
      void persistMcpInboxNow(mcpInboxRef.current, mcpPromptDraftRef.current, next);
    },
    [persistMcpInboxNow],
  );

  const openMcpInbox = useCallback(() => {
    setMcpFocusInboxKey((k) => k + 1);
    setTab("mcp");
  }, [setTab]);

  const sendToMcp = useCallback(
    (input: McpInboxInput | McpInboxInput[]) => {
      if (!mcpConnectedRef.current) {
        toast("MCP server is stopped — start it under Results › MCP first.", "error", () => setTab("mcp"));
        return;
      }
      const list = Array.isArray(input) ? input : [input];
      if (list.length === 0) return;
      const now = new Date().toISOString();
      const targetSettings = mcpTargetSettingsRef.current;
      const isShared = targetSettings.mode === "shared" && targetSettings.sharedProjectPath.trim().length > 0;
      const created: McpInboxItem[] = list.map((item) => {
        const method = item.method || (item.rawRequest?.split(/\s+/)[0]?.toUpperCase() || "GET");
        const srcProject = item.source_project ?? project;
        const srcName = item.source_project_name ?? projectBaseName(srcProject);
        const openHint = item.open_hint ?? buildOriginOpenHint(srcProject, item.historyId ?? null);
        return {
          id: `mcp-in-${Date.now()}-${newKey()}`,
          fingerprint: computeInboxItemFingerprint({
            method,
            url: item.url,
            rawRequest: item.rawRequest,
            rawResponse: item.rawResponse,
            note: item.note,
            time: now,
          }),
          time: now,
          sourceView: item.sourceView,
          payloadMode: item.payloadMode,
          method,
          url: item.url,
          statusCode: item.statusCode ?? null,
          rawRequest: item.rawRequest,
          rawResponse: item.rawResponse,
          targetOrigin: item.targetOrigin,
          historyId: item.historyId ?? null,
          selected: true,
          trimBody: false,
          note: item.note,
          publishedToAgent: false,
          source_project: srcProject,
          source_project_name: srcName,
          open_hint: openHint,
          inbox_target_mode: isShared ? "shared" : "project",
        };
      });
      setMcpInbox((cur) => [...created, ...cur]);
      pulseTab("mcp");
      const modeLabel =
        list.length === 1
          ? list[0].payloadMode === "both"
            ? "Request + Response"
            : list[0].payloadMode === "request"
              ? "Request"
              : "Response"
          : `${list.length} items`;
      toast(`Sent ${modeLabel} to MCP Inbox`, "info", () => openMcpInbox());
    },
    [newKey, openMcpInbox, pulseTab, setMcpInbox, setTab, toast],
  );

  const addReplayTabsInFolder = useCallback(
    (folderName: string, tabsToAdd: Omit<RepeaterTab, "key" | "folder">[]) => {
      const cleanName = folderName.trim() || "AI Batch";
      let existing = replayFoldersRef.current.find(
        (f) => f.name.toLowerCase() === cleanName.toLowerCase(),
      );
      let createdFolder = false;
      if (!existing) {
        let candidate = slugFolderId("mcp", cleanName);
        if (replayFoldersRef.current.some((f) => f.id === candidate)) {
          candidate = `${candidate}-${newKey()}`;
        }
        existing = { id: candidate, name: cleanName };
        createdFolder = true;
        setReplayFolders((cur) => [...cur, existing!]);
      }
      const folderId = existing.id;
      const tabKeys: number[] = [];
      const createdTabs: RepeaterTab[] = tabsToAdd.map((t) => {
        const key = newKey();
        tabKeys.push(key);
        return {
          ...t,
          key,
          folder: folderId === INBOX_FOLDER_ID ? undefined : folderId,
        };
      });
      if (createdTabs.length > 0) {
        setRepeater((cur) => [...cur, ...createdTabs]);
        setReplayActiveFolder(folderId);
        setRepeaterActive(createdTabs[0].key);
        pulseTab("repeater");
      }
      return { folderId, folderName: existing.name, createdFolder, tabKeys };
    },
    [newKey, pulseTab, setRepeater, setRepeaterActive, setReplayActiveFolder, setReplayFolders],
  );

  const recordReplayTabResponse = useCallback(
    (tabKey: number, resp: McpReplayTabResponse) => {
      setReplayTabResponses((cur) => ({ ...cur, [tabKey]: resp }));
      if (resp.historyId != null) {
        setRepeater((cur) =>
          cur.map((t) => (t.key === tabKey ? { ...t, historyId: resp.historyId } : t)),
        );
      }
    },
    [setRepeater],
  );

  const undoMcpBatch = useCallback(
    (batchId: string) => {
      const batch = mcpBatchesRef.current.find((b) => b.id === batchId);
      if (!batch) return;
      if (batch.kind === "organiser") {
        setOrganiser((cur) => {
          const collections =
            batch.createdFolder && batch.folderId !== INBOX_COLLECTION_ID
              ? cur.collections.filter((c) => c.id !== batch.folderId)
              : cur.collections;
          const activeCollectionId = collections.some((c) => c.id === cur.activeCollectionId)
            ? cur.activeCollectionId
            : INBOX_COLLECTION_ID;
          return {
            ...cur,
            collections,
            activeCollectionId,
            items: cur.items.filter((i) => !batch.itemIds.includes(i.id)),
          };
        });
      } else {
        setRepeater((cur) => cur.filter((t) => !batch.tabKeys.includes(t.key)));
        if (batch.createdFolder && batch.folderId !== INBOX_FOLDER_ID) {
          setReplayFolders((cur) => cur.filter((f) => f.id !== batch.folderId));
          if (replayActiveFolderRef.current === batch.folderId) {
            setReplayActiveFolder(INBOX_FOLDER_ID);
          }
        }
      }
      const nextBatches = mcpBatchesRef.current.filter((b) => b.id !== batchId);
      mcpBatchesRef.current = nextBatches;
      setMcpBatchesState(nextBatches);
      void persistMcpInboxNow(mcpInboxRef.current, mcpPromptDraftRef.current, nextBatches);
      toast(`Removed MCP batch "${batch.folderName}"`);
    },
    [persistMcpInboxNow, setOrganiser, setRepeater, setReplayActiveFolder, setReplayFolders, toast],
  );

  const sendToFuzzer = useCallback((h: Handoff) => {
    setFuzzerInput({ ...h });
    pulseTab("fuzzer");
    if (tabRef.current !== "fuzzer") {
      toast("Sent to Fuzzer", "info", () => setTab("fuzzer"));
    }
  }, [pulseTab, setTab, toast]);

  const sendToAccess = useCallback((picks: HistoryPick[]) => {
    setAccessInput([...picks]);
    pulseTab("access");
    if (tabRef.current !== "access") {
      toast(`Sent ${picks.length} request${picks.length === 1 ? "" : "s"} to Access`, "info", () => setTab("access"));
    }
  }, [pulseTab, setTab, toast]);

  const showJob = useCallback((id: number) => {
    setJobFocus({ id });
    setTab("scanner");
  }, [setTab]);

  const newFinding = useCallback((d: FindingDraft | null) => {
    setFindingDraft(d);
    if (d) setTab("findings");
  }, [setTab]);

  const openWizard = useCallback((open: boolean) => {
    setWizardOpen(open);
    if (open) setTab("dashboard");
  }, [setTab]);

  const openApiImport = useCallback((source: string, graphql: boolean) => {
    setApiImport({ source, graphql, key: newKey() });
    setTab("target");
  }, [setTab]);

  const openTraffic = useCallback((source: string) => {
    setTraffic({ source, key: newKey() });
    setTab("proxy");
  }, [setTab]);

  const openFinding = useCallback((id: number) => {
    setFocusFinding({ id, key: newKey() });
    setTab("findings");
  }, [setTab]);

  const sendToComparer = useCallback(
    (text: string) => {
      setComparer([...comparerRef.current, text].slice(-12));
      pulseTab("comparer");
      if (tabRef.current !== "comparer") {
        toast("Sent to Diff", "info", () => setTab("comparer"));
      }
    },
    [pulseTab, setComparer, setTab, toast],
  );

  const sendToDecoder = useCallback((text: string) => {
    setDecoderInput({ text, key: newKey() });
    pulseTab("decoder");
    if (tabRef.current !== "decoder") {
      toast("Sent to Codec", "info", () => setTab("decoder"));
    }
  }, [pulseTab, setTab, toast]);

  const [authAnalyzerInput, setAuthAnalyzerInput] = useState<{ historyId: number; key: number } | null>(null);
  const sendToAuthAnalyzer = useCallback((historyId: number) => {
    setAuthAnalyzerInput({ historyId, key: newKey() });
    pulseTab("authAnalyzer");
    if (tabRef.current !== "authAnalyzer") {
      toast("Sent to Auth Analyzer", "info", () => setTab("authAnalyzer"));
    }
  }, [pulseTab, setTab, toast]);

  const [paramMinerModal, setParamMinerModal] = useState<{
    open: boolean;
    mode: ParamMinerMode;
    targetUrl: string;
    raw?: string;
    targetOrigin?: string;
  } | null>(null);

  const [paramMinerShowDialog, setParamMinerShowDialogState] = useState<boolean>(() => {
    try {
      return localStorage.getItem("brainproxy.paramMiner.showDialog") !== "false";
    } catch {
      return true;
    }
  });

  const setParamMinerShowDialog = useCallback((show: boolean) => {
    setParamMinerShowDialogState(show);
    try {
      localStorage.setItem("brainproxy.paramMiner.showDialog", show ? "true" : "false");
    } catch {}
  }, []);

  const [paramMinerLaunchTrigger, setParamMinerLaunchTrigger] = useState<{
    mode: ParamMinerMode;
    targetUrl: string;
    raw?: string;
    targetOrigin?: string;
    config?: ParamMinerConfig;
    key: number;
  } | null>(null);

  const triggerParamMinerLaunch = useCallback(
    (payload: { mode: ParamMinerMode; targetUrl: string; raw?: string; targetOrigin?: string; config?: ParamMinerConfig }) => {
      setParamMinerLaunchTrigger({ ...payload, key: newKey() });
      pulseTab("paramMiner");
      setTab("paramMiner");
    },
    [pulseTab, setTab],
  );

  const openParamMinerModal = useCallback((mode: ParamMinerMode, targetUrl: string, raw?: string, targetOrigin?: string) => {
    setParamMinerModal({ open: true, mode, targetUrl, raw, targetOrigin });
  }, []);

  const closeParamMinerModal = useCallback(() => {
    setParamMinerModal(null);
  }, []);

  const sendToParamMiner = useCallback(
    (mode: ParamMinerMode, h: Handoff) => {
      const url = h.target || "https://example.com";
      if (paramMinerShowDialog) {
        openParamMinerModal(mode, url, h.raw, h.target);
      } else {
        triggerParamMinerLaunch({ mode, targetUrl: url, raw: h.raw, targetOrigin: h.target });
        toast(`Param Miner [${mode}] started`, "info", () => setTab("paramMiner"));
      }
    },
    [openParamMinerModal, paramMinerShowDialog, setTab, toast, triggerParamMinerLaunch],
  );

  const value = useMemo<State>(
    () => ({
      project,
      temp,
      saveAs: saveAsWithTabs,
      flushReplayTabs,
      flushAllProjectData,
      cleanupBackupOnQuit,
      tab,
      setTab,
      glowingTabs,
      pulseTab,
      repeater,
      setRepeater,
      replayFolders,
      setReplayFolders,
      replayActiveFolder,
      setReplayActiveFolder,
      addReplayEditor,
      repeaterActive,
      setRepeaterActive,
      sendToRepeater,
      organiser,
      setOrganiser,
      sendToOrganiser,
      fuzzerInput,
      sendToFuzzer,
      accessInput,
      sendToAccess,
      jobFocus,
      showJob,
      comparer,
      sendToComparer,
      setComparer,
      decoderInput,
      sendToDecoder,
      authAnalyzerInput,
      sendToAuthAnalyzer,
      findingDraft,
      newFinding,
      toasts,
      toast,
      wizardOpen,
      openWizard,
      apiImport,
      openApiImport,
      traffic,
      openTraffic,
      focusFinding,
      openFinding,
      feedOpen,
      setFeedOpen,
      feedTab,
      setFeedTab,
      openFeed,
      feedEvents,
      recordFeedEvent,
      clearFeedEvents,
      backupConfig,
      backupPath,
      backupExists,
      backupRunning,
      backupProgressVisible,
      updateBackupConfig,
      runBackupNow,
      proxy,
      dashboardSub,
      setDashboardSub,
      uiPrefs,
      uiPrefsLoaded,
      getTablePref,
      setTablePref,
      resetTablePref,
      getViewPref,
      setViewPref,
      targetScope,
      hasScopeRules,
      refreshTargetScope,
      isUrlInScope,
      paramMinerModal,
      openParamMinerModal,
      closeParamMinerModal,
      paramMinerShowDialog,
      setParamMinerShowDialog,
      sendToParamMiner,
      paramMinerLaunchTrigger,
      triggerParamMinerLaunch,
      mcpPendingCount,
      setMcpPendingCount,
      mcpConnected,
      setMcpConnected,
      mcpConnectionStatus,
      setMcpConnectionStatus,
      mcpActiveClient,
      setMcpActiveClient,
      mcpTargetSettings,
      setMcpTargetSettings,
      effectiveMcpProject,
      reloadMcpInbox,
      mcpInbox,
      setMcpInbox,
      sendToMcp,
      mcpPromptDraft,
      setMcpPromptDraft,
      mcpFocusInboxKey,
      openMcpInbox,
      mcpBatches,
      recordMcpBatch,
      undoMcpBatch,
      addReplayTabsInFolder,
      replayTabResponses,
      recordReplayTabResponse,
    }),
    [project, temp, saveAsWithTabs, flushReplayTabs, flushAllProjectData, cleanupBackupOnQuit, tab, setTab, glowingTabs, pulseTab, dashboardSub,
       repeater, setRepeater, replayFolders, setReplayFolders, replayActiveFolder, setReplayActiveFolder, addReplayEditor, repeaterActive, setRepeaterActive, sendToRepeater, organiser, setOrganiser, sendToOrganiser, fuzzerInput, sendToFuzzer, accessInput, sendToAccess, jobFocus, showJob, comparer, sendToComparer, setComparer, decoderInput, sendToDecoder, authAnalyzerInput, sendToAuthAnalyzer, findingDraft, newFinding, toasts, toast, wizardOpen, openWizard, apiImport, openApiImport, traffic, openTraffic, focusFinding, openFinding, feedOpen, feedTab, openFeed, feedEvents, recordFeedEvent, clearFeedEvents, backupConfig, backupPath, backupExists, backupRunning, backupProgressVisible, updateBackupConfig, runBackupNow, proxy, uiPrefs, uiPrefsLoaded, getTablePref, setTablePref, resetTablePref, getViewPref, setViewPref, targetScope, hasScopeRules, refreshTargetScope, isUrlInScope,
       paramMinerModal, openParamMinerModal, closeParamMinerModal, paramMinerShowDialog, setParamMinerShowDialog, sendToParamMiner, paramMinerLaunchTrigger, triggerParamMinerLaunch, mcpPendingCount, mcpConnected, mcpConnectionStatus, mcpActiveClient, mcpTargetSettings, setMcpTargetSettings, effectiveMcpProject, reloadMcpInbox, mcpInbox, setMcpInbox, sendToMcp, mcpPromptDraft, setMcpPromptDraft, mcpFocusInboxKey, openMcpInbox, mcpBatches, recordMcpBatch, undoMcpBatch, addReplayTabsInFolder, replayTabResponses, recordReplayTabResponse],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Builds "Send to Organiser" context menu item(s) including collection submenu when multiple collections exist. */
export function organiserMenuItems(
  collections: readonly OrganiserCollection[],
  send: (collectionId?: string) => void,
  label = "Send to Organiser",
): MenuItem[] {
  const custom = collections.filter((c) => c.id !== INBOX_COLLECTION_ID);
  if (custom.length === 0) {
    return [{ label, icon: "organiser", action: () => send(INBOX_COLLECTION_ID) }];
  }
  return [
    { label, icon: "organiser", action: () => send(INBOX_COLLECTION_ID) },
    {
      label: `${label} collection`,
      icon: "folder",
      children: collections.map((c) => ({
        label: c.name,
        icon: "folder",
        action: () => send(c.id),
      })),
    },
  ];
}

/** scheme://host[:port] of a URL, used as a Repeater/Fuzzer target. */
export function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

export const AUTO_PROXY = "auto-proxy";

/** Whether the proxy starts when a project opens (Settings > Project; on by default). */
export function autoProxy(): boolean {
  try {
    return localStorage.getItem(AUTO_PROXY) !== "off";
  } catch {
    return true;
  }
}
