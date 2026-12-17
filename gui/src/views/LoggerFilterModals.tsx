import { useEffect, useMemo, useRef, useState } from "react";
import { AnchoredPopover } from "../ui/AnchoredPopover";
import {
  BUILT_IN_LOGGER_PRESETS,
  compileLoggerScript,
  convertCaptureSettingsToScript,
  convertViewSettingsToScript,
  DEFAULT_LOGGER_SCRIPT,
  hideAllCaptureSettings,
  hideAllViewSettings,
  LOGGER_MEMORY_LIMIT_OPTIONS,
  LOGGER_SIZE_LIMIT_OPTIONS,
  LOGGER_TOOLS,
  showAllCaptureSettings,
  showAllViewSettings,
  type LoggerCaptureFilter,
  type LoggerCaptureFilterSettings,
  type LoggerCommonFilterSettings,
  type LoggerTool,
  type LoggerViewFilter,
  type LoggerViewFilterSettings,
  type SavedLoggerScript,
} from "./loggerStore.ts";

function ScriptHelpPopover({
  open,
  anchorRef,
  onClose,
  signature,
}: {
  open: boolean;
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  signature: string;
}) {
  return (
    <AnchoredPopover
      open={open}
      anchorRef={anchorRef}
      onClose={onClose}
      className="smf-help-popover"
      align="right"
      role="dialog"
      ariaLabel="Logger Script & Logger++ Syntax Reference"
    >
      <div className="st-pop-head">
        <span>Logger Script & Logger++ Reference</span>
      </div>
      <div className="smf-help-body">
        <p className="muted" style={{ margin: "0 0 8px", fontSize: 11.5 }}>
          Supports <strong>Logger++ expressions</strong>, <strong>Burp Bambda Java</strong>, and{" "}
          <strong>JavaScript</strong> (<code>{signature}</code>).
        </p>
        <ul className="smf-help-list">
          <li>
            <strong>Logger++ shorthand:</strong> <code>Request.Method == "POST"</code>,{" "}
            <code>Request.Host contains "api"</code>, <code>Request.Path matches "admin|debug"</code>,{" "}
            <code>Response.Status &gt;= 400</code>, <code>Response.Length &gt; 1000</code>,{" "}
            <code>Tool == "Param Miner"</code>, <code>ParamCount &gt; 0</code>, <code>Tags contains "auth"</code>,{" "}
            <code>Highlighted</code>
          </li>
          <li>
            <strong>Logger++ operators:</strong> <code>==</code>, <code>!=</code>, <code>contains</code>,{" "}
            <code>icontains</code>, <code>startswith</code>, <code>endswith</code>, <code>matches</code>,{" "}
            <code>in [...]</code>, <code>&&</code>, <code>||</code>, <code>!</code>
          </li>
          <li>
            <strong>Bambda API:</strong> <code>requestResponse.request().url()</code>,{" "}
            <code>.method()</code>, <code>.hasHeader(name)</code>, <code>.isInScope()</code>,{" "}
            <code>requestResponse.response().statusCode()</code>, <code>.bodyToString()</code>,{" "}
            <code>requestResponse.annotations().hasNotes()</code>, <code>utilities</code>
          </li>
        </ul>
      </div>
    </AnchoredPopover>
  );
}

