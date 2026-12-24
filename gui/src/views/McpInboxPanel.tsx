// MCP › Inbox sub-tab: queued requests/responses sent via right-click "Send to MCP / AI",
// non-destructive secret redaction, body trimming, token/size estimator, reusable prompt
// templates, Publish to Agent, Copy Prompt Bundle, demo workflow runner, and Undo Batch list.

import { useMemo, useState } from "react";
import { useApp } from "../store";
import { Icon } from "../ui/Icons";
import { Split } from "../ui/Split";
import {
  DEFAULT_MCP_TEMPLATES,
  buildPromptBundle,
  formatInboxItemPayload,
  matchesInboxSourceProject,
  projectBaseName,
  type McpPromptTemplate,
} from "./mcpHelpers";

function copyText(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard) return Promise.resolve(false);
  return navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  );
}

export function McpInboxPanel(props: {
  mcpConnected: boolean;
  onPublishToAgent: (bundle: { markdown: string; itemCount: number; tokens: number; redacted: boolean }) => void;
  onRunDemoWorkflow: () => Promise<void>;
  demoRunning: boolean;
}) {
  const app = useApp();
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [showBundlePreview, setShowBundlePreview] = useState(false);
  const [copied, setCopied] = useState(false);
  const [newTplLabel, setNewTplLabel] = useState("");
  const [showSaveTpl, setShowSaveTpl] = useState(false);
  const [programFilter, setProgramFilter] = useState<"all" | "current">("all");

  const isSharedMode = app.mcpTargetSettings.mode === "shared";
  const targetDbName = projectBaseName(app.effectiveMcpProject);
  const currentProjectName = projectBaseName(app.project);

  const visibleItems = useMemo(() => {
    if (!isSharedMode || programFilter === "all") return app.mcpInbox;
    return app.mcpInbox.filter((it) => matchesInboxSourceProject(it, app.project));
  }, [app.mcpInbox, app.project, isSharedMode, programFilter]);

  const allTemplates = useMemo<McpPromptTemplate[]>(
    () => [...DEFAULT_MCP_TEMPLATES, ...(app.mcpPromptDraft.customTemplates ?? [])],
    [app.mcpPromptDraft.customTemplates],
  );

  const bundle = useMemo(
    () =>
      buildPromptBundle({
        prompt: app.mcpPromptDraft.text,
        items: visibleItems,
        redactSecrets: app.mcpPromptDraft.redactSecrets,
        projectName: app.effectiveMcpProject,
      }),
    [app.effectiveMcpProject, app.mcpPromptDraft.redactSecrets, app.mcpPromptDraft.text, visibleItems],
  );

  const previewItem = app.mcpInbox.find((i) => i.id === previewId) ?? null;
  const selectedCount = visibleItems.filter((i) => i.selected).length;
  const currentProjectItemCount = useMemo(
    () => app.mcpInbox.filter((it) => matchesInboxSourceProject(it, app.project)).length,
    [app.mcpInbox, app.project],
  );
  const tokenWarn = bundle.tokens > 24_000;

  const toggleAll = (selected: boolean) => {
    const visibleIds = new Set(visibleItems.map((i) => i.id));
    app.setMcpInbox((cur) => cur.map((item) => (visibleIds.has(item.id) ? { ...item, selected } : item)));
  };

  const handleSaveTemplate = () => {
    const label = newTplLabel.trim();
    const text = app.mcpPromptDraft.text.trim();
    if (!label || !text) return;
    const tpl: McpPromptTemplate = {
      id: `tpl-${Date.now()}`,
      label,
      text,
      custom: true,
    };
    app.setMcpPromptDraft((cur) => ({
      ...cur,
      customTemplates: [...(cur.customTemplates ?? []), tpl],
    }));
    setNewTplLabel("");
    setShowSaveTpl(false);
    app.toast(`Saved template "${label}"`);
  };

  const handleCopyBundle = async () => {
    const ok = await copyText(bundle.markdown);
    if (ok) {
      setCopied(true);
      app.toast(`Copied AI prompt bundle (${bundle.itemCount} items, ~${bundle.tokens.toLocaleString()} tok)`);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const handlePublish = () => {
    const now = new Date().toISOString();
    const pubId = `pub-${Date.now()}`;
    app.setMcpInbox((cur) =>
      cur.map((item) => (item.selected ? { ...item, publishedToAgent: true } : item)),
    );
    app.setMcpPromptDraft((cur) => ({ ...cur, lastPublishedAt: now, lastPublishedId: pubId }));
    props.onPublishToAgent({
      markdown: bundle.markdown,
      itemCount: bundle.itemCount,
      tokens: bundle.tokens,
      redacted: app.mcpPromptDraft.redactSecrets,
    });
  };

  return (
    <div className="fill mcp-body">
      <div className="mcp-filter-bar">
        <div className="row gap small">
          <span className={`mcp-dot ${props.mcpConnected ? "on" : "off"}`} aria-hidden />
          <strong>
            {props.mcpConnected
              ? "Send to MCP / AI is active across right-click menus"
              : "MCP is stopped — Send to MCP / AI is disabled"}
          </strong>
          <span
            className={`mcp-tag ${isSharedMode ? "net" : "ro"}`}
            title={`Active MCP Inbox destination: ${app.effectiveMcpProject}`}
          >
            {isSharedMode ? `Shared: ${targetDbName}` : `Project: ${targetDbName}`}
          </span>
        </div>
        <span className="grow" />
        <button
          className="btn small"
          disabled={props.demoRunning}
          onClick={() => void props.onRunDemoWorkflow()}
          title="Demo: create Replay folder, add requests, send for live responses, diff, and highlight in Organiser"
        >
          {props.demoRunning ? "Running Demo…" : "Run AI Folder + Send Demo"}
        </button>
        {isSharedMode && (
          <button
            className="btn small"
            disabled={currentProjectItemCount === 0}
            onClick={() => {
              app.setMcpInbox((cur) => cur.filter((it) => !matchesInboxSourceProject(it, app.project)));
              setPreviewId(null);
              app.toast(`Cleared ${currentProjectItemCount} item(s) from ${currentProjectName}`);
            }}
            title={`Remove only items tagged with ${currentProjectName} from ${targetDbName}`}
          >
            Clear {currentProjectName} ({currentProjectItemCount})
          </button>
        )}
        <button
          className="btn small"
          disabled={app.mcpInbox.length === 0}
          onClick={() => {
            app.setMcpInbox(() => []);
            setPreviewId(null);
            app.toast(`Cleared MCP Inbox (${targetDbName})`);
          }}
        >
          {isSharedMode ? "Clear All" : "Clear Inbox"}
        </button>
      </div>

      <Split id="mcp-inbox-split" dir="row" initial={0.48}>
        {/* Left: Inbox Queue */}
        <div className="mcp-panel-scroll">
          <div className="mcp-card mcp-card-fill">
            <div className="mcp-card-head">
              <div>
                <strong>Inbox Queue ({visibleItems.length}{isSharedMode && programFilter === "current" ? ` / ${app.mcpInbox.length}` : ""})</strong>
                <div className="muted small">
                  Right-click traffic in Proxy, Logger, Replay, Organiser, Site Map, Findings, or Auth Analyzer
                </div>
              </div>
              <div className="row gap">
                {isSharedMode && (
                  <>
                    <button
                      type="button"
                      className={`mcp-pill-btn${programFilter === "all" ? " active" : ""}`}
                      onClick={() => setProgramFilter("all")}
                    >
                      All Programs
                    </button>
                    <button
                      type="button"
                      className={`mcp-pill-btn${programFilter === "current" ? " active" : ""}`}
                      onClick={() => setProgramFilter("current")}
                    >
                      This Project
                    </button>
                  </>
                )}
                {visibleItems.length > 0 && (
                  <>
                    <button className="btn small" onClick={() => toggleAll(true)}>All</button>
                    <button className="btn small" onClick={() => toggleAll(false)}>None</button>
                  </>
                )}
              </div>
            </div>

            {visibleItems.length === 0 ? (
              <div className="mcp-empty">
                <Icon name="mcp" size={28} />
                <strong>{app.mcpInbox.length === 0 ? "MCP Inbox is empty" : "No items for this project"}</strong>
                <div className="muted small">
                  {app.mcpInbox.length === 0 ? (
                    <>
                      Right-click any request (or multi-select rows in Proxy) and pick{" "}
                      <strong>Send to › Send to MCP / AI</strong> to attach Request, Response, or both.
                    </>
                  ) : (
                    <>Switch back to <strong>All Programs</strong> to see items queued from other projects.</>
                  )}
                </div>
              </div>
            ) : (
              <div className="mcp-inbox-list">
                {visibleItems.map((item) => {
                  const modeTag =
                    item.payloadMode === "both" ? "REQ+RES" : item.payloadMode === "request" ? "REQ" : "RES";
                  return (
                    <div
                      key={item.id}
                      className={`mcp-inbox-card${item.selected ? " sel" : ""}`}
                    >
                      <div className="mcp-tool-head">
                        <label className="row gap grow ellipsis">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              app.setMcpInbox((cur) =>
                                cur.map((x) => (x.id === item.id ? { ...x, selected: checked } : x)),
                              );
                            }}
                          />
                          <span className="mcp-tag ro">{modeTag}</span>
                          <code className="mono mcp-tool-name">{item.method}</code>
                          <span className="mono small ellipsis" title={item.url}>{item.url}</span>
                        </label>
                        {item.statusCode != null && (
                          <span className="mcp-chip mono">{item.statusCode}</span>
                        )}
                      </div>
                      <div className="mcp-tool-foot">
                        <div className="row gap small muted">
                          <span>{item.sourceView}</span>
                          <span>·</span>
                          <span>{new Date(item.time).toLocaleTimeString()}</span>
                          {item.source_project_name && isSharedMode && (
                            <button
                              type="button"
                              className="mcp-chip mono"
                              title={item.open_hint ? `Click to copy open hint: ${item.open_hint}` : item.source_project ?? item.source_project_name}
                              onClick={() => {
                                const text = item.open_hint || item.source_project || item.source_project_name || "";
                                void copyText(text).then((ok) => {
                                  if (ok) app.toast(`Copied origin hint for ${item.source_project_name}`);
                                });
                              }}
                            >
                              {item.source_project_name}
                            </button>
                          )}
                          {item.publishedToAgent && <span className="mcp-tag net">published</span>}
                        </div>
                        <div className="row gap">
                          <label className="row gap small muted" title="Strip heavy body and keep HTTP headers only">
                            <input
                              type="checkbox"
                              checked={item.trimBody}
                              onChange={(e) => {
                                const trimmed = e.target.checked;
                                app.setMcpInbox((cur) =>
                                  cur.map((x) => (x.id === item.id ? { ...x, trimBody: trimmed } : x)),
                                );
                              }}
                            />
                            <span>Trim body</span>
                          </label>
                          <button
                            className="btn small"
                            onClick={() => setPreviewId((cur) => (cur === item.id ? null : item.id))}
                          >
                            {previewId === item.id ? "Hide" : "Preview"}
                          </button>
                          <button
                            className="btn small mcp-btn-deny"
                            aria-label="Remove item"
                            onClick={() => {
                              app.setMcpInbox((cur) => cur.filter((x) => x.id !== item.id));
                              if (previewId === item.id) setPreviewId(null);
                            }}
                          >
                            ×
                          </button>
                        </div>
                      </div>
                      {previewItem?.id === item.id && (
                        <pre className="mcp-code-block mono small">
                          {formatInboxItemPayload(item, app.mcpPromptDraft.redactSecrets)}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Agent-Created Batches with One-Click Open & Undo */}
            {app.mcpBatches.length > 0 && (
              <div className="mcp-batch-section">
                <div className="label">Recent AI Folder Batches</div>
                <div className="mcp-excl-table">
                  {app.mcpBatches.slice(0, 6).map((b) => (
                    <div key={b.id} className="mcp-excl-row">
                      <span className="mcp-chip">{b.kind}</span>
                      <strong className="small grow ellipsis">{b.folderName}</strong>
                      <span className="muted small">
                        {b.kind === "replay" ? `${b.tabKeys.length} tabs` : `${b.itemIds.length} items`}
                      </span>
                      <button
                        className="btn small"
                        onClick={() => {
                          if (b.kind === "replay") {
                            app.setReplayActiveFolder(b.folderId);
                            app.setTab("repeater");
                          } else {
                            app.setTab("organiser");
                          }
                        }}
                      >
                        Open
                      </button>
                      <button
                        className="btn small mcp-btn-deny"
                        onClick={() => app.undoMcpBatch(b.id)}
                      >
                        Undo
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Live Prompt Composer */}
        <div className="mcp-panel-scroll">
          <div className="mcp-card mcp-card-fill">
            <div className="mcp-card-head">
              <div>
                <strong>Live AI Prompt Composer</strong>
                <div className="muted small">
                  Published to <code className="mono">brainproxy://inbox</code> &amp; <code className="mono">mcp_inbox_list</code>
                </div>
              </div>
              <div className="row gap">
                <span className={`mcp-chip mono${tokenWarn ? " mcp-token-warn" : ""}`}>
                  ~{bundle.tokens.toLocaleString()} tok · {(bundle.chars / 1000).toFixed(1)} KB
                </span>
                <label className="mcp-auto-toggle" title="Mask Authorization, Cookie, Set-Cookie, X-API-Key, and JWT tokens without changing stored items">
                  <input
                    type="checkbox"
                    checked={app.mcpPromptDraft.redactSecrets}
                    onChange={(e) =>
                      app.setMcpPromptDraft((cur) => ({ ...cur, redactSecrets: e.target.checked }))
                    }
                  />
                  <span>Redact Secrets</span>
                </label>
              </div>
            </div>

            {tokenWarn && (
              <div className="mcp-policy-banner ask">
                Large context bundle (~{bundle.tokens.toLocaleString()} tokens). Toggle <strong>Trim body</strong> on heavy responses to keep prompts fast.
              </div>
            )}

            <div className="mcp-filter-chips">
              {allTemplates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  className="mcp-pill-btn"
                  onClick={() =>
                    app.setMcpPromptDraft((cur) => ({
                      ...cur,
                      text: cur.text.trim() ? `${cur.text.trim()}\n\n${tpl.text}` : tpl.text,
                    }))
                  }
                >
                  {tpl.label}
                </button>
              ))}
              <button
                type="button"
                className="mcp-pill-btn"
                onClick={() => setShowSaveTpl((v) => !v)}
              >
                + Save Template
              </button>
            </div>

            {showSaveTpl && (
              <div className="row gap">
                <input
                  className="input grow"
                  placeholder="Template name (e.g. GraphQL Auth Check)"
                  value={newTplLabel}
                  onChange={(e) => setNewTplLabel(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleSaveTemplate()}
                />
                <button className="btn primary small" onClick={handleSaveTemplate}>
                  Save
                </button>
              </div>
            )}

            <textarea
              className="input mcp-prompt-textarea"
              placeholder='Tell your AI agent what to do, e.g. "Put all attached auth requests into a new Replay folder, send each tab to fetch live responses, diff them, and highlight suspicious ones in Organiser."'
              value={app.mcpPromptDraft.text}
              onChange={(e) =>
                app.setMcpPromptDraft((cur) => ({ ...cur, text: e.target.value }))
              }
            />

            <div className="row gap">
              <button
                className="btn primary small"
                disabled={selectedCount === 0 && !app.mcpPromptDraft.text.trim()}
                onClick={handlePublish}
                title={`Saves checked items and prompt into ${targetDbName} (workspace.mcp_inbox) so an agent can pull them with mcp inbox-list. Does not push over HTTP.`}
              >
                Publish to {isSharedMode ? "Shared DB" : "Inbox Queue"} ({selectedCount})
              </button>
              <button
                className="btn small"
                disabled={selectedCount === 0 && !app.mcpPromptDraft.text.trim()}
                onClick={() => void handleCopyBundle()}
              >
                {copied ? "Copied!" : "Copy Prompt Bundle"}
              </button>
              <button
                className="btn small"
                onClick={() => setShowBundlePreview((v) => !v)}
              >
                {showBundlePreview ? "Hide Bundle" : "Preview Bundle"}
              </button>
              {app.mcpPromptDraft.lastPublishedAt && (
                <span className="muted small">
                  Last published {new Date(app.mcpPromptDraft.lastPublishedAt).toLocaleTimeString()}
                </span>
              )}
            </div>

            {showBundlePreview && (
              <pre className="mcp-code-block mcp-code-fill mono small">{bundle.markdown}</pre>
            )}
          </div>
        </div>
      </Split>
    </div>
  );
}
