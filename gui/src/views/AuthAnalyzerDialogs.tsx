import { useEffect, useMemo, useRef, useState } from "react";
import { originOf, useApp } from "../store";
import {
  buildSaveItemContent,
  defaultItemFilename,
  dispatchFocusSiteMap,
  downloadTextFile,
  openResponseInBrowser,
  openUrlInBrowser,
  updateHostScope,
} from "../ui/contextTools";
import { copyAsCurl } from "../ui/CurlDialog";
import { HttpView } from "../ui/HttpView";
import { buildMessageContextMenu } from "../ui/httpContextMenu";
import {
  ALL_TOKEN_LOCATIONS,
  DEFAULT_AUTO_EXTRACT_LOCATIONS,
  DEFAULT_FROM_TO_LOCATIONS,
  PWNFOX_COLORS,
  exportRowsAsCsv,
  exportRowsAsHtml,
  parseSetupJson,
  pwnfoxColorName,
  serializeSetupJson,
  bypassBadgeClass,
  statusClass,
  type AnalyzerSettings,
  type AuthRequestRow,
  type AuthSession,
  type AutoExtractLocation,
  type AutoSyncRule,
  type ColumnVisibility,
  type ConfirmQueueItem,
  type FromToExtractLocation,
  type GlobalFilters,
  type MatchAndReplaceRule,
  type StoredEndpointBaseline,
  type TableFilterState,
  type TokenConfig,
  type VaultSettings,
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
  onSaveRules,
  onSyncNow,
  syncing,
  onClose,
}: {
  session: AuthSession;
  onSaveRules: (rules: AutoSyncRule[]) => void;
  onSyncNow?: (rules: AutoSyncRule[]) => void;
  syncing?: boolean;
  onClose: () => void;
}) {
  const pwnfoxColor = pwnfoxColorName(session.color);
  const defaultTriggerName = pwnfoxColor ? "X-PwnFox-Color" : "";
  const defaultTriggerValue = pwnfoxColor ?? "";

  const [rules, setRules] = useState<AutoSyncRule[]>(session.autoSyncList);
  const [triggerHeaderName, setTriggerHeaderName] = useState(defaultTriggerName);
  const [triggerHeaderValue, setTriggerHeaderValue] = useState(defaultTriggerValue);
  const [sourceHeaderName, setSourceHeaderName] = useState("");
  const [valueFilter, setValueFilter] = useState("");
  const [extractionRegex, setExtractionRegex] = useState("");
  const [targetTokenName, setTargetTokenName] = useState("");
  const [targetHost, setTargetHost] = useState("");

  // Reflect live-synced currentValue/lastSyncedAt updates while the modal stays open
  useEffect(() => {
    const liveById = new Map(session.autoSyncList.map((r) => [r.id, r]));
    setRules((prev) =>
      prev.map((r) => {
        const live = liveById.get(r.id);
        if (!live) return r;
        if (live.currentValue === r.currentValue && live.lastSyncedAt === r.lastSyncedAt) return r;
        return { ...r, currentValue: live.currentValue, lastSyncedAt: live.lastSyncedAt };
      }),
    );
  }, [session.autoSyncList]);

  const cleanHdr = (s: string) => s.trim().replace(/:+$/, "").trim();

  const addDraftRule = () => {
    const src = cleanHdr(sourceHeaderName);
    const target = cleanHdr(targetTokenName);
    if (!src || !target) return rules;
    const next: AutoSyncRule = {
      id: `sync-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      triggerHeaderName: cleanHdr(triggerHeaderName),
      triggerHeaderValue: triggerHeaderValue.trim(),
      sourceHeaderName: src,
      valueFilter: valueFilter.trim(),
      extractionRegex: extractionRegex.trim(),
      targetTokenName: target,
      targetHost: targetHost.trim(),
      currentValue: "",
      lastSyncedAt: null,
    };
    const updated = [...rules, next];
    setRules(updated);
    setTriggerHeaderName(defaultTriggerName);
    setTriggerHeaderValue(defaultTriggerValue);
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
            <span className="small muted">
              Watches Proxy Traffic and pulls the latest header/cookie value whenever a newer token appears. Leave Trigger Header blank to match any request on Target Host. PwnFox container colors work even when the proxy strips X-PwnFox-Color.
              {pwnfoxColor ? ` · PwnFox "${pwnfoxColor}" pre-filled` : ""}
            </span>
          </div>

          <div className="aa-sync-grid">
            <span className="label">Trigger Header (Opt)</span>
            <span className="label">Trigger Value</span>
            <span className="label">Source Header</span>
            <span className="label">Value Filter (Opt)</span>
            <span className="label">Regex (Opt)</span>
            <span className="label">Target Token</span>
            <span className="label">Target Host (Opt)</span>
            <span className="label">Current Value</span>
            <span className="label">Actions</span>

            <input className="input" placeholder="Opt: X-PwnFox-Color" value={triggerHeaderName} onChange={(e) => setTriggerHeaderName(e.target.value)} />
            <input className="input" placeholder="e.g. blue" value={triggerHeaderValue} onChange={(e) => setTriggerHeaderValue(e.target.value)} />
            <input className="input" placeholder="e.g. Authorization" value={sourceHeaderName} onChange={(e) => setSourceHeaderName(e.target.value)} />
            <input className="input" placeholder="e.g. Bearer" value={valueFilter} onChange={(e) => setValueFilter(e.target.value)} />
            <input className="input" placeholder="Optional regex" value={extractionRegex} onChange={(e) => setExtractionRegex(e.target.value)} />
            <input className="input" placeholder="e.g. Authorization" value={targetTokenName} onChange={(e) => setTargetTokenName(e.target.value)} />
            <input className="input" placeholder="e.g. *.example.com" value={targetHost} onChange={(e) => setTargetHost(e.target.value)} />
            <span className="muted small">—</span>
            <button type="button" className="btn small primary" onClick={addDraftRule} title="Add Live Proxy Sync rule">＋</button>

            {rules.map((r) => (
              <div key={r.id} style={{ display: "contents" }}>
                <span className="mono small ellipsis" title={r.triggerHeaderName || "(any request)"}>{r.triggerHeaderName || "(any)"}</span>
                <span className="mono small ellipsis" title={r.triggerHeaderValue}>{r.triggerHeaderValue || "*"}</span>
                <span className="mono small ellipsis" title={r.sourceHeaderName}>{r.sourceHeaderName || "-"}</span>
                <span className="mono small ellipsis" title={r.valueFilter}>{r.valueFilter || "-"}</span>
                <span className="mono small ellipsis" title={r.extractionRegex}>{r.extractionRegex || "-"}</span>
                <span className="mono small ellipsis" title={r.targetTokenName}>{r.targetTokenName || "-"}</span>
                <span className="mono small ellipsis" title={r.targetHost}>{r.targetHost || "*"}</span>
                <span className="mono small ellipsis s2" title={r.currentValue ? `${r.currentValue}${r.lastSyncedAt ? ` (synced ${r.lastSyncedAt})` : ""}` : "Not synced yet"}>
                  {r.currentValue || "-"}
                </span>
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
          {onSyncNow && (
            <button
              type="button"
              className="btn"
              disabled={syncing || (rules.length === 0 && (!sourceHeaderName.trim() || !targetTokenName.trim()))}
              style={{ marginRight: "auto" }}
              onClick={() => {
                const finalList = addDraftRule();
                onSaveRules(finalList);
                onSyncNow(finalList);
              }}
              title="Pull latest matching token values from Proxy Traffic right now"
            >
              {syncing ? "Syncing…" : "Sync Now"}
            </button>
          )}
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
    if (!match) return list;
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

export function EndpointVaultModal({
  vault,
  sessions,
  onDelete,
  onClearAll,
  onClose,
  initialSelectedId,
  onSendToReplay,
}: {
  vault: StoredEndpointBaseline[];
  sessions: AuthSession[];
  onDelete: (id: string) => void;
  onClearAll: () => void;
  onClose: () => void;
  initialSelectedId?: string;
  onSendToReplay?: (msg: { raw: string; target: string; title: string }) => void;
}) {
  const app = useApp();
  const [filter, setFilter] = useState("");
  const [methodFilter, setMethodFilter] = useState<string>("ALL");
  const [selectedId, setSelectedId] = useState<string>(() => initialSelectedId ?? vault[0]?.id ?? "");
  const [activeSessionTab, setActiveSessionTab] = useState<string>("original");
  const [activeSubTab, setActiveSubTab] = useState<"request" | "response">("response");
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const availableMethods = useMemo(() => {
    const set = new Set<string>();
    for (const item of vault) set.add((item.method || "GET").toUpperCase());
    return ["ALL", ...Array.from(set).sort()];
  }, [vault]);

  const filtered = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return vault.filter((item) => {
      if (methodFilter !== "ALL" && (item.method || "GET").toUpperCase() !== methodFilter) return false;
      if (!f) return true;
      return (
        item.endpointKey.toLowerCase().includes(f) ||
        item.url.toLowerCase().includes(f) ||
        item.host.toLowerCase().includes(f) ||
        (item.comment && item.comment.toLowerCase().includes(f))
      );
    });
  }, [vault, filter, methodFilter]);

  const selectedItem = vault.find((v) => v.id === selectedId) ?? filtered[0] ?? null;

  const validSessionTab =
    activeSessionTab === "original" || sessions.some((s) => s.id === activeSessionTab)
      ? activeSessionTab
      : "original";
  const activeSessObj = validSessionTab !== "original" ? sessions.find((s) => s.id === validSessionTab) : undefined;
  const activeSessRes = selectedItem && validSessionTab !== "original" ? selectedItem.responses[validSessionTab] : undefined;
  const activeReqRaw = selectedItem
    ? validSessionTab === "original"
      ? selectedItem.rawRequest
      : (activeSessRes?.rawRequest ?? "")
    : "";
  const activeRespRaw = selectedItem
    ? validSessionTab === "original"
      ? selectedItem.rawResponse
      : (activeSessRes?.rawResponse ?? "")
    : "";
  const activePaneRaw = activeSubTab === "request" ? activeReqRaw : activeRespRaw;

  const sendSelectedToReplay = (rawOverride?: string, labelSuffix?: string) => {
    if (!selectedItem) return;
    const raw = rawOverride || selectedItem.rawRequest;
    if (!raw) return;
    const target = originOf(selectedItem.url) || selectedItem.host;
    const title = `Vault: ${selectedItem.endpointKey}${labelSuffix ? ` (${labelSuffix})` : ""}`;
    if (onSendToReplay) onSendToReplay({ raw, target, title });
    else app.sendToRepeater({ raw, target, title });
  };

  const sendSelectedToOrganiser = (collectionId?: string) => {
    if (!selectedItem) return;
    app.sendToOrganiser({
      rawRequest: activeReqRaw || selectedItem.rawRequest,
      rawResponse: activeRespRaw || selectedItem.rawResponse,
      target: originOf(selectedItem.url) || selectedItem.host,
      url: selectedItem.url,
      tool: activeSessObj ? `Vault (${activeSessObj.name})` : "Auth Vault",
      statusCode: validSessionTab === "original" ? selectedItem.originalStatus : (activeSessRes?.status ?? null),
      length: validSessionTab === "original" ? selectedItem.originalLength : (activeSessRes?.length ?? null),
      notes: selectedItem.comment || undefined,
      collectionId,
    });
  };

  return (
    <div
      className="aa-vault-slider-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Endpoint Baseline Vault"
      onMouseDown={onClose}
    >
      <div className="aa-vault-slider-panel aa-vault-modern" onMouseDown={(e) => e.stopPropagation()}>
        <header className="aa-vault-header">
          <div className="aa-vault-header-left">
            <button
              type="button"
              className="btn small"
              onClick={onClose}
              title="Back to Auth Analyzer (Esc)"
            >
              ← Back
            </button>
            <h2 className="aa-vault-title">Endpoint Baseline Vault</h2>
            <span className="aa-vault-meta muted">
              {filtered.length === vault.length ? `${vault.length} stored` : `${filtered.length} of ${vault.length} shown`}
            </span>
          </div>
          <div className="aa-vault-header-right">
            {vault.length > 0 && (
              confirmClear ? (
                <div className="aa-vault-confirm-clear">
                  <span className="small muted">Clear all {vault.length} baselines?</span>
                  <button type="button" className="btn small" onClick={() => setConfirmClear(false)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn small danger"
                    onClick={() => {
                      setConfirmClear(false);
                      onClearAll();
                    }}
                  >
                    Confirm Clear
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setConfirmClear(true)}
                  title="Remove all stored endpoint baselines"
                >
                  Clear Vault
                </button>
              )
            )}
            <button type="button" className="btn primary small" onClick={onClose} title="Close Endpoint Baseline Vault (Esc)">
              Close
            </button>
          </div>
        </header>

        {vault.length === 0 ? (
          <div className="aa-vault-empty">
            <div className="aa-vault-empty-title">No baseline endpoints stored yet</div>
            <p className="small muted">
              Right-click any captured row in Auth Analyzer and choose <strong>Save to Vault (Store Baseline)</strong> to lock in reference responses for duplicate gating and regression checks.
            </p>
          </div>
        ) : (
          <div className="aa-vault-body">
            {/* Master rail */}
            <aside className="aa-vault-rail">
              <div className="aa-vault-rail-controls">
                <input
                  className="input aa-vault-search"
                  placeholder="Filter host, path, or note…"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
                {availableMethods.length > 2 && (
                  <div className="aa-vault-method-bar" role="group" aria-label="Filter by HTTP method">
                    {availableMethods.map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`aa-vault-method-btn${methodFilter === m ? " on" : ""}`}
                        onClick={() => setMethodFilter(m)}
                      >
                        {m === "ALL" ? "All" : m}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="aa-vault-cards">
                {filtered.map((item) => {
                  const isSel = item.id === selectedItem?.id;
                  const sameCount = sessions.filter((s) => item.responses[s.id]?.bypassStatus === "SAME").length;
                  const simCount = sessions.filter((s) => item.responses[s.id]?.bypassStatus === "SIMILAR").length;
                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      className={`aa-vault-card${isSel ? " selected" : ""}`}
                      onClick={() => setSelectedId(item.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedId(item.id);
                        }
                      }}
                    >
                      <div className="aa-vault-card-top">
                        <span className="method">{item.method}</span>
                        <span className="aa-vault-card-path mono ellipsis" title={item.path}>
                          {item.path}
                        </span>
                        <button
                          type="button"
                          className="aa-vault-card-del"
                          title="Delete from vault"
                          aria-label={`Delete ${item.endpointKey}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDelete(item.id);
                          }}
                        >
                          ✕
                        </button>
                      </div>
                      <div className="aa-vault-card-meta">
                        <span className="ellipsis" title={item.host}>{item.host}</span>
                        <span className="aa-vault-sep">·</span>
                        <span className={statusClass(item.originalStatus)}>{item.originalStatus ?? "—"}</span>
                        <span className="aa-vault-sep">·</span>
                        <span>{item.originalLength ?? 0} B</span>
                        <span className="aa-vault-sep">·</span>
                        <span>{new Date(item.storedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                      </div>
                      <div className="aa-vault-card-verdicts">
                        {sessions.map((s) => {
                          const r = item.responses[s.id];
                          const st = r?.bypassStatus ?? "NA";
                          return (
                            <span
                              key={s.id}
                              className="aa-vault-sess-item"
                              title={`${s.name}: HTTP ${r?.status ?? "—"} (${st})`}
                            >
                              <span className="aa-sess-dot" style={{ background: s.color }} />
                              <span className="aa-vault-sess-name">{s.name}</span>
                              <span className={statusClass(r?.status ?? null)}>{r?.status ?? "—"}</span>
                              {st !== "NA" && (
                                <span className={st === "SAME" ? "s5" : st === "SIMILAR" ? "s4" : "s2"}>
                                  {st === "DIFFERENT" ? "DIFF" : st}
                                </span>
                              )}
                            </span>
                          );
                        })}
                        {(sameCount > 0 || simCount > 0) && (
                          <span className="aa-vault-flag s5" title="Potential authorization issue in stored baseline">
                            {sameCount > 0 ? `${sameCount} SAME` : `${simCount} SIM`}
                          </span>
                        )}
                      </div>
                      {item.comment && (
                        <div className="aa-vault-card-note ellipsis" title={item.comment}>
                          {item.comment}
                        </div>
                      )}
                    </div>
                  );
                })}
                {filtered.length === 0 && (
                  <div className="aa-vault-rail-empty muted small">No stored baselines match this filter.</div>
                )}
              </div>
            </aside>

            {/* Detail inspector */}
            {selectedItem ? (
              <section className="aa-vault-inspector">
                <div className="aa-vault-inspector-head">
                  <div className="aa-vault-inspector-url">
                    <span className="method">{selectedItem.method}</span>
                    <span className="mono ellipsis" title={selectedItem.url}>{selectedItem.url}</span>
                  </div>
                  <div className="aa-vault-inspector-actions">
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => navigator.clipboard?.writeText(selectedItem.url).then(() => app.toast("URL copied"))}
                    >
                      Copy URL
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => sendSelectedToOrganiser()}
                    >
                      Send to Organiser
                    </button>
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => sendSelectedToReplay(activeReqRaw || selectedItem.rawRequest, activeSessObj?.name)}
                    >
                      Send to Replay
                    </button>
                  </div>
                </div>
                <div className="aa-vault-inspector-sub">
                  <span>Saved {new Date(selectedItem.storedAt).toLocaleString()}</span>
                  <span className="aa-vault-sep">·</span>
                  <span>Original {selectedItem.originalStatus ?? "—"} ({selectedItem.originalLength ?? 0} B)</span>
                  {selectedItem.comment && (
                    <>
                      <span className="aa-vault-sep">·</span>
                      <span>Note: {selectedItem.comment}</span>
                    </>
                  )}
                </div>

                {/* Comparison matrix */}
                <div className="aa-vault-matrix-wrap">
                  <table className="aa-table aa-vault-matrix">
                    <thead>
                      <tr>
                        <th>Session</th>
                        <th className="right">Code</th>
                        <th className="right">Length</th>
                        <th className="right">Diff</th>
                        <th className="center">Verdict</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr
                        className={validSessionTab === "original" ? "selected" : undefined}
                        onClick={() => setActiveSessionTab("original")}
                      >
                        <td className="mono" style={{ fontWeight: 600 }}>Original</td>
                        <td className={`right ${statusClass(selectedItem.originalStatus)}`}>{selectedItem.originalStatus ?? "—"}</td>
                        <td className="right muted">{selectedItem.originalLength ?? "—"}</td>
                        <td className="right muted">0</td>
                        <td className="center muted">Baseline</td>
                      </tr>
                      {sessions.map((s) => {
                        const r = selectedItem.responses[s.id];
                        const d =
                          selectedItem.originalLength != null && r?.length != null
                            ? selectedItem.originalLength - r.length
                            : null;
                        const st = r?.bypassStatus ?? "NA";
                        return (
                          <tr
                            key={s.id}
                            className={validSessionTab === s.id ? "selected" : undefined}
                            onClick={() => setActiveSessionTab(s.id)}
                          >
                            <td>
                              <span className="aa-vault-sess-cell">
                                <span className="aa-sess-dot" style={{ background: s.color }} />
                                <span style={{ fontWeight: 600 }}>{s.name}</span>
                              </span>
                            </td>
                            <td className={`right ${statusClass(r?.status ?? null)}`}>{r?.status ?? "—"}</td>
                            <td className="right muted">{r?.length ?? "—"}</td>
                            <td className="right muted">{d ?? "—"}</td>
                            <td className="center">
                              <span className={bypassBadgeClass(st)}>{st === "NA" ? "N/A" : st}</span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Message tabs + HttpView */}
                <div className="aa-vault-viewer">
                  <div className="subtabs">
                    <button
                      type="button"
                      className={validSessionTab === "original" ? "on" : ""}
                      onClick={() => setActiveSessionTab("original")}
                    >
                      Original
                    </button>
                    {sessions.map((s) => {
                      const r = selectedItem.responses[s.id];
                      return (
                        <button
                          key={s.id}
                          type="button"
                          className={validSessionTab === s.id ? "on" : ""}
                          onClick={() => setActiveSessionTab(s.id)}
                        >
                          <span className="aa-sess-dot" style={{ background: s.color }} />
                          <span>{s.name}</span>
                          {r?.status != null && <span className={`small ${statusClass(r.status)}`}>{r.status}</span>}
                        </button>
                      );
                    })}
                    <div className="aa-vault-subtab-seg">
                      <button
                        type="button"
                        className={activeSubTab === "request" ? "on" : ""}
                        onClick={() => setActiveSubTab("request")}
                      >
                        Request
                      </button>
                      <button
                        type="button"
                        className={activeSubTab === "response" ? "on" : ""}
                        onClick={() => setActiveSubTab("response")}
                      >
                        Response
                      </button>
                    </div>
                  </div>
                  <div className="aa-vault-http-pane">
                    <HttpView
                      value={activePaneRaw}
                      isResponse={activeSubTab === "response"}
                      allowRequestTools={activeSubTab === "request"}
                      title={
                        validSessionTab === "original"
                          ? `Original ${activeSubTab === "request" ? "Request" : "Response"}`
                          : `${activeSessObj?.name ?? validSessionTab} ${activeSubTab === "request" ? "Request" : "Response"}`
                      }
                      target={originOf(selectedItem.url)}
                      placeholder={
                        activeSessRes?.error
                          ? `Error: ${activeSessRes.error}`
                          : `No ${activeSubTab} recorded for this baseline.`
                      }
                      onSendToDecoder={app.sendToDecoder}
                      onSendToComparer={app.sendToComparer}
                      onToast={app.toast}
                      contextMenu={({ isResponse, selection }) =>
                        buildMessageContextMenu({
                          isResponse,
                          onSendToReplay: activeReqRaw
                            ? () => sendSelectedToReplay(activeReqRaw, activeSessObj?.name)
                            : undefined,
                          onSendToOrganiser: activeReqRaw ? (cid) => sendSelectedToOrganiser(cid) : undefined,
                          organiserCollections: app.organiser.collections,
                          onSendToFuzzer:
                            !isResponse && activeReqRaw
                              ? () => app.sendToFuzzer({ raw: activeReqRaw, target: originOf(selectedItem.url) })
                              : undefined,
                          onSendToCodec: activePaneRaw
                            ? () => app.sendToDecoder(selection || activePaneRaw)
                            : undefined,
                          onSendRequestToDiff: activeReqRaw ? () => app.sendToComparer(activeReqRaw) : undefined,
                          onSendResponseToDiff: activeRespRaw ? () => app.sendToComparer(activeRespRaw) : undefined,
                          onRequestInBrowser: () => void openUrlInBrowser(selectedItem.url, app.toast),
                          onOpenResponseInBrowser: activeRespRaw
                            ? () => void openResponseInBrowser(activeRespRaw, selectedItem.url, app.toast)
                            : undefined,
                          onAddHostToScope: () => void updateHostScope(selectedItem.url, "include", app.toast),
                          onExcludeHostFromScope: () => void updateHostScope(selectedItem.url, "exclude", app.toast),
                          onRevealInSiteMap: () => {
                            onClose();
                            app.setTab("target");
                            setTimeout(() => dispatchFocusSiteMap({ url: selectedItem.url }), 0);
                          },
                          onCopyUrl: () =>
                            navigator.clipboard?.writeText(selectedItem.url).then(() => app.toast("URL copied")),
                          onCopyAsCurl:
                            !isResponse && activeReqRaw
                              ? () => copyAsCurl(activeReqRaw, originOf(selectedItem.url), false, app.toast)
                              : undefined,
                          onSaveItem: activePaneRaw
                            ? () => {
                                const content = buildSaveItemContent(activeReqRaw, activeRespRaw);
                                downloadTextFile(
                                  defaultItemFilename(selectedItem.url, isResponse ? "response" : "request"),
                                  content,
                                );
                                app.toast("Saved baseline to file");
                              }
                            : undefined,
                        })
                      }
                    />
                  </div>
                </div>
              </section>
            ) : (
              <div className="aa-vault-empty muted">Select an endpoint from the left rail to inspect its baseline.</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function ConfirmQueueModal({
  queue,
  vaultSettings,
  onUpdateVaultSettings,
  onAcceptItem,
  onRejectItem,
  onAcceptAll,
  onRejectAll,
  onViewBaseline,
  onClose,
}: {
  queue: ConfirmQueueItem[];
  vaultSettings: VaultSettings;
  onUpdateVaultSettings: (next: VaultSettings) => void;
  onAcceptItem: (item: ConfirmQueueItem, replaceBaseline: boolean) => void;
  onRejectItem: (item: ConfirmQueueItem) => void;
  onAcceptAll: (replaceBaseline: boolean) => void;
  onRejectAll: () => void;
  onViewBaseline: (baseline: StoredEndpointBaseline) => void;
  onClose: () => void;
}) {
  const [replaceOnRun, setReplaceOnRun] = useState<boolean>(vaultSettings.autoReplaceOnRun);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Duplicate Request Review Queue" onMouseDown={onClose}>
      <div
        className="modal-box aa-confirm-modal"
        onMouseDown={(e) => e.stopPropagation()}
        style={{ width: "90vw", maxWidth: 840, maxHeight: "85vh", display: "flex", flexDirection: "column" }}
      >
        <div className="modal-head">
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span>⚠️ Duplicate Endpoint Review Queue</span>
            <span
              className="tag"
              style={{
                background: queue.length > 0 ? "var(--medium)" : undefined,
                color: queue.length > 0 ? "#000" : undefined,
                fontWeight: 600,
              }}
            >
              {queue.length} pending
            </span>
          </span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>

        {/* Setting Bar */}
        <div
          style={{
            padding: "8px 12px",
            background: "var(--panel-2)",
            borderBottom: "1px solid var(--border)",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <div className="row gap" style={{ alignItems: "center" }}>
            <span className="small muted" style={{ fontWeight: 600 }}>Duplicate Action:</span>
            <label className="radio small" style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
              <input
                type="radio"
                name="dupMode"
                checked={vaultSettings.duplicateHandling === "queue"}
                onChange={() => onUpdateVaultSettings({ ...vaultSettings, duplicateHandling: "queue" })}
              />
              Hold in Confirm Queue
            </label>
            <label className="radio small" style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
              <input
                type="radio"
                name="dupMode"
                checked={vaultSettings.duplicateHandling === "direct"}
                onChange={() => onUpdateVaultSettings({ ...vaultSettings, duplicateHandling: "direct" })}
              />
              Directly Perform Action (Auto-run)
            </label>
          </div>
          <label
            className="check small"
            style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}
            title="When running tests on a duplicate endpoint, update the stored vault baseline with fresh results"
          >
            <input
              type="checkbox"
              checked={replaceOnRun}
              onChange={(e) => {
                setReplaceOnRun(e.target.checked);
                onUpdateVaultSettings({ ...vaultSettings, autoReplaceOnRun: e.target.checked });
              }}
            />
            Replace stored baseline with new results
          </label>
        </div>

        {/* Bulk Action Strip if queue has items */}
        {queue.length > 0 && (
          <div
            className="row gap"
            style={{
              padding: "6px 12px",
              background: "var(--panel)",
              borderBottom: "1px solid var(--border)",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <span className="small muted">These requests match endpoints previously stored in your Vault.</span>
            <div className="row gap" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn small"
                onClick={onRejectAll}
                title="Discard all queued requests without running session tests"
              >
                Reject All
              </button>
              <button
                type="button"
                className="btn small primary"
                onClick={() => onAcceptAll(replaceOnRun)}
                title="Execute all queued duplicate requests across all sessions"
              >
                Accept &amp; Test All ({queue.length})
              </button>
            </div>
          </div>
        )}

        {/* Modal Body / Queue List */}
        <div className="modal-body col fill" style={{ overflowY: "auto", padding: 12, gap: 10 }}>
          {queue.length === 0 ? (
            <div className="center muted" style={{ padding: 48, textAlign: "center" }}>
              <p style={{ fontSize: 14, marginBottom: 6 }}>No duplicate endpoints currently in queue.</p>
              <p className="small">
                {vaultSettings.duplicateHandling === "direct"
                  ? "Direct auto-run mode is currently enabled; duplicate requests are automatically tested without waiting in queue."
                  : "When Auth Analyzer intercepts traffic for an endpoint already stored in your Vault, it will pause here for review."}
              </p>
            </div>
          ) : (
            queue.map((item) => {
              const b = item.matchedBaseline;
              return (
                <div
                  key={item.id}
                  style={{
                    border: "1px solid var(--border)",
                    borderRadius: 6,
                    background: "var(--panel)",
                    padding: 10,
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div className="row" style={{ alignItems: "center", justifyContent: "space-between" }}>
                    <div className="row gap" style={{ alignItems: "center" }}>
                      <span className="method">{item.candidate.method}</span>
                      <span className="mono" style={{ fontWeight: 600, fontSize: 13 }}>{b.path}</span>
                    </div>
                    <span className="tag small" style={{ fontSize: 10 }}>#{item.candidate.id} • {item.enqueuedAt}</span>
                  </div>

                  {/* Comparison summary */}
                  <div className="row gap" style={{ background: "var(--panel-2)", padding: 8, borderRadius: 4, fontSize: 11.5 }}>
                    <div style={{ flex: 1 }}>
                      <div className="small muted" style={{ fontWeight: 600, marginBottom: 2 }}>Incoming Request</div>
                      <div className="ellipsis" title={item.candidate.url}>Host: <span className="mono">{item.candidate.url}</span></div>
                      <div>
                        Orig Status: <span className={statusClass(item.candidate.status)}>{item.candidate.status ?? "—"}</span> ({item.candidate.resp_body_length ?? 0}b)
                      </div>
                    </div>
                    <div style={{ width: 1, background: "var(--border)" }} />
                    <div style={{ flex: 1 }}>
                      <div className="small muted" style={{ fontWeight: 600, marginBottom: 2 }}>Stored Vault Baseline</div>
                      <div>Saved: {new Date(b.storedAt).toLocaleDateString()} {new Date(b.storedAt).toLocaleTimeString()}</div>
                      <div>
                        Orig Status: <span className={statusClass(b.originalStatus)}>{b.originalStatus ?? "—"}</span> ({b.originalLength ?? 0}b)
                      </div>
                    </div>
                  </div>

                  {/* Actions for this item */}
                  <div className="row gap" style={{ justifyContent: "flex-end", alignItems: "center" }}>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => onViewBaseline(b)}
                      title="Inspect full stored request and session results in Vault"
                    >
                      🔍 View in Vault
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => onRejectItem(item)}
                      title="Skip this request without sending extra traffic"
                    >
                      ✕ Reject
                    </button>
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => onAcceptItem(item, replaceOnRun)}
                      title="Run session analysis on this endpoint"
                    >
                      ✓ Accept &amp; Test
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="modal-foot">
          <button type="button" className="btn primary" onClick={onClose}>Close</button>
        </div>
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
