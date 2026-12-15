// Proxy → WebSockets: connections the proxy relayed (or Replay opened) and their messages;
// and Replay's WebSocket mode (`ws send`).

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { bodyText, cancelCli, historyRequest, hostOf, isBinary, pathOf, rawResponse, requireWhole, run, textBytes } from "../api";
import { originOf, organiserMenuItems, useApp, type RepeaterTab } from "../store";
import { AnchoredPopover } from "../ui/AnchoredPopover";
import { DataTable, type Column } from "../ui/DataTable";
import { HttpView } from "../ui/HttpView";
import { Menu, useMenu } from "../ui/Menu";
import { Split } from "../ui/Split";
import { usePoll } from "../ui/usePoll";
import { beginCall, endCall, failureText, replayCalls, stopCall, tabSlot, useTabSlot } from "./replayCalls";
import { activeLabels, optionsProblem } from "./replayOptions";
import { SendSettingsPopover, useSendOptions } from "./SendOptions";
import { buildTargetUrl, parseTargetParts } from "./httpMessage.ts";
import { RepeaterInspector } from "./RepeaterInspector.tsx";
import { RepeaterNotes } from "./RepeaterNotes.tsx";
import {
  clampDrawerWidth,
  DEFAULT_REPEATER_LAYOUT,
  type DrawerPanel,
  type RepeaterLayoutPrefs,
} from "./repeaterLayout.ts";
import {
  arrow,
  closedSince,
  connectionMessages,
  newerArgs,
  newestArgs,
  NO_CONNS,
  olderArgs,
  openArgs,
  recheckArgs,
  withNewer,
  withNewest,
  withOlder,
  withUpdated,
  CONN_PAGE,
  type ConnList,
  HANDOFF_MAX,
  joinMessages,
  messagesSummary,
  payloadPreview,
  replayMessage,
  splitMessages,
  wsOrigin,
  wsSendArgs,
  wsSendInput,
  type WsConnection,
  type WsMessage,
  type WsOut,
  type WsSendResult,
} from "./ws";
import { MAX_WAIT } from "./replayTabs";

const PREVIEW = 300;

/** One message with its whole payload; throws when it is over 2 MB (cut short). */
async function wholeMessage(connection: number, id: number): Promise<WsMessage> {
  const d = await run<{ items: WsMessage[] }>(["ws", "messages", String(connection), "--after", String(id - 1), "--limit", "1", "--max-body", "2000000"]);
  const m = d.items?.[0];
  if (!m || m.id !== id) throw new Error(`Message #${id} not found`);
  requireWhole(m.payload, `Message #${id}`);
  return m;
}

const preview = (m: WsMessage) => payloadPreview(m, PREVIEW);

const CONN_COLUMNS: Column<WsConnection>[] = [
  { key: "id", label: "#", width: 50, value: (r) => r.id, align: "right" },
  { key: "host", label: "Host", width: 170, value: (r) => hostOf(r.url.replace(/^ws/, "http")) },
  { key: "path", label: "URL", width: 300, value: (r) => pathOf(r.url.replace(/^ws/, "http")) },
  { key: "state", label: "State", width: 70, value: (r) => r.state, render: (r) => <span className={r.state === "open" ? "s2" : "muted"}>{r.state}</span> },
  { key: "messages", label: "Messages", width: 80, value: (r) => r.messages, align: "right" },
  { key: "close", label: "Close", width: 70, value: (r) => r.close_code, align: "right" },
  { key: "source", label: "Source", width: 70, value: (r) => r.source },
  { key: "time", label: "Opened", width: 170, value: (r) => r.time },
  { key: "error", label: "Note", width: 200, value: (r) => r.error ?? r.close_reason },
];

const MSG_COLUMNS: Column<WsMessage>[] = [
  { key: "id", label: "#", width: 56, value: (r) => r.id, align: "right" },
  { key: "dir", label: "", width: 28, value: (r) => r.direction, render: (r) => <span title={r.direction}>{arrow(r.direction)}</span> },
  { key: "opcode", label: "Type", width: 60, value: (r) => r.opcode },
  { key: "length", label: "Length", width: 70, value: (r) => r.length ?? null, align: "right" },
  { key: "payload", label: "Payload", width: 460, value: preview },
  { key: "intercept", label: "Intercept", width: 80, value: (r) => r.intercept ?? null },
  { key: "time", label: "Time", width: 170, value: (r) => r.time ?? null },
];

/** A Replay handoff for a connection: its handshake and the given messages. */
async function replayHandoff(c: WsConnection, messages: WsOut[]): Promise<Omit<RepeaterTab, "key">> {
  if (c.history_id == null) throw new Error(`Connection #${c.id} has no recorded handshake`);
  const h = await historyRequest(c.history_id);
  return {
    raw: h.raw,
    target: wsOrigin(c.url),
    ws: messages,
    title: `WS ${pathOf(c.url.replace(/^ws/, "http")).slice(0, 20)}`,
    origin: { view: "ws", label: `WS #${c.id}` },
  };
}

