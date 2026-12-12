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
import { LIST_ARGS, NEWER, closingSaves, fromSaved, mergeNote, newerFormat, revisions, saver, toSaved, withIds } from "./views/replayTabs";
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

export type Tab =
  | "dashboard"
  | "target"
  | "proxy"
  | "repeater"
  | "authAnalyzer"
  | "organiser"
  | "fuzzer"
  | "scanner"
  | "access"
  | "findings"
  | "oob"
  | "decoder"
  | "comparer"
  | "sequencer"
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
  /** Group/folder name for organizing Replay tabs. */
  group?: string;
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
   * Saves Replay's tabs to the project now instead of after the usual pause (the project or the
   * window is closing). Rejects if they couldn't be saved.
   */
  flushReplayTabs: () => Promise<void>;
  tab: Tab;
  setTab: (t: Tab) => void;
  dashboardSub: "dash" | "scan" | "findings";
  setDashboardSub: (sub: "dash" | "scan" | "findings") => void;
  repeater: RepeaterTab[];
  setRepeater: (f: (tabs: RepeaterTab[]) => RepeaterTab[]) => void;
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
  /** Feed overlay (All Issues & Event Log) state and recorded app events. */
  feedOpen: boolean;
  setFeedOpen: (open: boolean) => void;
  feedTab: "issues" | "events";
  setFeedTab: (tab: "issues" | "events") => void;
  openFeed: (tab?: "issues" | "events") => void;
  feedEvents: FeedEvent[];
  recordFeedEvent: (event: Omit<FeedEvent, "id" | "time"> & { id?: string; time?: string }) => void;
  clearFeedEvents: () => void;
  /** The proxy the app started in this project (stopped when it closes); pass it to proxyPort.ts's helpers. */
  proxy: ProxyControl;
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
  const setTab = useCallback((t: Tab) => {
    if (t === "scanner") {
      setTabState("dashboard");
      setDashboardSub("scan");
    } else if (t === "findings") {
      setTabState("dashboard");
      setDashboardSub("findings");
    } else {
      setTabState(t);
    }
  }, []);
  const tab = tabState;
  const [repeater, setRepeaterState] = useState<RepeaterTab[]>([]);
  const [repeaterActive, setRepeaterActiveState] = useState(0);
  const [organiser, setOrganiserState] = useState<OrganiserState>(() => defaultOrganiserState());
  const [fuzzerInput, setFuzzerInput] = useState<Handoff | null>(null);
  const [accessInput, setAccessInput] = useState<HistoryPick[] | null>(null);
  const [jobFocus, setJobFocus] = useState<{ id: number } | null>(null);
  const [comparer, setComparer] = useState<string[]>([]);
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
  const [feedEvents, setFeedEvents] = useState<FeedEvent[]>(() => {
    try {
      const raw = sessionStorage.getItem(feedStorageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  // Mutated in place: the views read it when they act, nothing renders from it.
  const proxy = useRef(proxyControl()).current;
  // Keys of tabs and toasts, from 1 in each project. Replay keeps sends in flight and results
  // outside its views, keyed by tab; the next project's tabs reuse the keys, so they go (and
  // the sends stop) with this project. The shell keys the provider by project, so a project
  // change always unmounts it.
  const nextKey = useRef(1);
  const newKey = useRef(() => nextKey.current++).current;
  useEffect(() => () => clearReplayTabs(cancelCli), []);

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
      setFeedEvents((cur) => {
        const next = appendFeedEvent(cur, full);
        try {
          sessionStorage.setItem(feedStorageKey, JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    [feedStorageKey],
  );

  const clearFeedEvents = useCallback(() => {
    setFeedEvents([]);
    try {
      sessionStorage.removeItem(feedStorageKey);
    } catch {}
  }, [feedStorageKey]);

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

  // Replay's tabs as of the last change, before React renders it: a save on close reads them
  // right after the editors pass their text up.
  const repeaterRef = useRef<RepeaterTab[]>([]);
  const activeRef = useRef(0);
  const setRepeater = useCallback((f: (tabs: RepeaterTab[]) => RepeaterTab[]) => {
    repeaterRef.current = withIds(f(repeaterRef.current));
    setRepeaterState(repeaterRef.current);
  }, []);
  const setRepeaterActive = useCallback((key: number) => {
    activeRef.current = key;
    setRepeaterActiveState(key);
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
  const tabsBody = useCallback(() => JSON.stringify(toSaved(repeaterRef.current, activeRef.current)), []);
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
        tabSaver.loaded(JSON.stringify(toSaved(saved.tabs, saved.activeKey ?? 0)));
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
  }, [tabsLoaded, repeater, repeaterActive, tabSaver, tabsBody]);
  // Back from the terminal where an agent saved tabs: they show up without waiting for a save.
  // A failure here is left to the next save, which reports it.
  useEffect(() => {
    if (!tabsLoaded) return;
    const check = () => void tabRevs.check().catch(() => {});
    window.addEventListener("focus", check);
    // While Replay is shown, changes from elsewhere show up within 2 s.
    // ponytail: the merge compares the tabs as the editors last passed them up (300 ms after
    // typing stops), so a change from elsewhere to the very tab being typed in within that
    // moment can win over the last keystrokes; revisit if editors pass text up at once.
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

  const sendToRepeater = useCallback((h: Handoff) => {
    const key = newKey();
    setRepeater((tabs) => [...tabs, { ...h, key, title: h.title ?? String(tabs.length + 1) }]);
    setRepeaterActive(key);
    setTab("repeater");
  }, [setRepeater, setRepeaterActive]);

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
      toast(`Sent #${addedId} to Organiser (${colName})`, "info", () => setTab("organiser"));
    },
    [setOrganiser, toast],
  );

  const sendToFuzzer = useCallback((h: Handoff) => {
    setFuzzerInput({ ...h });
    setTab("fuzzer");
  }, []);

  const sendToAccess = useCallback((picks: HistoryPick[]) => {
    setAccessInput([...picks]);
    setTab("access");
  }, []);

  const showJob = useCallback((id: number) => {
    setJobFocus({ id });
    setTab("scanner");
  }, []);

  const newFinding = useCallback((d: FindingDraft | null) => {
    setFindingDraft(d);
    if (d) setTab("findings");
  }, []);

  const openWizard = useCallback((open: boolean) => {
    setWizardOpen(open);
    if (open) setTab("dashboard");
  }, []);

  const openApiImport = useCallback((source: string, graphql: boolean) => {
    setApiImport({ source, graphql, key: newKey() });
    setTab("target");
  }, []);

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
      setComparer((items) => [...items, text].slice(-12));
      toast("Sent to Diff");
    },
    [toast],
  );

  const sendToDecoder = useCallback((text: string) => {
    setDecoderInput({ text, key: newKey() });
    setTab("decoder");
  }, []);

  const [authAnalyzerInput, setAuthAnalyzerInput] = useState<{ historyId: number; key: number } | null>(null);
  const sendToAuthAnalyzer = useCallback((historyId: number) => {
    setAuthAnalyzerInput({ historyId, key: newKey() });
    setTab("authAnalyzer");
  }, [setTab]);

  const value = useMemo<State>(
    () => ({
      project,
      temp,
      saveAs: saveAsWithTabs,
      flushReplayTabs,
      tab,
      setTab,
      repeater,
      setRepeater,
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
      proxy,
      dashboardSub,
      setDashboardSub,
    }),
    [project, temp, saveAsWithTabs, flushReplayTabs, tab, dashboardSub,
       repeater, setRepeater, addReplayEditor, repeaterActive, setRepeaterActive, sendToRepeater, organiser, setOrganiser, sendToOrganiser, fuzzerInput, sendToFuzzer, accessInput, sendToAccess, jobFocus, showJob, comparer, sendToComparer, decoderInput, sendToDecoder, authAnalyzerInput, sendToAuthAnalyzer, findingDraft, newFinding, toasts, toast, wizardOpen, openWizard, apiImport, openApiImport, traffic, openTraffic, focusFinding, openFinding, feedOpen, feedTab, openFeed, feedEvents, recordFeedEvent, clearFeedEvents, proxy],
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
    return [{ label, action: () => send(INBOX_COLLECTION_ID) }];
  }
  return [
    { label, action: () => send(INBOX_COLLECTION_ID) },
    {
      label: `${label} ›`,
      children: collections.map((c) => ({
        label: c.name,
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
