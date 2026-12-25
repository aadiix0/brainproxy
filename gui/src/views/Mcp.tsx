// Burp-style MCP server workbench under Results › MCP:
// server control & multi-client setup snippets (including OpenCode & HuntBot/HackBot),
// grouped tool catalog & exclusions, interactive approvals with auto-approve toggle,
// live JSON-RPC call log inspector, and an interactive tool/resource tester.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cli, mcpHttp, type McpHttpStatus } from "../api";
import { subTabActions } from "../nav";
import { useApp } from "../store";
import { Icon } from "../ui/Icons";
import { Split } from "../ui/Split";
import { useActions } from "../ui/useActions";
import { McpInboxPanel } from "./McpInboxPanel";
import {
  applyReplayEdit,
  buildEngagementStartCommand,
  buildInboxListPayload,
  buildSharedServeCommand,
  deriveMcpConnectionState,
  formatRelativeAge,
  matchesHistoryFilter,
  matchesInboxSourceProject,
  parseRawRequestMeta,
  parseSendResponseData,
  projectBaseName,
  slugFolderId,
  summarizeResponseDiff,
  validateSharedDbPath,
} from "./mcpHelpers";
import {
  INBOX_COLLECTION_ID,
  addOrganiserItem,
  createOrganiserCollection,
  normalizeOrganiserColor,
  updateOrganiserItem,
  type OrganiserStatus,
} from "./organiser";
import {
  DEFAULT_MCP_CONFIG,
  MCP_CLIENT_META,
  MCP_EXCLUDED,
  MCP_RESOURCES,
  MCP_SUBTABS,
  MCP_TOOLS,
  MCP_TOOL_GROUPS,
  buildCliArgsFromTool,
  buildClientConfig,
  buildMcpEndpoints,
  buildSimulatedAgentCalls,
  countToolsByGroup,
  createInitialSeedLogs,
  evaluateApproval,
  formatBytes,
  formatDuration,
  inferToolScopeStatus,
  normalizeMcpState,
  parseJsonArgs,
  validateServerBounds,
  type McpApprovalItem,
  type McpApprovalRule,
  type McpAutoApproveMode,
  type McpCallStatus,
  type McpClientId,
  type McpLogEntry,
  type McpPersistedState,
  type McpRiskLevel,
  type McpServerConfig,
  type McpSubTab,
  type McpToolDef,
  type McpToolGroupId,
  type McpTransport,
} from "./mcpCatalog";

function copyText(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard) return Promise.resolve(false);
  return navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  );
}

function downloadFile(fileName: string, content: string, mime = "application/json") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function riskClass(risk: McpRiskLevel): string {
  if (risk === "critical") return "mcp-risk-critical";
  if (risk === "high") return "mcp-risk-high";
  if (risk === "medium") return "mcp-risk-medium";
  return "mcp-risk-low";
}

function statusClass(status: McpCallStatus): string {
  if (status === "ok") return "mcp-status-ok";
  if (status === "error" || status === "denied") return "mcp-status-err";
  if (status === "pending") return "mcp-status-warn";
  return "mcp-status-muted";
}

