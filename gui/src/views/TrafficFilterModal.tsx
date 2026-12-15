import { useEffect, useMemo, useRef, useState } from "react";
import { AnchoredPopover } from "../ui/AnchoredPopover";
import {
  BUILT_IN_TRAFFIC_SCRIPTS,
  compileTrafficHistoryScript,
  convertTrafficSettingsToBambdaScript,
  DEFAULT_TRAFFIC_HISTORY_SCRIPT,
  hideAllTrafficSettings,
  showAllTrafficSettings,
  TRAFFIC_FILTER_COLORS,
  TRAFFIC_METHODS,
  TRAFFIC_SOURCES,
  type SavedTrafficScript,
  type TrafficHistoryFilter,
  type TrafficHistoryFilterSettings,
} from "./trafficHistoryFilter.ts";

export interface TrafficFilterPreviewStats {
  matched: number;
  total: number;
  loading?: boolean;
  error?: string | null;
  runtimeErrors?: number;
}

export function TrafficFilterModal({
  open,
  value,
  savedScripts,
  preview,
  onDraftChange,
  onApply,
  onClose,
  onSaveScript,
  onDeleteScript,
}: {
  open: boolean;
  value: TrafficHistoryFilter;
  savedScripts: SavedTrafficScript[];
  preview: TrafficFilterPreviewStats;
  onDraftChange?: (draft: TrafficHistoryFilter) => void;
  onApply: (next: TrafficHistoryFilter, closeAfter: boolean) => void;
  onClose: () => void;
  onSaveScript: (name: string, code: string) => void;
  onDeleteScript: (id: string) => void;
}) {
  const [draft, setDraft] = useState<TrafficHistoryFilter>(value);
  const [libOpen, setLibOpen] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const libBtnRef = useRef<HTMLButtonElement>(null);
  const presetsBtnRef = useRef<HTMLButtonElement>(null);
  const helpBtnRef = useRef<HTMLButtonElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const cloned: TrafficHistoryFilter = {
      ...value,
      settings: {
        ...value.settings,
        sources: [...value.settings.sources],
        methods: [...value.settings.methods],
        colors: [...value.settings.colors],
      },
    };
    setDraft(cloned);
    setLibOpen(false);
    setPresetsOpen(false);
    setHelpOpen(false);
    setSaveOpen(false);
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    onDraftChange?.(draft);
  }, [open, draft, onDraftChange]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (saveOpen) setSaveOpen(false);
        else if (libOpen) setLibOpen(false);
        else if (presetsOpen) setPresetsOpen(false);
        else if (helpOpen) setHelpOpen(false);
        else onClose();
      } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        onApply(draft, true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, draft, saveOpen, libOpen, presetsOpen, helpOpen, onClose, onApply]);

  const compileCheck = useMemo(() => {
    if (draft.mode !== "script") return null;
    return compileTrafficHistoryScript(draft.script);
  }, [draft.mode, draft.script]);

  const lineCount = useMemo(() => Math.max(12, draft.script.split("\n").length), [draft.script]);

  if (!open) return null;

  const s = draft.settings;
  const patchSettings = (patch: Partial<TrafficHistoryFilterSettings>) => {
    setDraft((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  };

  const toggleInList = (key: "sources" | "methods" | "colors", val: string) => {
    setDraft((prev) => {
      const cur = prev.settings[key];
      const next = cur.includes(val) ? cur.filter((x) => x !== val) : [...cur, val];
      return {
        ...prev,
        settings: { ...prev.settings, [key]: next },
      };
    });
  };

  const handleConvertToScript = () => {
    const generated = convertTrafficSettingsToBambdaScript(draft.settings);
    setDraft((prev) => ({
      ...prev,
      mode: "script",
      script: generated,
      activeScriptName: undefined,
    }));
  };

  const handleRevert = () => {
    setDraft({
      ...value,
      settings: {
        ...value.settings,
        sources: [...value.settings.sources],
        methods: [...value.settings.methods],
        colors: [...value.settings.colors],
      },
    });
  };

  const handleLoadScript = (sc: SavedTrafficScript) => {
    setDraft((prev) => ({
      ...prev,
      mode: "script",
      script: sc.code,
      activeScriptName: sc.name,
    }));
    setLibOpen(false);
    setPresetsOpen(false);
  };

  const handleNewScript = () => {
    setDraft((prev) => ({
      ...prev,
      mode: "script",
      script: DEFAULT_TRAFFIC_HISTORY_SCRIPT,
      activeScriptName: undefined,
    }));
    setTimeout(() => editorRef.current?.focus(), 0);
  };

  const handleConfirmSave = () => {
    const clean = saveName.trim();
    if (!clean) return;
    onSaveScript(clean, draft.script);
    setDraft((prev) => ({ ...prev, activeScriptName: clean }));
    setSaveOpen(false);
    setSaveName("");
  };

  const activeError = draft.mode === "script" ? (compileCheck?.error ?? preview.error) : preview.error;

  return (
    <div
      className="modal-bg"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal smf-modal thf-modal" role="dialog" aria-modal="true" aria-labelledby="thf-modal-title">
        <div className="smf-head">
          <div className="smf-head-left">
            <h3 id="thf-modal-title" className="smf-title">
              HTTP history filter
            </h3>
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
                title="HTTP history filter & Bambda API reference"
                aria-label="Filter API reference"
              >
                ?
              </button>
              <AnchoredPopover
                open={helpOpen}
                anchorRef={helpBtnRef}
                onClose={() => setHelpOpen(false)}
                className="smf-help-popover"
                align="right"
                role="dialog"
                ariaLabel="HTTP history Bambda API reference"
              >
                <div className="st-pop-head">
                  <span>HTTP History Filter Script API</span>
                </div>
                <div className="smf-help-body">
                  <p className="muted" style={{ margin: "0 0 8px", fontSize: 11.5 }}>
                    Supports <strong>Burp Bambda Java syntax</strong> and <strong>JavaScript</strong>. Return{" "}
                    <code>true</code> to show the exchange.
                  </p>
                  <ul className="smf-help-list">
                    <li>
                      <code>requestResponse.request()</code> — <code>.url()</code>, <code>.path()</code>,{" "}
                      <code>.method()</code>, <code>.host()</code>, <code>.port()</code>,{" "}
                      <code>.fileExtension()</code>, <code>.isInScope()</code>, <code>.hasParameters()</code>,{" "}
                      <code>.hasHeader(name)</code>, <code>.headerValue(name)</code>, <code>.bodyToString()</code>,{" "}
                      <code>.contains(term, caseSensitive)</code>
                    </li>
                    <li>
                      <code>requestResponse.response()</code> — <code>.statusCode()</code>,{" "}
                      <code>.isStatusCodeClass(StatusCodeClass.CLASS_2XX_SUCCESS)</code>,{" "}
                      <code>.statedMimeType()</code>, <code>.hasHeader(name)</code>, <code>.bodyToString()</code>,{" "}
                      <code>.bodyLength()</code>
                    </li>
                    <li>
                      <code>requestResponse.annotations()</code> — <code>.hasNotes()</code>, <code>.notes()</code>,{" "}
                      <code>.hasHighlightColor()</code>, <code>.highlightColor()</code>
                    </li>
                    <li>
                      <code>requestResponse.listenerPort()</code>, <code>.source()</code>,{" "}
                      <code>.pwnfoxColor()</code>, <code>.durationMs()</code>, <code>.hasResponse()</code>
                    </li>
                    <li>
                      <code>utilities</code> — <code>.base64Utils()</code>, <code>.urlUtils()</code>,{" "}
                      <code>.stringUtils()</code> · <code>Pattern.compile(re, Pattern.CASE_INSENSITIVE)</code>
                    </li>
                  </ul>
                </div>
              </AnchoredPopover>
            </span>
            <button type="button" className="btn icon" onClick={onClose} aria-label="Close">
              ×
            </button>
          </div>
        </div>

        <div className="smf-body">
          {draft.mode === "settings" ? (
            <div className="smf-settings-grid">
              <div className="smf-row-top-3">
                <section className="smf-group">
                  <h4 className="smf-group-title">Filter by request type</h4>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={s.onlyInScope}
                      onChange={(e) => patchSettings({ onlyInScope: e.target.checked })}
                    />
                    <span>Show only in-scope items</span>
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={s.hideWithoutResponses}
                      onChange={(e) => patchSettings({ hideWithoutResponses: e.target.checked })}
                    />
                    <span>Hide items without responses</span>
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={s.onlyParameterized}
                      onChange={(e) => patchSettings({ onlyParameterized: e.target.checked })}
                    />
                    <span>Show only parameterized requests</span>
                  </label>
                </section>

                <section className="smf-group">
                  <h4 className="smf-group-title">Filter by MIME type</h4>
                  <div className="smf-two-col">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.mimeHtml}
                        onChange={(e) => patchSettings({ mimeHtml: e.target.checked })}
                      />
                      <span>HTML</span>
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.mimeOtherText}
                        onChange={(e) => patchSettings({ mimeOtherText: e.target.checked })}
                      />
                      <span>Other text</span>
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.mimeScript}
                        onChange={(e) => patchSettings({ mimeScript: e.target.checked })}
                      />
                      <span>Script</span>
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.mimeImages}
                        onChange={(e) => patchSettings({ mimeImages: e.target.checked })}
                      />
                      <span>Images</span>
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.mimeXml}
                        onChange={(e) => patchSettings({ mimeXml: e.target.checked })}
                      />
                      <span>XML</span>
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.mimeFlash}
                        onChange={(e) => patchSettings({ mimeFlash: e.target.checked })}
                      />
                      <span>Flash</span>
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.mimeCss}
                        onChange={(e) => patchSettings({ mimeCss: e.target.checked })}
                      />
                      <span>CSS</span>
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.mimeOtherBinary}
                        onChange={(e) => patchSettings({ mimeOtherBinary: e.target.checked })}
                      />
                      <span>Other binary</span>
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.mimeJson}
                        onChange={(e) => patchSettings({ mimeJson: e.target.checked })}
                      />
                      <span>JSON</span>
                    </label>
                  </div>
                </section>

                <section className="smf-group">
                  <h4 className="smf-group-title">Filter by status code</h4>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={s.status2xx}
                      onChange={(e) => patchSettings({ status2xx: e.target.checked })}
                    />
                    <span>2xx [success]</span>
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={s.status3xx}
                      onChange={(e) => patchSettings({ status3xx: e.target.checked })}
                    />
                    <span>3xx [redirection]</span>
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={s.status4xx}
                      onChange={(e) => patchSettings({ status4xx: e.target.checked })}
                    />
                    <span>4xx [request error]</span>
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={s.status5xx}
                      onChange={(e) => patchSettings({ status5xx: e.target.checked })}
                    />
                    <span>5xx [server error]</span>
                  </label>
                </section>
              </div>

              <div className="smf-row-bottom-4">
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
                      placeholder="css,asp,aspx,jsp,php"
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
                      placeholder="js,gif,jpg,png"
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

                <section className="smf-group">
                  <h4 className="smf-group-title">Filter by listener</h4>
                  <div className="smf-ext-row">
                    <span className="muted" style={{ fontSize: 12, flexShrink: 0 }}>
                      Port
                    </span>
                    <input
                      type="text"
                      className="smf-text-input"
                      value={s.listenerPort}
                      onChange={(e) => patchSettings({ listenerPort: e.target.value })}
                      placeholder="e.g. 8080, 443"
                      spellCheck={false}
                    />
                  </div>
                  <span className="muted" style={{ fontSize: 11, lineHeight: 1.35 }}>
                    Comma-separated port numbers
                  </span>
                </section>
              </div>

              <section className="smf-group thf-extras-group">
                <div className="thf-extras-row">
                  <div className="thf-extra-cluster">
                    <span className="thf-extra-label">Source</span>
                    <div className="thf-chip-group">
                      {TRAFFIC_SOURCES.map((src) => {
                        const on = s.sources.includes(src);
                        return (
                          <button
                            key={src}
                            type="button"
                            className={`thf-chip${on ? " on" : ""}`}
                            onClick={() => toggleInList("sources", src)}
                          >
                            {src}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="thf-extra-cluster">
                    <span className="thf-extra-label">Method</span>
                    <div className="thf-chip-group">
                      {TRAFFIC_METHODS.map((m) => {
                        const on = s.methods.includes(m);
                        return (
                          <button
                            key={m}
                            type="button"
                            className={`thf-chip${on ? " on" : ""}`}
                            onClick={() => toggleInList("methods", m)}
                          >
                            {m}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="thf-extra-cluster">
                    <span className="thf-extra-label">Color / PwnFox</span>
                    <div className="thf-chip-group">
                      {TRAFFIC_FILTER_COLORS.map((c) => {
                        const on = s.colors.includes(c.id);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            className={`thf-color-chip${on ? " on" : ""}`}
                            onClick={() => toggleInList("colors", c.id)}
                            title={c.label}
                          >
                            <span className="thf-color-dot" style={{ background: c.hex }} />
                            <span>{c.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>
            </div>
          ) : (
            <div className="smf-script-pane">
              <div className="thf-script-name-row">
                <strong className="thf-script-title">{draft.activeScriptName || "Untitled"}</strong>
              </div>
              <div className="smf-script-toolbar">
                <div className="smf-script-sig">
                  <span className="smf-sig-badge">Bambda / JS</span>
                  <code className="smf-sig-code">
                    boolean matches(ProxyHttpRequestResponse requestResponse, Utilities utilities)
                  </code>
                </div>
                <div className="smf-script-actions">
                  <span className="popover-anchor">
                    <button
                      ref={presetsBtnRef}
                      type="button"
                      className={`btn small${presetsOpen ? " on" : ""}`}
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
                      role="menu"
                      ariaLabel="Built-in HTTP history filter presets"
                    >
                      <div className="st-pop-head">
                        <span>Built-in presets</span>
                      </div>
                      <div className="smf-lib-list">
                        {BUILT_IN_TRAFFIC_SCRIPTS.map((sc) => (
                          <button
                            key={sc.id}
                            type="button"
                            className="smf-lib-item"
                            onClick={() => handleLoadScript(sc)}
                          >
                            <span className="smf-lib-item-name">{sc.name}</span>
                            {sc.description && <span className="smf-lib-item-desc">{sc.description}</span>}
                          </button>
                        ))}
                      </div>
                    </AnchoredPopover>
                  </span>

                  <span className="popover-anchor">
                    <button
                      ref={libBtnRef}
                      type="button"
                      className={`btn small${libOpen ? " on" : ""}`}
                      onClick={() => {
                        setLibOpen((v) => !v);
                        setPresetsOpen(false);
                      }}
                    >
                      Load {savedScripts.length > 0 ? `(${savedScripts.length})` : ""} ▾
                    </button>
                    <AnchoredPopover
                      open={libOpen}
                      anchorRef={libBtnRef}
                      onClose={() => setLibOpen(false)}
                      className="smf-lib-popover"
                      align="right"
                      role="menu"
                      ariaLabel="Saved HTTP history scripts"
                    >
                      <div className="st-pop-head">
                        <span>Saved library</span>
                      </div>
                      <div className="smf-lib-list">
                        {savedScripts.length === 0 ? (
                          <div className="muted" style={{ padding: "10px 12px", fontSize: 12 }}>
                            No saved scripts yet. Click &ldquo;Save to library…&rdquo; below to keep this filter.
                          </div>
                        ) : (
                          savedScripts.map((sc) => (
                            <div key={sc.id} className="smf-lib-row">
                              <button
                                type="button"
                                className="smf-lib-item"
                                onClick={() => handleLoadScript(sc)}
                              >
                                <span className="smf-lib-item-name">{sc.name}</span>
                                <span className="smf-lib-item-desc">
                                  {sc.code.split("\n").find((l) => l.trim() && !l.trim().startsWith("//"))?.trim() ??
                                    "Custom script"}
                                </span>
                              </button>
                              <button
                                type="button"
                                className="btn icon smf-lib-del"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteScript(sc.id);
                                }}
                                title={`Delete ${sc.name}`}
                                aria-label={`Delete ${sc.name}`}
                              >
                                ×
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </AnchoredPopover>
                  </span>

                  <button type="button" className="btn small" onClick={handleNewScript} title="Reset to blank script">
                    + New
                  </button>
                </div>
              </div>

              {saveOpen && (
                <div className="smf-save-bar">
                  <input
                    type="text"
                    className="smf-text-input"
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    placeholder="Script name (e.g. GraphQL Mutations + Auth)"
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleConfirmSave();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setSaveOpen(false);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn primary small"
                    disabled={!saveName.trim()}
                    onClick={handleConfirmSave}
                  >
                    Save
                  </button>
                  <button type="button" className="btn small" onClick={() => setSaveOpen(false)}>
                    Cancel
                  </button>
                </div>
              )}

              <div className="smf-editor-wrap">
                <div className="smf-editor-gutter" ref={gutterRef} aria-hidden="true">
                  {Array.from({ length: lineCount }, (_, i) => (
                    <div key={i + 1}>{i + 1}</div>
                  ))}
                </div>
                <textarea
                  ref={editorRef}
                  className="smf-editor"
                  value={draft.script}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      script: e.target.value,
                      activeScriptName: undefined,
                    }))
                  }
                  onScroll={(e) => {
                    if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Tab") {
                      e.preventDefault();
                      const el = e.currentTarget;
                      const start = el.selectionStart;
                      const end = el.selectionEnd;
                      const next = draft.script.slice(0, start) + "  " + draft.script.slice(end);
                      setDraft((prev) => ({ ...prev, script: next, activeScriptName: undefined }));
                      requestAnimationFrame(() => {
                        el.selectionStart = el.selectionEnd = start + 2;
                      });
                    }
                  }}
                  spellCheck={false}
                  aria-label="HTTP history filter script"
                  placeholder="return true;"
                />
              </div>
            </div>
          )}

          <div className={`smf-preview-bar${activeError ? " has-error" : ""}`}>
            {activeError ? (
              <span className="smf-preview-error">{activeError}</span>
            ) : preview.loading ? (
              <span className="muted">Evaluating against recorded history…</span>
            ) : (
              <span className="muted">
                Matches <strong>{preview.matched.toLocaleString()}</strong> of{" "}
                <strong>{preview.total.toLocaleString()}</strong> recorded items
                {preview.runtimeErrors ? (
                  <span className="smf-preview-warn">
                    {" "}
                    · {preview.runtimeErrors} row{preview.runtimeErrors === 1 ? "" : "s"} threw runtime error
                  </span>
                ) : null}
              </span>
            )}
            <span className="muted" style={{ fontSize: 11 }}>
              Ctrl/⌘+Enter to apply &amp; close
            </span>
          </div>
        </div>

        <div className="smf-foot">
          <div className="smf-foot-left">
            {draft.mode === "settings" ? (
              <>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setDraft((prev) => ({ ...prev, settings: showAllTrafficSettings(prev.settings) }))}
                >
                  Show all
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setDraft((prev) => ({ ...prev, settings: hideAllTrafficSettings(prev.settings) }))}
                >
                  Hide all
                </button>
                <button type="button" className="btn small" onClick={handleRevert}>
                  Revert changes
                </button>
                <span className="sep" />
                <button
                  type="button"
                  className="btn small smf-convert-btn"
                  onClick={handleConvertToScript}
                  title="Generate equivalent Burp Bambda script from the current settings"
                >
                  ⇄ Convert to script
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => {
                    setSaveName(draft.activeScriptName ?? "");
                    setSaveOpen(true);
                  }}
                >
                  Save to library…
                </button>
                <button type="button" className="btn small" onClick={handleRevert}>
                  Revert changes
                </button>
              </>
            )}
          </div>
          <div className="smf-foot-right">
            <button type="button" className="btn small" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn small"
              disabled={Boolean(activeError)}
              onClick={() => onApply(draft, false)}
            >
              Apply
            </button>
            <button
              type="button"
              className="btn primary small"
              disabled={Boolean(activeError)}
              onClick={() => onApply(draft, true)}
            >
              Apply &amp; close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
