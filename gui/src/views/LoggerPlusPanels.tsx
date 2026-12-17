import { useMemo, useRef, useState } from "react";
import { downloadTextFile } from "../ui/contextTools";
import {
  addCustomColumn,
  addHighlightRule,
  buildElasticsearchBulkNdjson,
  compileCustomColumnRegex,
  compileLoggerScript,
  computeLoggerAnalytics,
  CUSTOM_COLUMN_PRESETS,
  deleteCustomColumn,
  deleteHighlightRule,
  exportLoggerEntriesCsv,
  exportLoggerEntriesJsonl,
  exportLoggerEntriesMarkdown,
  exportLoggerSessionJson,
  extractCustomColumnValue,
  formatBytesCompact,
  HIGHLIGHT_RULE_PRESETS,
  importLoggerSessionJson,
  LOGGER_HIGHLIGHT_COLORS,
  moveHighlightRule,
  reapplyHighlightRulesToAll,
  runLoggerGrep,
  setLoggerOptions,
  updateCustomColumn,
  updateHighlightRule,
  type LoggerCustomColumn,
  type LoggerCustomColumnTarget,
  type LoggerEntry,
  type LoggerGrepConfig,
  type LoggerGrepPart,
  type LoggerHighlightColor,
  type LoggerHighlightRule,
  type LoggerOptions,
  type LoggerTool,
} from "./loggerStore";

const HIGHLIGHT_SWATCH: Record<LoggerHighlightColor, string> = {
  none: "transparent",
  red: "#e02828",
  orange: "#d97706",
  yellow: "#facc15",
  green: "#2f9e44",
  turquoise: "#14b8a6",
  cyan: "#06b6d4",
  blue: "#2f42eb",
  pink: "#ec4899",
  magenta: "#ae3ec9",
  gray: "#64748b",
};

const TARGET_LABELS: { value: LoggerCustomColumnTarget; label: string }[] = [
  { value: "respHeaders", label: "Response Headers" },
  { value: "respBody", label: "Response Body" },
  { value: "reqHeaders", label: "Request Headers" },
  { value: "reqBody", label: "Request Body" },
  { value: "url", label: "URL" },
  { value: "all", label: "Full Message (All)" },
];

const GREP_PRESETS: { label: string; query: string; isRegex: boolean; group: number; parts: LoggerGrepPart[] }[] = [
  {
    label: "JWT Tokens",
    query: "(eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{6,})",
    isRegex: true,
    group: 1,
    parts: ["reqHeaders", "reqBody", "respHeaders", "respBody", "url"],
  },
  {
    label: "Bearer Auth Values",
    query: "Authorization:\\s*Bearer\\s+([^\\r\\n]+)",
    isRegex: true,
    group: 1,
    parts: ["reqHeaders"],
  },
  {
    label: "Set-Cookie Names",
    query: "^Set-Cookie:\\s*([^=\\r\\n;]+)",
    isRegex: true,
    group: 1,
    parts: ["respHeaders"],
  },
  {
    label: "Email Addresses",
    query: "([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,})",
    isRegex: true,
    group: 1,
    parts: ["reqBody", "respBody", "url"],
  },
  {
    label: "API Paths (/api/...)",
    query: "(\\/(?:api|v[0-9]+|graphql|internal|admin)[A-Za-z0-9_\\-/.]*)",
    isRegex: true,
    group: 1,
    parts: ["url", "respBody"],
  },
  {
    label: "Secret / Key Indicators",
    query: '((?:api[_-]?key|secret|token|password|access_token)["\']?\\s*[:=]\\s*["\']?[^\\s"\',&]{4,64})',
    isRegex: true,
    group: 1,
    parts: ["reqHeaders", "reqBody", "respBody"],
  },
];

// =====================================================================
// 1. Auto-Highlighting & Auto-Tagging Rules Panel ("Log Highlighting")
// =====================================================================