function prettyJson(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

export function McpView({ active: _active }: { active: boolean }) {
  const app = useApp();
  const storageKey = `brainproxy.mcp.v1:${app.project || "_default"}`;
  const [sub, setSub] = useState<McpSubTab>("connect");
  const [state, setState] = useState<McpPersistedState>(() => ({
    config: DEFAULT_MCP_CONFIG,
    disabledTools: [],
    toolRules: {},
    approvals: [],
    logs: createInitialSeedLogs(),
  }));
  const stateRef = useRef(state);
  stateRef.current = state;
  const loadedRef = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const simIdxRef = useRef(0);
  const rpcIdRef = useRef(10);

  // Server & Connect state
  const [draftConfig, setDraftConfig] = useState<McpServerConfig>(DEFAULT_MCP_CONFIG);
  const [boundsError, setBoundsError] = useState<string | null>(null);
  const [serverBusy, setServerBusy] = useState(false);
  const [clientId, setClientId] = useState<McpClientId>("orchestrator");
  const [snippetMode, setSnippetMode] = useState<"local" | "remote">("remote");
  const [copiedTag, setCopiedTag] = useState<string | null>(null);
  const [httpStatus, setHttpStatus] = useState<McpHttpStatus>({
    running: false,
    port: 9876,
    url: "http://127.0.0.1:9876/mcp",
    token: "",
    token_file: "",
    active_project: "",
    inbox_project: "",
  });
  const httpInboxProject = app.mcpTargetSettings.mode === "shared" ? app.effectiveMcpProject : "";
  const [httpPortDraft, setHttpPortDraft] = useState("9876");
  const [httpBusy, setHttpBusy] = useState(false);
  const [httpErr, setHttpErr] = useState<string | null>(null);
  const [showHttpToken, setShowHttpToken] = useState(false);
  const lastHttpSeqRef = useRef(0);
  const [newSecretName, setNewSecretName] = useState("");
  const [secretErr, setSecretErr] = useState<string | null>(null);
  const [sharedPathDraft, setSharedPathDraft] = useState(app.mcpTargetSettings.sharedProjectPath);
  const [sharedPathErr, setSharedPathErr] = useState<string | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyInfo, setVerifyInfo] = useState<{
    ok: boolean;
    message: string;
    scopeText: string;
    locked: boolean;
  } | null>(null);
  const [syncScopeBusy, setSyncScopeBusy] = useState(false);

  useEffect(() => {
    setSharedPathDraft(app.mcpTargetSettings.sharedProjectPath);
  }, [app.mcpTargetSettings.sharedProjectPath]);

  // Tools tab state
  const [toolSearch, setToolSearch] = useState("");
  const [toolGroupFilter, setToolGroupFilter] = useState<McpToolGroupId | "all">("all");
  const [toolAnnotFilter, setToolAnnotFilter] = useState<"all" | "readOnly" | "destructive" | "openWorld" | "untrusted">("all");
  const [showResources, setShowResources] = useState(true);
  const [showExcluded, setShowExcluded] = useState(false);

  // Approvals tab state
  const [denyReasons, setDenyReasons] = useState<Record<string, string>>({});
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [demoRunning, setDemoRunning] = useState(false);

  // Call Log tab state
  const [logSearch, setLogSearch] = useState("");
  const [logStatusFilter, setLogStatusFilter] = useState<McpCallStatus | "all">("all");
  const [logClientFilter, setLogClientFilter] = useState<string>("all");
  const [selectedLogId, setSelectedLogId] = useState<string | null>(null);
  const [inspectPane, setInspectPane] = useState<"request" | "response" | "meta">("response");

  // Tester tab state
  const [testerKind, setTesterKind] = useState<"tool" | "resource">("tool");
  const [testerTool, setTesterTool] = useState<string>("proxy_status");
  const [testerResource, setTesterResource] = useState<string>(MCP_RESOURCES[0].uri);
  const [testerMode, setTesterMode] = useState<"form" | "json">("form");
  const [testerArgs, setTesterArgs] = useState<Record<string, unknown>>({});
  const [testerRawJson, setTesterRawJson] = useState<string>("{}");
  const [testerJsonErr, setTesterJsonErr] = useState<string | null>(null);
  const [testerUseApproval, setTesterUseApproval] = useState(true);
  const [testerRunning, setTesterRunning] = useState(false);
  const [testerResult, setTesterResult] = useState<{
    status: McpCallStatus;
    durationMs: number;
    untrusted: boolean;
    envelope: unknown;
    logId?: string;
    note?: string;
  } | null>(null);

  // Persist helper
  const persistNow = useCallback(
    (snap: McpPersistedState) => {
      try {
        localStorage.setItem(storageKey, JSON.stringify(snap));
      } catch {}
      return cli(["project", "state", "mcp_workbench", "--set"], {
        project: app.project,
        stdin: JSON.stringify(snap),
      }).catch(() => {});
    },
    [app.project, storageKey],
  );

  const updateState = useCallback(
    (fn: (cur: McpPersistedState) => McpPersistedState) => {
      const next = fn(stateRef.current);
      stateRef.current = next;
      setState(next);
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {}
      if (!loadedRef.current) return;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null;
        void persistNow(stateRef.current);
      }, 400);
    },
    [persistNow, storageKey],
  );

  // Load persisted MCP workbench state for the active project
  useEffect(() => {
    let cancelled = false;
    loadedRef.current = false;
    cli<{ present?: boolean; data?: unknown }>(["project", "state", "mcp_workbench"], { project: app.project })
      .then((res) => {
        if (cancelled) return;
        let restored: McpPersistedState | null = null;
        if (res.ok && res.data?.present && res.data?.data) {
          restored = normalizeMcpState(res.data.data);
        } else {
          try {
            const raw = localStorage.getItem(storageKey);
            if (raw) restored = normalizeMcpState(JSON.parse(raw));
          } catch {}
        }
        const finalState = restored ?? {
          config: DEFAULT_MCP_CONFIG,
          disabledTools: [],
          toolRules: {},
          approvals: [],
          logs: createInitialSeedLogs(),
        };
        stateRef.current = finalState;
        setState(finalState);
        setDraftConfig(finalState.config);
        setSelectedLogId(finalState.logs[0]?.id ?? null);
        loadedRef.current = true;
      })
      .catch(() => {
        if (cancelled) return;
        try {
          const raw = localStorage.getItem(storageKey);
          if (raw) {
            const restored = normalizeMcpState(JSON.parse(raw));
            stateRef.current = restored;
            setState(restored);
            setDraftConfig(restored.config);
            setSelectedLogId(restored.logs[0]?.id ?? null);
          }
        } catch {}
        loadedRef.current = true;
      });
    return () => {
      cancelled = true;
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      if (loadedRef.current && !app.temp) {
        void persistNow(stateRef.current);
      }
    };
  }, [app.project, app.temp, persistNow, storageKey]);

  // Flush hook
  useEffect(() => {
    const onFlush = (e: Event) => {
      const detail = (e as CustomEvent<{ promises?: Promise<unknown>[] }>).detail;
      if (loadedRef.current && detail?.promises) {
        detail.promises.push(persistNow(stateRef.current));
      }
    };
    window.addEventListener("brainproxy:flush-project", onFlush);
    return () => window.removeEventListener("brainproxy:flush-project", onFlush);
  }, [persistNow]);

  // Keep live sidebar badge count synchronized
  const pendingApprovals = useMemo(
    () => state.approvals.filter((a) => a.status === "pending"),
    [state.approvals],
  );
  useEffect(() => {
    app.setMcpPendingCount(pendingApprovals.length);
  }, [app, pendingApprovals.length]);

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);

  const connection = useMemo(
    () =>
      deriveMcpConnectionState({
        running: state.config.running,
        logs: state.logs,
        nowMs,
      }),
    [nowMs, state.config.running, state.logs],
  );

  useEffect(() => {
    app.setMcpConnected(state.config.running);
    app.setMcpConnectionStatus(connection.status);
    app.setMcpActiveClient(connection.activeClient?.name ?? null);
  }, [app, connection.activeClient?.name, connection.status, state.config.running]);

  useEffect(() => {
    if (app.mcpFocusInboxKey > 0) setSub("inbox");
  }, [app.mcpFocusInboxKey]);

  // Command palette sub-tab jumps
  useActions([
    ...subTabActions("mcp", "MCP", MCP_SUBTABS, (s) => {
      app.setTab("mcp");
      setSub(s);
    }),
  ]);

  const flashCopied = (tag: string, msg: string) => {
    setCopiedTag(tag);
    app.toast(msg);
    setTimeout(() => setCopiedTag((cur) => (cur === tag ? null : cur)), 1500);
  };

  const appendLog = useCallback(
    (entry: McpLogEntry) => {
      updateState((cur) => ({
        ...cur,
        logs: [entry, ...cur.logs].slice(0, 250),
      }));
      setSelectedLogId(entry.id);
    },
    [updateState],
  );

  // Server Start / Stop / Restart
  const handleServerAction = useCallback(
    async (action: "start" | "stop" | "restart") => {
      setServerBusy(true);
      const t0 = performance.now();
      const args =
        action === "stop"
          ? ["mcp", "stop"]
          : [
              "mcp",
              action,
              "--host",
              stateRef.current.config.host,
              "--port",
              String(stateRef.current.config.port),
              "--transport",
              stateRef.current.config.transport,
            ];
      try {
        const res = await cli(args, { project: app.project });
        const running = action !== "stop";
        const nextStartedAt = running ? new Date().toISOString() : null;
        updateState((cur) => ({
          ...cur,
          config: { ...cur.config, running, startedAt: nextStartedAt },
        }));
        setDraftConfig((d) => ({ ...d, running, startedAt: nextStartedAt }));
        appendLog({
          id: `mcp-srv-${Date.now()}`,
          time: new Date().toISOString(),
          client: "Workbench",
          method: `server/${action}`,
          toolOrUri: `${stateRef.current.config.host}:${stateRef.current.config.port}`,
          origin: "mcp",
          status: res.ok ? "ok" : "error",
          durationMs: Math.max(1, Math.round(performance.now() - t0)),
          untrustedContent: false,
          scopeStatus: "local",
          requestPayload: { action, transport: stateRef.current.config.transport },
          responsePayload: res,
          errorMessage: res.ok ? undefined : res.error.message,
        });
        app.toast(
          action === "stop"
            ? "MCP server stopped"
            : action === "restart"
              ? `MCP server restarted on ${stateRef.current.config.host}:${stateRef.current.config.port}`
              : `MCP server running on ${stateRef.current.config.host}:${stateRef.current.config.port}`,
        );
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        app.toast(`MCP ${action} failed: ${msg}`, "error");
      } finally {
        setServerBusy(false);
      }
    },
    [app, appendLog, updateState],
  );

  // Execute Organiser, Replay folder/edit/batch/send, Inbox, or CLI tool calls
  const executeToolCall = useCallback(
    async (params: {
      client: string;
      tool: McpToolDef;
      args: Record<string, unknown>;
      scopeStatus: "in_scope" | "out_of_scope" | "local";
      existingLogId?: string;
    }) => {
      const { client, tool, args, scopeStatus } = params;
      const t0 = performance.now();
      const id = rpcIdRef.current++;
      const reqPayload = {
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name: tool.name, arguments: args },
      };

      const finish = (res: { ok: boolean; command: string; data?: unknown; error?: { kind: string; message: string } }) => {
        const durationMs = Math.max(1, Math.round(performance.now() - t0));
        const mcpResult = {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(res) }],
            structuredContent: res,
            isError: !res.ok,
            ...(tool.untrustedContent ? { _meta: { provenance: { untrusted_content: true } } } : {}),
          },
        };
        const logEntry: McpLogEntry = {
          id: params.existingLogId ?? `mcp-log-${Date.now()}-${id}`,
          time: new Date().toISOString(),
          client,
          method: "tools/call",
          toolOrUri: tool.name,
          origin: "mcp",
          status: res.ok ? "ok" : "error",
          durationMs,
          untrustedContent: tool.untrustedContent,
          scopeStatus,
          requestPayload: reqPayload,
          responsePayload: mcpResult,
          errorMessage: res.ok ? undefined : res.error?.message,
        };
        appendLog(logEntry);
        return { logEntry, mcpResult, ok: res.ok, durationMs };
      };

      // --- Local Workspace Organiser & Replay Folder / Batch / Edit / Send Tools ---
      if (tool.name === "organiser_folder_list") {
        const folders = app.organiser.collections.map((c) => ({
          id: c.id,
          name: c.name,
          count: app.organiser.items.filter((i) => i.collectionId === c.id).length,
        }));
        return finish({ ok: true, command: tool.name, data: { folders } });
      }

      if (tool.name === "organiser_folder_create") {
        const name = String(args.name ?? "AI Folder").trim() || "AI Folder";
        let folderId = INBOX_COLLECTION_ID;
        let created = false;
        const found = app.organiser.collections.find((c) => c.name.toLowerCase() === name.toLowerCase());
        if (found) {
          folderId = found.id;
        } else {
          app.setOrganiser((cur) => {
            const made = createOrganiserCollection(cur, name);
            if (made.collection) folderId = made.collection.id;
            return made.state;
          });
          created = true;
          app.pulseTab("organiser");
          app.recordMcpBatch({
            id: `batch-org-${Date.now()}-${id}`,
            time: new Date().toISOString(),
            client,
            kind: "organiser",
            folderId,
            folderName: name,
            itemIds: [],
            tabKeys: [],
            createdFolder: true,
          });
        }
        return finish({ ok: true, command: tool.name, data: { folder_id: folderId, name, created } });
      }

      if (tool.name === "organiser_add" || tool.name === "organiser_share_batch") {
        const folderName = String(args.folder ?? "AI Findings").trim() || "AI Findings";
        const rawItems =
          tool.name === "organiser_share_batch" && Array.isArray(args.items)
            ? (args.items as Record<string, unknown>[])
            : [args];
        let folderId = INBOX_COLLECTION_ID;
        let createdFolder = false;
        const itemIds: number[] = [];
        app.setOrganiser((cur) => {
          let nextState = cur;
          const existing = cur.collections.find((c) => c.name.toLowerCase() === folderName.toLowerCase());
          if (existing) {
            folderId = existing.id;
          } else {
            const made = createOrganiserCollection(nextState, folderName);
            nextState = made.state;
            if (made.collection) {
              folderId = made.collection.id;
              createdFolder = true;
            }
          }
          for (const rawItem of rawItems) {
            const url = String(rawItem.url ?? "https://example.test/");
            const method = String(rawItem.method ?? "GET").toUpperCase();
            const rawReq =
              typeof rawItem.raw_request === "string" && rawItem.raw_request
                ? rawItem.raw_request
                : `${method} ${parseRawRequestMeta("", url).path || "/"} HTTP/1.1\r\nHost: ${(() => { try { return new URL(url).host; } catch { return "example.test"; } })()}\r\n\r\n`;
            const added = addOrganiserItem(nextState, {
              rawRequest: rawReq,
              rawResponse: typeof rawItem.raw_response === "string" ? rawItem.raw_response : "",
              url,
              target: (() => { try { return new URL(url).origin; } catch { return ""; } })(),
              tool: `MCP (${client})`,
              color: normalizeOrganiserColor(typeof rawItem.color === "string" ? rawItem.color : undefined),
              status: (() => {
                const s = typeof rawItem.status === "string" ? rawItem.status.toLowerCase().replace(/\s+/g, "_") : "new";
                return (["new", "in_progress", "postponed", "done", "ignored"].includes(s) ? s : "new") as OrganiserStatus;
              })(),
              notes: typeof rawItem.notes === "string" ? rawItem.notes : `Shared via ${client}`,
              collectionId: folderId,
            });
            nextState = added.state;
            itemIds.push(added.item.id);
          }
          return nextState;
        });
        app.pulseTab("organiser");
        app.recordMcpBatch({
          id: `batch-org-${Date.now()}-${id}`,
          time: new Date().toISOString(),
          client,
          kind: "organiser",
          folderId,
          folderName,
          itemIds,
          tabKeys: [],
          createdFolder,
        });
        return finish({
          ok: true,
          command: tool.name,
          data: { folder_id: folderId, folder: folderName, created_folder: createdFolder, item_ids: itemIds },
        });
      }

      if (tool.name === "organiser_update") {
        const itemId = Number(args.item_id);
        if (!Number.isFinite(itemId)) {
          return finish({ ok: false, command: tool.name, error: { kind: "usage", message: "item_id is required." } });
        }
        app.setOrganiser((cur) =>
          updateOrganiserItem(cur, itemId, {
            ...(typeof args.color === "string" ? { color: normalizeOrganiserColor(args.color) } : {}),
            ...(typeof args.status === "string"
              ? (() => {
                  const s = args.status.toLowerCase().replace(/\s+/g, "_");
                  return ["new", "in_progress", "postponed", "done", "ignored"].includes(s)
                    ? { status: s as OrganiserStatus }
                    : {};
                })()
              : {}),
            ...(typeof args.notes === "string" ? { notes: args.notes } : {}),
          }),
        );
        return finish({ ok: true, command: tool.name, data: { item_id: itemId, updated: true } });
      }

      if (tool.name === "replay_folder_list") {
        const folders = app.replayFolders.map((f) => ({
          id: f.id,
          name: f.name,
          tab_count: app.repeater.filter((t) => (t.folder ?? "inbox") === f.id).length,
        }));
        return finish({ ok: true, command: tool.name, data: { folders } });
      }

      if (tool.name === "replay_folder_create") {
        const name = String(args.name ?? "AI Folder").trim() || "AI Folder";
        const existing = app.replayFolders.find((f) => f.name.toLowerCase() === name.toLowerCase());
        if (existing) {
          app.setReplayActiveFolder(existing.id);
          return finish({ ok: true, command: tool.name, data: { folder_id: existing.id, name: existing.name, created: false } });
        }
        const folderId = slugFolderId("mcp", name);
        app.setReplayFolders((cur) => [...cur, { id: folderId, name }]);
        app.setReplayActiveFolder(folderId);
        app.pulseTab("repeater");
        app.recordMcpBatch({
          id: `batch-rep-${Date.now()}-${id}`,
          time: new Date().toISOString(),
          client,
          kind: "replay",
          folderId,
          folderName: name,
          itemIds: [],
          tabKeys: [],
          createdFolder: true,
        });
        return finish({ ok: true, command: tool.name, data: { folder_id: folderId, name, created: true } });
      }

      if (tool.name === "replay_add" || tool.name === "replay_share_batch") {
        const folderName = String(args.folder ?? "AI Batch").trim() || "AI Batch";
        const list =
          tool.name === "replay_share_batch" && Array.isArray(args.requests)
            ? (args.requests as Record<string, unknown>[])
            : [args];
        const tabsInput = list.map((r, idx) => {
          const url = String(r.url ?? "https://example.test/");
          const method = String(r.method ?? "GET").toUpperCase();
          let host = "example.test";
          let path = "/";
          let target = "https://example.test";
          try {
            const u = new URL(url);
            host = u.host;
            path = `${u.pathname}${u.search}` || "/";
            target = u.origin;
          } catch {}
          const raw =
            typeof r.raw === "string" && r.raw.trim()
              ? r.raw
              : `${method} ${path} HTTP/1.1\r\nHost: ${host}\r\nAccept: application/json\r\n\r\n`;
          return {
            title: String(r.title ?? (`${method} ${path}`.slice(0, 28) || `AI ${idx + 1}`)),
            target,
            raw,
            notes: `Added by ${client} via MCP`,
            color: "violet",
          };
        });
        const placed = app.addReplayTabsInFolder(folderName, tabsInput);
        app.recordMcpBatch({
          id: `batch-rep-${Date.now()}-${id}`,
          time: new Date().toISOString(),
          client,
          kind: "replay",
          folderId: placed.folderId,
          folderName: placed.folderName,
          itemIds: [],
          tabKeys: placed.tabKeys,
          createdFolder: placed.createdFolder,
        });

        const sendResults: unknown[] = [];
        if (tool.name === "replay_share_batch" && Boolean(args.send)) {
          for (let i = 0; i < tabsInput.length; i += 1) {
            const t = tabsInput[i];
            const tabKey = placed.tabKeys[i];
            const meta = parseRawRequestMeta(t.raw, t.target);
            const sendRes = await cli(["send", "--method", meta.method, meta.url], { project: app.project });
            if (sendRes.ok && tabKey != null) {
              const parsed = parseSendResponseData(sendRes.data);
              app.recordReplayTabResponse(tabKey, {
                timestamp: Date.now(),
                url: meta.url,
                status: parsed.status,
                reason: parsed.reason,
                headers: parsed.headers,
                body: parsed.body,
                duration_ms: parsed.durationMs,
                historyId: parsed.historyId,
                rawRequest: t.raw,
                target: t.target,
              });
            }
            sendResults.push({ title: t.title, tab_key: tabKey, url: meta.url, ok: sendRes.ok, data: sendRes.ok ? sendRes.data : sendRes.error });
          }
        }
        return finish({
          ok: true,
          command: tool.name,
          data: {
            folder_id: placed.folderId,
            folder: placed.folderName,
            created_folder: placed.createdFolder,
            tab_keys: placed.tabKeys,
            ...(sendResults.length > 0 ? { sent: sendResults } : {}),
          },
        });
      }

      if (tool.name === "replay_edit") {
        const folderName = typeof args.folder === "string" ? args.folder.trim().toLowerCase() : "";
        const titleMatch = typeof args.title === "string" ? args.title.trim().toLowerCase() : "";
        const folderObj = folderName
          ? app.replayFolders.find((f) => f.name.toLowerCase() === folderName || f.id.toLowerCase() === folderName)
          : undefined;
        const candidate = app.repeater.find((t) => {
          if (folderObj && (t.folder ?? "inbox") !== folderObj.id) return false;
          if (titleMatch && !t.title.toLowerCase().includes(titleMatch)) return false;
          return true;
        });
        if (!candidate) {
          return finish({
            ok: false,
            command: tool.name,
            error: { kind: "not_found", message: "No matching Replay tab found to edit." },
          });
        }
        const edited = applyReplayEdit(candidate.raw, {
          method: typeof args.method === "string" ? args.method : undefined,
          path: typeof args.path === "string" ? args.path : undefined,
          setHeaders:
            args.set_headers && typeof args.set_headers === "object"
              ? (args.set_headers as Record<string, string>)
              : undefined,
          body: typeof args.body === "string" ? args.body : undefined,
        });
        app.setRepeater((cur) => cur.map((t) => (t.key === candidate.key ? { ...t, raw: edited } : t)));
        app.pulseTab("repeater");
        return finish({
          ok: true,
          command: tool.name,
          data: { tab_key: candidate.key, title: candidate.title, updated_request: edited },
        });
      }

      if (tool.name === "replay_send") {
        const folderName = typeof args.folder === "string" ? args.folder.trim().toLowerCase() : "";
        const titleMatch = typeof args.title === "string" ? args.title.trim().toLowerCase() : "";
        const folderObj = folderName
          ? app.replayFolders.find((f) => f.name.toLowerCase() === folderName || f.id.toLowerCase() === folderName)
          : undefined;
        const targets = app.repeater.filter((t) => {
          if (folderObj && (t.folder ?? "inbox") !== folderObj.id) return false;
          if (titleMatch && !t.title.toLowerCase().includes(titleMatch)) return false;
          return true;
        });
        if (targets.length === 0) {
          return finish({
            ok: false,
            command: tool.name,
            error: { kind: "not_found", message: "No Replay tabs found for replay_send. Add tabs or create a folder first." },
          });
        }
        const results = [];
        for (const t of targets.slice(0, 12)) {
          const meta = parseRawRequestMeta(t.raw, t.target || "https://example.test");
          const sendRes = await cli(["send", "--method", meta.method, meta.url], { project: app.project });
          const parsedLive = sendRes.ok ? parseSendResponseData(sendRes.data) : null;
          const rawLive = parsedLive
            ? parsedLive.raw
            : `HTTP/1.1 502 Error\r\n\r\n${sendRes.ok ? "" : sendRes.error.message}`;
          app.recordReplayTabResponse(t.key, {
            timestamp: Date.now(),
            url: meta.url,
            status: parsedLive?.status ?? 502,
            reason: parsedLive?.reason ?? "Error",
            headers: parsedLive?.headers ?? [],
            body: parsedLive?.body ?? (sendRes.ok ? "" : sendRes.error.message),
            duration_ms: parsedLive?.durationMs ?? 0,
            historyId: parsedLive?.historyId ?? null,
            rawRequest: t.raw,
            target: t.target || meta.target,
            error: sendRes.ok ? null : sendRes.error.message,
          });
          const baselineMatch = app.mcpInbox.find((i) => i.url === meta.url && i.rawResponse)?.rawResponse ?? "";
          const diff = baselineMatch ? summarizeResponseDiff(baselineMatch, rawLive) : null;
          results.push({
            tab_key: t.key,
            title: t.title,
            url: meta.url,
            history_id: parsedLive?.historyId ?? null,
            ok: sendRes.ok,
            saved_to_tab: true,
            response_preview: rawLive.slice(0, 600),
            ...(diff ? { baseline_diff: diff } : {}),
          });
        }
        app.pulseTab("repeater");
        return finish({ ok: true, command: tool.name, data: { sent_count: results.length, results } });
      }

      if (tool.name === "history_to_folder") {
        const destination = String(args.destination ?? "replay").toLowerCase() === "organiser" ? "organiser" : "replay";
        const folderName = String(args.folder ?? "AI History Batch").trim() || "AI History Batch";
        const limit = Math.max(1, Math.min(50, Number(args.limit ?? 15) || 15));
        const histRes = await cli<{ entries?: Array<{ id?: number; method?: string; url?: string; status?: number | null; origin?: string | null; requestRaw?: string; responseRaw?: string }> }>(
          ["history", "list", "--limit", String(Math.max(limit * 3, 50))],
          { project: app.project },
        );
        const rows = histRes.ok && Array.isArray(histRes.data?.entries) ? histRes.data.entries : [];
        const matched = rows
          .filter((e) =>
            matchesHistoryFilter(e, {
              search: typeof args.search === "string" ? args.search : undefined,
              method: typeof args.method === "string" ? args.method : undefined,
              statusClass: typeof args.status === "string" ? args.status : undefined,
              origin: typeof args.origin === "string" ? args.origin : undefined,
            }),
          )
          .slice(0, limit);
        if (matched.length === 0) {
          return finish({
            ok: true,
            command: tool.name,
            data: { destination, folder: folderName, matched: 0, added: 0 },
          });
        }
        if (destination === "organiser") {
          let folderId = INBOX_COLLECTION_ID;
          let createdFolder = false;
          const itemIds: number[] = [];
          app.setOrganiser((cur) => {
            let nextState = cur;
            const existing = cur.collections.find((c) => c.name.toLowerCase() === folderName.toLowerCase());
            if (existing) folderId = existing.id;
            else {
              const made = createOrganiserCollection(nextState, folderName);
              nextState = made.state;
              if (made.collection) {
                folderId = made.collection.id;
                createdFolder = true;
              }
            }
            for (const row of matched) {
              const url = String(row.url ?? "https://example.test/");
              const method = String(row.method ?? "GET").toUpperCase();
              const host = (() => { try { return new URL(url).host; } catch { return "example.test"; } })();
              const path = (() => { try { const u = new URL(url); return `${u.pathname}${u.search}` || "/"; } catch { return "/"; } })();
              const added = addOrganiserItem(nextState, {
                rawRequest: row.requestRaw || `${method} ${path} HTTP/1.1\r\nHost: ${host}\r\n\r\n`,
                rawResponse: row.responseRaw || "",
                url,
                target: (() => { try { return new URL(url).origin; } catch { return ""; } })(),
                tool: `MCP (${client})`,
                color: "blue",
                status: "new",
                notes: `Batch-copied from history #${row.id ?? "?"}`,
                collectionId: folderId,
              });
              nextState = added.state;
              itemIds.push(added.item.id);
            }
            return nextState;
          });
          app.pulseTab("organiser");
          app.recordMcpBatch({
            id: `batch-org-${Date.now()}-${id}`,
            time: new Date().toISOString(),
            client,
            kind: "organiser",
            folderId,
            folderName,
            itemIds,
            tabKeys: [],
            createdFolder,
          });
          return finish({
            ok: true,
            command: tool.name,
            data: { destination, folder_id: folderId, folder: folderName, matched: matched.length, added: itemIds.length, item_ids: itemIds },
          });
        }
        const tabsInput = matched.map((row) => {
          const url = String(row.url ?? "https://example.test/");
          const method = String(row.method ?? "GET").toUpperCase();
          const host = (() => { try { return new URL(url).host; } catch { return "example.test"; } })();
          const path = (() => { try { const u = new URL(url); return `${u.pathname}${u.search}` || "/"; } catch { return "/"; } })();
          const target = (() => { try { return new URL(url).origin; } catch { return "https://example.test"; } })();
          return {
            title: `${method} ${path}`.slice(0, 28),
            target,
            raw: row.requestRaw || `${method} ${path} HTTP/1.1\r\nHost: ${host}\r\n\r\n`,
            historyId: typeof row.id === "number" ? row.id : null,
            notes: `Batch-copied from history #${row.id ?? "?"} via ${client}`,
            color: "violet",
          };
        });
        const placed = app.addReplayTabsInFolder(folderName, tabsInput);
        app.recordMcpBatch({
          id: `batch-rep-${Date.now()}-${id}`,
          time: new Date().toISOString(),
          client,
          kind: "replay",
          folderId: placed.folderId,
          folderName: placed.folderName,
          itemIds: [],
          tabKeys: placed.tabKeys,
          createdFolder: placed.createdFolder,
        });
        return finish({
          ok: true,
          command: tool.name,
          data: { destination, folder_id: placed.folderId, folder: placed.folderName, matched: matched.length, added: placed.tabKeys.length, tab_keys: placed.tabKeys },
        });
      }

      if (tool.name === "mcp_inbox_list") {
        const sourceFilter = typeof args.source_project === "string" ? args.source_project : undefined;
        return finish({
          ok: true,
          command: tool.name,
          data: buildInboxListPayload({
            items: app.mcpInbox,
            draft: app.mcpPromptDraft,
            project: app.effectiveMcpProject,
            inboxMode: app.mcpTargetSettings.mode,
            sourceProjectFilter: sourceFilter,
          }),
        });
      }

      if (tool.name === "mcp_inbox_clear") {
        const sourceFilter = typeof args.source_project === "string" ? args.source_project.trim() : "";
        let cleared = 0;
        if (sourceFilter) {
          cleared = app.mcpInbox.filter((it) => matchesInboxSourceProject(it, sourceFilter)).length;
          app.setMcpInbox((cur) => cur.filter((it) => !matchesInboxSourceProject(it, sourceFilter)));
        } else {
          cleared = app.mcpInbox.length;
          app.setMcpInbox(() => []);
        }
        return finish({ ok: true, command: tool.name, data: { cleared, source_project: sourceFilter || null } });
      }

      // --- Standard CLI-backed tools ---
      const cliArgs = buildCliArgsFromTool(tool, args);
      const res = await cli(cliArgs, { project: app.project });
      return finish({ ...res, command: res.command ?? tool.name });
    },
    [app, appendLog],
  );

  // Enqueue a pending approval item
  const enqueueApproval = useCallback(
    (client: string, tool: McpToolDef, args: Record<string, unknown>, scopeStatus: "in_scope" | "out_of_scope" | "local") => {
      const item: McpApprovalItem = {
        id: `apr-${Date.now()}-${rpcIdRef.current++}`,
        time: new Date().toISOString(),
        client,
        tool: tool.name,
        args,
        riskLevel: tool.riskLevel,
        scopeStatus,
        status: "pending",
      };
      updateState((cur) => ({
        ...cur,
        approvals: [item, ...cur.approvals].slice(0, 100),
      }));
      app.pulseTab("mcp");
      app.toast(`MCP approval waiting: ${client} → ${tool.name}`, "info", () => {
        app.setTab("mcp");
        setSub("approvals");
      });
      return item;
    },
    [app, updateState],
  );

  // Approve / Deny handler
  const resolveApproval = useCallback(
    async (item: McpApprovalItem, decision: "approve" | "auto_allow" | "deny") => {
      setApprovingId(item.id);
      const tool = MCP_TOOLS.find((t) => t.name === item.tool);
      const now = new Date().toISOString();
      if (decision === "deny" || !tool) {
        const reason = denyReasons[item.id]?.trim() || "Denied by operator in MCP › Approvals.";
        updateState((cur) => ({
          ...cur,
          approvals: cur.approvals.map((a) =>
            a.id === item.id ? { ...a, status: "denied", reason, resolvedAt: now, resolvedBy: "operator" } : a,
          ),
        }));
        appendLog({
          id: `mcp-deny-${Date.now()}`,
          time: now,
          client: item.client,
          method: "tools/call",
          toolOrUri: item.tool,
          origin: "mcp",
          status: "denied",
          durationMs: 0,
          untrustedContent: Boolean(tool?.untrustedContent),
          scopeStatus: item.scopeStatus,
          requestPayload: { jsonrpc: "2.0", method: "tools/call", params: { name: item.tool, arguments: item.args } },
          responsePayload: {
            jsonrpc: "2.0",
            result: {
              isError: true,
              content: [{ type: "text", text: JSON.stringify({ ok: false, error: { kind: "denied", message: reason } }) }],
            },
          },
          errorMessage: reason,
        });
        setApprovingId(null);
        app.toast(`Denied ${item.tool}`);
        return;
      }

      if (decision === "auto_allow") {
        updateState((cur) => ({
          ...cur,
          toolRules: { ...cur.toolRules, [item.tool]: "auto" },
        }));
      }

      const exec = await executeToolCall({
        client: item.client,
        tool,
        args: item.args,
        scopeStatus: item.scopeStatus,
      });
      updateState((cur) => ({
        ...cur,
        approvals: cur.approvals.map((a) =>
          a.id === item.id
            ? {
                ...a,
                status: "approved",
                reason: decision === "auto_allow" ? "Approved & auto-allowed for tool" : "Approved once",
                resolvedAt: new Date().toISOString(),
                resolvedBy: "operator",
              }
            : a,
        ),
      }));
      setApprovingId(null);
      app.toast(
        exec.ok
          ? `Approved & ran ${item.tool} (${formatDuration(exec.durationMs)})`
          : `Ran ${item.tool} — returned error`,
        exec.ok ? "info" : "error",
      );
    },
    [app, appendLog, denyReasons, executeToolCall, updateState],
  );

  // Simulate an external AI agent request (tests Approvals + Auto-approve live)
  const handleSimulateAgentCall = useCallback(async () => {
    const samples = buildSimulatedAgentCalls();
    const pick = samples[simIdxRef.current % samples.length];
    simIdxRef.current += 1;
    const tool = MCP_TOOLS.find((t) => t.name === pick.tool);
    if (!tool) return;
    const scopeStatus = inferToolScopeStatus(tool, pick.args, app.isUrlInScope, app.hasScopeRules);
    const decision = evaluateApproval({
      tool,
      toolName: tool.name,
      config: stateRef.current.config,
      disabledTools: stateRef.current.disabledTools,
      toolRules: stateRef.current.toolRules,
      scopeStatus,
    });
    if (decision.action === "block") {
      appendLog({
        id: `mcp-blk-${Date.now()}`,
        time: new Date().toISOString(),
        client: pick.client,
        method: "tools/call",
        toolOrUri: tool.name,
        origin: "mcp",
        status: "denied",
        durationMs: 0,
        untrustedContent: tool.untrustedContent,
        scopeStatus,
        requestPayload: { jsonrpc: "2.0", method: "tools/call", params: { name: tool.name, arguments: pick.args } },
        responsePayload: { ok: false, error: { kind: "policy_blocked", message: decision.reason } },
        errorMessage: decision.reason,
      });
      app.toast(`Blocked ${pick.client} → ${tool.name}: ${decision.reason}`, "error");
      return;
    }
    if (decision.action === "allow") {
      const exec = await executeToolCall({ client: pick.client, tool, args: pick.args, scopeStatus });
      app.toast(`Auto-approved ${pick.client} → ${tool.name} (${formatDuration(exec.durationMs)})`);
      return;
    }
    enqueueApproval(pick.client, tool, pick.args, scopeStatus);
  }, [app, appendLog, enqueueApproval, executeToolCall]);

  // Save Server Bounds
  const handleSaveBounds = () => {
    const err = validateServerBounds(draftConfig);
    setBoundsError(err);
    if (err) return;
    updateState((cur) => ({
      ...cur,
      config: {
        ...cur.config,
        transport: draftConfig.transport,
        host: draftConfig.host.trim(),
        port: draftConfig.port,
        protocolVersion: draftConfig.protocolVersion,
        maxOutputBytes: draftConfig.maxOutputBytes,
        timeoutSecs: draftConfig.timeoutSecs,
        maxConcurrent: draftConfig.maxConcurrent,
        readOnlyMode: draftConfig.readOnlyMode,
        requireScope: draftConfig.requireScope,
      },
    }));
    app.toast("Saved MCP server settings");
  };

  // Add secret env var name (strictly BRAINPROXY_SECRET_*)
  const handleAddSecretEnv = () => {
    const clean = newSecretName.trim().toUpperCase();
    if (!clean) return;
    if (!clean.startsWith("BRAINPROXY_SECRET_")) {
      setSecretErr("Variable name must start with BRAINPROXY_SECRET_.");
      return;
    }
    setSecretErr(null);
    updateState((cur) => ({
      ...cur,
      config: {
        ...cur.config,
        secretEnvNames: cur.config.secretEnvNames.includes(clean)
          ? cur.config.secretEnvNames
          : [...cur.config.secretEnvNames, clean],
      },
    }));
    setNewSecretName("");
  };

  // Tester selection sync
  const activeToolDef = useMemo(() => MCP_TOOLS.find((t) => t.name === testerTool) ?? MCP_TOOLS[0], [testerTool]);
  const selectToolInTester = (name: string) => {
    const def = MCP_TOOLS.find((t) => t.name === name);
    setTesterKind("tool");
    setTesterTool(name);
    const nextArgs = def ? { ...def.exampleArgs } : {};
    setTesterArgs(nextArgs);
    setTesterRawJson(JSON.stringify(nextArgs, null, 2));
    setTesterJsonErr(null);
    setTesterResult(null);
    setSub("tester");
  };

  const selectResourceInTester = (uri: string) => {
    setTesterKind("resource");
    setTesterResource(uri);
    setTesterResult(null);
    setSub("tester");
  };

  const handleRunTester = async () => {
    setTesterRunning(true);
    try {
      if (testerKind === "resource") {
        const resDef = MCP_RESOURCES.find((r) => r.uri === testerResource)!;
        const t0 = performance.now();
        const id = rpcIdRef.current++;
        const res =
          resDef.uri === "brainproxy://inbox"
            ? {
                ok: true as const,
                command: "mcp inbox-list",
                data: buildInboxListPayload({
                  items: app.mcpInbox,
                  draft: app.mcpPromptDraft,
                  project: app.effectiveMcpProject,
                  inboxMode: app.mcpTargetSettings.mode,
                }),
              }
            : await cli([...resDef.cliPath], { project: app.project });
        const durationMs = Math.max(1, Math.round(performance.now() - t0));
        const mcpRes = {
          jsonrpc: "2.0",
          id,
          result: {
            contents: [{ uri: resDef.uri, mimeType: resDef.mimeType, text: JSON.stringify(res) }],
          },
        };
        const logId = `mcp-res-${Date.now()}-${id}`;
        appendLog({
          id: logId,
          time: new Date().toISOString(),
          client: "MCP Tester",
          method: "resources/read",
          toolOrUri: resDef.uri,
          origin: "mcp",
          status: res.ok ? "ok" : "error",
          durationMs,
          untrustedContent: false,
          scopeStatus: "local",
          requestPayload: { jsonrpc: "2.0", id, method: "resources/read", params: { uri: resDef.uri } },
          responsePayload: mcpRes,
          errorMessage: res.ok ? undefined : res.error.message,
        });
        setTesterResult({ status: res.ok ? "ok" : "error", durationMs, untrusted: false, envelope: mcpRes, logId });
        return;
      }

      let argsToRun = testerArgs;
      if (testerMode === "json") {
        const parsed = parseJsonArgs(testerRawJson);
        if (!parsed.ok) {
          setTesterJsonErr(parsed.error);
          return;
        }
        setTesterJsonErr(null);
        argsToRun = parsed.value;
        setTesterArgs(parsed.value);
      }

      const scopeStatus = inferToolScopeStatus(activeToolDef, argsToRun, app.isUrlInScope, app.hasScopeRules);
      const decision = evaluateApproval({
        tool: activeToolDef,
        toolName: activeToolDef.name,
        config: state.config,
        disabledTools: state.disabledTools,
        toolRules: state.toolRules,
        scopeStatus,
      });

      if (decision.action === "block") {
        const env = { ok: false, error: { kind: "policy_blocked", message: decision.reason } };
        setTesterResult({ status: "denied", durationMs: 0, untrusted: false, envelope: env, note: decision.reason });
        return;
      }

      if (testerUseApproval && decision.action === "ask") {
        enqueueApproval("MCP Tester", activeToolDef, argsToRun, scopeStatus);
        setTesterResult({
          status: "pending",
          durationMs: 0,
          untrusted: activeToolDef.untrustedContent,
          envelope: { status: "queued_for_approval", reason: decision.reason },
          note: "Queued in Approvals. Approve it there or enable Auto-approve.",
        });
        return;
      }

      const exec = await executeToolCall({
        client: "MCP Tester",
        tool: activeToolDef,
        args: argsToRun,
        scopeStatus,
      });
      setTesterResult({
        status: exec.ok ? "ok" : "error",
        durationMs: exec.durationMs,
        untrusted: activeToolDef.untrustedContent,
        envelope: exec.mcpResult,
        logId: exec.logEntry.id,
      });
    } finally {
      setTesterRunning(false);
    }
  };

  // Computed metrics & filtered lists
  const endpoints = useMemo(() => buildMcpEndpoints(state.config), [state.config]);
  const clientMeta = MCP_CLIENT_META.find((c) => c.id === clientId) ?? MCP_CLIENT_META[0];
  useEffect(() => {
    let alive = true;
    mcpHttp
      .status()
      .then((s) => {
        if (!alive) return;
        setHttpStatus(s);
        setHttpPortDraft(String(s.port));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!app.project && !httpInboxProject) return;
    mcpHttp
      .setProject(app.project, httpInboxProject)
      .then((res) => {
        setHttpStatus((cur) => ({
          ...cur,
          active_project: res.active_project,
          inbox_project: res.inbox_project,
        }));
      })
      .catch(() => {});
  }, [app.project, httpInboxProject]);

  useEffect(() => {
    if (!httpStatus.running) return;
    let alive = true;
    const tick = () => {
      mcpHttp
        .calls(lastHttpSeqRef.current)
        .then((res) => {
          if (!alive) return;
          if (res.seq > lastHttpSeqRef.current) lastHttpSeqRef.current = res.seq;
          for (const entry of res.calls) {
            appendLog({
              id: `http-mcp-${entry.seq}-${entry.time_ms}`,
              time: new Date(entry.time_ms || Date.now()).toISOString(),
              client: entry.client || "HTTP MCP Client",
              method: entry.method,
              toolOrUri: entry.tool_or_uri,
              origin: "mcp",
              status: entry.status === "error" ? "error" : "ok",
              durationMs: entry.duration_ms,
              untrustedContent: true,
              scopeStatus: "local",
              requestPayload: { project: entry.project, via: "localhost-http" },
              responsePayload: { status: entry.status, routedTo: entry.project },
            });
          }
        })
        .catch(() => {});
    };
    const timer = window.setInterval(tick, 2000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [appendLog, httpStatus.running]);

  const handleToggleHttpServer = async () => {
    setHttpErr(null);
    setHttpBusy(true);
    try {
      if (httpStatus.running) {
        const res = await mcpHttp.stop();
        setHttpStatus((cur) => ({ ...cur, running: res.running, port: res.port, url: res.url }));
        app.toast("Stopped localhost HTTP MCP server");
      } else {
        const parsed = Number(httpPortDraft.trim());
        if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
          setHttpErr("Port must be an integer between 1024 and 65535.");
          return;
        }
        const res = await mcpHttp.start(parsed, app.project, httpInboxProject);
        setHttpStatus(res);
        setHttpPortDraft(String(res.port));
        app.toast(`HTTP MCP server listening on ${res.url}`);
      }
    } catch (e) {
      setHttpErr(e instanceof Error ? e.message : String(e));
    } finally {
      setHttpBusy(false);
    }
  };

  const handleRotateHttpToken = async () => {
    try {
      const res = await mcpHttp.rotateToken();
      setHttpStatus((cur) => ({
        ...cur,
        token: res.token,
        token_file: res.token_file ?? cur.token_file,
      }));
      app.toast("Rotated HTTP MCP bearer token — update your client header or re-read token file");
    } catch (e) {
      app.toast(e instanceof Error ? e.message : "Failed to rotate token", "error");
    }
  };

  const snippet = useMemo(
    () =>
      buildClientConfig({
        client: clientId,
        mode: snippetMode,
        config: state.config,
        projectPath: app.effectiveMcpProject,
        activeProjectPath: app.project,
        disabledTools: state.disabledTools,
        httpUrl: httpStatus.url,
        httpAuthToken: showHttpToken ? httpStatus.token : undefined,
        httpTokenFile: httpStatus.token_file,
      }),
    [
      app.effectiveMcpProject,
      app.project,
      clientId,
      httpStatus.token,
      httpStatus.token_file,
      httpStatus.url,
      showHttpToken,
      snippetMode,
      state.config,
      state.disabledTools,
    ],
  );

  const sharedServeCmd = useMemo(
    () => buildSharedServeCommand(app.effectiveMcpProject),
    [app.effectiveMcpProject],
  );

  const activeScopeTargets = useMemo(() => {
    const hosts = new Set<string>();
    for (const raw of app.targetScope.include) {
      const h = raw.trim();
      if (h) hosts.add(h);
    }
    return Array.from(hosts);
  }, [app.targetScope.include]);

  const sharedScopeCmd = useMemo(
    () =>
      buildEngagementStartCommand(
        sharedPathDraft.trim() || app.effectiveMcpProject,
        activeScopeTargets,
        projectBaseName(app.project),
      ),
    [activeScopeTargets, app.effectiveMcpProject, app.project, sharedPathDraft],
  );

  const handleSelectTargetMode = (mode: "project" | "shared") => {
    if (mode === "shared") {
      const err = validateSharedDbPath(sharedPathDraft);
      if (err) {
        setSharedPathErr(err);
        return;
      }
      setSharedPathErr(null);
      app.setMcpTargetSettings({ mode: "shared", sharedProjectPath: sharedPathDraft.trim() });
      setVerifyInfo(null);
      app.toast(`MCP Inbox switched to Shared DB (${projectBaseName(sharedPathDraft)})`);
    } else {
      setSharedPathErr(null);
      app.setMcpTargetSettings({ mode: "project", sharedProjectPath: sharedPathDraft.trim() });
      setVerifyInfo(null);
      app.toast(`MCP Inbox switched to Active Project (${projectBaseName(app.project)})`);
    }
  };

  const handleSaveSharedPath = () => {
    const err = validateSharedDbPath(sharedPathDraft);
    if (err) {
      setSharedPathErr(err);
      return;
    }
    setSharedPathErr(null);
    app.setMcpTargetSettings({ mode: "shared", sharedProjectPath: sharedPathDraft.trim() });
    setVerifyInfo(null);
    app.toast(`Saved shared MCP DB: ${projectBaseName(sharedPathDraft)}`);
  };

  const handleVerifyTargetDb = async () => {
    const target = app.mcpTargetSettings.mode === "shared" ? sharedPathDraft.trim() : app.project;
    if (app.mcpTargetSettings.mode === "shared") {
      const err = validateSharedDbPath(target);
      if (err) {
        setSharedPathErr(err);
        return;
      }
    }
    setVerifyBusy(true);
    try {
      const [inboxRes, engRes] = await Promise.all([
        cli<{ count?: number }>(["mcp", "inbox-list"], { project: target }),
        cli<{ engagement?: { include?: string[]; name?: string } | null }>(["engagement", "show"], { project: target }),
      ]);
      const count = inboxRes.ok ? (inboxRes.data?.count ?? 0) : 0;
      const eng = engRes.ok ? engRes.data?.engagement : null;
      const scopeTargets = eng?.include ?? [];
      const scopeText =
        eng && scopeTargets.length > 0
          ? `Scope locked: ${scopeTargets.join(", ")}`
          : "No engagement scope locked yet (inbox polling works without scope)";
      setVerifyInfo({
        ok: inboxRes.ok,
        message: inboxRes.ok
          ? `${projectBaseName(target)} reachable · ${count} queued item${count === 1 ? "" : "s"}`
          : inboxRes.error?.message || "DB will be created on first publish when folder exists.",
        scopeText,
        locked: Boolean(eng),
      });
      if (inboxRes.ok && target === app.effectiveMcpProject) {
        await app.reloadMcpInbox();
      }
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleSyncActiveScopeToShared = async () => {
    const target = sharedPathDraft.trim();
    const err = validateSharedDbPath(target);
    if (err) {
      setSharedPathErr(err);
      return;
    }
    if (activeScopeTargets.length === 0) {
      app.toast("Active project has no enabled Target Scope hosts to sync.", "error");
      return;
    }
    setSyncScopeBusy(true);
    try {
      const args = ["engagement", "start", "--name", projectBaseName(app.project)];
      for (const h of activeScopeTargets) args.push("--target", h);
      const res = await cli(args, { project: target });
      if (res.ok) {
        app.toast(`Applied ${activeScopeTargets.length} scope target(s) to ${projectBaseName(target)}`);
        await handleVerifyTargetDb();
      } else {
        app.toast(res.error?.message || "Failed to apply engagement scope to shared DB", "error");
      }
    } finally {
      setSyncScopeBusy(false);
    }
  };

  const exposedCount = MCP_TOOLS.length - state.disabledTools.length;
  const errorLogCount = state.logs.filter((l) => l.status === "error" || l.status === "denied").length;
  const groupTotals = useMemo(() => countToolsByGroup(), []);

  const filteredTools = useMemo(() => {
    const q = toolSearch.trim().toLowerCase();
    return MCP_TOOLS.filter((t) => {
      if (toolGroupFilter !== "all" && t.group !== toolGroupFilter) return false;
      if (toolAnnotFilter === "readOnly" && !t.annotations.readOnly) return false;
      if (toolAnnotFilter === "destructive" && !t.annotations.destructive) return false;
      if (toolAnnotFilter === "openWorld" && !t.annotations.openWorld) return false;
      if (toolAnnotFilter === "untrusted" && !t.untrustedContent) return false;
      if (q && !t.name.toLowerCase().includes(q) && !t.summary.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [toolAnnotFilter, toolGroupFilter, toolSearch]);

  const uniqueClients = useMemo(
    () => ["all", ...Array.from(new Set(state.logs.map((l) => l.client)))],
    [state.logs],
  );

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return state.logs.filter((l) => {
      if (logStatusFilter !== "all" && l.status !== logStatusFilter) return false;
      if (logClientFilter !== "all" && l.client !== logClientFilter) return false;
      if (
        q &&
        !l.toolOrUri.toLowerCase().includes(q) &&
        !l.client.toLowerCase().includes(q) &&
        !l.method.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [logClientFilter, logSearch, logStatusFilter, state.logs]);

  const selectedLog = useMemo(
    () => filteredLogs.find((l) => l.id === selectedLogId) ?? state.logs.find((l) => l.id === selectedLogId) ?? null,
    [filteredLogs, selectedLogId, state.logs],
  );

  const testerDecision = useMemo(() => {
    const scopeStatus = inferToolScopeStatus(activeToolDef, testerArgs, app.isUrlInScope, app.hasScopeRules);
    return evaluateApproval({
      tool: activeToolDef,
      toolName: activeToolDef.name,
      config: state.config,
      disabledTools: state.disabledTools,
      toolRules: state.toolRules,
      scopeStatus,
    });
  }, [activeToolDef, app.hasScopeRules, app.isUrlInScope, state.config, state.disabledTools, state.toolRules, testerArgs]);

  return (
    <div className="fill mcp-root">
      {/* Top MCP Control Bar */}
      <div className="mcp-topbar">
        <div className="row gap">
          <span className={`mcp-dot ${state.config.running ? "on" : "off"}`} aria-hidden />
          <strong className="mcp-title">MCP Server</strong>
          <span className="mcp-chip mono">
            {state.config.running ? `${state.config.host}:${state.config.port}` : "stopped"}
          </span>
          <span
            className={`mcp-conn-pill ${connection.status}`}
            title={
              connection.status === "connected" && connection.activeClient
                ? `Connection established with ${connection.activeClient.name} (last activity ${formatRelativeAge(connection.activeClient.lastSeenMs, nowMs)})`
                : connection.status === "waiting"
                  ? "Server is running and listening. Waiting for an AI client handshake or tool call."
                  : "MCP server is stopped."
            }
          >
            <span className={`mcp-conn-dot ${connection.status}`} aria-hidden />
            <span>
              {connection.status === "connected" && connection.activeClient
                ? `Connection established · ${connection.activeClient.name}`
                : connection.label}
            </span>
          </span>
          <span className="mcp-chip">{state.config.transport.toUpperCase()}</span>
          <span className="mcp-chip mono">v{state.config.protocolVersion}</span>
        </div>

        <div className="row gap">
          {!state.config.running ? (
            <button className="btn primary small" disabled={serverBusy} onClick={() => void handleServerAction("start")}>
              Start
            </button>
          ) : (
            <>
              <button className="btn small" disabled={serverBusy} onClick={() => void handleServerAction("restart")}>
                Restart
              </button>
              <button className="btn small" disabled={serverBusy} onClick={() => void handleServerAction("stop")}>
                Stop
              </button>
            </>
          )}

          <div className="mcp-divider-v" />

          <label className="mcp-auto-toggle" title="Automatically approve eligible MCP tool calls within policy">
            <input
              type="checkbox"
              checked={state.config.autoApprove}
              onChange={(e) => {
                const checked = e.target.checked;
                updateState((cur) => ({ ...cur, config: { ...cur.config, autoApprove: checked } }));
                app.toast(checked ? "MCP auto-approve enabled" : "MCP auto-approve turned off");
              }}
            />
            <span>Auto-approve</span>
          </label>
          <select
            className="input mcp-select"
            value={state.config.autoApproveMode}
            disabled={!state.config.autoApprove}
            aria-label="Auto-approve policy"
            onChange={(e) =>
              updateState((cur) => ({
                ...cur,
                config: { ...cur.config, autoApproveMode: e.target.value as McpAutoApproveMode },
              }))
            }
          >
            <option value="manual_write">Manual write &amp; net</option>
            <option value="read_only">Read-only only</option>
            <option value="all_in_scope">All in-scope</option>
          </select>

          <button className="btn small" onClick={() => void handleSimulateAgentCall()} title="Simulate an incoming AI agent tool call to test approvals & logs">
            Simulate Call
          </button>
        </div>
      </div>

      {/* Sub-tab Strip */}
      <div className="mcp-subtabs">
        {MCP_SUBTABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`mcp-subtab${sub === id ? " on" : ""}`}
            onClick={() => setSub(id)}
          >
            <span>{label}</span>
            {id === "inbox" && app.mcpInbox.length > 0 && (
              <span className="mcp-subcount">{app.mcpInbox.length}</span>
            )}
            {id === "tools" && <span className="mcp-subcount">{exposedCount}/{MCP_TOOLS.length}</span>}
            {id === "approvals" && pendingApprovals.length > 0 && (
              <span className="mcp-subcount alert">{pendingApprovals.length}</span>
            )}
            {id === "logs" && state.logs.length > 0 && <span className="mcp-subcount">{state.logs.length}</span>}
          </button>
        ))}
        <span className="grow" />
        <span className="muted small">
          {app.hasScopeRules ? "Scope guard active" : "No scope rules set"} · Origin <code className="mono">mcp</code>
        </span>
      </div>

      {/* 1. SERVER & CONNECT */}
      {sub === "connect" && (
        <div className="fill mcp-body">
          <div className="mcp-stats-row">
            <div className="mcp-stat-card">
              <div className="label">Exposed Tools</div>
              <div className="mcp-stat-val">{exposedCount}</div>
              <div className="muted small">{MCP_TOOLS.length - exposedCount} disabled · {MCP_RESOURCES.length} resources</div>
            </div>
            <div className="mcp-stat-card">
              <div className="label">Protected Exclusions</div>
              <div className="mcp-stat-val">{MCP_EXCLUDED.length}</div>
              <div className="muted small">Always blocked under MCP</div>
            </div>
            <div className="mcp-stat-card" onClick={() => setSub("approvals")} style={{ cursor: "pointer" }}>
              <div className="label">Pending Approvals</div>
              <div className={`mcp-stat-val${pendingApprovals.length > 0 ? " warn" : ""}`}>{pendingApprovals.length}</div>
              <div className="muted small">{state.config.autoApprove ? state.config.autoApproveMode : "manual review"}</div>
            </div>
            <div className="mcp-stat-card" onClick={() => setSub("logs")} style={{ cursor: "pointer" }}>
              <div className="label">Total Calls</div>
              <div className="mcp-stat-val">{state.logs.length}</div>
              <div className="muted small">{errorLogCount} error / denied</div>
            </div>
          </div>

          <Split id="mcp-connect-split" dir="row" initial={0.42}>
            {/* Left: Server Settings & Endpoints */}
            <div className="mcp-panel-scroll">
              <div className="mcp-card">
                <div className="mcp-card-head">
                  <strong>Active Client Sessions</strong>
                  <span className={`mcp-conn-pill ${connection.status}`}>
                    <span className={`mcp-conn-dot ${connection.status}`} aria-hidden />
                    {connection.status === "connected"
                      ? `${connection.clients.length} connected`
                      : connection.status === "waiting"
                        ? "Waiting for handshake"
                        : "Server stopped"}
                  </span>
                </div>
                {connection.clients.length === 0 ? (
                  <div className="muted small">
                    {state.config.running ? (
                      <>
                        No AI client has sent a handshake or tool call in the last 5 minutes. Point your custom bot at the endpoint below (or click <strong>Simulate Call</strong> above to preview how a live connection appears).
                      </>
                    ) : (
                      "Start the MCP server to listen for client connections."
                    )}
                  </div>
                ) : (
                  <div className="mcp-clients-list">
                    {connection.clients.map((c) => (
                      <div key={c.name} className="mcp-client-row">
                        <span className="mcp-conn-dot connected" aria-hidden />
                        <strong className="small">{c.name}</strong>
                        {c.handshakeSeen && <span className="mcp-tag ro">initialized</span>}
                        <span className="muted small mono ellipsis grow">{c.lastTool}</span>
                        <span className="muted small">{c.calls} call{c.calls === 1 ? "" : "s"}</span>
                        <span className="muted small">{formatRelativeAge(c.lastSeenMs, nowMs)}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="row gap">
                  <button
                    className="btn small"
                    onClick={() => {
                      const ping = `curl -sS -X POST ${endpoints.httpUrl} -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"${state.config.protocolVersion}","capabilities":{},"clientInfo":{"name":"custom-aibot","version":"1.0"}}}'`;
                      void copyText(ping).then(() => flashCopied("ping", "Copied MCP initialize ping"));
                    }}
                  >
                    {copiedTag === "ping" ? "Copied Ping" : "Copy Handshake Ping"}
                  </button>
                  <span className="muted small">Active window: 5 min</span>
                </div>
              </div>

              <div className="mcp-card">
                <div className="mcp-card-head">
                  <div>
                    <strong>Localhost HTTP MCP Server (Burp-Style)</strong>
                    <div className="muted small">
                      Connect Huntbot once — all allowed tools route automatically to the open project
                    </div>
                  </div>
                  <div className="row gap">
                    <span className={`mcp-tag ${httpStatus.running ? "ro" : "off"}`}>
                      {httpStatus.running ? `Listening :${httpStatus.port}` : "Stopped"}
                    </span>
                    <button
                      type="button"
                      className={`btn small${httpStatus.running ? "" : " primary"}`}
                      disabled={httpBusy}
                      onClick={() => void handleToggleHttpServer()}
                    >
                      {httpBusy ? "…" : httpStatus.running ? "Stop HTTP" : "Start HTTP"}
                    </button>
                  </div>
                </div>
                {httpErr && <div className="error small">{httpErr}</div>}
                <div className="mcp-endpoint-row">
                  <span className="muted small">URL</span>
                  <code className="mono grow ellipsis" title={httpStatus.url}>
                    {httpStatus.url}
                  </code>
                  <input
                    className="input mono small"
                    style={{ width: 78 }}
                    value={httpPortDraft}
                    disabled={httpStatus.running}
                    onChange={(e) => setHttpPortDraft(e.target.value)}
                    title="Loopback port (1024-65535)"
                  />
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => void copyText(httpStatus.url).then(() => flashCopied("http-live", "Copied localhost HTTP MCP URL"))}
                  >
                    {copiedTag === "http-live" ? "Copied" : "Copy"}
                  </button>
                </div>
                <div className="mcp-endpoint-row">
                  <span className="muted small">Token</span>
                  <code className="mono grow ellipsis">
                    {httpStatus.token
                      ? showHttpToken
                        ? httpStatus.token
                        : `${httpStatus.token.slice(0, 8)}••••••••••••${httpStatus.token.slice(-6)}`
                      : "(starts on launch)"}
                  </code>
                  <button type="button" className="btn small" onClick={() => setShowHttpToken((v) => !v)}>
                    {showHttpToken ? "Hide" : "Show"}
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    disabled={!httpStatus.token}
                    onClick={() => void copyText(httpStatus.token).then(() => flashCopied("http-tok", "Copied Bearer token"))}
                  >
                    {copiedTag === "http-tok" ? "Copied" : "Copy"}
                  </button>
                  <button type="button" className="btn small" onClick={() => void handleRotateHttpToken()}>
                    Rotate
                  </button>
                </div>
                {httpStatus.token_file && (
                  <div className="mcp-endpoint-row">
                    <span className="muted small">Token file</span>
                    <code className="mono grow ellipsis" title={httpStatus.token_file}>
                      {httpStatus.token_file}
                    </code>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() =>
                        void copyText(httpStatus.token_file ?? "").then(() =>
                          flashCopied("http-tok-file", "Copied token file path"),
                        )
                      }
                    >
                      {copiedTag === "http-tok-file" ? "Copied" : "Copy"}
                    </button>
                  </div>
                )}
                <div className="mcp-endpoint-row">
                  <span className="muted small">Routing</span>
                  <code className="mono grow ellipsis" title={httpStatus.active_project || app.project}>
                    {projectBaseName(httpStatus.active_project || app.project)}
                  </code>
                  <span className={`mcp-tag ${app.hasScopeRules ? "ro" : "net"}`}>
                    {app.hasScopeRules ? "Scope configured" : "No scope locked"}
                  </span>
                </div>
                <div className="mcp-endpoint-row">
                  <span className="muted small">Inbox DB</span>
                  <code
                    className="mono grow ellipsis"
                    title={httpStatus.inbox_project || httpStatus.active_project || app.project}
                  >
                    {projectBaseName(httpStatus.inbox_project || httpStatus.active_project || app.project)}
                  </code>
                  <span className={`mcp-tag ${httpStatus.inbox_project ? "net" : "ro"}`}>
                    {httpStatus.inbox_project ? "Shared" : "Active project"}
                  </span>
                </div>
                <div className="muted small">
                  Binds strictly to <code className="mono">127.0.0.1</code> with Bearer auth. Inbox tools (<code className="mono">mcp_inbox_list</code>, <code className="mono">mcp_inbox_clear</code>, <code className="mono">brainproxy://inbox</code>) route to the Inbox DB; all other tools and <code className="mono">guard.rs</code> scope enforcement use the active open project.
                </div>
              </div>

              <div className="mcp-card">
                <div className="mcp-card-head">
                  <div>
                    <strong>MCP Target Database</strong>
                    <div className="muted small">Pick one destination for Publish to Inbox Queue &amp; client configs</div>
                  </div>
                  <div className="row gap">
                    <button
                      type="button"
                      className={`mcp-pill-btn${app.mcpTargetSettings.mode === "project" ? " active" : ""}`}
                      onClick={() => handleSelectTargetMode("project")}
                    >
                      Active Project DB
                    </button>
                    <button
                      type="button"
                      className={`mcp-pill-btn${app.mcpTargetSettings.mode === "shared" ? " active" : ""}`}
                      onClick={() => handleSelectTargetMode("shared")}
                    >
                      Shared Universal DB
                    </button>
                  </div>
                </div>
                <div className="mcp-endpoint-row">
                  <span className="muted small">Active</span>
                  <code className="mono grow ellipsis" title={app.effectiveMcpProject}>
                    {app.effectiveMcpProject}
                  </code>
                  <span className={`mcp-tag ${app.mcpTargetSettings.mode === "shared" ? "net" : "ro"}`}>
                    {app.mcpTargetSettings.mode === "shared" ? "Shared" : "Project"}
                  </span>
                </div>
                <div className="row gap">
                  <input
                    className="input grow mono small"
                    placeholder="C:\Users\AADII\bb-huntbot\sensitive\brainproxy\shared.bpdb"
                    value={sharedPathDraft}
                    onChange={(e) => {
                      setSharedPathDraft(e.target.value);
                      if (sharedPathErr) setSharedPathErr(null);
                    }}
                  />
                  <button type="button" className="btn primary small" onClick={handleSaveSharedPath}>
                    Save Shared
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    disabled={verifyBusy}
                    onClick={() => void handleVerifyTargetDb()}
                  >
                    {verifyBusy ? "Checking…" : "Verify DB"}
                  </button>
                </div>
                {sharedPathErr && <div className="error small">{sharedPathErr}</div>}
                {app.mcpTargetSettings.mode === "shared" && (
                  <>
                    <div className="mcp-endpoint-row">
                      <span className="muted small">Huntbot</span>
                      <code className="mono grow ellipsis" title={sharedServeCmd}>
                        {sharedServeCmd}
                      </code>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => void copyText(sharedServeCmd).then(() => flashCopied("huntbot-cmd", "Copied Huntbot shared MCP command"))}
                      >
                        {copiedTag === "huntbot-cmd" ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <div className="muted small">
                      Inbox queuing &amp; polling work across <strong>all hosts</strong> with no scope restriction. Outbound sending still passes through <code className="mono">guard.rs</code>; use explicit scope below if Huntbot needs to send requests.
                    </div>
                    <div className="row gap wrap">
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => void copyText(sharedScopeCmd).then(() => flashCopied("scope-cmd", "Copied engagement start command"))}
                      >
                        {copiedTag === "scope-cmd" ? "Copied Scope Cmd" : "Copy Scope Command"}
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        disabled={syncScopeBusy || activeScopeTargets.length === 0 || verifyInfo?.locked === true}
                        onClick={() => void handleSyncActiveScopeToShared()}
                        title={
                          verifyInfo?.locked
                            ? "Shared DB engagement scope is write-once and already locked"
                            : activeScopeTargets.length === 0
                              ? "Add enabled hosts under Target › Scope first"
                              : "Lock active project's enabled hosts onto the shared DB"
                        }
                      >
                        {syncScopeBusy ? "Syncing…" : "Sync Active Scope"}
                      </button>
                    </div>
                  </>
                )}
                {verifyInfo && (
                  <div className={`small ${verifyInfo.ok ? "muted" : "error"}`}>
                    <div>{verifyInfo.message}</div>
                    <div>{verifyInfo.scopeText}</div>
                  </div>
                )}
              </div>

              <div className="mcp-card">
                <div className="mcp-card-head">
                  <strong>Endpoints</strong>
                  <span className="muted small">Bind target for remote agents</span>
                </div>
                <div className="mcp-endpoint-row">
                  <span className="muted small">HTTP</span>
                  <code className="mono grow ellipsis">{endpoints.httpUrl}</code>
                  <button className="btn small" onClick={() => void copyText(endpoints.httpUrl).then(() => flashCopied("http", "Copied HTTP MCP endpoint"))}>
                    {copiedTag === "http" ? "Copied" : "Copy"}
                  </button>
                </div>
                <div className="mcp-endpoint-row">
                  <span className="muted small">SSE</span>
                  <code className="mono grow ellipsis">{endpoints.sseUrl}</code>
                  <button className="btn small" onClick={() => void copyText(endpoints.sseUrl).then(() => flashCopied("sse", "Copied SSE endpoint"))}>
                    {copiedTag === "sse" ? "Copied" : "Copy"}
                  </button>
                </div>
                <div className="mcp-endpoint-row">
                  <span className="muted small">CLI</span>
                  <code className="mono grow ellipsis">{snippet.cliCommand}</code>
                  <button className="btn small" onClick={() => void copyText(snippet.cliCommand).then(() => flashCopied("cli", "Copied stdio CLI command"))}>
                    {copiedTag === "cli" ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>

              <div className="mcp-card">
                <div className="mcp-card-head">
                  <strong>Server Configuration &amp; Bounds</strong>
                  <button className="btn primary small" onClick={handleSaveBounds}>
                    Save Settings
                  </button>
                </div>
                {boundsError && <div className="error small">{boundsError}</div>}
                <div className="mcp-form-grid">
                  <label className="mcp-field">
                    <span className="label">Transport</span>
                    <select
                      className="input"
                      value={draftConfig.transport}
                      onChange={(e) => setDraftConfig((d) => ({ ...d, transport: e.target.value as McpTransport }))}
                    >
                      <option value="both">Both (stdio + HTTP/SSE)</option>
                      <option value="stdio">Stdio only</option>
                      <option value="http">HTTP / SSE only</option>
                    </select>
                  </label>
                  <label className="mcp-field">
                    <span className="label">Protocol Version</span>
                    <select
                      className="input"
                      value={draftConfig.protocolVersion}
                      onChange={(e) =>
                        setDraftConfig((d) => ({
                          ...d,
                          protocolVersion: e.target.value as "2025-11-25" | "2026-07-28",
                        }))
                      }
                    >
                      <option value="2025-11-25">2025-11-25 (Handshake)</option>
                      <option value="2026-07-28">2026-07-28 (Subscriptions)</option>
                    </select>
                  </label>
                  <label className="mcp-field">
                    <span className="label">Bind Host</span>
                    <input
                      className="input mono"
                      value={draftConfig.host}
                      onChange={(e) => setDraftConfig((d) => ({ ...d, host: e.target.value }))}
                    />
                  </label>
                  <label className="mcp-field">
                    <span className="label">Port</span>
                    <input
                      className="input mono"
                      type="number"
                      min={1}
                      max={65535}
                      value={draftConfig.port}
                      onChange={(e) => setDraftConfig((d) => ({ ...d, port: Number(e.target.value) }))}
                    />
                  </label>
                  <label className="mcp-field">
                    <span className="label">Max Output ({formatBytes(draftConfig.maxOutputBytes)})</span>
                    <input
                      className="input mono"
                      type="number"
                      min={4096}
                      step={4096}
                      value={draftConfig.maxOutputBytes}
                      onChange={(e) => setDraftConfig((d) => ({ ...d, maxOutputBytes: Number(e.target.value) }))}
                    />
                  </label>
                  <label className="mcp-field">
                    <span className="label">Timeout (seconds)</span>
                    <input
                      className="input mono"
                      type="number"
                      min={5}
                      max={3600}
                      value={draftConfig.timeoutSecs}
                      onChange={(e) => setDraftConfig((d) => ({ ...d, timeoutSecs: Number(e.target.value) }))}
                    />
                  </label>
                  <label className="mcp-field">
                    <span className="label">Max Concurrent Calls</span>
                    <input
                      className="input mono"
                      type="number"
                      min={1}
                      max={64}
                      value={draftConfig.maxConcurrent}
                      onChange={(e) => setDraftConfig((d) => ({ ...d, maxConcurrent: Number(e.target.value) }))}
                    />
                  </label>
                </div>
                <div className="mcp-checks">
                  <label className="row gap small">
                    <input
                      type="checkbox"
                      checked={draftConfig.requireScope}
                      onChange={(e) => setDraftConfig((d) => ({ ...d, requireScope: e.target.checked }))}
                    />
                    <span>Enforce engagement scope guard on outbound agent calls</span>
                  </label>
                  <label className="row gap small">
                    <input
                      type="checkbox"
                      checked={draftConfig.readOnlyMode}
                      onChange={(e) => setDraftConfig((d) => ({ ...d, readOnlyMode: e.target.checked }))}
                    />
                    <span>Read-only mode (block all write, scan, fuzz, and send tools)</span>
                  </label>
                </div>
              </div>

              <div className="mcp-card">
                <div className="mcp-card-head">
                  <strong>Secret Env-Var Forwarding</strong>
                  <span className="muted small">Never stored in plaintext configs</span>
                </div>
                <div className="mcp-chip-list">
                  {state.config.secretEnvNames.map((name) => (
                    <span key={name} className="mcp-chip mono">
                      {name}
                      <button
                        type="button"
                        className="mcp-chip-x"
                        aria-label={`Remove ${name}`}
                        onClick={() =>
                          updateState((cur) => ({
                            ...cur,
                            config: {
                              ...cur.config,
                              secretEnvNames: cur.config.secretEnvNames.filter((n) => n !== name),
                            },
                          }))
                        }
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <div className="row gap">
                  <input
                    className="input grow mono"
                    placeholder="BRAINPROXY_SECRET_TOKEN"
                    value={newSecretName}
                    onChange={(e) => setNewSecretName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleAddSecretEnv()}
                  />
                  <button className="btn small" onClick={handleAddSecretEnv}>
                    Add
                  </button>
                </div>
                {secretErr && <div className="error small">{secretErr}</div>}
              </div>
            </div>

            {/* Right: Client Setup Snippets */}
            <div className="mcp-panel-scroll">
              <div className="mcp-card mcp-card-fill">
                <div className="mcp-card-head">
                  <div>
                    <strong>Connect an AI Agent</strong>
                    <div className="muted small">Ready-to-paste configs for coding assistants &amp; HuntBot/HackBot orchestrators</div>
                  </div>
                  <div className="mcp-seg">
                    <button
                      type="button"
                      className={snippetMode === "local" ? "on" : ""}
                      onClick={() => setSnippetMode("local")}
                    >
                      Local Stdio
                    </button>
                    <button
                      type="button"
                      className={snippetMode === "remote" ? "on" : ""}
                      onClick={() => setSnippetMode("remote")}
                    >
                      Remote HTTP/SSE
                    </button>
                  </div>
                </div>

                <div className="mcp-client-tabs">
                  {MCP_CLIENT_META.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`mcp-client-btn${clientId === c.id ? " on" : ""}`}
                      onClick={() => setClientId(c.id)}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>

                <div className="mcp-hint-box">
                  <div>
                    <strong className="mono">{clientMeta.fileName}</strong>
                    <span className="muted small"> · {clientMeta.where}</span>
                  </div>
                  <div className="muted small">{clientMeta.hint}</div>
                </div>

                <pre className="mcp-code-block mono">{snippet.content}</pre>

                <div className="row gap">
                  <button
                    className="btn primary small"
                    onClick={() => void copyText(snippet.content).then(() => flashCopied("cfg", `Copied ${clientMeta.label} config`))}
                  >
                    {copiedTag === "cfg" ? "Copied!" : `Copy ${clientMeta.label} Config`}
                  </button>
                  <button
                    className="btn small"
                    onClick={() => void copyText(snippet.cliCommand).then(() => flashCopied("cmd", "Copied CLI command"))}
                  >
                    {copiedTag === "cmd" ? "Copied!" : "Copy CLI Command"}
                  </button>
                  <button
                    className="btn small"
                    onClick={() =>
                      downloadFile(
                        snippet.fileName,
                        snippet.content,
                        snippet.language === "toml" ? "text/plain" : "application/json",
                      )
                    }
                  >
                    Download {snippet.fileName}
                  </button>
                </div>
              </div>
            </div>
          </Split>
        </div>
      )}

      {/* 1B. INBOX & LIVE PROMPT COMPOSER */}
      {sub === "inbox" && (
        <McpInboxPanel
          mcpConnected={state.config.running}
          demoRunning={demoRunning}
          onPublishToAgent={(b) => {
            appendLog({
              id: `mcp-pub-${Date.now()}`,
              time: new Date().toISOString(),
              client: "Operator",
              method: "notifications/inbox",
              toolOrUri: "brainproxy://inbox",
              origin: "mcp",
              status: "ok",
              durationMs: 1,
              untrustedContent: true,
              scopeStatus: "local",
              requestPayload: { itemCount: b.itemCount, tokens: b.tokens, redacted: b.redacted },
              responsePayload: { exposed_via: ["brainproxy://inbox", "mcp_inbox_list"] },
            });
            app.toast(
              `Published ${b.itemCount} item${b.itemCount === 1 ? "" : "s"} to ${projectBaseName(app.effectiveMcpProject)} (~${b.tokens} tok)`,
            );
          }}
          onRunDemoWorkflow={async () => {
            setDemoRunning(true);
            try {
              const repTool = MCP_TOOLS.find((t) => t.name === "replay_share_batch")!;
              const sendTool = MCP_TOOLS.find((t) => t.name === "replay_send")!;
              const orgTool = MCP_TOOLS.find((t) => t.name === "organiser_share_batch")!;
              const reqs =
                app.mcpInbox.filter((i) => i.selected).length > 0
                  ? app.mcpInbox
                      .filter((i) => i.selected)
                      .map((i) => ({
                        title: `${i.method} ${parseRawRequestMeta(i.rawRequest ?? "", i.url).path}`.slice(0, 28),
                        url: i.url,
                        method: i.method,
                        raw: i.rawRequest,
                      }))
                  : [
                      { title: "User 42 (Baseline)", url: "https://example.test/api/users/42", method: "GET" },
                      { title: "User 43 (IDOR Probe)", url: "https://example.test/api/users/43", method: "GET" },
                    ];
              await executeToolCall({
                client: "HackBot Demo",
                tool: repTool,
                args: { folder: "AI Demo Batch", requests: reqs, send: false },
                scopeStatus: "in_scope",
              });
              await executeToolCall({
                client: "HackBot Demo",
                tool: sendTool,
                args: { folder: "AI Demo Batch" },
                scopeStatus: "in_scope",
              });
              await executeToolCall({
                client: "HackBot Demo",
                tool: orgTool,
                args: {
                  folder: "AI Demo Findings",
                  items: reqs.map((r, idx) => ({
                    url: r.url,
                    method: r.method,
                    raw_request: "raw" in r ? r.raw : undefined,
                    color: idx === 1 ? "red" : "blue",
                    notes: idx === 1 ? "Flagged by AI demo for review" : "Baseline request",
                  })),
                },
                scopeStatus: "in_scope",
              });
              app.toast("Demo complete: created Replay & Organiser folders and ran Send!", "info", () => app.setTab("repeater"));
            } finally {
              setDemoRunning(false);
            }
          }}
        />
      )}

      {/* 2. TOOLS & PERMISSIONS */}
      {sub === "tools" && (
        <div className="fill mcp-body">
          <div className="mcp-filter-bar">
            <input
              className="input mcp-search"
              placeholder="Search tools by name or description…"
              value={toolSearch}
              onChange={(e) => setToolSearch(e.target.value)}
            />
            <div className="mcp-filter-chips">
              <button
                type="button"
                className={`mcp-pill-btn${toolGroupFilter === "all" ? " on" : ""}`}
                onClick={() => setToolGroupFilter("all")}
              >
                All ({MCP_TOOLS.length})
              </button>
              {MCP_TOOL_GROUPS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className={`mcp-pill-btn${toolGroupFilter === g.id ? " on" : ""}`}
                  onClick={() => setToolGroupFilter(g.id)}
                  title={g.description}
                >
                  {g.short} ({groupTotals[g.id]})
                </button>
              ))}
            </div>
            <select
              className="input mcp-select"
              value={toolAnnotFilter}
              aria-label="Filter by annotation"
              onChange={(e) => setToolAnnotFilter(e.target.value as typeof toolAnnotFilter)}
            >
              <option value="all">All annotations</option>
              <option value="readOnly">Read-only</option>
              <option value="destructive">Destructive</option>
              <option value="openWorld">Open-world (network)</option>
              <option value="untrusted">Untrusted content</option>
            </select>
          </div>

          <div className="mcp-scroll-list">
            {MCP_TOOL_GROUPS.map((group) => {
              const items = filteredTools.filter((t) => t.group === group.id);
              if (items.length === 0) return null;
              const allGroupIds = MCP_TOOLS.filter((t) => t.group === group.id).map((t) => t.name);
              const enabledInGroup = allGroupIds.filter((n) => !state.disabledTools.includes(n)).length;
              return (
                <section key={group.id} className="mcp-group-section">
                  <div className="mcp-group-head">
                    <div>
                      <strong>{group.label}</strong>
                      <span className="muted small"> · {enabledInGroup}/{allGroupIds.length} enabled</span>
                    </div>
                    <div className="row gap">
                      <button
                        className="btn small"
                        onClick={() =>
                          updateState((cur) => ({
                            ...cur,
                            disabledTools: cur.disabledTools.filter((n) => !allGroupIds.includes(n)),
                          }))
                        }
                      >
                        Enable group
                      </button>
                      <button
                        className="btn small"
                        onClick={() =>
                          updateState((cur) => ({
                            ...cur,
                            disabledTools: Array.from(new Set([...cur.disabledTools, ...allGroupIds])),
                          }))
                        }
                      >
                        Disable group
                      </button>
                    </div>
                  </div>

                  <div className="mcp-tool-grid">
                    {items.map((tool) => {
                      const enabled = !state.disabledTools.includes(tool.name);
                      const rule: McpApprovalRule = state.toolRules[tool.name] ?? "policy";
                      return (
                        <div key={tool.name} className={`mcp-tool-card${enabled ? "" : " disabled"}`}>
                          <div className="mcp-tool-head">
                            <label className="row gap">
                              <input
                                type="checkbox"
                                checked={enabled}
                                onChange={(e) => {
                                  const on = e.target.checked;
                                  updateState((cur) => ({
                                    ...cur,
                                    disabledTools: on
                                      ? cur.disabledTools.filter((n) => n !== tool.name)
                                      : Array.from(new Set([...cur.disabledTools, tool.name])),
                                  }));
                                }}
                              />
                              <code className="mono mcp-tool-name">{tool.name}</code>
                            </label>
                            <span className={`mcp-risk ${riskClass(tool.riskLevel)}`}>{tool.riskLevel}</span>
                          </div>
                          <div className="muted small mcp-tool-desc">{tool.summary}</div>
                          <div className="mcp-tool-foot">
                            <div className="mcp-tags">
                              {tool.annotations.readOnly && <span className="mcp-tag ro">RO</span>}
                              {tool.annotations.openWorld && <span className="mcp-tag net">NET</span>}
                              {tool.annotations.destructive && <span className="mcp-tag destr">DESTR</span>}
                              {tool.untrustedContent && <span className="mcp-tag untrusted">untrusted</span>}
                            </div>
                            <div className="row gap">
                              <select
                                className="input mcp-rule-select"
                                value={rule}
                                disabled={!enabled}
                                aria-label={`Approval rule for ${tool.name}`}
                                onChange={(e) =>
                                  updateState((cur) => ({
                                    ...cur,
                                    toolRules: { ...cur.toolRules, [tool.name]: e.target.value as McpApprovalRule },
                                  }))
                                }
                              >
                                <option value="policy">Policy</option>
                                <option value="always">Always ask</option>
                                <option value="auto">Auto-allow</option>
                              </select>
                              <button className="btn small" disabled={!enabled} onClick={() => selectToolInTester(tool.name)}>
                                Try
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}

            {/* Read-only MCP Resources */}
            <section className="mcp-group-section">
              <button type="button" className="mcp-accordion-head" onClick={() => setShowResources((v) => !v)}>
                <strong>Read-Only MCP Resources ({MCP_RESOURCES.length})</strong>
                <Icon name={showResources ? "collapse" : "expand"} size={14} />
              </button>
              {showResources && (
                <div className="mcp-tool-grid">
                  {MCP_RESOURCES.map((r) => (
                    <div key={r.uri} className="mcp-tool-card">
                      <div className="mcp-tool-head">
                        <code className="mono mcp-tool-name">{r.uri}</code>
                        <span className="mcp-tag ro">{r.mimeType}</span>
                      </div>
                      <div className="small">{r.name}</div>
                      <div className="muted small mcp-tool-desc">{r.description}</div>
                      <div className="mcp-tool-foot">
                        <span className="muted small">CLI: <code className="mono">{r.cliPath.join(" ")}</code></span>
                        <button className="btn small" onClick={() => selectResourceInTester(r.uri)}>
                          Read Resource
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Protected / Excluded Commands */}
            <section className="mcp-group-section">
              <button type="button" className="mcp-accordion-head" onClick={() => setShowExcluded((v) => !v)}>
                <strong>Protected &amp; Permanently Excluded Commands ({MCP_EXCLUDED.length})</strong>
                <Icon name={showExcluded ? "collapse" : "expand"} size={14} />
              </button>
              {showExcluded && (
                <div className="mcp-excl-table">
                  {MCP_EXCLUDED.map((ex) => (
                    <div key={ex.command} className="mcp-excl-row">
                      <code className="mono">{ex.command}</code>
                      <span className="mcp-chip">{ex.category}</span>
                      <span className="muted small grow">{ex.reason}</span>
                      <span className="mcp-tag destr">Blocked</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* 3. APPROVALS QUEUE */}
      {sub === "approvals" && (
        <div className="fill mcp-body">
          <div className="mcp-filter-bar">
            <div className="small">
              <strong>Policy:</strong>{" "}
              {state.config.autoApprove
                ? state.config.autoApproveMode === "all_in_scope"
                  ? "Auto-approving all enabled in-scope tools (unless overridden per tool)."
                  : state.config.autoApproveMode === "read_only"
                    ? "Auto-approving read-only tools; write & network calls wait here."
                    : "Low-risk read-only calls run automatically; writes & network calls wait here."
                : "Auto-approve is OFF — write, destructive, and network calls wait for your approval."}
            </div>
            <span className="grow" />
            <button className="btn primary small" onClick={() => void handleSimulateAgentCall()}>
              Simulate Agent Call
            </button>
            <button
              className="btn small"
              disabled={state.approvals.every((a) => a.status === "pending")}
              onClick={() => updateState((cur) => ({ ...cur, approvals: cur.approvals.filter((a) => a.status === "pending") }))}
            >
              Clear Resolved
            </button>
          </div>

          <div className="mcp-scroll-list">
            {pendingApprovals.length === 0 ? (
              <div className="mcp-empty">
                <Icon name="shield" size={28} />
                <strong>No pending approvals</strong>
                <div className="muted small">
                  When an AI agent calls a sensitive tool (like <code className="mono">send</code>,{" "}
                  <code className="mono">scan_active</code>, or <code className="mono">scope_add</code>), it pauses here for review.
                </div>
                <button className="btn small" onClick={() => void handleSimulateAgentCall()}>
                  Simulate Agent Request
                </button>
              </div>
            ) : (
              <div className="mcp-approval-list">
                {pendingApprovals.map((item) => (
                  <div key={item.id} className="mcp-approval-card">
                    <div className="mcp-card-head">
                      <div className="row gap">
                        <span className="mcp-chip">{item.client}</span>
                        <code className="mono mcp-tool-name">{item.tool}</code>
                        <span className={`mcp-risk ${riskClass(item.riskLevel)}`}>{item.riskLevel}</span>
                        <span className={`mcp-tag ${item.scopeStatus === "out_of_scope" ? "destr" : "ro"}`}>
                          {item.scopeStatus.replaceAll("_", " ")}
                        </span>
                      </div>
                      <span className="muted small">{new Date(item.time).toLocaleTimeString()}</span>
                    </div>
                    <pre className="mcp-code-block mono small">{prettyJson(item.args)}</pre>
                    <div className="row gap">
                      <input
                        className="input grow"
                        placeholder="Optional denial reason returned to agent…"
                        value={denyReasons[item.id] ?? ""}
                        onChange={(e) => setDenyReasons((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      />
                      <button
                        className="btn primary small"
                        disabled={approvingId === item.id}
                        onClick={() => void resolveApproval(item, "approve")}
                      >
                        Approve Once
                      </button>
                      <button
                        className="btn small"
                        disabled={approvingId === item.id}
                        onClick={() => void resolveApproval(item, "auto_allow")}
                      >
                        Approve &amp; Auto-allow Tool
                      </button>
                      <button
                        className="btn small mcp-btn-deny"
                        disabled={approvingId === item.id}
                        onClick={() => void resolveApproval(item, "deny")}
                      >
                        Deny
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {state.approvals.some((a) => a.status !== "pending") && (
              <section className="mcp-group-section">
                <div className="mcp-group-head">
                  <strong>Resolved Decisions</strong>
                </div>
                <div className="mcp-excl-table">
                  {state.approvals
                    .filter((a) => a.status !== "pending")
                    .map((a) => (
                      <div key={a.id} className="mcp-excl-row">
                        <span className="muted small">{new Date(a.resolvedAt ?? a.time).toLocaleTimeString()}</span>
                        <span className="mcp-chip">{a.client}</span>
                        <code className="mono">{a.tool}</code>
                        <span className={`mcp-status ${a.status === "approved" ? "mcp-status-ok" : "mcp-status-err"}`}>
                          {a.status}
                        </span>
                        <span className="muted small grow ellipsis">{a.reason ?? ""}</span>
                      </div>
                    ))}
                </div>
              </section>
            )}
          </div>
        </div>
      )}

      {/* 4. CALL LOG & AUDIT */}
      {sub === "logs" && (
        <div className="fill mcp-body">
          <div className="mcp-filter-bar">
            <input
              className="input mcp-search"
              placeholder="Filter logs by tool, URI, method, or client…"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
            />
            <select
              className="input mcp-select"
              value={logStatusFilter}
              aria-label="Filter by status"
              onChange={(e) => setLogStatusFilter(e.target.value as McpCallStatus | "all")}
            >
              <option value="all">All statuses</option>
              <option value="ok">OK</option>
              <option value="error">Error</option>
              <option value="denied">Denied</option>
              <option value="pending">Pending</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <select
              className="input mcp-select"
              value={logClientFilter}
              aria-label="Filter by client"
              onChange={(e) => setLogClientFilter(e.target.value)}
            >
              {uniqueClients.map((c) => (
                <option key={c} value={c}>
                  {c === "all" ? "All clients" : c}
                </option>
              ))}
            </select>
            <span className="grow" />
            <button
              className="btn small"
              disabled={state.logs.length === 0}
              onClick={() => downloadFile("brainproxy-mcp-audit.json", prettyJson(state.logs))}
            >
              Export JSON
            </button>
            <button
              className="btn small"
              disabled={state.logs.length === 0}
              onClick={() => {
                updateState((cur) => ({ ...cur, logs: [] }));
                setSelectedLogId(null);
                app.toast("Cleared MCP call log");
              }}
            >
              Clear Log
            </button>
          </div>

          <Split id="mcp-logs-split" dir="col" initial={0.52}>
            <div className="mcp-table-wrap">
              {filteredLogs.length === 0 ? (
                <div className="mcp-empty">
                  <Icon name="logger" size={28} />
                  <strong>No MCP calls recorded</strong>
                  <div className="muted small">Connect an agent, run a call in Tester, or click Simulate Call.</div>
                </div>
              ) : (
                <table className="mcp-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Client</th>
                      <th>Method</th>
                      <th>Tool / URI</th>
                      <th>Scope</th>
                      <th>Status</th>
                      <th>Duration</th>
                      <th>Flags</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLogs.map((l) => (
                      <tr
                        key={l.id}
                        className={selectedLog?.id === l.id ? "sel" : ""}
                        onClick={() => setSelectedLogId(l.id)}
                      >
                        <td className="mono muted small">{new Date(l.time).toLocaleTimeString()}</td>
                        <td><span className="mcp-chip">{l.client}</span></td>
                        <td className="mono small">{l.method}</td>
                        <td className="mono">{l.toolOrUri}</td>
                        <td className="small muted">{l.scopeStatus.replaceAll("_", " ")}</td>
                        <td><span className={`mcp-status ${statusClass(l.status)}`}>{l.status}</span></td>
                        <td className="mono small">{formatDuration(l.durationMs)}</td>
                        <td>
                          {l.untrustedContent && <span className="mcp-tag untrusted">untrusted</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="mcp-inspector">
              {!selectedLog ? (
                <div className="muted small mcp-inspector-empty">Select a call above to inspect its JSON-RPC payload.</div>
              ) : (
                <>
                  <div className="mcp-inspector-head">
                    <div className="row gap">
                      <code className="mono">{selectedLog.toolOrUri}</code>
                      <span className={`mcp-status ${statusClass(selectedLog.status)}`}>{selectedLog.status}</span>
                      <span className="muted small">{selectedLog.client} · {formatDuration(selectedLog.durationMs)}</span>
                      {selectedLog.untrustedContent && (
                        <span className="mcp-tag untrusted">provenance: untrusted_content</span>
                      )}
                    </div>
                    <div className="row gap">
                      <div className="mcp-seg">
                        <button className={inspectPane === "request" ? "on" : ""} onClick={() => setInspectPane("request")}>
                          Request
                        </button>
                        <button className={inspectPane === "response" ? "on" : ""} onClick={() => setInspectPane("response")}>
                          Response
                        </button>
                        <button className={inspectPane === "meta" ? "on" : ""} onClick={() => setInspectPane("meta")}>
                          Meta
                        </button>
                      </div>
                      <button
                        className="btn small"
                        onClick={() =>
                          void copyText(
                            prettyJson(
                              inspectPane === "request"
                                ? selectedLog.requestPayload
                                : inspectPane === "response"
                                  ? selectedLog.responsePayload
                                  : selectedLog,
                            ),
                          ).then(() => flashCopied("log", "Copied JSON-RPC payload"))
                        }
                      >
                        {copiedTag === "log" ? "Copied" : "Copy JSON"}
                      </button>
                    </div>
                  </div>
                  {selectedLog.errorMessage && <div className="error small">{selectedLog.errorMessage}</div>}
                  <pre className="mcp-code-block mcp-code-fill mono">
                    {prettyJson(
                      inspectPane === "request"
                        ? selectedLog.requestPayload
                        : inspectPane === "response"
                          ? selectedLog.responsePayload
                          : {
                              id: selectedLog.id,
                              origin: selectedLog.origin,
                              client: selectedLog.client,
                              method: selectedLog.method,
                              toolOrUri: selectedLog.toolOrUri,
                              scopeStatus: selectedLog.scopeStatus,
                              untrustedContent: selectedLog.untrustedContent,
                              durationMs: selectedLog.durationMs,
                            },
                    )}
                  </pre>
                </>
              )}
            </div>
          </Split>
        </div>
      )}

      {/* 5. INTERACTIVE TESTER */}
      {sub === "tester" && (
        <div className="fill mcp-body">
          <Split id="mcp-tester-split" dir="row" initial={0.44}>
            <div className="mcp-panel-scroll">
              <div className="mcp-card">
                <div className="mcp-card-head">
                  <strong>Invoke MCP Tool / Resource</strong>
                  <div className="mcp-seg">
                    <button className={testerKind === "tool" ? "on" : ""} onClick={() => setTesterKind("tool")}>
                      Tool
                    </button>
                    <button className={testerKind === "resource" ? "on" : ""} onClick={() => setTesterKind("resource")}>
                      Resource
                    </button>
                  </div>
                </div>

                {testerKind === "tool" ? (
                  <>
                    <label className="mcp-field">
                      <span className="label">Tool</span>
                      <select
                        className="input mono"
                        value={testerTool}
                        onChange={(e) => selectToolInTester(e.target.value)}
                      >
                        {MCP_TOOL_GROUPS.map((g) => (
                          <optgroup key={g.id} label={g.label}>
                            {MCP_TOOLS.filter((t) => t.group === g.id).map((t) => (
                              <option key={t.name} value={t.name}>
                                {t.name}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </label>
                    <div className="muted small">{activeToolDef.summary}</div>
                    <div className="mcp-tags">
                      <span className={`mcp-risk ${riskClass(activeToolDef.riskLevel)}`}>{activeToolDef.riskLevel}</span>
                      {activeToolDef.annotations.readOnly && <span className="mcp-tag ro">readOnly</span>}
                      {activeToolDef.annotations.openWorld && <span className="mcp-tag net">openWorld</span>}
                      {activeToolDef.annotations.destructive && <span className="mcp-tag destr">destructive</span>}
                      {activeToolDef.untrustedContent && <span className="mcp-tag untrusted">untrusted_content</span>}
                    </div>
                    <div className={`mcp-policy-banner ${testerDecision.action}`}>
                      <strong>Policy: {testerDecision.action.toUpperCase()}</strong> — {testerDecision.reason}
                    </div>

                    <div className="row gap">
                      <div className="mcp-seg">
                        <button
                          className={testerMode === "form" ? "on" : ""}
                          onClick={() => {
                            const parsed = parseJsonArgs(testerRawJson);
                            if (parsed.ok) {
                              setTesterArgs(parsed.value);
                              setTesterJsonErr(null);
                            }
                            setTesterMode("form");
                          }}
                        >
                          Form
                        </button>
                        <button
                          className={testerMode === "json" ? "on" : ""}
                          onClick={() => {
                            setTesterRawJson(JSON.stringify(testerArgs, null, 2));
                            setTesterMode("json");
                          }}
                        >
                          Raw JSON
                        </button>
                      </div>
                      <span className="grow" />
                      <button
                        className="btn small"
                        onClick={() => {
                          const ex = { ...activeToolDef.exampleArgs };
                          setTesterArgs(ex);
                          setTesterRawJson(JSON.stringify(ex, null, 2));
                          setTesterJsonErr(null);
                        }}
                      >
                        Load Example
                      </button>
                    </div>

                    {testerMode === "form" ? (
                      activeToolDef.params.length === 0 ? (
                        <div className="muted small">This tool takes no arguments.</div>
                      ) : (
                        <div className="mcp-form-stack">
                          {activeToolDef.params.map((p) => (
                            <label key={p.name} className="mcp-field">
                              <span className="label">
                                {p.name}
                                {p.required ? " *" : ""} <span className="muted">({p.type})</span>
                              </span>
                              {p.type === "boolean" ? (
                                <input
                                  type="checkbox"
                                  checked={Boolean(testerArgs[p.name] ?? p.defaultValue ?? false)}
                                  onChange={(e) => {
                                    const next = { ...testerArgs, [p.name]: e.target.checked };
                                    setTesterArgs(next);
                                    setTesterRawJson(JSON.stringify(next, null, 2));
                                  }}
                                />
                              ) : (
                                <input
                                  className="input mono"
                                  type={p.type === "number" ? "number" : "text"}
                                  placeholder={p.placeholder ?? p.description}
                                  value={
                                    testerArgs[p.name] !== undefined
                                      ? String(testerArgs[p.name])
                                      : ""
                                  }
                                  onChange={(e) => {
                                    const val =
                                      p.type === "number"
                                        ? e.target.value === ""
                                          ? undefined
                                          : Number(e.target.value)
                                        : e.target.value;
                                    const next = { ...testerArgs, [p.name]: val };
                                    setTesterArgs(next);
                                    setTesterRawJson(JSON.stringify(next, null, 2));
                                  }}
                                />
                              )}
                              <span className="muted small">{p.description}</span>
                            </label>
                          ))}
                        </div>
                      )
                    ) : (
                      <>
                        <textarea
                          className="input mono mcp-json-textarea"
                          value={testerRawJson}
                          onChange={(e) => {
                            setTesterRawJson(e.target.value);
                            const check = parseJsonArgs(e.target.value);
                            setTesterJsonErr(check.ok ? null : check.error);
                          }}
                        />
                        {testerJsonErr && <div className="error small">{testerJsonErr}</div>}
                      </>
                    )}

                    <label className="row gap small">
                      <input
                        type="checkbox"
                        checked={testerUseApproval}
                        onChange={(e) => setTesterUseApproval(e.target.checked)}
                      />
                      <span>Route through live Approval Queue according to policy</span>
                    </label>
                  </>
                ) : (
                  <label className="mcp-field">
                    <span className="label">Resource URI</span>
                    <select
                      className="input mono"
                      value={testerResource}
                      onChange={(e) => setTesterResource(e.target.value)}
                    >
                      {MCP_RESOURCES.map((r) => (
                        <option key={r.uri} value={r.uri}>
                          {r.uri} — {r.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <div className="row gap">
                  <button
                    className="btn primary small"
                    disabled={testerRunning || (testerKind === "tool" && testerMode === "json" && Boolean(testerJsonErr))}
                    onClick={() => void handleRunTester()}
                  >
                    {testerRunning ? "Running…" : testerKind === "resource" ? "Read Resource" : "Execute Tool"}
                  </button>
                </div>
              </div>
            </div>

            <div className="mcp-panel-scroll">
              <div className="mcp-card mcp-card-fill">
                <div className="mcp-card-head">
                  <div className="row gap">
                    <strong>MCP Response</strong>
                    {testerResult && (
                      <>
                        <span className={`mcp-status ${statusClass(testerResult.status)}`}>{testerResult.status}</span>
                        <span className="muted small">{formatDuration(testerResult.durationMs)}</span>
                        {testerResult.untrusted && <span className="mcp-tag untrusted">untrusted_content</span>}
                      </>
                    )}
                  </div>
                  {testerResult && (
                    <div className="row gap">
                      {testerResult.logId && (
                        <button
                          className="btn small"
                          onClick={() => {
                            setSelectedLogId(testerResult.logId ?? null);
                            setSub("logs");
                          }}
                        >
                          View in Call Log
                        </button>
                      )}
                      <button
                        className="btn small"
                        onClick={() => void copyText(prettyJson(testerResult.envelope)).then(() => flashCopied("resp", "Copied response JSON"))}
                      >
                        {copiedTag === "resp" ? "Copied" : "Copy"}
                      </button>
                    </div>
                  )}
                </div>
                {testerResult?.note && <div className="mcp-hint-box small">{testerResult.note}</div>}
                {!testerResult ? (
                  <div className="mcp-empty">
                    <Icon name="mcp" size={28} />
                    <strong>Ready to invoke</strong>
                    <div className="muted small">
                      Select a tool or resource and click Execute to inspect the live JSON-RPC envelope.
                    </div>
                  </div>
                ) : (
                  <pre className="mcp-code-block mcp-code-fill mono">{prettyJson(testerResult.envelope)}</pre>
                )}
              </div>
            </div>
          </Split>
        </div>
      )}
    </div>
  );
}
