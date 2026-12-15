import { useEffect, useMemo, useRef, useState } from "react";
import { AnchoredPopover } from "../ui/AnchoredPopover";
import {
  BUILT_IN_SITEMAP_SCRIPTS,
  convertSettingsToBambdaScript,
  hideAllSettings,
  showAllSettings,
  type SavedSiteMapScript,
  type SiteMapFilter,
  type SiteMapFilterSettings,
} from "./siteMapFilter.ts";

export interface SiteMapPreviewStats {
  matched: number;
  total: number;
  loading: boolean;
  error: string | null;
  runtimeErrors: number;
}

export function SiteMapFilterModal({
  open,
  filter,
  savedScripts,
  previewStats,
  onDraftChange,
  onApply,
  onSaveScript,
  onDeleteScript,
  onClose,
}: {
  open: boolean;
  filter: SiteMapFilter;
  savedScripts: SavedSiteMapScript[];
  previewStats: SiteMapPreviewStats;
  onDraftChange: (draft: SiteMapFilter | null) => void;
  onApply: (next: SiteMapFilter, closeAfter: boolean) => void;
  onSaveScript: (name: string, code: string) => void;
  onDeleteScript: (id: string) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<SiteMapFilter>(filter);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");

  const presetsBtnRef = useRef<HTMLButtonElement>(null);
  const libraryBtnRef = useRef<HTMLButtonElement>(null);
  const helpBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) {
      setDraft({
        mode: filter.mode,
        settings: { ...filter.settings },
        script: filter.script,
        activeScriptName: filter.activeScriptName,
      });
      setSaveOpen(false);
      setPresetsOpen(false);
      setLibraryOpen(false);
      setHelpOpen(false);
    } else {
      onDraftChange(null);
    }
  }, [open, filter, onDraftChange]);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => onDraftChange(draft), 160);
    return () => clearTimeout(t);
  }, [open, draft, onDraftChange]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !presetsOpen && !libraryOpen && !helpOpen) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, presetsOpen, libraryOpen, helpOpen, onClose]);

  const editorLineCount = useMemo(() => Math.max(12, draft.script.split("\n").length), [draft.script]);

  if (!open) return null;

  const setSetting = <K extends keyof SiteMapFilterSettings>(key: K, value: SiteMapFilterSettings[K]) => {
    setDraft((prev) => ({
      ...prev,
      settings: { ...prev.settings, [key]: value },
    }));
  };

  const handleConvertToScript = () => {
    const generated = convertSettingsToBambdaScript(draft.settings);
    setDraft((prev) => ({
      ...prev,
      mode: "script",
      script: generated,
      activeScriptName: "Converted from Settings",
    }));
  };

  const handleRevert = () => {
    setDraft({
      mode: filter.mode,
      settings: { ...filter.settings },
      script: filter.script,
      activeScriptName: filter.activeScriptName,
    });
  };

  const handleConfirmSaveScript = () => {
    const clean = saveName.trim();
    if (!clean) return;
    onSaveScript(clean, draft.script);
    setDraft((prev) => ({ ...prev, activeScriptName: clean }));
    setSaveName("");
    setSaveOpen(false);
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Filter Site map"
      onMouseDown={onClose}
    >
      <div className="modal-box smf-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="smf-head">
          <div className="smf-head-left">
            <h3 className="smf-title">Filter Site map</h3>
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
          <button type="button" className="icon-btn tiny" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <div className="smf-body">
          {draft.mode === "settings" ? (
            <div className="smf-settings-grid">
              <div className="smf-row-top">
                <section className="smf-group">
                  <h4 className="smf-group-title">Filter by request type</h4>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={draft.settings.onlyInScope}
                      onChange={(e) => setSetting("onlyInScope", e.target.checked)}
                    />
                    Show only in-scope items
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={draft.settings.onlyRequested}
                      onChange={(e) => setSetting("onlyRequested", e.target.checked)}
                    />
                    Show only requested items
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={draft.settings.onlyParameterized}
                      onChange={(e) => setSetting("onlyParameterized", e.target.checked)}
                    />
                    Show only parameterized requests
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={draft.settings.hideNotFound}
                      onChange={(e) => setSetting("hideNotFound", e.target.checked)}
                    />
                    Hide not-found items (404)
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={draft.settings.includeScannerFuzzer}
                      onChange={(e) => setSetting("includeScannerFuzzer", e.target.checked)}
                    />
                    Include scanner &amp; fuzzer requests
                  </label>
                </section>

                <section className="smf-group">
                  <h4 className="smf-group-title">Filter by MIME type</h4>
                  <div className="smf-two-col">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={draft.settings.mimeHtml}
                        onChange={(e) => setSetting("mimeHtml", e.target.checked)}
                      />
                      HTML
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={draft.settings.mimeOtherText}
                        onChange={(e) => setSetting("mimeOtherText", e.target.checked)}
                      />
                      Other text
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={draft.settings.mimeScript}
                        onChange={(e) => setSetting("mimeScript", e.target.checked)}
                      />
                      Script
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={draft.settings.mimeImages}
                        onChange={(e) => setSetting("mimeImages", e.target.checked)}
                      />
                      Images
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={draft.settings.mimeXml}
                        onChange={(e) => setSetting("mimeXml", e.target.checked)}
                      />
                      XML
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={draft.settings.mimeOtherBinary}
                        onChange={(e) => setSetting("mimeOtherBinary", e.target.checked)}
                      />
                      Other binary
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={draft.settings.mimeCss}
                        onChange={(e) => setSetting("mimeCss", e.target.checked)}
                      />
                      CSS
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={draft.settings.mimeJson}
                        onChange={(e) => setSetting("mimeJson", e.target.checked)}
                      />
                      JSON
                    </label>
                  </div>
                </section>

                <section className="smf-group">
                  <h4 className="smf-group-title">Filter by status code</h4>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={draft.settings.status2xx}
                      onChange={(e) => setSetting("status2xx", e.target.checked)}
                    />
                    2xx [success]
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={draft.settings.status3xx}
                      onChange={(e) => setSetting("status3xx", e.target.checked)}
                    />
                    3xx [redirection]
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={draft.settings.status4xx}
                      onChange={(e) => setSetting("status4xx", e.target.checked)}
                    />
                    4xx [request error]
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={draft.settings.status5xx}
                      onChange={(e) => setSetting("status5xx", e.target.checked)}
                    />
                    5xx [server error]
                  </label>
                </section>

                <section className="smf-group">
                  <h4 className="smf-group-title">Filter by folders</h4>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={draft.settings.hideEmptyFolders}
                      onChange={(e) => setSetting("hideEmptyFolders", e.target.checked)}
                    />
                    Hide empty folders
                  </label>
                </section>
              </div>

              <div className="smf-row-bottom">
                <section className="smf-group">
                  <h4 className="smf-group-title">Filter by search term</h4>
                  <input
                    className="smf-text-input"
                    placeholder="Search URL, headers, request & response bodies…"
                    value={draft.settings.searchTerm}
                    onChange={(e) => setSetting("searchTerm", e.target.value)}
                    spellCheck={false}
                  />
                  <div className="smf-inline-checks">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={draft.settings.searchRegex}
                        onChange={(e) => setSetting("searchRegex", e.target.checked)}
                      />
                      Regex
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={draft.settings.searchCaseSensitive}
                        onChange={(e) => setSetting("searchCaseSensitive", e.target.checked)}
                      />
                      Case sensitive
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={draft.settings.searchNegative}
                        onChange={(e) => setSetting("searchNegative", e.target.checked)}
                      />
                      Negative search
                    </label>
                  </div>
                </section>

                <section className="smf-group">
                  <h4 className="smf-group-title">Filter by file extension</h4>
                  <div className="smf-ext-row">
                    <label className="check smf-ext-label">
                      <input
                        type="checkbox"
                        checked={draft.settings.extShowOnlyEnabled}
                        onChange={(e) => setSetting("extShowOnlyEnabled", e.target.checked)}
                      />
                      Show only:
                    </label>
                    <input
                      className="smf-text-input"
                      placeholder="e.g. js,json,php,jsp"
                      value={draft.settings.extShowOnly}
                      onChange={(e) => setSetting("extShowOnly", e.target.value)}
                      spellCheck={false}
                    />
                  </div>
                  <div className="smf-ext-row">
                    <label className="check smf-ext-label">
                      <input
                        type="checkbox"
                        checked={draft.settings.extHideEnabled}
                        onChange={(e) => setSetting("extHideEnabled", e.target.checked)}
                      />
                      Hide:
                    </label>
                    <input
                      className="smf-text-input"
                      placeholder="js,gif,jpg,png,css,woff,svg"
                      value={draft.settings.extHide}
                      onChange={(e) => setSetting("extHide", e.target.value)}
                      spellCheck={false}
                    />
                  </div>
                </section>

                <section className="smf-group">
                  <h4 className="smf-group-title">Filter by annotation</h4>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={draft.settings.onlyWithNotes}
                      onChange={(e) => setSetting("onlyWithNotes", e.target.checked)}
                    />
                    Show only items with notes
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={draft.settings.onlyHighlighted}
                      onChange={(e) => setSetting("onlyHighlighted", e.target.checked)}
                    />
                    Show only highlighted items
                  </label>
                </section>
              </div>
            </div>
          ) : (
            <div className="smf-script-pane">
              <div className="smf-script-toolbar">
                <div className="smf-script-sig">
                  <span className="smf-sig-badge">Burp Bambda Java &amp; JS</span>
                  <code className="smf-sig-code">boolean filter(SiteMapNode node, Utilities utilities)</code>
                  {draft.activeScriptName && (
                    <span className="smf-script-name-pill" title="Loaded script">
                      {draft.activeScriptName}
                    </span>
                  )}
                </div>
                <div className="smf-script-actions">
                  <button
                    ref={presetsBtnRef}
                    type="button"
                    className="btn small"
                    onClick={() => {
                      setPresetsOpen((v) => !v);
                      setLibraryOpen(false);
                      setHelpOpen(false);
                    }}
                  >
                    Presets ▾
                  </button>
                  <AnchoredPopover
                    open={presetsOpen}
                    anchorRef={presetsBtnRef}
                    onClose={() => setPresetsOpen(false)}
                    className="smf-lib-popover"
                    ariaLabel="Built-in preset filter scripts"
                  >
                    <div className="popover-head">
                      <span>Built-in Presets</span>
                      <button type="button" className="icon-btn tiny" onClick={() => setPresetsOpen(false)}>×</button>
                    </div>
                    <div className="smf-lib-list">
                      {BUILT_IN_SITEMAP_SCRIPTS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          className="smf-lib-item"
                          onClick={() => {
                            setDraft((prev) => ({ ...prev, script: p.code, activeScriptName: p.name }));
                            setPresetsOpen(false);
                          }}
                        >
                          <span className="smf-lib-item-name">{p.name}</span>
                          {p.description && <span className="smf-lib-item-desc">{p.description}</span>}
                        </button>
                      ))}
                    </div>
                  </AnchoredPopover>

                  <button
                    ref={libraryBtnRef}
                    type="button"
                    className="btn small"
                    onClick={() => {
                      setLibraryOpen((v) => !v);
                      setPresetsOpen(false);
                      setHelpOpen(false);
                    }}
                  >
                    Library ({savedScripts.length}) ▾
                  </button>
                  <AnchoredPopover
                    open={libraryOpen}
                    anchorRef={libraryBtnRef}
                    onClose={() => setLibraryOpen(false)}
                    className="smf-lib-popover"
                    ariaLabel="Saved filter scripts"
                  >
                    <div className="popover-head">
                      <span>Saved Scripts</span>
                      <button type="button" className="icon-btn tiny" onClick={() => setLibraryOpen(false)}>×</button>
                    </div>
                    <div className="smf-lib-list">
                      {savedScripts.length === 0 ? (
                        <div className="muted small" style={{ padding: "8px 10px" }}>
                          No saved scripts yet. Click &ldquo;Save…&rdquo; to store the current script in your library.
                        </div>
                      ) : (
                        savedScripts.map((s) => (
                          <div key={s.id} className="smf-lib-row">
                            <button
                              type="button"
                              className="smf-lib-item grow"
                              onClick={() => {
                                setDraft((prev) => ({ ...prev, script: s.code, activeScriptName: s.name }));
                                setLibraryOpen(false);
                              }}
                            >
                              <span className="smf-lib-item-name">{s.name}</span>
                            </button>
                            <button
                              type="button"
                              className="icon-btn tiny smf-lib-del"
                              title={`Delete "${s.name}"`}
                              aria-label={`Delete ${s.name}`}
                              onClick={() => onDeleteScript(s.id)}
                            >
                              ×
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </AnchoredPopover>

                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      setSaveName(draft.activeScriptName && draft.activeScriptName !== "Converted from Settings" ? draft.activeScriptName : "");
                      setSaveOpen((v) => !v);
                    }}
                  >
                    Save…
                  </button>

                  <button
                    ref={helpBtnRef}
                    type="button"
                    className="icon-btn tiny"
                    title="Bambda & JavaScript API reference"
                    aria-label="API reference"
                    onClick={() => {
                      setHelpOpen((v) => !v);
                      setPresetsOpen(false);
                      setLibraryOpen(false);
                    }}
                  >
                    ?
                  </button>
                  <AnchoredPopover
                    open={helpOpen}
                    anchorRef={helpBtnRef}
                    onClose={() => setHelpOpen(false)}
                    className="smf-help-popover"
                    ariaLabel="Site map script API reference"
                  >
                    <div className="popover-head">
                      <span>Script API Reference</span>
                      <button type="button" className="icon-btn tiny" onClick={() => setHelpOpen(false)}>×</button>
                    </div>
                    <div className="smf-help-body">
                      <p className="muted small">
                        Paste Burp Suite Bambda filters directly or write JavaScript. Return <code>true</code> to keep a Site map item.
                      </p>
                      <ul className="smf-help-list">
                        <li><code>node.requestResponse().hasResponse()</code></li>
                        <li><code>node.requestResponse().request()</code> — <code>.url()</code>, <code>.path()</code>, <code>.method()</code>, <code>.host()</code>, <code>.fileExtension()</code>, <code>.isInScope()</code>, <code>.hasParameters()</code>, <code>.headerValue(name)</code>, <code>.bodyToString()</code>, <code>.contains(term, caseSens)</code></li>
                        <li><code>node.requestResponse().response()</code> — <code>.statusCode()</code>, <code>.isStatusCodeClass(StatusCodeClass.CLASS_2XX_SUCCESS)</code>, <code>.statedMimeType()</code>, <code>.headerValue(name)</code>, <code>.bodyToString()</code>, <code>.contains(term, caseSens)</code></li>
                        <li><code>node.requestResponse().annotations()</code> — <code>.hasNotes()</code>, <code>.notes()</code>, <code>.hasHighlightColor()</code>, <code>.highlightColor()</code></li>
                        <li><code>Pattern.compile(re, Pattern.CASE_INSENSITIVE).matcher(str).find()</code></li>
                        <li>Java String methods work on returned strings: <code>.contains()</code>, <code>.equals()</code>, <code>.equalsIgnoreCase()</code>, <code>.isEmpty()</code>, <code>.matches()</code></li>
                      </ul>
                    </div>
                  </AnchoredPopover>
                </div>
              </div>

              {saveOpen && (
                <div className="smf-save-bar">
                  <input
                    className="smf-text-input grow"
                    placeholder="Script name (e.g. Lovable visibility filter)…"
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleConfirmSaveScript();
                      if (e.key === "Escape") setSaveOpen(false);
                    }}
                    autoFocus
                  />
                  <button
                    type="button"
                    className="btn small primary"
                    disabled={!saveName.trim()}
                    onClick={handleConfirmSaveScript}
                  >
                    Save to library
                  </button>
                  <button type="button" className="btn small" onClick={() => setSaveOpen(false)}>
                    Cancel
                  </button>
                </div>
              )}

              <div className="smf-editor-wrap">
                <div className="smf-editor-gutter" aria-hidden="true">
                  {Array.from({ length: editorLineCount }, (_, i) => (
                    <div key={i + 1} className="smf-gutter-num">
                      {i + 1}
                    </div>
                  ))}
                </div>
                <textarea
                  className="smf-editor"
                  value={draft.script}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      script: e.target.value,
                      activeScriptName: undefined,
                    }))
                  }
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
                  autoCapitalize="off"
                  autoCorrect="off"
                  placeholder='return node.requestResponse().hasResponse() && node.requestResponse().response().bodyToString().contains("visibility=");'
                />
              </div>
            </div>
          )}

          <div className={`smf-preview-bar${previewStats.error ? " has-error" : ""}`}>
            {previewStats.error ? (
              <span className="smf-preview-error">{previewStats.error}</span>
            ) : previewStats.loading ? (
              <span className="muted small">Evaluating filter across Site map history…</span>
            ) : (
              <span className="smf-preview-count">
                Matches <strong>{previewStats.matched.toLocaleString()}</strong> of{" "}
                <strong>{previewStats.total.toLocaleString()}</strong> recorded items
                {previewStats.runtimeErrors > 0 && (
                  <span className="smf-preview-warn">
                    {" "}
                    ({previewStats.runtimeErrors} skipped with runtime error)
                  </span>
                )}
              </span>
            )}
          </div>
        </div>

        <div className="smf-foot">
          <div className="smf-foot-left">
            {draft.mode === "settings" ? (
              <>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setDraft((prev) => ({ ...prev, settings: showAllSettings(prev.settings) }))}
                >
                  Show all
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setDraft((prev) => ({ ...prev, settings: hideAllSettings(prev.settings) }))}
                >
                  Hide all
                </button>
                <button type="button" className="btn small" onClick={handleRevert}>
                  Revert changes
                </button>
                <button type="button" className="btn small smf-convert-btn" onClick={handleConvertToScript}>
                  Convert to script
                </button>
              </>
            ) : (
              <button type="button" className="btn small" onClick={handleRevert}>
                Revert changes
              </button>
            )}
          </div>
          <div className="smf-foot-right">
            <button type="button" className="btn small" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn small"
              disabled={Boolean(previewStats.error)}
              onClick={() => onApply(draft, false)}
            >
              Apply
            </button>
            <button
              type="button"
              className="btn small primary"
              disabled={Boolean(previewStats.error)}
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