export function LoggerHighlightRulesPanel({
  rules,
  entries,
  onToast,
}: {
  rules: readonly LoggerHighlightRule[];
  entries: readonly LoggerEntry[];
  onToast: (msg: string) => void;
}) {
  const [presetIdx, setPresetIdx] = useState<string>("");

  const matchCounts = useMemo(() => {
    const counts: Record<string, { count: number; error: string | null }> = {};
    for (const r of rules) {
      const compiled = compileLoggerScript(r.expression);
      if (compiled.error) {
        counts[r.id] = { count: 0, error: compiled.error };
      } else if (!compiled.fn) {
        counts[r.id] = { count: 0, error: null };
      } else {
        let c = 0;
        for (const e of entries) {
          if (compiled.fn(e)) c++;
        }
        counts[r.id] = { count: c, error: null };
      }
    }
    return counts;
  }, [rules, entries]);

  const handleAddEmpty = () => {
    addHighlightRule({
      enabled: true,
      name: `Rule ${rules.length + 1}`,
      expression: "Response.Status >= 400",
      color: "yellow",
      tags: [],
      stopOnMatch: false,
    });
  };

  const handleAddPreset = (idxStr: string) => {
    setPresetIdx("");
    const idx = Number(idxStr);
    const p = HIGHLIGHT_RULE_PRESETS[idx];
    if (!p) return;
    addHighlightRule({ ...p, tags: [...p.tags] });
    onToast(`Added highlight rule "${p.name}".`);
  };

  const handleApplyAll = () => {
    const updated = reapplyHighlightRulesToAll();
    onToast(
      updated > 0
        ? `Evaluated highlight & tag rules on ${entries.length} entries (${updated} updated).`
        : `Evaluated rules across ${entries.length} entries — no new changes.`,
    );
  };

  return (
    <div className="col fill" style={{ padding: 12, gap: 10, overflow: "auto" }}>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <div>
          <strong style={{ fontSize: 13 }}>Log Highlighting & Auto-Tagging Rules</strong>
          <div className="muted small" style={{ marginTop: 2 }}>
            Logger++ evaluates enabled rules top-to-bottom on captured entries using{" "}
            <code>Response.Status</code>, <code>Request.Path</code>, <code>Tags</code>, <code>Tool</code>, or Bambda expressions.
          </div>
        </div>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <select
            className="input small"
            aria-label="Add highlight rule preset"
            value={presetIdx}
            onChange={(e) => handleAddPreset(e.target.value)}
            style={{ width: 210 }}
          >
            <option value="">+ Add Preset Rule…</option>
            {HIGHLIGHT_RULE_PRESETS.map((p, i) => (
              <option key={p.name} value={String(i)}>
                {p.name}
              </option>
            ))}
          </select>
          <button type="button" className="btn small" onClick={handleAddEmpty}>
            + New Rule
          </button>
          <button
            type="button"
            className="btn small primary"
            disabled={rules.length === 0 || entries.length === 0}
            onClick={handleApplyAll}
            title="Re-run enabled rules retroactively across currently captured log entries"
          >
            Run Rules on Existing ({entries.length})
          </button>
        </div>
      </div>

      {rules.length === 0 ? (
        <div className="panel" style={{ padding: 18 }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>No highlight or auto-tagging rules configured</div>
          <div className="muted small" style={{ marginBottom: 12 }}>
            Add a security preset or custom expression rule to automatically color-code anomalies (5xx, 401/403, JWTs, CORS, slow endpoints) and attach searchable tags as traffic arrives.
          </div>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            {HIGHLIGHT_RULE_PRESETS.slice(0, 4).map((p) => (
              <button
                key={p.name}
                type="button"
                className="btn small"
                onClick={() => {
                  addHighlightRule({ ...p, tags: [...p.tags] });
                  onToast(`Added rule "${p.name}".`);
                }}
              >
                + {p.name}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="panel" style={{ padding: 0, overflow: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border)", background: "var(--panel-2)", textAlign: "left" }}>
                <th style={{ padding: "7px 8px", width: 54 }}>On</th>
                <th style={{ padding: "7px 8px", width: 170 }}>Rule Name</th>
                <th style={{ padding: "7px 8px" }}>Filter Expression (Logger++ / Bambda JS)</th>
                <th style={{ padding: "7px 8px", width: 118 }}>Highlight</th>
                <th style={{ padding: "7px 8px", width: 155 }}>Auto-Tags (csv)</th>
                <th style={{ padding: "7px 8px", width: 56, textAlign: "center" }}>Stop</th>
                <th style={{ padding: "7px 8px", width: 70, textAlign: "right" }}>Matches</th>
                <th style={{ padding: "7px 8px", width: 92, textAlign: "right" }}>Order / Del</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((r, idx) => {
                const info = matchCounts[r.id];
                return (
                  <tr key={r.id} style={{ borderBottom: "1px solid var(--border)", verticalAlign: "top" }}>
                    <td style={{ padding: "6px 8px" }}>
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        aria-label={`Enable ${r.name}`}
                        onChange={(e) => updateHighlightRule(r.id, { enabled: e.target.checked })}
                      />
                    </td>
                    <td style={{ padding: "6px 8px" }}>
                      <input
                        type="text"
                        className="input small"
                        value={r.name}
                        onChange={(e) => updateHighlightRule(r.id, { name: e.target.value })}
                        style={{ width: "100%" }}
                      />
                    </td>
                    <td style={{ padding: "6px 8px" }}>
                      <input
                        type="text"
                        className="input small mono"
                        value={r.expression}
                        onChange={(e) => updateHighlightRule(r.id, { expression: e.target.value })}
                        spellCheck={false}
                        style={{ width: "100%" }}
                      />
                      {info?.error && (
                        <div className="small" style={{ color: "var(--bad)", marginTop: 2 }}>
                          Syntax error: {info.error}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: "6px 8px" }}>
                      <div className="row" style={{ gap: 6, alignItems: "center" }}>
                        <span
                          aria-hidden
                          style={{
                            width: 11,
                            height: 11,
                            borderRadius: 2,
                            flexShrink: 0,
                            background: HIGHLIGHT_SWATCH[r.color],
                            border: "1px solid var(--border)",
                          }}
                        />
                        <select
                          className="input small"
                          value={r.color}
                          onChange={(e) => updateHighlightRule(r.id, { color: e.target.value as LoggerHighlightColor })}
                          style={{ width: "100%" }}
                        >
                          {LOGGER_HIGHLIGHT_COLORS.map((c) => (
                            <option key={c} value={c}>
                              {c === "none" ? "None" : c[0].toUpperCase() + c.slice(1)}
                            </option>
                          ))}
                        </select>
                      </div>
                    </td>
                    <td style={{ padding: "6px 8px" }}>
                      <input
                        type="text"
                        className="input small mono"
                        placeholder="auth, error"
                        defaultValue={r.tags.join(", ")}
                        key={`${r.id}-${r.tags.join(",")}`}
                        onBlur={(e) =>
                          updateHighlightRule(r.id, {
                            tags: e.target.value.split(",").map((s) => s.trim()).filter(Boolean),
                          })
                        }
                        style={{ width: "100%" }}
                      />
                    </td>
                    <td style={{ padding: "6px 8px", textAlign: "center" }}>
                      <input
                        type="checkbox"
                        checked={r.stopOnMatch}
                        title="Stop evaluating later rules when this rule matches"
                        onChange={(e) => updateHighlightRule(r.id, { stopOnMatch: e.target.checked })}
                      />
                    </td>
                    <td style={{ padding: "8px 8px", textAlign: "right" }} className="mono muted">
                      {info?.error ? "err" : info?.count ?? 0}
                    </td>
                    <td style={{ padding: "6px 8px", textAlign: "right", whiteSpace: "nowrap" }}>
                      <button
                        type="button"
                        className="icon-btn tiny"
                        disabled={idx === 0}
                        onClick={() => moveHighlightRule(r.id, "up")}
                        title="Move rule up"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="icon-btn tiny"
                        disabled={idx === rules.length - 1}
                        onClick={() => moveHighlightRule(r.id, "down")}
                        title="Move rule down"
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="icon-btn tiny"
                        onClick={() => deleteHighlightRule(r.id)}
                        title="Delete rule"
                        style={{ color: "var(--bad)" }}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// =====================================================================
// 2. Custom Regex Columns Panel ("Custom Columns")
// =====================================================================

export function LoggerCustomColumnsPanel({
  columns,
  sampleEntry,
  onOpenLogs,
  onToast,
}: {
  columns: readonly LoggerCustomColumn[];
  sampleEntry: LoggerEntry | null;
  onOpenLogs: () => void;
  onToast: (msg: string) => void;
}) {
  const [presetIdx, setPresetIdx] = useState("");

  const handleAddEmpty = () => {
    addCustomColumn({
      enabled: true,
      name: `Custom ${columns.length + 1}`,
      target: "respHeaders",
      pattern: "^x-[^:]+:\\s*([^\\r\\n]+)",
      captureGroup: 1,
      caseSensitive: false,
      defaultValue: "",
    });
  };

  const handleAddPreset = (idxStr: string) => {
    setPresetIdx("");
    const p = CUSTOM_COLUMN_PRESETS[Number(idxStr)];
    if (!p) return;
    addCustomColumn({ ...p });
    onToast(`Added custom column "${p.name}".`);
  };

  return (
    <div className="col fill" style={{ padding: 12, gap: 10, overflow: "auto" }}>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <div>
          <strong style={{ fontSize: 13 }}>Custom Regex Table Columns</strong>
          <div className="muted small" style={{ marginTop: 2 }}>
            Extract HTTP headers, JSON fields, tokens, or IDs into live sortable columns inside <strong>Logs</strong> and CSV/JSONL/Elasticsearch exports.
          </div>
        </div>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <select
            className="input small"
            aria-label="Add custom column preset"
            value={presetIdx}
            onChange={(e) => handleAddPreset(e.target.value)}
            style={{ width: 210 }}
          >
            <option value="">+ Add Preset Column…</option>
            {CUSTOM_COLUMN_PRESETS.map((p, i) => (
              <option key={p.name} value={String(i)}>
                {p.name}
              </option>
            ))}
          </select>
          <button type="button" className="btn small primary" onClick={handleAddEmpty}>
            + New Custom Column
          </button>
          <button type="button" className="btn small" onClick={onOpenLogs}>
            View in Logs Table
          </button>
        </div>
      </div>

      {columns.length === 0 ? (
        <div className="panel" style={{ padding: 18 }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>No custom regex columns defined</div>
          <div className="muted small" style={{ marginBottom: 12 }}>
            Add a preset or write any regex with a capture group to surface fields like <code>X-Request-Id</code>, <code>Content-Type</code>, <code>CORS ACAO</code>, or JSON error messages directly in the Logs table.
          </div>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            {CUSTOM_COLUMN_PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                className="btn small"
                onClick={() => {
                  addCustomColumn({ ...p });
                  onToast(`Added custom column "${p.name}".`);
                }}
              >
                + {p.name}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="panel" style={{ padding: 0, overflow: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border)", background: "var(--panel-2)", textAlign: "left" }}>
                <th style={{ padding: "7px 8px", width: 44 }}>On</th>
                <th style={{ padding: "7px 8px", width: 150 }}>Column Header</th>
                <th style={{ padding: "7px 8px", width: 155 }}>Target Part</th>
                <th style={{ padding: "7px 8px" }}>Extraction Regex</th>
                <th style={{ padding: "7px 8px", width: 64, textAlign: "center" }}>Group</th>
                <th style={{ padding: "7px 8px", width: 52, textAlign: "center" }}>Aa</th>
                <th style={{ padding: "7px 8px", width: 110 }}>Fallback</th>
                <th style={{ padding: "7px 8px", width: 190 }}>
                  Live Preview {sampleEntry ? `(#${sampleEntry.id})` : ""}
                </th>
                <th style={{ padding: "7px 8px", width: 44, textAlign: "right" }}>Del</th>
              </tr>
            </thead>
            <tbody>
              {columns.map((c) => {
                const { error } = compileCustomColumnRegex(c);
                const preview = sampleEntry && !error ? extractCustomColumnValue(sampleEntry, c) : "";
                return (
                  <tr key={c.id} style={{ borderBottom: "1px solid var(--border)", verticalAlign: "top" }}>
                    <td style={{ padding: "6px 8px" }}>
                      <input
                        type="checkbox"
                        checked={c.enabled}
                        onChange={(e) => updateCustomColumn(c.id, { enabled: e.target.checked })}
                      />
                    </td>
                    <td style={{ padding: "6px 8px" }}>
                      <input
                        type="text"
                        className="input small"
                        value={c.name}
                        onChange={(e) => updateCustomColumn(c.id, { name: e.target.value })}
                        style={{ width: "100%" }}
                      />
                    </td>
                    <td style={{ padding: "6px 8px" }}>
                      <select
                        className="input small"
                        value={c.target}
                        onChange={(e) => updateCustomColumn(c.id, { target: e.target.value as LoggerCustomColumnTarget })}
                        style={{ width: "100%" }}
                      >
                        {TARGET_LABELS.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td style={{ padding: "6px 8px" }}>
                      <input
                        type="text"
                        className="input small mono"
                        value={c.pattern}
                        onChange={(e) => updateCustomColumn(c.id, { pattern: e.target.value })}
                        spellCheck={false}
                        style={{ width: "100%" }}
                      />
                      {error && (
                        <div className="small" style={{ color: "var(--bad)", marginTop: 2 }}>
                          {error}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: "6px 8px" }}>
                      <input
                        type="number"
                        className="input small mono"
                        min={0}
                        max={20}
                        value={c.captureGroup}
                        onChange={(e) =>
                          updateCustomColumn(c.id, { captureGroup: Math.max(0, Number(e.target.value) || 0) })
                        }
                        style={{ width: "100%", textAlign: "right" }}
                      />
                    </td>
                    <td style={{ padding: "8px 8px", textAlign: "center" }}>
                      <input
                        type="checkbox"
                        checked={c.caseSensitive}
                        title="Case-sensitive regex"
                        onChange={(e) => updateCustomColumn(c.id, { caseSensitive: e.target.checked })}
                      />
                    </td>
                    <td style={{ padding: "6px 8px" }}>
                      <input
                        type="text"
                        className="input small mono"
                        placeholder="—"
                        value={c.defaultValue}
                        onChange={(e) => updateCustomColumn(c.id, { defaultValue: e.target.value })}
                        style={{ width: "100%" }}
                      />
                    </td>
                    <td style={{ padding: "8px 8px", maxWidth: 190 }}>
                      <div className="mono ellipsis muted" title={preview}>
                        {error ? (
                          <span style={{ color: "var(--bad)" }}>Invalid regex</span>
                        ) : sampleEntry ? (
                          preview || <span style={{ opacity: 0.55 }}>(no match)</span>
                        ) : (
                          <span>No log entry</span>
                        )}
                      </div>
                    </td>
                    <td style={{ padding: "6px 8px", textAlign: "right" }}>
                      <button
                        type="button"
                        className="icon-btn tiny"
                        onClick={() => deleteCustomColumn(c.id)}
                        title="Delete custom column"
                        style={{ color: "var(--bad)" }}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// =====================================================================
// 3. Built-in Grep & Value Extraction Tool ("Grep")
// =====================================================================

export function LoggerGrepPanel({
  allEntries,
  filteredEntries,
  onSelectEntry,
  onToast,
}: {
  allEntries: readonly LoggerEntry[];
  filteredEntries: readonly LoggerEntry[];
  onSelectEntry: (entryId: number) => void;
  onToast: (msg: string) => void;
}) {
  const [config, setConfig] = useState<LoggerGrepConfig>({
    query: "",
    isRegex: true,
    caseSensitive: false,
    captureGroup: 1,
    parts: ["url", "reqHeaders", "reqBody", "respHeaders", "respBody"],
    uniqueValues: true,
  });
  const [scope, setScope] = useState<"filtered" | "all">("filtered");

  const targetEntries = scope === "all" ? allEntries : filteredEntries;

  const result = useMemo(() => runLoggerGrep(targetEntries, config), [targetEntries, config]);

  const togglePart = (part: LoggerGrepPart) => {
    setConfig((prev) => {
      const has = prev.parts.includes(part);
      const next = has ? prev.parts.filter((p) => p !== part) : [...prev.parts, part];
      return { ...prev, parts: next.length ? next : [part] };
    });
  };

  const handleCopyValues = () => {
    const text = config.uniqueValues
      ? result.aggregated.map((a) => a.value).join("\n")
      : result.matches.map((m) => m.value).join("\n");
    if (!text) return;
    void navigator.clipboard?.writeText(text).then(() =>
      onToast(`Copied ${config.uniqueValues ? result.aggregated.length : result.matches.length} extracted value(s).`),
    );
  };

  const handleExportCsv = () => {
    const esc = (v: string | number) => {
      const s = String(v);
      return s.includes(",") || s.includes('"') || s.includes("\n") ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = config.uniqueValues
      ? [
          "Value,Count,Sample Host,Sample Path,Entry IDs",
          ...result.aggregated.map((a) => [a.value, a.count, a.sampleHost, a.samplePath, a.entryIds.join(";")].map(esc).join(",")),
        ]
      : [
          "Entry #,Method,Host,Path,Status,Part,Value,Context",
          ...result.matches.map((m) => [m.entryId, m.method, m.host, m.path, m.status, m.part, m.value, m.context].map(esc).join(",")),
        ];
    downloadTextFile(`brainproxy-logger-grep-${Date.now()}.csv`, lines.join("\n"));
    onToast("Exported grep results to CSV.");
  };

  return (
    <div className="col fill" style={{ padding: 12, gap: 10, overflow: "hidden" }}>
      <div className="panel" style={{ padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            type="text"
            className="input mono"
            style={{ flex: 1, minWidth: 260 }}
            placeholder="Grep pattern or regex with (capture group) — e.g. Authorization:\s*Bearer\s+([^\r\n]+)"
            value={config.query}
            onChange={(e) => setConfig((c) => ({ ...c, query: e.target.value }))}
            spellCheck={false}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={config.isRegex}
              onChange={(e) => setConfig((c) => ({ ...c, isRegex: e.target.checked }))}
            />
            <span>Regex</span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={config.caseSensitive}
              onChange={(e) => setConfig((c) => ({ ...c, caseSensitive: e.target.checked }))}
            />
            <span>Case sensitive</span>
          </label>
          <label className="row" style={{ gap: 4, alignItems: "center" }}>
            <span className="muted small">Group</span>
            <input
              type="number"
              className="input small mono"
              min={0}
              max={15}
              value={config.captureGroup}
              onChange={(e) => setConfig((c) => ({ ...c, captureGroup: Math.max(0, Number(e.target.value) || 0) }))}
              style={{ width: 52, textAlign: "right" }}
            />
          </label>
          <select
            className="input small"
            value={scope}
            onChange={(e) => setScope(e.target.value as "filtered" | "all")}
          >
            <option value="filtered">Filtered logs ({filteredEntries.length})</option>
            <option value="all">All captured ({allEntries.length})</option>
          </select>
        </div>

        <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <span className="muted small">Scan parts:</span>
            {(
              [
                ["url", "URL"],
                ["reqHeaders", "Req Headers"],
                ["reqBody", "Req Body"],
                ["respHeaders", "Resp Headers"],
                ["respBody", "Resp Body"],
              ] as [LoggerGrepPart, string][]
            ).map(([k, lbl]) => (
              <label key={k} className="check">
                <input type="checkbox" checked={config.parts.includes(k)} onChange={() => togglePart(k)} />
                <span>{lbl}</span>
              </label>
            ))}
          </div>

          <div className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <label className="check">
              <input
                type="checkbox"
                checked={config.uniqueValues}
                onChange={(e) => setConfig((c) => ({ ...c, uniqueValues: e.target.checked }))}
              />
              <span>Group unique values</span>
            </label>
            <select
              className="input small"
              value=""
              aria-label="Load grep preset"
              onChange={(e) => {
                const p = GREP_PRESETS[Number(e.target.value)];
                if (!p) return;
                setConfig((c) => ({
                  ...c,
                  query: p.query,
                  isRegex: p.isRegex,
                  captureGroup: p.group,
                  parts: [...p.parts],
                }));
              }}
              style={{ width: 175 }}
            >
              <option value="">Presets…</option>
              {GREP_PRESETS.map((p, idx) => (
                <option key={p.label} value={String(idx)}>
                  {p.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn small"
              disabled={result.matches.length === 0}
              onClick={handleCopyValues}
            >
              Copy Values
            </button>
            <button
              type="button"
              className="btn small"
              disabled={result.matches.length === 0}
              onClick={handleExportCsv}
            >
              Export CSV
            </button>
          </div>
        </div>

        {result.error && (
          <div className="small" style={{ color: "var(--bad)" }}>
            Grep pattern error: {result.error}
          </div>
        )}
      </div>

      <div className="row" style={{ justifyContent: "space-between", fontSize: 11.5 }}>
        <span className="muted">
          {config.query.trim()
            ? `${result.matches.length.toLocaleString()} occurrence(s) across ${result.aggregated.length.toLocaleString()} unique value(s)`
            : "Enter a literal term or regex above (or pick a preset) to grep and extract values across captured traffic."}
        </span>
      </div>

      <div className="panel fill" style={{ padding: 0, overflow: "auto", minHeight: 0 }}>
        {!config.query.trim() ? (
          <div className="blank" style={{ height: "100%" }}>
            <p>Search and extract capture groups across all captured HTTP headers, bodies, cookies, and URLs.</p>
          </div>
        ) : result.matches.length === 0 ? (
          <div className="blank" style={{ height: "100%" }}>
            <p>No matches found across {targetEntries.length} log entries.</p>
          </div>
        ) : config.uniqueValues ? (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border)", background: "var(--panel-2)", textAlign: "left", position: "sticky", top: 0 }}>
                <th style={{ padding: "7px 10px" }}>Extracted Value</th>
                <th style={{ padding: "7px 10px", width: 70, textAlign: "right" }}>Hits</th>
                <th style={{ padding: "7px 10px", width: 110 }}>Part</th>
                <th style={{ padding: "7px 10px", width: 240 }}>Sample Endpoint</th>
                <th style={{ padding: "7px 10px", width: 160 }}>Entries</th>
              </tr>
            </thead>
            <tbody>
              {result.aggregated.map((row) => (
                <tr
                  key={`${row.value}-${row.firstEntryId}`}
                  onClick={() => onSelectEntry(row.firstEntryId)}
                  style={{ borderBottom: "1px solid var(--border)", cursor: "pointer" }}
                  title="Click to inspect the first matching entry in Logs"
                >
                  <td style={{ padding: "6px 10px", maxWidth: 420 }} className="mono ellipsis">
                    {row.value || <span className="muted">(empty)</span>}
                  </td>
                  <td style={{ padding: "6px 10px", textAlign: "right" }} className="mono">
                    {row.count}
                  </td>
                  <td style={{ padding: "6px 10px" }} className="muted">
                    {row.samplePart}
                  </td>
                  <td style={{ padding: "6px 10px", maxWidth: 240 }} className="mono ellipsis muted">
                    {row.sampleHost}
                    {row.samplePath}
                  </td>
                  <td style={{ padding: "6px 10px" }} className="mono small muted">
                    {row.entryIds.slice(0, 5).map((id) => `#${id}`).join(", ")}
                    {row.entryIds.length > 5 ? ` +${row.entryIds.length - 5}` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border)", background: "var(--panel-2)", textAlign: "left", position: "sticky", top: 0 }}>
                <th style={{ padding: "7px 8px", width: 64, textAlign: "right" }}>#</th>
                <th style={{ padding: "7px 8px", width: 66 }}>Method</th>
                <th style={{ padding: "7px 8px", width: 165 }}>Host</th>
                <th style={{ padding: "7px 8px", width: 185 }}>Path</th>
                <th style={{ padding: "7px 8px", width: 96 }}>Part</th>
                <th style={{ padding: "7px 8px", width: 230 }}>Value</th>
                <th style={{ padding: "7px 8px" }}>Context</th>
              </tr>
            </thead>
            <tbody>
              {result.matches.slice(0, 1500).map((m, idx) => (
                <tr
                  key={`${m.entryId}-${idx}`}
                  onClick={() => onSelectEntry(m.entryId)}
                  style={{ borderBottom: "1px solid var(--border)", cursor: "pointer" }}
                  title="Click to inspect this entry in Logs"
                >
                  <td style={{ padding: "6px 8px", textAlign: "right" }} className="mono">
                    {m.entryId}
                  </td>
                  <td style={{ padding: "6px 8px" }} className="method">
                    {m.method}
                  </td>
                  <td style={{ padding: "6px 8px", maxWidth: 165 }} className="ellipsis">
                    {m.host}
                  </td>
                  <td style={{ padding: "6px 8px", maxWidth: 185 }} className="mono ellipsis muted">
                    {m.path}
                  </td>
                  <td style={{ padding: "6px 8px" }} className="muted">
                    {m.part}
                  </td>
                  <td style={{ padding: "6px 8px", maxWidth: 230 }} className="mono ellipsis">
                    {m.value}
                  </td>
                  <td style={{ padding: "6px 8px", maxWidth: 320 }} className="mono ellipsis muted">
                    {m.context}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// =====================================================================
// 4. Graphs & Analytics Panel ("Graphs")
// =====================================================================

function BarRow({
  label,
  count,
  pct,
  color,
  onClick,
}: {
  label: string;
  count: number;
  pct: number;
  color?: string;
  onClick?: () => void;
}) {
  return (
    <div
      onClick={onClick}
      style={{
        display: "grid",
        gridTemplateColumns: "120px 1fr 78px",
        gap: 8,
        alignItems: "center",
        fontSize: 12,
        cursor: onClick ? "pointer" : "default",
        padding: "2px 4px",
        borderRadius: 4,
      }}
      title={onClick ? `Click to filter Logs by ${label}` : undefined}
    >
      <span className="ellipsis" title={label}>
        {label}
      </span>
      <div style={{ height: 10, background: "var(--panel-2)", borderRadius: 3, overflow: "hidden", border: "1px solid var(--border)" }}>
        <div
          style={{
            width: `${Math.max(2, Math.min(100, pct))}%`,
            height: "100%",
            background: color || "var(--accent)",
          }}
        />
      </div>
      <span className="mono right small muted">
        {count} ({pct}%)
      </span>
    </div>
  );
}

export function LoggerGraphsPanel({
  allEntries,
  filteredEntries,
  onFilterByTool,
  onFilterByStatusClass,
  onFilterByHost,
  onSelectEntry,
}: {
  allEntries: readonly LoggerEntry[];
  filteredEntries: readonly LoggerEntry[];
  onFilterByTool: (tool: LoggerTool) => void;
  onFilterByStatusClass: (cls: "2xx" | "3xx" | "4xx" | "5xx") => void;
  onFilterByHost: (host: string) => void;
  onSelectEntry: (entryId: number) => void;
}) {
  const [scope, setScope] = useState<"filtered" | "all">("all");
  const target = scope === "all" ? allEntries : filteredEntries;
  const stats = useMemo(() => computeLoggerAnalytics(target), [target]);

  return (
    <div className="col fill" style={{ padding: 12, gap: 12, overflow: "auto" }}>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <div>
          <strong style={{ fontSize: 13 }}>Traffic Graphs & Analytics</strong>
          <span className="muted small" style={{ marginLeft: 10 }}>
            Click any Tool, Status class, Host, or Slowest endpoint to jump straight to those entries in <strong>Logs</strong>.
          </span>
        </div>
        <select className="input small" value={scope} onChange={(e) => setScope(e.target.value as "filtered" | "all")}>
          <option value="all">All captured logs ({allEntries.length})</option>
          <option value="filtered">View-filtered logs ({filteredEntries.length})</option>
        </select>
      </div>

      {/* KPI Strip */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
          gap: 10,
        }}
      >
        <div className="panel" style={{ padding: 10 }}>
          <div className="muted small">Requests</div>
          <div className="mono" style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>{stats.totalRequests.toLocaleString()}</div>
        </div>
        <div className="panel" style={{ padding: 10 }}>
          <div className="muted small">In-Scope</div>
          <div className="mono" style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>{stats.inScopeCount.toLocaleString()}</div>
        </div>
        <div className="panel" style={{ padding: 10 }}>
          <div className="muted small">4xx / 5xx / Pending</div>
          <div className="mono" style={{ fontSize: 18, fontWeight: 700, marginTop: 2, color: stats.errorCount > 0 ? "#d97706" : undefined }}>
            {stats.errorCount.toLocaleString()}
          </div>
        </div>
        <div className="panel" style={{ padding: 10 }}>
          <div className="muted small">Highlighted Rows</div>
          <div className="mono" style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>{stats.highlightedCount.toLocaleString()}</div>
        </div>
        <div className="panel" style={{ padding: 10 }}>
          <div className="muted small">Payload Bytes</div>
          <div className="mono" style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>
            {formatBytesCompact(stats.totalReqBytes + stats.totalRespBytes)}
          </div>
        </div>
        <div className="panel" style={{ padding: 10 }}>
          <div className="muted small">Avg / P95 RTT</div>
          <div className="mono" style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>
            {stats.avgDurationMs} / {stats.p95DurationMs} ms
          </div>
        </div>
      </div>

      {stats.totalRequests === 0 ? (
        <div className="panel blank" style={{ padding: 32 }}>
          <p>Capture some HTTP traffic first to view traffic distribution, error rates, latency histograms, and top hosts.</p>
        </div>
      ) : (
        <>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
              gap: 10,
            }}
          >
            <section className="panel" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 6 }}>
              <strong style={{ fontSize: 12.5, marginBottom: 4 }}>Requests by Tool</strong>
              {stats.byTool.map((b) => (
                <BarRow
                  key={b.label}
                  label={b.label === "Repeater" ? "Replay" : b.label}
                  count={b.count}
                  pct={b.pct}
                  onClick={() => onFilterByTool(b.label as LoggerTool)}
                />
              ))}
            </section>

            <section className="panel" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 6 }}>
              <strong style={{ fontSize: 12.5, marginBottom: 4 }}>Response Status Classes</strong>
              {stats.byStatusClass.map((b) => (
                <BarRow
                  key={b.label}
                  label={b.label}
                  count={b.count}
                  pct={b.pct}
                  color={b.color}
                  onClick={
                    b.label === "2xx" || b.label === "3xx" || b.label === "4xx" || b.label === "5xx"
                      ? () => onFilterByStatusClass(b.label as "2xx" | "3xx" | "4xx" | "5xx")
                      : undefined
                  }
                />
              ))}
            </section>

            <section className="panel" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 6 }}>
              <strong style={{ fontSize: 12.5, marginBottom: 4 }}>Content / MIME Distribution</strong>
              {stats.byMime.map((b) => (
                <BarRow key={b.label} label={b.label} count={b.count} pct={b.pct} />
              ))}
            </section>

            <section className="panel" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 6 }}>
              <strong style={{ fontSize: 12.5, marginBottom: 4 }}>Response Time Distribution</strong>
              {stats.latencyBuckets.map((b) => (
                <BarRow key={b.label} label={b.label} count={b.count} pct={b.pct} color="#06b6d4" />
              ))}
            </section>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))",
              gap: 10,
            }}
          >
            <section className="panel" style={{ padding: 0, overflow: "hidden" }}>
              <div style={{ padding: "8px 10px", borderBottom: "1px solid var(--border)", fontWeight: 600, fontSize: 12.5 }}>
                Top Hosts
              </div>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                <thead>
                  <tr style={{ borderBottom: "1px solid var(--border)", background: "var(--panel-2)", textAlign: "left" }}>
                    <th style={{ padding: "6px 10px" }}>Host</th>
                    <th style={{ padding: "6px 10px", textAlign: "right" }}>Reqs</th>
                    <th style={{ padding: "6px 10px", textAlign: "right" }}>Errors</th>
                    <th style={{ padding: "6px 10px", textAlign: "right" }}>Avg RTT</th>
                    <th style={{ padding: "6px 10px", textAlign: "right" }}>Bytes</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.topHosts.map((h) => (
                    <tr
                      key={h.host}
                      onClick={() => onFilterByHost(h.host)}
                      style={{ borderBottom: "1px solid var(--border)", cursor: "pointer" }}
                      title="Click to filter Logs to this host"
                    >
                      <td style={{ padding: "6px 10px", maxWidth: 200 }} className="mono ellipsis">
                        {h.host}
                      </td>
                      <td style={{ padding: "6px 10px", textAlign: "right" }} className="mono">
                        {h.count}
                      </td>
                      <td style={{ padding: "6px 10px", textAlign: "right", color: h.errors > 0 ? "#d97706" : undefined }} className="mono">
                        {h.errors}
                      </td>
                      <td style={{ padding: "6px 10px", textAlign: "right" }} className="mono muted">
                        {h.avgMs} ms
                      </td>
                      <td style={{ padding: "6px 10px", textAlign: "right" }} className="mono muted">
                        {formatBytesCompact(h.bytes)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="panel" style={{ padding: 0, overflow: "hidden" }}>
              <div style={{ padding: "8px 10px", borderBottom: "1px solid var(--border)", fontWeight: 600, fontSize: 12.5 }}>
                Slowest Endpoints
              </div>
              {stats.slowestEntries.length === 0 ? (
                <div className="muted small" style={{ padding: 14 }}>No latency timings recorded yet.</div>
              ) : (
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid var(--border)", background: "var(--panel-2)", textAlign: "left" }}>
                      <th style={{ padding: "6px 10px", textAlign: "right", width: 54 }}>#</th>
                      <th style={{ padding: "6px 10px", width: 58 }}>Method</th>
                      <th style={{ padding: "6px 10px" }}>Endpoint</th>
                      <th style={{ padding: "6px 10px", textAlign: "right", width: 58 }}>Status</th>
                      <th style={{ padding: "6px 10px", textAlign: "right", width: 78 }}>RTT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.slowestEntries.map((s) => (
                      <tr
                        key={s.id}
                        onClick={() => onSelectEntry(s.id)}
                        style={{ borderBottom: "1px solid var(--border)", cursor: "pointer" }}
                        title="Click to inspect entry in Logs"
                      >
                        <td style={{ padding: "6px 10px", textAlign: "right" }} className="mono">
                          {s.id}
                        </td>
                        <td style={{ padding: "6px 10px" }} className="method">
                          {s.method}
                        </td>
                        <td style={{ padding: "6px 10px", maxWidth: 230 }} className="mono ellipsis">
                          {s.host}
                          {s.path}
                        </td>
                        <td style={{ padding: "6px 10px", textAlign: "right" }} className="mono">
                          {s.status || "—"}
                        </td>
                        <td style={{ padding: "6px 10px", textAlign: "right" }} className="mono">
                          {s.durationMs} ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

// =====================================================================
// 5. Options, Session Import/Export & Elasticsearch Integration ("Options")
// =====================================================================

export function LoggerOptionsPanel({
  options,
  allEntries,
  filteredEntries,
  customColumns,
  onToast,
}: {
  options: LoggerOptions;
  allEntries: readonly LoggerEntry[];
  filteredEntries: readonly LoggerEntry[];
  customColumns: readonly LoggerCustomColumn[];
  onToast: (msg: string) => void;
}) {
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [exportScope, setExportScope] = useState<"filtered" | "all">("filtered");
  // Keep Elasticsearch auth header in volatile React state so credentials never touch localStorage
  const [esAuthHeader, setEsAuthHeader] = useState("");
  const [esPushing, setEsPushing] = useState(false);
  const [esStatus, setEsStatus] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const exportTarget = exportScope === "all" ? allEntries : filteredEntries;

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const res = importLoggerSessionJson(text, importMode);
      if (res.error) {
        onToast(`Import failed: ${res.error}`);
      } else {
        onToast(
          `Imported ${res.importedEntries} entries, ${res.importedRules} highlight rules, and ${res.importedColumns} custom columns (${importMode}).`,
        );
      }
    } catch {
      onToast("Failed to read Logger JSON file.");
    }
  };

  const handlePushElasticsearch = async () => {
    if (!exportTarget.length) {
      onToast("No log entries selected to push.");
      return;
    }
    const base = options.elasticsearchUrl.trim().replace(/\/+$/, "");
    if (!/^https?:\/\//i.test(base)) {
      setEsStatus("Invalid Elasticsearch URL (must begin with http:// or https://).");
      return;
    }
    const ndjson = buildElasticsearchBulkNdjson(
      exportTarget,
      options.elasticsearchIndex,
      customColumns,
      options.exportIncludeBodies,
    );
    setEsPushing(true);
    setEsStatus(null);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/x-ndjson",
      };
      if (esAuthHeader.trim()) {
        headers.Authorization = esAuthHeader.trim();
      }
      const resp = await fetch(`${base}/_bulk`, {
        method: "POST",
        headers,
        body: ndjson,
      });
      if (!resp.ok) {
        const txt = await resp.text().catch(() => "");
        setEsStatus(`HTTP ${resp.status}: ${txt.slice(0, 180) || resp.statusText}`);
      } else {
        const body = (await resp.json().catch(() => null)) as { errors?: boolean; items?: unknown[] } | null;
        if (body?.errors) {
          setEsStatus(`Bulk request completed with some item errors (${exportTarget.length} sent).`);
        } else {
          setEsStatus(`Indexed ${exportTarget.length} log entries into "${options.elasticsearchIndex}".`);
          onToast(`Pushed ${exportTarget.length} entries to Elasticsearch.`);
        }
      }
    } catch (err: any) {
      setEsStatus(`Network/CORS error pushing to ${base}: ${err?.message ?? String(err)}. You can download the _bulk NDJSON below and curl it directly.`);
    } finally {
      setEsPushing(false);
    }
  };

  return (
    <div className="col fill" style={{ padding: 12, gap: 12, overflow: "auto" }}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
          gap: 12,
          alignItems: "start",
        }}
      >
        {/* Capture & Table Options */}
        <section className="panel" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
          <strong style={{ fontSize: 13 }}>Capture & Table Behavior</strong>
          <label className="check">
            <input
              type="checkbox"
              checked={options.deduplicateRequests}
              onChange={(e) => setLoggerOptions({ deduplicateRequests: e.target.checked })}
            />
            <span>Deduplicate identical requests (skip exact Method + Host + Path + Query + Body duplicates)</span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={options.autoScrollLatest}
              onChange={(e) => setLoggerOptions({ autoScrollLatest: e.target.checked })}
            />
            <span>Auto-scroll table as new log entries arrive</span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={options.exportIncludeBodies}
              onChange={(e) => setLoggerOptions({ exportIncludeBodies: e.target.checked })}
            />
            <span>Include raw HTTP requests & responses in JSONL and Elasticsearch exports</span>
          </label>
        </section>

        {/* Export & Session Import */}
        <section className="panel" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <strong style={{ fontSize: 13 }}>Export & Session Backup</strong>
            <select
              className="input small"
              value={exportScope}
              onChange={(e) => setExportScope(e.target.value as "filtered" | "all")}
            >
              <option value="filtered">Filtered view ({filteredEntries.length})</option>
              <option value="all">All captured ({allEntries.length})</option>
            </select>
          </div>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn small"
              disabled={exportTarget.length === 0}
              onClick={() => {
                downloadTextFile(
                  `brainproxy-logger-${Date.now()}.csv`,
                  exportLoggerEntriesCsv(exportTarget, customColumns),
                );
                onToast(`Exported ${exportTarget.length} entries to CSV (including Tags & Custom Columns).`);
              }}
            >
              Export CSV
            </button>
            <button
              type="button"
              className="btn small"
              disabled={exportTarget.length === 0}
              onClick={() => {
                downloadTextFile(
                  `brainproxy-logger-${Date.now()}.jsonl`,
                  exportLoggerEntriesJsonl(exportTarget, customColumns, options.exportIncludeBodies),
                );
                onToast(`Exported ${exportTarget.length} entries to JSONL.`);
              }}
            >
              Export JSONL
            </button>
            <button
              type="button"
              className="btn small"
              disabled={exportTarget.length === 0}
              onClick={() => {
                downloadTextFile(
                  `brainproxy-logger-${Date.now()}.md`,
                  exportLoggerEntriesMarkdown(exportTarget, customColumns),
                );
                onToast(`Exported ${exportTarget.length} entries as Markdown table.`);
              }}
            >
              Export Markdown
            </button>
          </div>

          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }} className="row" >
            <div className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <button
                type="button"
                className="btn small primary"
                onClick={() => {
                  downloadTextFile(`brainproxy-logger-session-${Date.now()}.json`, exportLoggerSessionJson());
                  onToast("Saved full Logger++ session (logs, rules, custom columns, scripts) to JSON.");
                }}
              >
                Export Session (.json)
              </button>
              <select
                className="input small"
                aria-label="Import mode"
                value={importMode}
                onChange={(e) => setImportMode(e.target.value as "merge" | "replace")}
              >
                <option value="merge">Import: Merge</option>
                <option value="replace">Import: Replace</option>
              </select>
              <button
                type="button"
                className="btn small"
                onClick={() => fileInputRef.current?.click()}
              >
                Import Session (.json)…
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                style={{ display: "none" }}
                onChange={handleImportFile}
              />
            </div>
          </div>
        </section>

        {/* Elasticsearch Integration */}
        <section className="panel" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10, gridColumn: "1 / -1" }}>
          <div>
            <strong style={{ fontSize: 13 }}>Elasticsearch Integration (_bulk NDJSON)</strong>
            <div className="muted small" style={{ marginTop: 2 }}>
              Stream captured HTTP logs + custom extracted columns directly to an Elasticsearch / OpenSearch endpoint or export ready-to-ingest <code>_bulk</code> NDJSON.
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1.4fr 1fr 1.2fr",
              gap: 10,
            }}
          >
            <div>
              <label className="label" htmlFor="lpp-es-url">Elasticsearch Base URL</label>
              <input
                id="lpp-es-url"
                type="text"
                className="input small mono"
                value={options.elasticsearchUrl}
                onChange={(e) => setLoggerOptions({ elasticsearchUrl: e.target.value })}
                placeholder="http://localhost:9200"
              />
            </div>
            <div>
              <label className="label" htmlFor="lpp-es-idx">Index Name</label>
              <input
                id="lpp-es-idx"
                type="text"
                className="input small mono"
                value={options.elasticsearchIndex}
                onChange={(e) => setLoggerOptions({ elasticsearchIndex: e.target.value })}
                placeholder="brainproxy-logger"
              />
            </div>
            <div>
              <label className="label" htmlFor="lpp-es-auth">Authorization Header (session-only, optional)</label>
              <input
                id="lpp-es-auth"
                type="password"
                className="input small mono"
                value={esAuthHeader}
                onChange={(e) => setEsAuthHeader(e.target.value)}
                placeholder="ApiKey … or Bearer …"
              />
            </div>
          </div>

          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button
              type="button"
              className="btn small primary"
              disabled={esPushing || exportTarget.length === 0}
              onClick={() => void handlePushElasticsearch()}
            >
              {esPushing ? "Pushing…" : `Push ${exportTarget.length} Entries to Elasticsearch`}
            </button>
            <button
              type="button"
              className="btn small"
              disabled={exportTarget.length === 0}
              onClick={() => {
                const ndjson = buildElasticsearchBulkNdjson(
                  exportTarget,
                  options.elasticsearchIndex,
                  customColumns,
                  options.exportIncludeBodies,
                );
                downloadTextFile(`brainproxy-es-bulk-${Date.now()}.ndjson`, ndjson);
                onToast(`Downloaded _bulk NDJSON (${exportTarget.length} docs).`);
              }}
            >
              Download _bulk NDJSON
            </button>
            <button
              type="button"
              className="btn small"
              disabled={exportTarget.length === 0}
              onClick={() => {
                const ndjson = buildElasticsearchBulkNdjson(
                  exportTarget,
                  options.elasticsearchIndex,
                  customColumns,
                  options.exportIncludeBodies,
                );
                void navigator.clipboard?.writeText(ndjson).then(() =>
                  onToast(`Copied _bulk NDJSON (${exportTarget.length} docs).`),
                );
              }}
            >
              Copy _bulk NDJSON
            </button>
          </div>
          {esStatus && (
            <div className="small muted" style={{ paddingTop: 2 }}>
              {esStatus}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