type Conns = { items: WsConnection[] };

export function WebSockets({
  active,
  expanded = true,
  onToggleExpanded,
  headerSlot = null,
  endSlot = null,
}: {
  active: boolean;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  headerSlot?: HTMLDivElement | null;
  endSlot?: HTMLDivElement | null;
}) {
  const app = useApp();
  // The newest page, then what each poll adds and changes; older pages as the list is scrolled
  // to its end. Every change goes through `apply`, so the poll and a page load don't race.
  const [conns, setConns] = useState<ConnList>(NO_CONNS);
  const connsRef = useRef(conns);
  const apply = (f: (l: ConnList) => ConnList) => {
    connsRef.current = f(connsRef.current);
    setConns(connsRef.current);
  };
  usePoll(
    async () => {
      if (!connsRef.current.loaded) {
        const d = await run<Conns>(newestArgs());
        return apply(() => withNewest(d.items ?? []));
      }
      for (;;) {
        const d = await run<Conns>(newerArgs(connsRef.current));
        const items = d.items ?? [];
        apply((l) => withNewer(l, items));
        if (items.length < CONN_PAGE) break;
      }
      const open = openArgs(connsRef.current);
      if (!open) return;
      const d = await run<Conns>(open);
      const openItems = d.items ?? [];
      const closed = closedSince(connsRef.current, openItems);
      apply((l) => withUpdated(l, openItems));
      for (const id of closed) {
        const r = await run<Conns>(recheckArgs(id));
        apply((l) => withUpdated(l, r.items ?? []));
      }
    },
    2000,
    active,
  );
  const loadingOlder = useRef(false);
  const loadOlder = () => {
    const args = olderArgs(connsRef.current);
    if (!args || loadingOlder.current) return;
    loadingOlder.current = true;
    run<Conns>(args)
      .then((d) => apply((l) => withOlder(l, d.items ?? [])))
      .catch((e) => app.toast(e.message, "error"))
      .finally(() => {
        loadingOlder.current = false;
      });
  };
  const [selected, setSelected] = useState<number | null>(null);
  const [messages, setMessages] = useState<WsMessage[]>([]);
  const [current, setCurrent] = useState<number | null>(null);
  const [full, setFull] = useState<WsMessage | null>(null);
  const lastId = useRef(0);
  // The selection a poll's answer is for may have changed while it was on its way.
  const selectedRef = useRef<number | null>(null);
  selectedRef.current = selected;
  const { menu, open, close } = useMenu();
  const conn = conns.items.find((c) => c.id === selected) ?? null;

  useEffect(() => {
    setMessages([]);
    setCurrent(null);
    lastId.current = 0;
  }, [selected]);

  // New messages of the selected connection (ids only grow).
  usePoll(
    async () => {
      const conn = selectedRef.current;
      if (conn == null) return;
      const d = await run<{ items?: WsMessage[] }>(["ws", "messages", String(conn), "--after", String(lastId.current), "--limit", "2000", "--max-body", String(PREVIEW + 1)]);
      const items = d.items ?? [];
      if (conn !== selectedRef.current || !items.length) return;
      lastId.current = items[items.length - 1].id!;
      setMessages((m) => {
        const max = m.length ? m[m.length - 1].id! : 0;
        return [...m, ...items.filter((i) => i.id! > max)];
      });
    },
    1000,
    active && selected != null,
  );

  useEffect(() => {
    if (current == null || selected == null) return setFull(null);
    let live = true;
    run<{ items: WsMessage[] }>(["ws", "messages", String(selected), "--after", String(current - 1), "--limit", "1", "--max-body", "2000000"])
      .then((d) => live && setFull(d.items?.[0] ?? null))
      .catch((e) => live && app.toast(e.message, "error"));
    return () => {
      live = false;
    };
  }, [current, selected, app.toast]);

  const toReplay = (c: WsConnection, msgs: WsOut[]) =>
    replayHandoff(c, msgs).then(app.sendToRepeater, (e) => app.toast(e.message, "error"));

  const connMenu = (c: WsConnection, ev: React.MouseEvent) =>
    open(ev, [
      {
        label: "Send to Replay",
        shortcut: "Ctrl+R",
        // `--opcode` takes one type: each type's first ones, merged in order.
        action: () =>
          Promise.all(
            ["text", "binary"].map((op) =>
              run<{ items: WsMessage[] }>(["ws", "messages", String(c.id), "--direction", "to-server", "--opcode", op, "--limit", String(HANDOFF_MAX), "--max-body", "2000000"]),
            ),
          )
            .then(([text, binary]) => toReplay(c, connectionMessages(text.items ?? [], binary.items ?? [])))
            .catch((e) => app.toast(e.message, "error")),
      },
      ...organiserMenuItems(app.organiser.collections, (collectionId) => {
        if (c.history_id == null) return app.toast(`Connection #${c.id} has no recorded handshake`, "error");
        historyRequest(c.history_id)
          .then((h) =>
            app.sendToOrganiser({
              rawRequest: h.raw,
              rawResponse: rawResponse(h.entry),
              binary: h.binary,
              target: originOf(c.url.replace(/^ws/, "http")),
              url: c.url,
              tool: "WebSockets",
              statusCode: h.entry.response?.status ?? null,
              historyId: c.history_id,
              collectionId,
            }),
          )
          .catch((e) => app.toast(e.message, "error"));
      }),
      "-",
      { label: "Copy URL", action: () => navigator.clipboard.writeText(c.url) },
    ]);

  const msgMenu = (m: WsMessage, ev: React.MouseEvent) =>
    open(ev, [
      // Replay sends text and binary messages; control frames aren't messages to send.
      ...(m.opcode === "text" || m.opcode === "binary"
        ? [
            {
              label: "Send to Replay",
              action: () =>
                conn &&
                wholeMessage(conn.id, m.id!)
                  .then((x) => toReplay(conn, [replayMessage(x)]))
                  .catch((e) => app.toast(e.message, "error")),
            },
          ]
        : []),
      {
        label: "Copy payload",
        action: () =>
          conn &&
          wholeMessage(conn.id, m.id!)
            .then((x) => navigator.clipboard.writeText(bodyText(x.payload)))
            .catch((e) => app.toast(e.message, "error")),
      },
    ]);

  const items = conns.items;
  const countLabel = `${items.length.toLocaleString("en-US")} connection${items.length === 1 ? "" : "s"}`;
  return (
    <div className="col fill">
      {headerSlot &&
        onToggleExpanded &&
        createPortal(
          <button
            type="button"
            className={`proxy-collapse-btn${expanded ? " open" : ""}`}
            onClick={onToggleExpanded}
            aria-expanded={expanded}
            title={expanded ? "Collapse WebSockets toolbar" : "Expand WebSockets toolbar"}
          >
            <span className="proxy-collapse-arrow" aria-hidden="true">▸</span>
          </button>,
          headerSlot,
        )}
      {endSlot &&
        createPortal(
          <span className="proxy-header-count muted">{countLabel}</span>,
          endSlot,
        )}
      {expanded && (
        <div className="toolbar proxy-collapsible-bar">
          <span className="muted">
            {countLabel}
            {conns.more ? " (older ones load at the end of the list)" : ""}
            {conn ? ` · #${conn.id} ${conn.url}${conn.extensions ? ` · ${conn.extensions}` : ""}` : ""}
          </span>
          {conns.more && (
            <button className="btn small" onClick={loadOlder}>
              Load older
            </button>
          )}
          <span className="grow" />
          <span className="muted">Hold messages with Intercept (WebSocket boxes).</span>
        </div>
      )}
      <Split id="ws" dir="col" initial={0.3}>
        <DataTable
          rows={items}
          columns={CONN_COLUMNS}
          rowKey={(r) => r.id}
          selected={selected}
          onSelect={(r) => setSelected(r.id)}
          onContextMenu={connMenu}
          onEndReached={loadOlder}
          initialSort={{ key: "id", desc: true }}
          empty="No WebSocket connections yet. They appear here when a browser using the proxy opens one."
        />
        <Split id="ws-msg" dir="row" initial={0.6}>
          <DataTable
            rows={messages}
            columns={MSG_COLUMNS}
            rowKey={(r) => r.id!}
            selected={current}
            onSelect={(r) => setCurrent(r.id)}
            onContextMenu={msgMenu}
            initialSort={{ key: "id", desc: false }}
            empty={selected == null ? "Select a connection" : "No messages"}
          />
          <HttpView
            title={full ? `${arrow(full.direction)} ${full.opcode} #${full.id}${full.compressed ? " (compressed)" : ""}` : "Message"}
            value={full ? bodyText(full.payload) : ""}
            binary={isBinary(full?.payload)}
            opensIn={full?.opcode === "binary" ? "hex" : "raw"}
            placeholder="Select a message"
          />
        </Split>
      </Split>
      <Menu menu={menu} close={close} />
    </div>
  );
}