function CommonTopFilterGrid<T extends LoggerCommonFilterSettings>({
  s,
  labelPrefix,
  onPatch,
}: {
  s: T;
  labelPrefix: "Filter" | "Capture";
  onPatch: (patch: Partial<LoggerCommonFilterSettings>) => void;
}) {
  const toggleTool = (tool: LoggerTool, checked: boolean) => {
    onPatch({
      tools: { ...s.tools, [tool]: checked },
    });
  };

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "1.05fr 1.2fr 0.9fr 1.15fr",
        gap: 12,
      }}
    >
      {/* 1. Request Type */}
      <section className="smf-group">
        <h4 className="smf-group-title">{labelPrefix} by request type</h4>
        <label className="check">
          <input
            type="checkbox"
            checked={s.onlyInScope}
            onChange={(e) => onPatch({ onlyInScope: e.target.checked })}
          />
          <span>
            {labelPrefix === "Capture" ? "Capture" : "Show"} only in-scope items (Suite scope)
          </span>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={s.hideWithoutResponses}
            onChange={(e) => onPatch({ hideWithoutResponses: e.target.checked })}
          />
          <span>
            {labelPrefix === "Capture" ? "Discard" : "Hide"} items without responses
          </span>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={s.onlyParameterized}
            onChange={(e) => onPatch({ onlyParameterized: e.target.checked })}
          />
          <span>
            {labelPrefix === "Capture" ? "Capture" : "Show"} only parameterized requests
          </span>
        </label>
      </section>

      {/* 2. MIME Type */}
      <section className="smf-group">
        <h4 className="smf-group-title">{labelPrefix} by MIME type</h4>
        <div className="smf-two-col">
          <label className="check">
            <input type="checkbox" checked={s.mimeHtml} onChange={(e) => onPatch({ mimeHtml: e.target.checked })} />
            <span>HTML</span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={s.mimeOtherText}
              onChange={(e) => onPatch({ mimeOtherText: e.target.checked })}
            />
            <span>Other text</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={s.mimeScript} onChange={(e) => onPatch({ mimeScript: e.target.checked })} />
            <span>Script</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={s.mimeImages} onChange={(e) => onPatch({ mimeImages: e.target.checked })} />
            <span>Images</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={s.mimeXml} onChange={(e) => onPatch({ mimeXml: e.target.checked })} />
            <span>XML</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={s.mimeFlash} onChange={(e) => onPatch({ mimeFlash: e.target.checked })} />
            <span>Flash</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={s.mimeCss} onChange={(e) => onPatch({ mimeCss: e.target.checked })} />
            <span>CSS</span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={s.mimeOtherBinary}
              onChange={(e) => onPatch({ mimeOtherBinary: e.target.checked })}
            />
            <span>Other binary</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={s.mimeJson} onChange={(e) => onPatch({ mimeJson: e.target.checked })} />
            <span>JSON</span>
          </label>
        </div>
      </section>

      {/* 3. Status Code */}
      <section className="smf-group">
        <h4 className="smf-group-title">{labelPrefix} by status code</h4>
        <label className="check">
          <input type="checkbox" checked={s.status2xx} onChange={(e) => onPatch({ status2xx: e.target.checked })} />
          <span>2xx [success]</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={s.status3xx} onChange={(e) => onPatch({ status3xx: e.target.checked })} />
          <span>3xx [redirection]</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={s.status4xx} onChange={(e) => onPatch({ status4xx: e.target.checked })} />
          <span>4xx [request error]</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={s.status5xx} onChange={(e) => onPatch({ status5xx: e.target.checked })} />
          <span>5xx [server error]</span>
        </label>
      </section>

      {/* 4. Tool */}
      <section className="smf-group">
        <h4 className="smf-group-title">{labelPrefix} by tool</h4>
        <div className="smf-two-col">
          {LOGGER_TOOLS.map((tool) => (
            <label key={tool} className="check">
              <input
                type="checkbox"
                checked={Boolean(s.tools[tool])}
                onChange={(e) => toggleTool(tool, e.target.checked)}
              />
              <span className="ellipsis" title={tool}>
                {tool === "Repeater" ? "Replay" : tool}
              </span>
            </label>
          ))}
        </div>
      </section>
    </div>
  );
}

