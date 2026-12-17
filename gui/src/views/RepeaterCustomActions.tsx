// Custom Actions drawer for Replay: manage, edit, and run JavaScript transforms against the
// active request and latest response, using pure semantic CSS classes.

import { useEffect, useState } from "react";
import { bodyText, rawResponse, run, type HistoryEntry } from "../api";
import { recordLoggerEntry } from "./loggerStore";
import {
  BUILTIN_CUSTOM_ACTIONS,
  SCRIPT_API_HELP,
  duplicateCustomAction,
  loadCustomActions,
  runCustomAction,
  saveCustomActions,
  type ActionHook,
  type CustomAction,
  type ScopedFetchResponse,
} from "./customActions.ts";

export interface RepeaterCustomActionsProps {
  project?: string;
  requestRaw: string;
  responseRaw?: string;
  onRequestChange?: (newRaw: string) => void;
  target?: string;
  onTargetChange?: (nextTarget: string) => void;
  env?: Record<string, string>;
  onSetEnv?: (name: string, value: string) => void | Promise<void>;
  skipLengthUpdate?: boolean;
  onActionsChange?: (actions: CustomAction[]) => void;
  dockLayout?: "tabs" | "stacked";
  onToggleDock?: () => void;
  onClose?: () => void;
}

const HOOK_LABELS: Record<ActionHook, string> = {
  manual: "Manual only",
  "pre-send": "Auto: Pre-send",
  "post-response": "Auto: Post-response",
};

export function createScopedCliFetch(project?: string) {
  return async (
    input: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
  ): Promise<ScopedFetchResponse> => {
    const u = new URL(input);
    const target = u.origin;
    const method = (init?.method || "GET").toUpperCase();
    const path = `${u.pathname || "/"}${u.search}`;
    const hdrEntries = Object.entries(init?.headers ?? {});
    if (!hdrEntries.some(([k]) => k.toLowerCase() === "host")) {
      hdrEntries.unshift(["Host", u.host]);
    }
    const body = init?.body ?? "";
    const reqText = `${method} ${path} HTTP/1.1\n${hdrEntries.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${body}`;
    const t0 = Date.now();
    const res = await run<Pick<HistoryEntry, "response" | "duration_ms">>(
      ["send", `--target=${target}`, "--no-store", "-"],
      { stdin: new TextEncoder().encode(reqText), ...(project ? { project } : {}) },
    );
    const dt = res?.duration_ms ?? (Date.now() - t0);
    const resp = res?.response;
    const rawRespText = resp ? rawResponse({ response: resp } as HistoryEntry) : "";
    const headers: Record<string, string> = {};
    for (const h of resp?.headers ?? []) {
      const colon = h.indexOf(":");
      if (colon > 0) headers[h.slice(0, colon).trim().toLowerCase()] = h.slice(colon + 1).trim();
    }
    recordLoggerEntry({
      tool: "Extensions",
      method,
      url: input,
      status: resp?.status ?? 0,
      length: resp?.body?.length ?? rawRespText.length,
      durationMs: dt,
      mimeType: headers["content-type"] ?? "",
      rawRequest: reqText,
      rawResponse: rawRespText,
      comment: "Custom Action fetch",
    });
    return {
      ok: (resp?.status ?? 0) >= 200 && (resp?.status ?? 0) < 400,
      status: resp?.status ?? 0,
      headers,
      body: resp?.body ? bodyText(resp.body) : "",
    };
  };
}

