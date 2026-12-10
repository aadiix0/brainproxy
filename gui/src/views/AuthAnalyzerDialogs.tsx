import { useRef, useState } from "react";
import {
  ALL_TOKEN_LOCATIONS,
  DEFAULT_AUTO_EXTRACT_LOCATIONS,
  DEFAULT_FROM_TO_LOCATIONS,
  PWNFOX_COLORS,
  exportRowsAsCsv,
  exportRowsAsHtml,
  parseSetupJson,
  serializeSetupJson,
  type AnalyzerSettings,
  type AuthRequestRow,
  type AuthSession,
  type AutoExtractLocation,
  type AutoSyncRule,
  type ColumnVisibility,
  type FromToExtractLocation,
  type GlobalFilters,
  type MatchAndReplaceRule,
  type TableFilterState,
  type TokenConfig,
} from "./authAnalyzer.ts";

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SettingsModal({
  settings,
  sessions,
  filters,
  onSaveSettings,
  onLoadSetup,
  onToast,
  onClose,
}: {
  settings: AnalyzerSettings;
  sessions: AuthSession[];
  filters: GlobalFilters;
  onSaveSettings: (next: AnalyzerSettings) => void;
  onLoadSetup: (loaded: { sessions: AuthSession[]; filters?: GlobalFilters; settings?: AnalyzerSettings }) => void;
  onToast: (msg: string, kind?: "info" | "error") => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<AnalyzerSettings>(settings);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const loaded = parseSetupJson(text);
      onLoadSetup(loaded);
      if (loaded.settings) setDraft(loaded.settings);
      onToast(`Loaded setup (${loaded.sessions.length} session(s)).`);
      onClose();
    } catch (err: any) {
      onToast(err?.message ?? "Failed to parse setup JSON.", "error");
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Auth Analyzer Settings" onMouseDown={onClose}>
      <div className="modal-box modal-wide" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span>Auth Analyzer — Settings &amp; Setup</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">
          <div className="aa-setup-bar">
            <span className="muted small">Save or load Sessions, Filters, and Settings as JSON</span>
            <div className="row gap">
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  downloadFile("auth-analyzer-setup.json", serializeSetupJson(sessions, filters, draft), "application/json");
                  onToast("Exported Auth Analyzer setup JSON.");
                }}
              >
                Save Setup JSON
              </button>
              <button type="button" className="btn small" onClick={() => fileRef.current?.click()}>
                Load Setup JSON
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImportFile(f);
                  e.target.value = "";
                }}
              />
            </div>
          </div>

          <div className="aa-settings-grid">
            <label className="small">Static Patterns (Auto Set Parameters)</label>
            <input
              className="input full"
              value={draft.autoSetParamStaticPatterns}
              onChange={(e) => setDraft({ ...draft, autoSetParamStaticPatterns: e.target.value })}
            />

            <label className="small">Dynamic Patterns (Auto Set Parameters)</label>
            <input
              className="input full"
              value={draft.autoSetParamDynamicPatterns}
              onChange={(e) => setDraft({ ...draft, autoSetParamDynamicPatterns: e.target.value })}
            />

            <label className="small">Number of Threads (1–50)</label>
            <input
              type="number"
              min={1}
              max={50}
              className="input"
              style={{ width: 110 }}
              value={draft.numberOfThreads}
              onChange={(e) => setDraft({ ...draft, numberOfThreads: Math.max(1, Math.min(50, Number(e.target.value) || 1)) })}
            />

            <label className="small">Delay between Requests (ms, 0–60000)</label>
            <input
              type="number"
              min={0}
              max={60000}
              className="input"
              style={{ width: 110 }}
              value={draft.delayBetweenRequestsMs}
              onChange={(e) => setDraft({ ...draft, delayBetweenRequestsMs: Math.max(0, Math.min(60000, Number(e.target.value) || 0)) })}
            />

            <label className="small">One Thread if Prompt for Input is present</label>
            <input
              type="checkbox"
              checked={draft.onlyOneThreadIfPrompt}
              onChange={(e) => setDraft({ ...draft, onlyOneThreadIfPrompt: e.target.checked })}
            />

            <label className="small">Apply Filters on Manual Request Repetition</label>
            <input
              type="checkbox"
              checked={draft.applyFilterOnManualRepeat}
              onChange={(e) => setDraft({ ...draft, applyFilterOnManualRepeat: e.target.checked })}
            />

            <label className="small">Respect Response Code to flag Status SAME</label>
            <input
              type="checkbox"
              checked={draft.statusSameResponseCode}
              onChange={(e) => setDraft({ ...draft, statusSameResponseCode: e.target.checked })}
            />

            <label className="small">(Cond 1) Respect Response Code to flag Status SIMILAR</label>
            <input
              type="checkbox"
              checked={draft.statusSimilarResponseCode}
              onChange={(e) => setDraft({ ...draft, statusSimilarResponseCode: e.target.checked })}
            />

            <label className="small">(Cond 2) Content-Length Deviation % for Status SIMILAR</label>
            <input
              type="number"
              min={1}
              max={100}
              className="input"
              style={{ width: 110 }}
              value={draft.statusSimilarResponseLengthPct}
              onChange={(e) => setDraft({ ...draft, statusSimilarResponseLengthPct: Math.max(1, Math.min(100, Number(e.target.value) || 5)) })}
            />

            <label className="small">Live Proxy Sync for All Tools (Repeater, Manual, etc.)</label>
            <input
              type="checkbox"
              checked={draft.liveProxySyncFromAllTools}
              onChange={(e) => setDraft({ ...draft, liveProxySyncFromAllTools: e.target.checked })}
            />
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              onSaveSettings(draft);
              onClose();
            }}
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}