function ScriptEditorSection({
  script,
  activeScriptName,
  savedScripts,
  warningBanner,
  signature,
  compileError,
  onChangeScript,
  onSelectPresetOrSaved,
  onNewScript,
  onSaveScript,
  onDeleteScript,
}: {
  script: string;
  activeScriptName?: string;
  savedScripts: SavedLoggerScript[];
  warningBanner?: string;
  signature: string;
  compileError: string | null;
  onChangeScript: (code: string) => void;
  onSelectPresetOrSaved: (sc: SavedLoggerScript) => void;
  onNewScript: () => void;
  onSaveScript: (name: string, code: string) => void;
  onDeleteScript: (id: string) => void;
}) {
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [libOpen, setLibOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const presetsBtnRef = useRef<HTMLButtonElement>(null);
  const libBtnRef = useRef<HTMLButtonElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  const lineCount = useMemo(() => Math.max(12, script.split("\n").length), [script]);

  return (
    <div className="smf-script-pane">
      {warningBanner && (
        <div
          style={{
            padding: "8px 12px",
            borderRadius: 6,
            background: "rgba(59, 130, 246, 0.12)",
            border: "1px solid rgba(59, 130, 246, 0.3)",
            fontSize: 12,
            color: "var(--text)",
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <span>ⓘ</span>
          <span>{warningBanner}</span>
        </div>
      )}

      <div className="thf-script-name-row">
        <strong className="thf-script-title">{activeScriptName || "Untitled"}</strong>
      </div>

      <div className="smf-script-toolbar">
        <div className="smf-script-sig">
          <span className="smf-sig-badge">Logger++ / Bambda</span>
          <code className="smf-sig-code">{signature}</code>
        </div>
        <div className="smf-script-actions">
          <span className="popover-anchor">
            <button
              ref={presetsBtnRef}
              type="button"
              className="btn small"
              onClick={() => {
                setPresetsOpen((v) => !v);
                setLibOpen(false);
              }}
            >
              Presets ▾
            </button>
            <AnchoredPopover
              open={presetsOpen}
              anchorRef={presetsBtnRef}
              onClose={() => setPresetsOpen(false)}
              className="smf-lib-popover"
              align="right"
            >
              <div className="st-pop-head">
                <span>Built-in Logger & Logger++ Presets</span>
              </div>
              <div className="smf-lib-list">
                {BUILT_IN_LOGGER_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="smf-lib-item"
                    onClick={() => {
                      onSelectPresetOrSaved(p);
                      setPresetsOpen(false);
                    }}
                  >
                    <span className="smf-lib-name">{p.name}</span>
                    <span className="muted" style={{ fontSize: 10 }}>
                      Preset
                    </span>
                  </button>
                ))}
              </div>
            </AnchoredPopover>
          </span>

          <span className="popover-anchor">
            <button
              ref={libBtnRef}
              type="button"
              className="btn small"
              onClick={() => {
                setLibOpen((v) => !v);
                setPresetsOpen(false);
              }}
            >
              Load ▾
            </button>
            <AnchoredPopover
              open={libOpen}
              anchorRef={libBtnRef}
              onClose={() => setLibOpen(false)}
              className="smf-lib-popover"
              align="right"
            >
              <div className="st-pop-head">
                <span>Saved Filter Scripts ({savedScripts.length})</span>
              </div>
              {savedScripts.length === 0 ? (
                <div className="muted" style={{ padding: "8px 6px", fontSize: 11.5 }}>
                  No saved scripts yet. Click &ldquo;Save to library…&rdquo; below to store scripts.
                </div>
              ) : (
                <div className="smf-lib-list">
                  {savedScripts.map((sc) => (
                    <div key={sc.id} className="smf-lib-item-row">
                      <button
                        type="button"
                        className="smf-lib-item"
                        onClick={() => {
                          onSelectPresetOrSaved(sc);
                          setLibOpen(false);
                        }}
                      >
                        <span className="smf-lib-name">{sc.name}</span>
                      </button>
                      <button
                        type="button"
                        className="btn icon tiny danger"
                        title="Delete saved script"
                        onClick={() => onDeleteScript(sc.id)}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </AnchoredPopover>
          </span>

          <button type="button" className="btn small" onClick={onNewScript}>
            + New
          </button>
        </div>
      </div>

      <div className="smf-editor-wrap">
        <div ref={gutterRef} className="smf-editor-gutter" aria-hidden="true">
          {Array.from({ length: lineCount }, (_, i) => (
            <div key={i + 1}>{i + 1}</div>
          ))}
        </div>
        <textarea
          ref={editorRef}
          className="smf-editor"
          value={script}
          onChange={(e) => onChangeScript(e.target.value)}
          onScroll={(e) => {
            if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
          }}
          spellCheck={false}
          aria-label="Filter script editor"
        />
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <div className="row gap">
          <button
            type="button"
            className="btn small"
            onClick={() => {
              setSaveName(activeScriptName || "");
              setSaveOpen((v) => !v);
            }}
          >
            Save to library…
          </button>
          {saveOpen && (
            <div className="smf-save-bar">
              <input
                type="text"
                className="smf-text-input"
                style={{ width: 200 }}
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder="Script name…"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && saveName.trim()) {
                    onSaveScript(saveName.trim(), script);
                    setSaveOpen(false);
                  }
                }}
              />
              <button
                type="button"
                className="btn small primary"
                disabled={!saveName.trim()}
                onClick={() => {
                  onSaveScript(saveName.trim(), script);
                  setSaveOpen(false);
                }}
              >
                Save
              </button>
              <button type="button" className="btn small" onClick={() => setSaveOpen(false)}>
                Cancel
              </button>
            </div>
          )}
        </div>
        <div className="small" style={{ color: compileError ? "#fb7185" : "var(--muted)" }}>
          {compileError ? `Syntax error: ${compileError}` : "Syntax valid · Logger++ & Bambda ready"}
        </div>
      </div>
    </div>
  );
}

// ==================== Logger View Filter Modal ====================

export function LoggerViewFilterModal({
  open,
  value,
  savedScripts,
  matchedCount,
  totalCount,
  onApply,
  onClose,
  onSaveScript,
  onDeleteScript,
}: {
  open: boolean;
  value: LoggerViewFilter;
  savedScripts: SavedLoggerScript[];
  matchedCount: number;
  totalCount: number;
  onApply: (next: LoggerViewFilter, closeAfter: boolean) => void;
  onClose: () => void;
  onSaveScript: (name: string, code: string) => void;
  onDeleteScript: (id: string) => void;
}) {
  const [draft, setDraft] = useState<LoggerViewFilter>(value);
  const [helpOpen, setHelpOpen] = useState(false);
  const helpBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    setDraft({
      ...value,
      settings: { ...value.settings, tools: { ...value.settings.tools } },
    });
    setHelpOpen(false);
  }, [open, value]);

  const compileRes = useMemo(() => {
    if (draft.mode !== "script") return null;
    return compileLoggerScript(draft.script);
  }, [draft.mode, draft.script]);

  if (!open) return null;

  const s = draft.settings;
  const patchSettings = (patch: Partial<LoggerViewFilterSettings>) => {
    setDraft((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-box smf-modal" style={{ width: "min(1040px, 95vw)" }} role="dialog" aria-modal="true" aria-label="Logger view filter">
        <div className="smf-head">
          <div className="smf-head-left">
            <h3 className="smf-title">Logger view filter</h3>
            <div className="smf-mode-tabs" role="tablist" aria-label="Filter mode">
              <button
                type="button"
                role="tab"
                aria-selected={draft.mode === "settings"}
                className={`smf-mode-tab${draft.mode === "settings" ? " on" : ""}`}
                onClick={() => setDraft((prev) => ({ ...prev, mode: "settings" }))}
              >
                Settings mode
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={draft.mode === "script"}
                className={`smf-mode-tab${draft.mode === "script" ? " on" : ""}`}
                onClick={() => setDraft((prev) => ({ ...prev, mode: "script" }))}
              >
                Script mode
              </button>
            </div>
          </div>
          <div className="row gap">
            <span className="popover-anchor">
              <button
                ref={helpBtnRef}
                type="button"
                className={`btn icon${helpOpen ? " on" : ""}`}
                onClick={() => setHelpOpen((v) => !v)}
                title="Logger Script & Logger++ Reference"
              >
                ?
              </button>
              <ScriptHelpPopover
                open={helpOpen}
                anchorRef={helpBtnRef}
                onClose={() => setHelpOpen(false)}
                signature="boolean matches(LoggerHttpRequestResponse requestResponse, Utilities utilities)"
              />
            </span>
            <button type="button" className="btn icon" onClick={onClose} aria-label="Close">
              ×
            </button>
          </div>
        </div>

        <div className="smf-body">
          {draft.mode === "settings" ? (
            <div className="smf-settings-grid">
              <CommonTopFilterGrid s={s} labelPrefix="Filter" onPatch={patchSettings} />

              <div className="smf-row-bottom">
                <section className="smf-group">
                  <h4 className="smf-group-title">Filter by search term</h4>
                  <input
                    type="text"
                    className="smf-text-input"
                    value={s.searchTerm}
                    onChange={(e) => patchSettings({ searchTerm: e.target.value })}
                    placeholder="Search URL, headers, bodies, notes…"
                    spellCheck={false}
                  />
                  <div className="smf-inline-checks">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.searchRegex}
                        onChange={(e) => patchSettings({ searchRegex: e.target.checked })}
                      />
                      <span>Regex</span>
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.searchCaseSensitive}
                        onChange={(e) => patchSettings({ searchCaseSensitive: e.target.checked })}
                      />
                      <span>Case sensitive</span>
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.searchNegative}
                        onChange={(e) => patchSettings({ searchNegative: e.target.checked })}
                      />
                      <span>Negative search</span>
                    </label>
                  </div>
                </section>

                <section className="smf-group">
                  <h4 className="smf-group-title">Filter by file extension</h4>
                  <div className="smf-ext-row">
                    <label className="check smf-ext-label">
                      <input
                        type="checkbox"
                        checked={s.extShowOnlyEnabled}
                        onChange={(e) => patchSettings({ extShowOnlyEnabled: e.target.checked })}
                      />
                      <span>Show only:</span>
                    </label>
                    <input
                      type="text"
                      className="smf-text-input"
                      value={s.extShowOnly}
                      onChange={(e) => patchSettings({ extShowOnly: e.target.value })}
                      disabled={!s.extShowOnlyEnabled}
                      spellCheck={false}
                    />
                  </div>
                  <div className="smf-ext-row">
                    <label className="check smf-ext-label">
                      <input
                        type="checkbox"
                        checked={s.extHideEnabled}
                        onChange={(e) => patchSettings({ extHideEnabled: e.target.checked })}
                      />
                      <span>Hide:</span>
                    </label>
                    <input
                      type="text"
                      className="smf-text-input"
                      value={s.extHide}
                      onChange={(e) => patchSettings({ extHide: e.target.value })}
                      disabled={!s.extHideEnabled}
                      spellCheck={false}
                    />
                  </div>
                </section>

                <section className="smf-group">
                  <h4 className="smf-group-title">Filter by annotation</h4>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={s.onlyWithNotes}
                      onChange={(e) => patchSettings({ onlyWithNotes: e.target.checked })}
                    />
                    <span>Show only items with notes</span>
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={s.onlyHighlighted}
                      onChange={(e) => patchSettings({ onlyHighlighted: e.target.checked })}
                    />
                    <span>Show only highlighted items</span>
                  </label>
                </section>
              </div>
            </div>
          ) : (
            <ScriptEditorSection
              script={draft.script}
              activeScriptName={draft.activeScriptName}
              savedScripts={savedScripts}
              signature="boolean matches(LoggerHttpRequestResponse requestResponse, Utilities utilities)"
              compileError={compileRes?.error ?? null}
              onChangeScript={(code) => setDraft((prev) => ({ ...prev, script: code }))}
              onSelectPresetOrSaved={(sc) =>
                setDraft((prev) => ({ ...prev, mode: "script", script: sc.code, activeScriptName: sc.name }))
              }
              onNewScript={() =>
                setDraft((prev) => ({ ...prev, mode: "script", script: DEFAULT_LOGGER_SCRIPT, activeScriptName: undefined }))
              }
              onSaveScript={onSaveScript}
              onDeleteScript={onDeleteScript}
            />
          )}
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "10px 16px",
            borderTop: "1px solid var(--border)",
            background: "var(--panel)",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div className="row gap">
            {draft.mode === "settings" && (
              <>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setDraft((prev) => ({ ...prev, settings: showAllViewSettings(prev.settings) }))}
                >
                  Show all
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setDraft((prev) => ({ ...prev, settings: hideAllViewSettings(prev.settings) }))}
                >
                  Hide all
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={() =>
                    setDraft({
                      ...value,
                      settings: { ...value.settings, tools: { ...value.settings.tools } },
                    })
                  }
                >
                  Revert changes
                </button>
                <span className="muted">|</span>
                <button
                  type="button"
                  className="btn small"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      mode: "script",
                      script: convertViewSettingsToScript(prev.settings),
                      activeScriptName: undefined,
                    }))
                  }
                >
                  ⇄ Convert to script
                </button>
              </>
            )}
          </div>

          <div className="row gap">
            <span className="muted small" style={{ marginRight: 6 }}>
              {matchedCount} / {totalCount} items shown
            </span>
            <button type="button" className="btn small" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn small"
              disabled={draft.mode === "script" && Boolean(compileRes?.error)}
              onClick={() => onApply(draft, false)}
            >
              Apply
            </button>
            <button
              type="button"
              className="btn small primary"
              disabled={draft.mode === "script" && Boolean(compileRes?.error)}
              onClick={() => onApply(draft, true)}
            >
              Apply & close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ==================== Logger Capture Filter Modal ====================