export function RepeaterCustomActions({
  project,
  requestRaw,
  responseRaw = "",
  onRequestChange,
  target,
  onTargetChange,
  env,
  onSetEnv,
  skipLengthUpdate = false,
  onActionsChange,
  dockLayout,
  onToggleDock,
  onClose,
}: RepeaterCustomActionsProps) {
  const [actions, setActions] = useState<CustomAction[]>(() => loadCustomActions(project));
  const [selectedId, setSelectedId] = useState<string>(() => loadCustomActions(project)[0]?.id ?? "");
  const [running, setRunning] = useState(false);
  const [outputLogs, setOutputLogs] = useState<string[]>([]);
  const [editingAction, setEditingAction] = useState<CustomAction | null>(null);
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    const list = loadCustomActions(project);
    setActions(list);
    setSelectedId((cur) => (cur && list.some((a) => a.id === cur) ? cur : list[0]?.id ?? ""));
    onActionsChange?.(list);
  }, [project]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedAction = actions.find((a) => a.id === selectedId) || actions[0];

  const runAction = async () => {
    if (!selectedAction || !onRequestChange) return;
    setRunning(true);
    const start = performance.now();
    try {
      const res = await runCustomAction(selectedAction, {
        rawRequest: requestRaw,
        rawResponse: responseRaw,
        target: target || "",
        env,
        onSetEnv,
        onFetch: createScopedCliFetch(project),
        skipLengthUpdate,
      });
      const elapsed = (performance.now() - start).toFixed(1);

      if (!res.ok || res.error) {
        setOutputLogs((prev) => [
          `[${new Date().toLocaleTimeString()}] Error in ${selectedAction.name}: ${res.error}`,
          ...res.logs.map((l) => `  ${l}`),
          ...prev,
        ]);
      } else {
        onRequestChange(res.rawRequest);
        if (onTargetChange && res.target !== (target || "")) {
          onTargetChange(res.target);
        }
        setOutputLogs((prev) => [
          `[${new Date().toLocaleTimeString()}] Applied ${selectedAction.name} (${elapsed}ms)`,
          ...res.logs.map((l) => `  ${l}`),
          ...prev,
        ]);
      }
    } catch (err: any) {
      setOutputLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] Execution failed: ${err?.message ?? String(err)}`,
        ...prev,
      ]);
    } finally {
      setRunning(false);
    }
  };

  const commitActions = (updated: CustomAction[]) => {
    setActions(updated);
    saveCustomActions(updated, project);
    onActionsChange?.(updated);
  };

  const saveActionEdit = (actionToSave: CustomAction) => {
    const exists = actions.some((a) => a.id === actionToSave.id);
    const updated = exists
      ? actions.map((a) => (a.id === actionToSave.id ? actionToSave : a))
      : [actionToSave, ...actions];
    commitActions(updated);
    setSelectedId(actionToSave.id);
    setEditingAction(null);
  };

  const deleteAction = (id: string) => {
    const updated = actions.filter((a) => a.id !== id);
    commitActions(updated);
    if (selectedId === id && updated.length > 0) {
      setSelectedId(updated[0].id);
    }
  };

  const duplicateSelected = () => {
    if (!selectedAction) return;
    const copy = duplicateCustomAction(selectedAction);
    commitActions([copy, ...actions]);
    setSelectedId(copy.id);
    setEditingAction(copy);
  };

  const resetToBuiltins = () => {
    const userOnly = actions.filter((a) => !BUILTIN_CUSTOM_ACTIONS.some((b) => b.id === a.id));
    const reset = [...userOnly, ...BUILTIN_CUSTOM_ACTIONS.map((a) => ({ ...a }))];
    commitActions(reset);
    setSelectedId(reset[0]?.id ?? "");
  };

  return (
    <div className="drawer-panel">
      <div className="drawer-head">
        <div className="drawer-head-title">
          <span>Custom Actions</span>
        </div>
        <div className="drawer-head-actions">
          <button
            type="button"
            className={`icon-btn tiny${showHelp ? " active-accent" : ""}`}
            onClick={() => setShowHelp((v) => !v)}
            title="Script API reference"
            aria-label="Custom actions help"
          >
            ?
          </button>
          {onToggleDock && (
            <button
              type="button"
              className="icon-btn tiny"
              onClick={onToggleDock}
              title={dockLayout === "stacked" ? "Switch to tabbed drawer" : "Stack drawer panels"}
              aria-label="Toggle drawer layout"
            >
              {dockLayout === "stacked" ? "⊟" : "⊞"}
            </button>
          )}
          {onClose && (
            <button type="button" className="icon-btn tiny" onClick={onClose} title="Close drawer" aria-label="Close custom actions">
              ×
            </button>
          )}
        </div>
      </div>

      <div className="drawer-scroll">
        {showHelp && (
          <div className="action-help-card">
            <div className="popover-section-title">Available Script Scope</div>
            <ul className="action-help-list">
              {SCRIPT_API_HELP.map((item) => (
                <li key={item.name}>
                  <code>{item.name}</code>
                  <span className="muted"> — {item.desc}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="custom-actions-selector">
          <label className="label" htmlFor="custom-action-select">Action</label>
          <div className="custom-actions-row">
            <select
              id="custom-action-select"
              className="input actions-select"
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
            >
              {actions.map((act) => (
                <option key={act.id} value={act.id}>
                  {act.name}
                  {act.hook && act.hook !== "manual" ? ` [${act.hook}]` : ""}
                  {act.builtIn ? " (Built-in)" : ""}
                </option>
              ))}
            </select>

            <button
              type="button"
              className="btn small"
              onClick={() =>
                setEditingAction({
                  id: `action_${Date.now()}`,
                  name: "New Action",
                  description: "Custom request modifier",
                  hook: "manual",
                  code: `// Available: getHeader(n), setHeader(n, v), removeHeader(n), setMethod(m), setPath(p), getBody(), setBody(b), getResponseBody(), getEnv(k), setEnvVar(k, v), fetch(url, opts), log(msg)\nlog('Running custom action on ' + method + ' ' + targetPath);`,
                  builtIn: false,
                })
              }
              title="Create new custom action"
            >
              + New
            </button>
          </div>
        </div>

        {selectedAction && (
          <div className="action-details-card">
            <div className="action-desc muted">
              {selectedAction.hook && selectedAction.hook !== "manual" && (
                <span className="action-hook-pill">{HOOK_LABELS[selectedAction.hook]}</span>
              )}{" "}
              {selectedAction.description}
            </div>
            <div className="action-btn-row">
              <button
                type="button"
                className="btn primary small action-run-btn"
                onClick={runAction}
                disabled={running || !onRequestChange}
                title={onRequestChange ? "Run action on active request" : "Active request is read-only"}
              >
                {running ? "Running…" : "Run Action"}
              </button>

              <button type="button" className="btn small" onClick={() => setEditingAction({ ...selectedAction })}>
                Edit
              </button>
              <button type="button" className="btn small" onClick={duplicateSelected} title="Duplicate as editable copy">
                Duplicate
              </button>
              {!selectedAction.builtIn && (
                <button type="button" className="btn small danger-btn" onClick={() => deleteAction(selectedAction.id)}>
                  Delete
                </button>
              )}
            </div>
          </div>
        )}

        <div className="actions-logs-section">
          <div className="actions-logs-head">
            <span className="label">Execution Log</span>
            {outputLogs.length > 0 && (
              <button type="button" className="link small" onClick={() => setOutputLogs([])}>
                Clear
              </button>
            )}
          </div>
          <div className="actions-log-box mono">
            {outputLogs.length === 0 ? (
              <span className="muted italic">No actions executed yet.</span>
            ) : (
              outputLogs.map((log, i) => (
                <div key={i} className="log-line">
                  {log}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="actions-reset-row">
          <button type="button" className="link small" onClick={resetToBuiltins}>
            Reset built-in actions
          </button>
        </div>
      </div>

      {editingAction && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Edit custom action" onMouseDown={() => setEditingAction(null)}>
          <div className="modal-box modal-wide" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <span>{editingAction.builtIn ? "Edit Built-in Preset Override" : "Edit Custom Action"}</span>
              <button type="button" className="icon-btn tiny" onClick={() => setEditingAction(null)} aria-label="Close">×</button>
            </div>

            <div className="modal-body">
              <div className="modal-field">
                <label className="label" htmlFor="act-name">Action Name</label>
                <input
                  id="act-name"
                  className="input"
                  value={editingAction.name}
                  onChange={(e) => setEditingAction((prev) => (prev ? { ...prev, name: e.target.value } : null))}
                />
              </div>

              <div className="modal-field">
                <label className="label" htmlFor="act-desc">Description</label>
                <input
                  id="act-desc"
                  className="input"
                  value={editingAction.description}
                  onChange={(e) => setEditingAction((prev) => (prev ? { ...prev, description: e.target.value } : null))}
                />
              </div>

              <div className="modal-field">
                <label className="label" htmlFor="act-hook">Execution Hook</label>
                <select
                  id="act-hook"
                  className="input"
                  value={editingAction.hook ?? "manual"}
                  onChange={(e) => setEditingAction((prev) => (prev ? { ...prev, hook: e.target.value as ActionHook } : null))}
                >
                  <option value="manual">Manual trigger only</option>
                  <option value="pre-send">Auto-run Pre-Send (before Replay sends)</option>
                  <option value="post-response">Auto-run Post-Response (after Replay receives)</option>
                </select>
              </div>

              <div className="modal-field">
                <label className="label" htmlFor="act-code">JavaScript Script</label>
                <div className="muted small">
                  Scope: <code>getHeader</code>, <code>setHeader</code>, <code>setBody</code>, <code>getResponseBody</code>, <code>getEnv</code>, <code>setEnvVar</code>, <code>fetch</code>, <code>log</code>.
                </div>
                <textarea
                  id="act-code"
                  className="script-editor-textarea mono"
                  value={editingAction.code}
                  rows={10}
                  spellCheck={false}
                  onChange={(e) => setEditingAction((prev) => (prev ? { ...prev, code: e.target.value } : null))}
                />
              </div>
            </div>

            <div className="modal-foot">
              <button type="button" className="btn small" onClick={() => setEditingAction(null)}>
                Cancel
              </button>
              <button type="button" className="btn primary small" onClick={() => saveActionEdit(editingAction)}>
                Save Action
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