// ---------------- Replay: WebSocket mode ----------------

// Results survive switching tabs (the tab view remounts), keyed by tab; so does a run in
// flight, so its result lands in its tab and Stop stays (replayCalls.ts).
interface WsSnapshot {
  timestamp: number;
  raw: string;
  target: string;
  text: string;
  wait: number;
  until: string;
  outcome: WsSendResult | string;
}

const wsHistoryByTab = tabSlot<{
  list: WsSnapshot[];
  at: number;
  draft: { raw: string; target: string; text: string; wait: number; until: string } | null;
}>({ list: [], at: -1, draft: null });

function guessWsTarget(raw: string, current: string): string {
  if (current) return current;
  const host = /^host:\s*(\S+)/im.exec(raw)?.[1];
  return host ? `${/:443$/.test(host) ? "https" : "http"}://${host.replace(/:443$/, "")}` : "";
}

function normalizeWsUrlForParts(url: string): string {
  return url.replace(/^ws(s?):/i, "http$1:");
}

export function WsReplayTab({
  tab,
  authProfiles = [],
  layoutPrefs: propLayoutPrefs,
  updateLayout: propUpdateLayout,
  registerCommit,
}: {
  tab: RepeaterTab;
  authProfiles?: string[];
  layoutPrefs?: RepeaterLayoutPrefs;
  updateLayout?: (patch: Partial<RepeaterLayoutPrefs>) => void;
  registerCommit?: (fn: (() => void) | null) => void;
}) {
  const app = useApp();
  const [localLayout, setLocalLayout] = useState<RepeaterLayoutPrefs>(DEFAULT_REPEATER_LAYOUT);
  const layoutPrefs = propLayoutPrefs ?? localLayout;
  const updateLayout = useCallback(
    (patch: Partial<RepeaterLayoutPrefs>) => {
      if (propUpdateLayout) propUpdateLayout(patch);
      else setLocalLayout((p) => ({ ...p, ...patch }));
    },
    [propUpdateLayout],
  );

  const [raw, setRaw] = useState(tab.raw);
  const [target, setTarget] = useState(tab.target);
  const [text, setText] = useState(joinMessages(tab.ws ?? []));
  const [wait, setWait] = useState(tab.wsWait ?? 3);
  const [until, setUntil] = useState(tab.wsUntil ?? "");
  const [notes, setNotes] = useState(tab.notes ?? "");
  const [hist, setHist] = useTabSlot(wsHistoryByTab, tab.key);
  const currentSnap = hist.at >= 0 && hist.at < hist.list.length ? hist.list[hist.at] : undefined;
  const result = currentSnap?.outcome ?? null;

  const [current, setCurrent] = useState<number | null>(null);
  const [options, setOptions] = useSendOptions(tab);
  const [showOptions, setShowOptions] = useState(false);
  const [showTargetPop, setShowTargetPop] = useState(false);
  const [showBackHist, setShowBackHist] = useState(false);
  const [showFwdHist, setShowFwdHist] = useState(false);
  const [showRailSettings, setShowRailSettings] = useState(false);
  const [targetDraft, setTargetDraft] = useState(() => parseTargetParts(normalizeWsUrlForParts(target || guessWsTarget(raw, ""))));
  const optionsId = useId();
  const optionsBtnRef = useRef<HTMLButtonElement>(null);
  const targetBtnRef = useRef<HTMLButtonElement>(null);
  const backHistBtnRef = useRef<HTMLButtonElement>(null);
  const fwdHistBtnRef = useRef<HTMLButtonElement>(null);
  const railSetBtnRef = useRef<HTMLButtonElement>(null);

  // The run in flight, so Stop can cancel it.
  const [call] = useTabSlot(replayCalls, tab.key);
  const busy = call != null;

  useEffect(() => {
    if (!showTargetPop) {
      setTargetDraft(parseTargetParts(normalizeWsUrlForParts(target || guessWsTarget(raw, ""))));
    }
  }, [target, raw, showTargetPop]);

  // A new result's rows aren't the old one's.
  useEffect(() => setCurrent(null), [result]);

  // The latest edits, for passing them up at once: on unmount, or when the tabs are saved on close.
  const { setRepeater, addReplayEditor } = app;
  const edits = useRef({ raw, target, text, wait, until, notes });
  edits.current = { raw, target, text, wait, until, notes };
  const commit = useCallback(() => {
    const { raw, target, text, wait, until, notes } = edits.current;
    setRepeater((ts) => {
      const cur = ts.find((x) => x.key === tab.key);
      const ws = splitMessages(text);
      const same = cur && cur.raw === raw && cur.target === target && joinMessages(cur.ws ?? []) === joinMessages(ws);
      if (!cur || (same && cur.wsWait === wait && (cur.wsUntil ?? "") === until && (cur.notes ?? "") === notes)) return ts;
      return ts.map((x) => (x.key === tab.key ? { ...x, raw, target, ws, wsWait: wait, wsUntil: until, notes } : x));
    });
  }, [tab.key, setRepeater]);
  useEffect(() => {
    registerCommit?.(commit);
    return () => registerCommit?.(null);
  }, [registerCommit, commit]);
  useEffect(() => {
    const t = setTimeout(commit, 300);
    return () => clearTimeout(t);
  }, [raw, target, text, wait, until, notes, commit]);
  useEffect(() => {
    const remove = addReplayEditor(commit);
    return () => {
      remove();
      commit();
    };
  }, [addReplayEditor, commit]);

  const messages = useMemo(() => splitMessages(text), [text]);
  const summary = useMemo(() => messagesSummary(messages), [messages]);
  const currentActiveLabels = activeLabels(options, "ws");

  const send = async () => {
    commit();
    const to = guessWsTarget(raw, target);
    if (!to) return app.toast("Set a target (ws://, wss://, http:// or https://host[:port]) or a Host header", "error");
    const problem = optionsProblem(options);
    if (problem) return app.toast(problem, "error");
    // A binary message that doesn't decode stops the send before anything goes out.
    let stdin: string;
    try {
      stdin = wsSendInput(raw, messages);
    } catch (e: any) {
      return app.toast(e.message, "error");
    }
    setTarget(to);
    const key = tab.key;
    const id = beginCall(key, "replay-ws-send");
    let r: WsSendResult | string;
    try {
      r = await run<WsSendResult>(wsSendArgs({ target: to, wait, until: until || undefined, options }), {
        stdin,
        call: id,
        project: app.project,
      });
    } catch (e: any) {
      r = failureText(e, "ws");
    }
    // Into the tab even if the view was remounted meanwhile; not if the tab closed.
    if (endCall(key, id)) {
      const snap: WsSnapshot = {
        timestamp: Date.now(),
        raw,
        target: to,
        text,
        wait,
        until,
        outcome: r,
      };
      wsHistoryByTab.update(key, (s) => {
        const base = s.at >= 0 && s.at < s.list.length - 1 ? s.list.slice(0, s.at + 1) : s.list;
        const nextList = [...base, snap].slice(-25);
        return { list: nextList, at: nextList.length - 1, draft: null };
      });
    }
  };

  const jumpToWsHistory = (nextAt: number) => {
    const maxAt = hist.draft ? hist.list.length : hist.list.length - 1;
    if (nextAt < 0 || nextAt > maxAt) return;
    const isDirty = currentSnap
      ? raw !== currentSnap.raw || target !== currentSnap.target || text !== currentSnap.text || wait !== currentSnap.wait || until !== currentSnap.until
      : false;
    setHist((s) => ({
      ...s,
      at: nextAt,
      draft: isDirty ? { raw, target, text, wait, until } : s.draft,
    }));
    const applyState = (st: { raw: string; target: string; text: string; wait: number; until: string }) => {
      setRaw(st.raw);
      if (st.target) setTarget(st.target);
      setText(st.text);
      setWait(st.wait);
      setUntil(st.until);
    };
    if (nextAt === hist.list.length && (isDirty ? true : Boolean(hist.draft))) {
      applyState(isDirty ? { raw, target, text, wait, until } : hist.draft!);
    } else if (nextAt < hist.list.length) {
      applyState(hist.list[nextAt]);
    }
    setShowBackHist(false);
    setShowFwdHist(false);
  };

  const maxStepAt = hist.draft ? hist.list.length : hist.list.length - 1;
  const backItems = useMemo(
    () =>
      hist.at > 0
        ? hist.list
            .slice(0, Math.min(hist.at, hist.list.length))
            .map((e, i) => ({
              index: i,
              timeText: new Date(e.timestamp).toTimeString().slice(0, 8),
              label: e.target || "(handshake)",
              statusText: typeof e.outcome === "string" ? "ERR" : e.outcome.upgraded ? `${e.outcome.received ?? 0} rx` : `${e.outcome.response?.status ?? "?"}`,
            }))
            .reverse()
        : [],
    [hist],
  );
  const fwdItems = useMemo(() => {
    const items =
      hist.at >= 0 && hist.at < hist.list.length - 1
        ? hist.list.slice(hist.at + 1).map((e, i) => ({
            index: hist.at + 1 + i,
            timeText: new Date(e.timestamp).toTimeString().slice(0, 8),
            label: e.target || "(handshake)",
            statusText: typeof e.outcome === "string" ? "ERR" : e.outcome.upgraded ? `${e.outcome.received ?? 0} rx` : `${e.outcome.response?.status ?? "?"}`,
          }))
        : [];
    if (hist.draft && hist.at < hist.list.length) {
      items.push({
        index: hist.list.length,
        timeText: "Draft",
        label: hist.draft.target || "(unsaved)",
        statusText: "unsaved",
      });
    }
    return items;
  }, [hist]);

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

  const wsDrawerPanel = layoutPrefs.drawerPanel === "notes" ? "notes" : "inspector";
  const openOrToggleDrawer = (panel: Extract<DrawerPanel, "inspector" | "notes">) => {
    if (layoutPrefs.drawerDock === "closed") {
      updateLayout({ drawerDock: "tabs", drawerPanel: panel });
    } else if (layoutPrefs.drawerDock === "tabs" && wsDrawerPanel === panel) {
      updateLayout({ drawerDock: "closed" });
    } else {
      updateLayout({ drawerPanel: panel });
    }
  };
  const toggleDock = () => updateLayout({ drawerDock: layoutPrefs.drawerDock === "stacked" ? "tabs" : "stacked" });
  const closeDrawer = () => updateLayout({ drawerDock: "closed" });

  const msgs = typeof result === "object" && result ? result.messages ?? [] : [];
  const rows = msgs.map((m, i) => ({ ...m, idx: i }));
  const shown = current == null ? null : msgs[current];
  const respStr =
    shown
      ? bodyText(shown.payload)
      : typeof result === "object" && result && !result.upgraded && result.response
      ? `HTTP/1.1 ${result.response.status} ${result.response.reason}\n${(result.response.headers ?? []).join("\n")}\n\n${bodyText(result.response.body)}`
      : "";
  const status =
    typeof result === "string"
      ? result
      : result && !result.upgraded
        ? `Not upgraded: ${result.response?.status ?? "?"} ${result.response?.reason ?? ""}`
        : result
          ? `${result.received} received · stopped: ${result.stopped}${result.close?.code ? ` · closed ${result.close.code}` : ""}${result.connection_id ? ` · connection #${result.connection_id}` : ""}${result.error ? ` · ${result.error}` : ""}`
          : "";

  return (
    <div className="col fill">
      {!layoutPrefs.headerCollapsed && (
        <div className="toolbar repeater-toolbar">
          <button className="btn primary" disabled={busy} onClick={send}>
            {busy ? "Connected…" : "Connect and send"}
          </button>

          <div className="popover-anchor">
            <button
              ref={optionsBtnRef}
              type="button"
              className={`btn icon-square${currentActiveLabels.length > 0 || showOptions ? " on-accent" : ""}`}
              onClick={() => setShowOptions((v) => !v)}
              aria-expanded={showOptions}
              aria-controls={optionsId}
              title={currentActiveLabels.length > 0 ? `Send Settings (${currentActiveLabels.join(", ")})` : "WebSocket Send Settings"}
            >
              ⚙
              {currentActiveLabels.length > 0 && <span className="btn-dot" />}
            </button>
            <SendSettingsPopover
              id={optionsId}
              open={showOptions}
              anchorRef={optionsBtnRef}
              kind="ws"
              options={options}
              set={setOptions}
              authProfiles={authProfiles}
              onClose={() => setShowOptions(false)}
            />
          </div>

          <button
            type="button"
            className="btn"
            disabled={!busy}
            onClick={() => stopCall(tab.key, cancelCli)}
            title={busy ? "Stop the connection. What was sent may already have reached the server." : "Nothing is connected right now"}
          >
            Cancel
          </button>

          <div className="split-nav" role="group" aria-label="WebSocket session history">
            <div className="popover-anchor">
              <div className="seg">
                <button type="button" disabled={hist.at <= 0} onClick={() => jumpToWsHistory(hist.at - 1)} title="Previous WS session">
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
                  title="Back WS history"
                  aria-label="Back WS history"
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
                ariaLabel="Back WS history"
              >
                <div className="popover-head"><span>Back History ({backItems.length})</span></div>
                <div className="hist-list">
                  {backItems.map((h) => (
                    <button key={h.index} type="button" className="hist-row" onClick={() => jumpToWsHistory(h.index)}>
                      <span className="muted mono">{h.timeText}</span>
                      <span className="method">WS</span>
                      <span className="hist-path mono">{h.label}</span>
                      <span className="tag">{h.statusText}</span>
                    </button>
                  ))}
                </div>
              </AnchoredPopover>
            </div>

            <div className="popover-anchor">
              <div className="seg">
                <button type="button" disabled={hist.at >= maxStepAt} onClick={() => jumpToWsHistory(hist.at + 1)} title="Next WS session">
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
                  title="Forward WS history"
                  aria-label="Forward WS history"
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
                ariaLabel="Forward WS history"
              >
                <div className="popover-head"><span>Forward History ({fwdItems.length})</span></div>
                <div className="hist-list">
                  {fwdItems.map((h) => (
                    <button key={h.index} type="button" className="hist-row" onClick={() => jumpToWsHistory(h.index)}>
                      <span className="muted mono">{h.timeText}</span>
                      <span className="method">WS</span>
                      <span className="hist-path mono">{h.label}</span>
                      <span className="tag">{h.statusText}</span>
                    </button>
                  ))}
                </div>
              </AnchoredPopover>
            </div>
          </div>

          <label className="label" title="Seconds to keep listening after the last message">Listen</label>
          <input
            className="input mono"
            type="number"
            min={0}
            max={MAX_WAIT}
            step={0.5}
            style={{ width: 64 }}
            value={wait}
            onChange={(e) => setWait(Math.min(MAX_WAIT, Math.max(0, Number(e.target.value) || 0)))}
          />
          <label className="label" title="Stop as soon as a received message matches this regex">Until</label>
          <input
            className="input mono"
            style={{ width: 140 }}
            placeholder="regex (optional)"
            value={until}
            onChange={(e) => setUntil(e.target.value)}
          />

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

            <div className="popover-anchor">
              <button
                ref={targetBtnRef}
                type="button"
                className="btn target-btn"
                onClick={() => {
                  if (!showTargetPop) {
                    setTargetDraft(parseTargetParts(normalizeWsUrlForParts(target || guessWsTarget(raw, ""))));
                  }
                  setShowTargetPop((v) => !v);
                }}
                aria-expanded={showTargetPop}
                title="Configure WebSocket Target URL, Host, Port, and TLS"
              >
                <span className="muted">Target:</span>{" "}
                <span className="mono">{target || guessWsTarget(raw, "") || "Not specified"}</span>{" "}
                <span aria-hidden>✎</span>
              </button>
              <AnchoredPopover
                open={showTargetPop}
                anchorRef={targetBtnRef}
                onClose={() => setShowTargetPop(false)}
                align="right"
                className="target-popover"
                role="dialog"
                ariaLabel="WebSocket target configuration"
              >
                <div className="popover-head">
                  <span>Configure WebSocket Target</span>
                  <button type="button" className="icon-btn tiny" onClick={() => setShowTargetPop(false)} aria-label="Close">×</button>
                </div>
                <div className="popover-section">
                  <div className="popover-field-row">
                    <label className="label" htmlFor={`${optionsId}-ws-url`}>Target URL</label>
                    <input
                      id={`${optionsId}-ws-url`}
                      className="input mono"
                      placeholder="wss://example.com"
                      value={target}
                      onChange={(e) => {
                        setTarget(e.target.value);
                        setTargetDraft(parseTargetParts(normalizeWsUrlForParts(e.target.value)));
                      }}
                    />
                  </div>
                  <div className="popover-field-row">
                    <label className="label" htmlFor={`${optionsId}-ws-host`}>Host</label>
                    <input
                      id={`${optionsId}-ws-host`}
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
                    <label className="label" htmlFor={`${optionsId}-ws-port`}>Port</label>
                    <input
                      id={`${optionsId}-ws-port`}
                      className="input mono"
                      placeholder={targetDraft.scheme === "https" ? "443" : "80"}
                      value={targetDraft.port}
                      onChange={(e) => {
                        const next = { ...targetDraft, port: e.target.value };
                        setTargetDraft(next);
                        if (next.host.trim()) setTarget(buildTargetUrl(next.scheme, next.host, next.port));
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
                          if (next.host.trim()) setTarget(buildTargetUrl(scheme, next.host, next.port));
                        }}
                      />
                      Use TLS
                    </label>
                  </div>
                  <div className="target-pop-actions">
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        const guessed = guessWsTarget(raw, "");
                        if (guessed) {
                          setTarget(guessed);
                          setTargetDraft(parseTargetParts(normalizeWsUrlForParts(guessed)));
                        }
                      }}
                    >
                      Infer from Host header
                    </button>
                  </div>
                </div>
              </AnchoredPopover>
            </div>
          </div>
        </div>
      )}

      <div className="repeater-workspace">
        <div className="repeater-panes">
          <Split id="ws-replay" dir="row">
            <Split id="ws-replay-in" dir="col" initial={0.5}>
              <HttpView
                title="Handshake"
                value={raw}
                onChange={setRaw}
                target={target}
                onTargetFromUrl={setTarget}
                allowRequestTools={true}
                onSendToDecoder={app.sendToDecoder}
                onSendToComparer={app.sendToComparer}
                onToast={app.toast}
              />
              <div className="col fill">
                <div className="ws-tab-header">
                  <span className="label" title="A line with --- starts the next text message; --- hex or --- base64 starts a binary one written that way">
                    Messages (separate with --- / --- hex / --- base64)
                  </span>
                  <span className="grow" />
                  <span className={summary.problem ? "s4 small" : "muted small"}>{summary.text}</span>
                </div>
                <textarea
                  className="input mono fill"
                  style={{ borderRadius: 0, border: 0 }}
                  spellCheck={false}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={'{"type":"subscribe"}\n---\n{"type":"ping"}'}
                />
              </div>
            </Split>
            <Split id="ws-replay-out" dir="col" initial={0.5}>
              <DataTable
                rows={rows}
                columns={[
                  { key: "idx", label: "#", width: 40, value: (r) => r.idx + 1, align: "right" },
                  { key: "dir", label: "", width: 28, value: (r) => r.direction, render: (r) => <span title={r.direction}>{arrow(r.direction)}</span> },
                  { key: "opcode", label: "Type", width: 60, value: (r) => r.opcode },
                  { key: "ms", label: "At", width: 70, value: (r) => r.elapsed_ms ?? null, render: (r) => `${r.elapsed_ms ?? 0} ms`, align: "right" },
                  { key: "payload", label: "Payload", width: 380, value: preview },
                ]}
                rowKey={(r) => r.idx}
                selected={current}
                onSelect={(r) => setCurrent(r.idx)}
                initialSort={{ key: "idx", desc: false }}
                empty={busy ? "Waiting for replies…" : "Connect to see the conversation"}
              />
              <HttpView
                title={shown ? `${arrow(shown.direction)} ${shown.opcode}` : typeof result === "object" && result && !result.upgraded ? "Upgrade Response" : "Message"}
                value={respStr}
                binary={isBinary(shown?.payload)}
                opensIn={shown?.opcode === "binary" ? "hex" : "raw"}
                placeholder="Select a message"
                onSendToDecoder={app.sendToDecoder}
                onSendToComparer={app.sendToComparer}
                onToast={app.toast}
              />
            </Split>
          </Split>
        </div>

        {layoutPrefs.drawerDock !== "closed" && (
          <>
            <div className="drawer-resize" onMouseDown={startDrawerResize} title="Drag to resize sidebar" />
            <aside className="repeater-drawer" style={{ width: layoutPrefs.drawerWidth }} aria-label="WebSocket Replay side panel">
              {layoutPrefs.drawerDock === "tabs" ? (
                wsDrawerPanel === "inspector" ? (
                  <RepeaterInspector
                    requestRaw={raw}
                    onRequestChange={setRaw}
                    responseRaw={respStr}
                    target={target}
                    onTargetChange={setTarget}
                    dockLayout="tabs"
                    onToggleDock={toggleDock}
                    onClose={closeDrawer}
                  />
                ) : (
                  <RepeaterNotes
                    notes={notes}
                    onChange={setNotes}
                    tabTitle={tab.title}
                    onToast={app.toast}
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
                      responseRaw={respStr}
                      target={target}
                      onTargetChange={setTarget}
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
                </div>
              )}
            </aside>
          </>
        )}

        <nav className="repeater-rail" aria-label="WebSocket sidebar rail">
          <button
            type="button"
            className={`rail-btn${layoutPrefs.drawerDock !== "closed" && (layoutPrefs.drawerDock === "stacked" || wsDrawerPanel === "inspector") ? " on" : ""}`}
            onClick={() => openOrToggleDrawer("inspector")}
            title="Toggle Handshake Inspector"
          >
            <span className="rail-label">Inspector</span>
          </button>
          <button
            type="button"
            className={`rail-btn${layoutPrefs.drawerDock !== "closed" && (layoutPrefs.drawerDock === "stacked" || wsDrawerPanel === "notes") ? " on" : ""}`}
            onClick={() => openOrToggleDrawer("notes")}
            title="Toggle Notes"
          >
            <span className="rail-label">
              Notes
              {notes.trim().length > 0 && <span className="rail-dot" />}
            </span>
          </button>
          <div className="rail-spacer" />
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
                  name="ws-drawer-dock"
                  checked={layoutPrefs.drawerDock === "tabs"}
                  onChange={() => updateLayout({ drawerDock: "tabs" })}
                />
                Tabbed drawer (single panel)
              </label>
              <label className="check popover-check">
                <input
                  type="radio"
                  name="ws-drawer-dock"
                  checked={layoutPrefs.drawerDock === "stacked"}
                  onChange={() => updateLayout({ drawerDock: "stacked" })}
                />
                Stacked drawer (Inspector + Notes)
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
        </nav>
      </div>

      <footer className="repeater-footer">
        <span className="footer-status">
          <span className={`footer-dot${busy ? " busy" : typeof result === "string" || (typeof result === "object" && result?.error) ? " err" : ""}`} />
          {busy ? "Connected…" : status || "Ready"}
        </span>
        {currentActiveLabels.length > 0 && (
          <span className="footer-opts muted">{currentActiveLabels.join(" · ")}</span>
        )}
        <div className="footer-right">
          {shown && (
            <span className="muted mono">
              {shown.direction === "to-server" ? "Sent" : "Recv"} · {shown.length ?? textBytes(bodyText(shown.payload), isBinary(shown.payload)).length} bytes
            </span>
          )}
        </div>
      </footer>
    </div>
  );
}