export function LoggerCaptureFilterModal({
  open,
  value,
  savedScripts,
  onApply,
  onClose,
  onSaveScript,
  onDeleteScript,
}: {
  open: boolean;
  value: LoggerCaptureFilter;
  savedScripts: SavedLoggerScript[];
  onApply: (next: LoggerCaptureFilter, closeAfter: boolean) => void;
  onClose: () => void;
  onSaveScript: (name: string, code: string) => void;
  onDeleteScript: (id: string) => void;
}) {
  const [draft, setDraft] = useState<LoggerCaptureFilter>(value);
  const [helpOpen, setHelpOpen] = useState(false);
  const helpBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    setDraft({
      ...value,
      settings: { ...value.settings, tools: { ...value.settings.tools } },
    });
    setHelpOpen(false);
  }, [open, value]);

  const compileRes = useMemo(() => {
    if (draft.mode !== "script") return null;
    return compileLoggerScript(draft.script);
  }, [draft.mode, draft.script]);

  if (!open) return null;

  const s = draft.settings;
  const patchSettings = (patch: Partial<LoggerCaptureFilterSettings>) => {
    setDraft((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-box smf-modal" style={{ width: "min(1040px, 95vw)" }} role="dialog" aria-modal="true" aria-label="Logger capture filter">
        <div className="smf-head">
          <div className="smf-head-left" style={{ flexWrap: "wrap" }}>
            <h3 className="smf-title">Logger capture filter</h3>
            <div className="smf-mode-tabs" role="tablist" aria-label="Capture filter mode">
              <button
                type="button"
                role="tab"
                aria-selected={draft.mode === "settings"}
                className={`smf-mode-tab${draft.mode === "settings" ? " on" : ""}`}
                onClick={() => setDraft((prev) => ({ ...prev, mode: "settings" }))}
              >
                Settings mode
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={draft.mode === "script"}
                className={`smf-mode-tab${draft.mode === "script" ? " on" : ""}`}
                onClick={() => setDraft((prev) => ({ ...prev, mode: "script" }))}
              >
                Script mode
              </button>
            </div>
            <label className="row gap small" style={{ marginLeft: 8, alignItems: "center" }}>
              <span className="muted">Capture limit</span>
              <select
                className="smf-text-input"
                style={{ width: 82 }}
                value={draft.memoryLimitMb}
                onChange={(e) => setDraft((prev) => ({ ...prev, memoryLimitMb: Number(e.target.value) || 100 }))}
              >
                {LOGGER_MEMORY_LIMIT_OPTIONS.map((mb) => (
                  <option key={mb} value={mb}>
                    {mb}
                  </option>
                ))}
              </select>
              <span className="muted">MB</span>
            </label>
          </div>
          <div className="row gap">
            <span className="popover-anchor">
              <button
                ref={helpBtnRef}
                type="button"
                className={`btn icon${helpOpen ? " on" : ""}`}
                onClick={() => setHelpOpen((v) => !v)}
                title="Logger Script & Logger++ Reference"
              >
                ?
              </button>
              <ScriptHelpPopover
                open={helpOpen}
                anchorRef={helpBtnRef}
                onClose={() => setHelpOpen(false)}
                signature="boolean matches(LoggerCaptureHttpRequestResponse requestResponse, Utilities utilities)"
              />
            </span>
            <button type="button" className="btn icon" onClick={onClose} aria-label="Close">
              ×
            </button>
          </div>
        </div>

        <div className="smf-body">
          {draft.mode === "settings" ? (
            <div className="smf-settings-grid">
              <CommonTopFilterGrid s={s} labelPrefix="Capture" onPatch={patchSettings} />

              <div className="smf-row-bottom">
                <section className="smf-group">
                  <h4 className="smf-group-title">Capture by search term</h4>
                  <input
                    type="text"
                    className="smf-text-input"
                    value={s.searchTerm}
                    onChange={(e) => patchSettings({ searchTerm: e.target.value })}
                    placeholder="Capture matching URL, headers, bodies…"
                    spellCheck={false}
                  />
                  <div className="smf-inline-checks">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.searchRegex}
                        onChange={(e) => patchSettings({ searchRegex: e.target.checked })}
                      />
                      <span>Regex</span>
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.searchCaseSensitive}
                        onChange={(e) => patchSettings({ searchCaseSensitive: e.target.checked })}
                      />
                      <span>Case sensitive</span>
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.searchNegative}
                        onChange={(e) => patchSettings({ searchNegative: e.target.checked })}
                      />
                      <span>Negative search</span>
                    </label>
                  </div>
                </section>

                <section className="smf-group">
                  <h4 className="smf-group-title">Session handling</h4>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={s.ignoreSessionHandling}
                      onChange={(e) => patchSettings({ ignoreSessionHandling: e.target.checked })}
                    />
                    <span>Ignore session handling requests</span>
                  </label>
                </section>

                <section className="smf-group">
                  <h4 className="smf-group-title">Limit request/response size</h4>
                  <div className="smf-ext-row">
                    <span className="small muted" style={{ minWidth: 140 }}>
                      Capture requests up to:
                    </span>
                    <select
                      className="smf-text-input"
                      value={s.maxRequestBytes}
                      onChange={(e) => patchSettings({ maxRequestBytes: Number(e.target.value) })}
                    >
                      {LOGGER_SIZE_LIMIT_OPTIONS.map((opt) => (
                        <option key={opt.label} value={opt.bytes}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="smf-ext-row">
                    <span className="small muted" style={{ minWidth: 140 }}>
                      Capture responses up to:
                    </span>
                    <select
                      className="smf-text-input"
                      value={s.maxResponseBytes}
                      onChange={(e) => patchSettings({ maxResponseBytes: Number(e.target.value) })}
                    >
                      {LOGGER_SIZE_LIMIT_OPTIONS.map((opt) => (
                        <option key={opt.label} value={opt.bytes}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </section>
              </div>
            </div>
          ) : (
            <ScriptEditorSection
              script={draft.script}
              activeScriptName={draft.activeScriptName}
              savedScripts={savedScripts}
              warningBanner="Using a capture filter script may slow down logging throughput, as the script executes against every outgoing HTTP message."
              signature="boolean matches(LoggerCaptureHttpRequestResponse requestResponse, Utilities utilities)"
              compileError={compileRes?.error ?? null}
              onChangeScript={(code) => setDraft((prev) => ({ ...prev, script: code }))}
              onSelectPresetOrSaved={(sc) =>
                setDraft((prev) => ({ ...prev, mode: "script", script: sc.code, activeScriptName: sc.name }))
              }
              onNewScript={() =>
                setDraft((prev) => ({ ...prev, mode: "script", script: DEFAULT_LOGGER_SCRIPT, activeScriptName: undefined }))
              }
              onSaveScript={onSaveScript}
              onDeleteScript={onDeleteScript}
            />
          )}
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "10px 16px",
            borderTop: "1px solid var(--border)",
            background: "var(--panel)",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div className="row gap">
            {draft.mode === "settings" && (
              <>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setDraft((prev) => ({ ...prev, settings: showAllCaptureSettings(prev.settings) }))}
                >
                  Show all
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setDraft((prev) => ({ ...prev, settings: hideAllCaptureSettings(prev.settings) }))}
                >
                  Hide all
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={() =>
                    setDraft({
                      ...value,
                      settings: { ...value.settings, tools: { ...value.settings.tools } },
                    })
                  }
                >
                  Revert changes
                </button>
                <span className="muted">|</span>
                <button
                  type="button"
                  className="btn small"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      mode: "script",
                      script: convertCaptureSettingsToScript(prev.settings),
                      activeScriptName: undefined,
                    }))
                  }
                >
                  ⇄ Convert to script
                </button>
              </>
            )}
          </div>

          <div className="row gap">
            <button type="button" className="btn small" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn small"
              disabled={draft.mode === "script" && Boolean(compileRes?.error)}
              onClick={() => onApply(draft, false)}
            >
              Apply
            </button>
            <button
              type="button"
              className="btn small primary"
              disabled={draft.mode === "script" && Boolean(compileRes?.error)}
              onClick={() => onApply(draft, true)}
            >
              Apply & close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