export function AutoSyncModal({
  session,
  syncFromAllTools,
  onToggleSyncAllTools,
  onSaveRules,
  onClose,
}: {
  session: AuthSession;
  syncFromAllTools: boolean;
  onToggleSyncAllTools: (v: boolean) => void;
  onSaveRules: (rules: AutoSyncRule[]) => void;
  onClose: () => void;
}) {
  const [rules, setRules] = useState<AutoSyncRule[]>(session.autoSyncList);
  const [triggerHeaderName, setTriggerHeaderName] = useState("");
  const [triggerHeaderValue, setTriggerHeaderValue] = useState("");
  const [sourceHeaderName, setSourceHeaderName] = useState("");
  const [valueFilter, setValueFilter] = useState("");
  const [extractionRegex, setExtractionRegex] = useState("");
  const [targetTokenName, setTargetTokenName] = useState("");
  const [targetHost, setTargetHost] = useState("");

  const addDraftRule = () => {
    if (!triggerHeaderName.trim() || !sourceHeaderName.trim() || !targetTokenName.trim()) return rules;
    const next: AutoSyncRule = {
      id: `sync-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      triggerHeaderName: triggerHeaderName.trim(),
      triggerHeaderValue: triggerHeaderValue.trim(),
      sourceHeaderName: sourceHeaderName.trim(),
      valueFilter: valueFilter.trim(),
      extractionRegex: extractionRegex.trim(),
      targetTokenName: targetTokenName.trim(),
      targetHost: targetHost.trim(),
      currentValue: "",
      lastSyncedAt: null,
    };
    const updated = [...rules, next];
    setRules(updated);
    setTriggerHeaderName("");
    setTriggerHeaderValue("");
    setSourceHeaderName("");
    setValueFilter("");
    setExtractionRegex("");
    setTargetTokenName("");
    setTargetHost("");
    return updated;
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Live Proxy Sync" onMouseDown={onClose}>
      <div className="modal-box aa-modal-xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span>Live Proxy Sync for Session &ldquo;{session.name}&rdquo;</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">
          <div className="row gap" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
            <span className="small muted">Specify Live Proxy Sync rules (Trigger Header &rarr; Extract Token &rarr; Session Sync)</span>
            <label className="check small">
              <input
                type="checkbox"
                checked={syncFromAllTools}
                onChange={(e) => onToggleSyncAllTools(e.target.checked)}
              />
              Sync from All Tools (includes Repeater, Manual repeats, etc.)
            </label>
          </div>

          <div className="aa-sync-grid">
            <span className="label">Trigger Header</span>
            <span className="label">Trigger Value</span>
            <span className="label">Source Header</span>
            <span className="label">Value Filter (Opt)</span>
            <span className="label">Regex (Opt)</span>
            <span className="label">Target Token</span>
            <span className="label">Target Host (Opt)</span>
            <span className="label">Current Value</span>
            <span className="label">Actions</span>

            <input className="input" placeholder="e.g. X-PwnFox-Color" value={triggerHeaderName} onChange={(e) => setTriggerHeaderName(e.target.value)} />
            <input className="input" placeholder="e.g. red" value={triggerHeaderValue} onChange={(e) => setTriggerHeaderValue(e.target.value)} />
            <input className="input" placeholder="e.g. Cookie" value={sourceHeaderName} onChange={(e) => setSourceHeaderName(e.target.value)} />
            <input className="input" placeholder="e.g. Bearer" value={valueFilter} onChange={(e) => setValueFilter(e.target.value)} />
            <input className="input" placeholder="Optional regex" value={extractionRegex} onChange={(e) => setExtractionRegex(e.target.value)} />
            <input className="input" placeholder="Token name" value={targetTokenName} onChange={(e) => setTargetTokenName(e.target.value)} />
            <input className="input" placeholder="e.g. *.example.com" value={targetHost} onChange={(e) => setTargetHost(e.target.value)} />
            <span className="muted small">—</span>
            <button type="button" className="btn small primary" onClick={addDraftRule} title="Add Live Proxy Sync rule">＋</button>

            {rules.map((r) => (
              <div key={r.id} style={{ display: "contents" }}>
                <span className="mono small ellipsis" title={r.triggerHeaderName}>{r.triggerHeaderName || "-"}</span>
                <span className="mono small ellipsis" title={r.triggerHeaderValue}>{r.triggerHeaderValue || "-"}</span>
                <span className="mono small ellipsis" title={r.sourceHeaderName}>{r.sourceHeaderName || "-"}</span>
                <span className="mono small ellipsis" title={r.valueFilter}>{r.valueFilter || "-"}</span>
                <span className="mono small ellipsis" title={r.extractionRegex}>{r.extractionRegex || "-"}</span>
                <span className="mono small ellipsis" title={r.targetTokenName}>{r.targetTokenName || "-"}</span>
                <span className="mono small ellipsis" title={r.targetHost}>{r.targetHost || "-"}</span>
                <span className="mono small ellipsis s2" title={r.currentValue}>{r.currentValue || "-"}</span>
                <div className="row" style={{ gap: 4 }}>
                  <button
                    type="button"
                    className="btn tiny"
                    title="Edit rule"
                    onClick={() => {
                      setTriggerHeaderName(r.triggerHeaderName);
                      setTriggerHeaderValue(r.triggerHeaderValue);
                      setSourceHeaderName(r.sourceHeaderName);
                      setValueFilter(r.valueFilter);
                      setExtractionRegex(r.extractionRegex);
                      setTargetTokenName(r.targetTokenName);
                      setTargetHost(r.targetHost);
                      setRules(rules.filter((x) => x.id !== r.id));
                    }}
                  >
                    ✎
                  </button>
                  <button
                    type="button"
                    className="btn tiny danger"
                    title="Delete rule"
                    onClick={() => setRules(rules.filter((x) => x.id !== r.id))}
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              const finalList = addDraftRule();
              onSaveRules(finalList);
              onClose();
            }}
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}

export function MatchAndReplaceModal({
  session,
  onSave,
  onClose,
}: {
  session: AuthSession;
  onSave: (list: MatchAndReplaceRule[]) => void;
  onClose: () => void;
}) {
  const [list, setList] = useState<MatchAndReplaceRule[]>(session.matchAndReplaceList);
  const [match, setMatch] = useState("");
  const [replace, setReplace] = useState("");

  const addEntry = () => {
    if (!match || replace === "") return list;
    const filtered = list.filter((m) => m.match !== match);
    const updated = [...filtered, { id: `mr-${Date.now()}`, match, replace }];
    setList(updated);
    setMatch("");
    setReplace("");
    return updated;
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Match and Replace" onMouseDown={onClose}>
      <div className="modal-box modal-wide" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span>Match and Replace for Session &ldquo;{session.name}&rdquo;</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">
          <span className="small muted">Specify string literal Match and Replace rules applied to repeated requests for this session.</span>
          <div className="aa-mr-grid">
            <span className="label">Match</span>
            <span className="label">Replace</span>
            <span />
            <input className="input" placeholder="Search literal..." value={match} onChange={(e) => setMatch(e.target.value)} />
            <input className="input" placeholder="Replacement..." value={replace} onChange={(e) => setReplace(e.target.value)} />
            <button type="button" className="btn small primary" onClick={addEntry}>＋</button>
            {list.map((m) => (
              <div key={m.id} style={{ display: "contents" }}>
                <span className="mono small ellipsis" title={m.match}>{m.match}</span>
                <span className="mono small ellipsis" title={m.replace}>{m.replace}</span>
                <button
                  type="button"
                  className="btn tiny danger"
                  onClick={() => setList(list.filter((x) => x.id !== m.id))}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              const finalList = addEntry();
              onSave(finalList);
              onClose();
            }}
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}

export function TokenSettingsModal({
  token,
  onSave,
  onClose,
}: {
  token: TokenConfig;
  onSave: (next: TokenConfig) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<TokenConfig>(token);

  const toggleArr = <T extends string>(arr: T[], item: T): T[] =>
    arr.includes(item) ? arr.filter((x) => x !== item) : [...arr, item];

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Parameter Settings" onMouseDown={onClose}>
      <div className="modal-box" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span>Parameter Settings: {draft.name || "(unnamed)"}</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">
          <div className="label">General Settings</div>
          <label className="check">
            <input
              type="checkbox"
              checked={draft.remove}
              disabled={draft.addIfNotExists}
              onChange={(e) => setDraft({ ...draft, remove: e.target.checked })}
            />
            Remove Parameter
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={draft.addIfNotExists}
              disabled={draft.remove}
              onChange={(e) => setDraft({ ...draft, addIfNotExists: e.target.checked })}
            />
            Add Parameter if not Exists
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={draft.urlEncoded}
              disabled={draft.remove}
              onChange={(e) => setDraft({ ...draft, urlEncoded: e.target.checked })}
            />
            URL Encode Value
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={draft.urlDecoded}
              disabled={draft.remove}
              onChange={(e) => setDraft({ ...draft, urlDecoded: e.target.checked })}
            />
            URL Decode Value
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={draft.caseSensitiveTokenName}
              onChange={(e) => setDraft({ ...draft, caseSensitiveTokenName: e.target.checked })}
            />
            Case Sensitive Parameter Name
          </label>

          <div className="label" style={{ marginTop: 6 }}>
            {draft.remove ? "Remove Parameter at" : draft.addIfNotExists ? "Replace / Add Parameter at" : "Replace Parameter at"}
          </div>
          <div className="row gap" style={{ flexWrap: "wrap" }}>
            {ALL_TOKEN_LOCATIONS.map((loc) => (
              <label key={loc} className="check">
                <input
                  type="checkbox"
                  checked={draft.tokenLocationSet.includes(loc)}
                  onChange={() => setDraft({ ...draft, tokenLocationSet: toggleArr(draft.tokenLocationSet, loc) })}
                />
                {loc}
              </label>
            ))}
          </div>

          <div className="modal-field" style={{ marginTop: 6 }}>
            <label className="label">Parameter Aliases (comma separated)</label>
            <input
              className="input full"
              placeholder="e.g. csrf, _token, X-CSRF-Token"
              value={draft.aliases}
              onChange={(e) => setDraft({ ...draft, aliases: e.target.value })}
            />
          </div>

          {(draft.mode === "autoExtract" || draft.mode === "fromToString") && (
            <>
              <div className="label" style={{ marginTop: 6 }}>Try to extract value from</div>
              {draft.mode === "autoExtract" ? (
                <div className="row gap" style={{ flexWrap: "wrap" }}>
                  {DEFAULT_AUTO_EXTRACT_LOCATIONS.map((loc: AutoExtractLocation) => (
                    <label key={loc} className="check">
                      <input
                        type="checkbox"
                        disabled={draft.remove}
                        checked={draft.autoExtractLocationSet.includes(loc)}
                        onChange={() => setDraft({ ...draft, autoExtractLocationSet: toggleArr(draft.autoExtractLocationSet, loc) })}
                      />
                      {loc}
                    </label>
                  ))}
                </div>
              ) : (
                <div className="row gap" style={{ flexWrap: "wrap" }}>
                  {DEFAULT_FROM_TO_LOCATIONS.map((loc: FromToExtractLocation) => (
                    <label key={loc} className="check">
                      <input
                        type="checkbox"
                        disabled={draft.remove}
                        checked={draft.fromToExtractLocationSet.includes(loc)}
                        onChange={() => setDraft({ ...draft, fromToExtractLocationSet: toggleArr(draft.fromToExtractLocationSet, loc) })}
                      />
                      {loc}
                    </label>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}

export function TableFilterModal({
  tableFilter,
  onSave,
  onClose,
}: {
  tableFilter: TableFilterState;
  onSave: (next: TableFilterState) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<TableFilterState>(tableFilter);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Table Filters" onMouseDown={onClose}>
      <div className="modal-box" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span>Table Filters &amp; Search Options</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">
          <div className="label">Table Filters (Show Only)</div>
          <label className="check"><input type="checkbox" checked={draft.onlyMarked} onChange={(e) => setDraft({ ...draft, onlyMarked: e.target.checked })} /> Marked</label>
          <label className="check"><input type="checkbox" checked={draft.showDuplicates} onChange={(e) => setDraft({ ...draft, showDuplicates: e.target.checked })} /> Duplicates</label>
          <label className="check"><input type="checkbox" checked={draft.showSame} onChange={(e) => setDraft({ ...draft, showSame: e.target.checked })} /> Status SAME</label>
          <label className="check"><input type="checkbox" checked={draft.showSimilar} onChange={(e) => setDraft({ ...draft, showSimilar: e.target.checked })} /> Status SIMILAR</label>
          <label className="check"><input type="checkbox" checked={draft.showDifferent} onChange={(e) => setDraft({ ...draft, showDifferent: e.target.checked })} /> Status DIFFERENT</label>
          <label className="check"><input type="checkbox" checked={draft.showNA} onChange={(e) => setDraft({ ...draft, showNA: e.target.checked })} /> Status N/A</label>

          <div className="label" style={{ marginTop: 8 }}>Search Options</div>
          <label className="check"><input type="checkbox" checked={draft.searchInPath} onChange={(e) => setDraft({ ...draft, searchInPath: e.target.checked })} /> Search in Path</label>
          <label className="check"><input type="checkbox" checked={draft.searchInRequest} onChange={(e) => setDraft({ ...draft, searchInRequest: e.target.checked })} /> Search in Request</label>
          <label className="check"><input type="checkbox" checked={draft.searchInResponse} onChange={(e) => setDraft({ ...draft, searchInResponse: e.target.checked })} /> Search in Response</label>
          <label className="check"><input type="checkbox" checked={draft.negativeSearch} onChange={(e) => setDraft({ ...draft, negativeSearch: e.target.checked })} /> Negative Search (exclude matches)</label>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}

export function ColumnSettingsModal({
  columns,
  onSave,
  onClose,
}: {
  columns: ColumnVisibility;
  onSave: (next: ColumnVisibility) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<ColumnVisibility>(columns);
  const items: [keyof ColumnVisibility, string][] = [
    ["id", "ID"],
    ["method", "Method"],
    ["host", "Host"],
    ["path", "Path"],
    ["origCode", "Original Response Code"],
    ["origLength", "Original Response Length"],
    ["sessionCode", "Session Response Code"],
    ["sessionLength", "Session Response Length"],
    ["sessionDiff", "Length Diff (Orig - Session)"],
    ["sessionStatus", "Bypass Status (SAME/SIMILAR/DIFFERENT)"],
    ["comment", "Comment"],
  ];

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Show or Hide Columns" onMouseDown={onClose}>
      <div className="modal-box" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span>Show / Hide Columns</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">
          {items.map(([key, label]) => (
            <label key={key} className="check">
              <input
                type="checkbox"
                checked={draft[key]}
                onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
              />
              {label}
            </label>
          ))}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}

export function DataExportModal({
  rows,
  sessions,
  onToast,
  onClose,
}: {
  rows: AuthRequestRow[];
  sessions: AuthSession[];
  onToast: (msg: string, kind?: "info" | "error") => void;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<"html" | "csv">("html");
  const [includeMessages, setIncludeMessages] = useState(false);

  const handleExport = () => {
    if (format === "html") {
      downloadFile("Auth_Analyzer_Report.html", exportRowsAsHtml(rows, sessions, includeMessages), "text/html");
    } else {
      downloadFile("Auth_Analyzer_Report.csv", exportRowsAsCsv(rows, sessions), "text/csv");
    }
    onToast(`Exported ${rows.length} row(s) as ${format.toUpperCase()}.`);
    onClose();
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Export Table Data" onMouseDown={onClose}>
      <div className="modal-box" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span>Export Table Data ({rows.length} filtered rows)</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">
          <div className="label">Export Format</div>
          <label className="check">
            <input type="radio" name="aa-export-fmt" checked={format === "html"} onChange={() => setFormat("html")} />
            HTML Report (with SAME/SIMILAR/DIFFERENT highlights)
          </label>
          <label className="check">
            <input type="radio" name="aa-export-fmt" checked={format === "csv"} onChange={() => setFormat("csv")} />
            CSV Spreadsheet
          </label>
          {format === "html" && (
            <label className="check" style={{ marginTop: 8 }}>
              <input type="checkbox" checked={includeMessages} onChange={(e) => setIncludeMessages(e.target.checked)} />
              Include full Request &amp; Response bodies
            </label>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" onClick={handleExport}>Export</button>
        </div>
      </div>
    </div>
  );
}

export function TextPromptModal({
  title,
  label,
  initialValue,
  placeholder,
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  initialValue: string;
  placeholder?: string;
  onSubmit: (value: string) => void;
  onClose: () => void;
}) {
  const [val, setVal] = useState(initialValue);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title} onMouseDown={onClose}>
      <div className="modal-box" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span>{title}</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(val);
            onClose();
          }}
        >
          <div className="modal-body">
            <label className="label">{label}</label>
            <input
              autoFocus
              className="input full"
              placeholder={placeholder}
              value={val}
              onChange={(e) => setVal(e.target.value)}
            />
          </div>
          <div className="modal-foot">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary">OK</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function SessionHelpModal({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Auth Analyzer Help" onMouseDown={onClose}>
      <div className="modal-box modal-wide" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span>Auth Analyzer — Session &amp; Token Reference</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body small" style={{ lineHeight: 1.55 }}>
          <div><strong>Header(s) to Replace:</strong> One header per line (e.g. <code>Cookie: session=abc</code>). Use <code>§tokenName§</code> as an insertion point for extracted/static Parameters.</div>
          <div><strong>Parameters (Add Parameter):</strong> Replace or remove URL, Path, Body, Cookie, JSON, or Header parameters automatically using <em>Auto Extract</em> (Cookies/HTML/JSON), <em>Static Value</em>, <em>From To String</em>, or <em>Prompt for Input</em>.</div>
          <div><strong>Live Proxy Sync:</strong> Watches requests matching a Trigger Header (e.g. <code>X-PwnFox-Color: red</code>) on an optional Target Host, extracts a token from Source Header via Regex or Cookie name, and updates the session live.</div>
          <div><strong>Bypass Statuses:</strong> <span className="s5"><strong>SAME</strong></span> (identical response body &amp; status), <span className="s4"><strong>SIMILAR</strong></span> (same status &amp; body length within deviation %), <span className="s2"><strong>DIFFERENT</strong></span> (access denied / distinct response), <strong>N/A</strong> (filtered or dropped).</div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

export function NewSessionModal({
  initialName,
  initialColor,
  onSubmit,
  onClose,
}: {
  initialName: string;
  initialColor: string;
  onSubmit: (name: string, color: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState(initialColor);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Create New Session" onMouseDown={onClose}>
      <div className="modal-box" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span>Create New Session</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(name, color);
            onClose();
          }}
        >
          <div className="modal-body">
            <label className="label">Session Name</label>
            <input
              autoFocus
              className="input full"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <label className="label" style={{ marginTop: 10 }}>Session Color (PwnFox Match)</label>
            <div className="row gap" style={{ alignItems: "center", marginBottom: 8 }}>
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                style={{ width: 36, height: 28, padding: 0, border: "1px solid var(--border)", background: "transparent", cursor: "pointer" }}
                title="Choose custom session color"
              />
              <span className="mono small" style={{ color }}>{color}</span>
            </div>
            <div className="row gap" style={{ gap: 6, flexWrap: "wrap" }}>
              {PWNFOX_COLORS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  style={{ width: 24, height: 24, borderRadius: "50%", background: c.value, border: color === c.value ? "2px solid white" : "1px solid rgba(0,0,0,0.3)", cursor: "pointer" }}
                  title={`${c.name} (${c.value})`}
                  onClick={() => setColor(c.value)}
                />
              ))}
            </div>
          </div>
          <div className="modal-foot">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary">OK</button>
          </div>
        </form>
      </div>
    </div>
  );
}
