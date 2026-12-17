import { useState, useSyncExternalStore } from "react";
import {
  ParamMinerConfig,
  DEFAULT_PARAM_MINER_CONFIG,
  ParamMinerMode,
} from "./paramMinerEngine";
import {
  getCatalogSnapshot,
  setInbuiltEnabled,
  subscribeCatalog,
} from "./paramMinerCatalog";

interface ParamMinerDialogProps {
  mode: ParamMinerMode;
  targetUrl: string;
  initialConfig?: ParamMinerConfig;
  submitLabel?: string;
  onStart: (config: ParamMinerConfig) => void;
  onCancel: () => void;
  showDialogPreference: boolean;
  onToggleShowDialogPreference: (show: boolean) => void;
}

export function ParamMinerDialog({
  mode,
  targetUrl,
  initialConfig,
  submitLabel = "OK",
  onStart,
  onCancel,
  showDialogPreference,
  onToggleShowDialogPreference,
}: ParamMinerDialogProps) {
  const catalog = useSyncExternalStore(subscribeCatalog, getCatalogSnapshot, getCatalogSnapshot);
  const [config, setConfig] = useState<ParamMinerConfig>(() => ({
    ...DEFAULT_PARAM_MINER_CONFIG,
    ...(initialConfig ?? {}),
    useBasicWordlist: catalog.inbuiltEnabled,
    lowercaseHeaders:
      initialConfig?.lowercaseHeaders ?? (mode === "Guess headers" || mode === "Guess everything!"),
  }));

  const update = <K extends keyof ParamMinerConfig>(key: K, val: ParamMinerConfig[K]) => {
    setConfig((prev) => ({ ...prev, [key]: val }));
  };

  const handleReset = () => {
    setConfig({ ...DEFAULT_PARAM_MINER_CONFIG, useBasicWordlist: catalog.inbuiltEnabled });
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Param Miner ${mode} Attack Settings`}
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(0, 0, 0, 0.72)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 9999,
        padding: 16,
      }}
    >
      <div
        className="modal-box"
        style={{
          width: 1040,
          maxWidth: "96vw",
          maxHeight: "92vh",
          backgroundColor: "var(--panel, #1e222b)",
          color: "var(--text, #e2e8f0)",
          borderRadius: 8,
          border: "1px solid var(--border, #333948)",
          display: "flex",
          flexDirection: "column",
          boxShadow: "0 12px 36px rgba(0,0,0,0.5)",
          overflow: "hidden",
          fontSize: 12,
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: "10px 16px",
            borderBottom: "1px solid var(--border, #333948)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "var(--panel-2, #171a21)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 14 }}>⛏️</span>
            <strong>Param Miner — {mode} Attack Settings</strong>
            <span
              style={{
                fontSize: 11,
                color: "var(--muted, #94a3b8)",
                maxWidth: 400,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
              title={targetUrl}
            >
              ({targetUrl})
            </span>
          </div>
          <button
            className="icon-btn"
            onClick={onCancel}
            title="Close"
            style={{
              background: "none",
              border: "none",
              color: "var(--muted, #94a3b8)",
              cursor: "pointer",
              fontSize: 14,
            }}
          >
            ✕
          </button>
        </div>

        {/* 3-Column Settings Grid */}
        <div
          style={{
            padding: "16px 20px",
            overflowY: "auto",
            display: "grid",
            gridTemplateColumns: "repeat(3, 1fr)",
            gap: "14px 20px",
            maxHeight: "calc(92vh - 120px)",
            alignItems: "start",
          }}
        >
          {/* ================= COLUMN 1 ================= */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {/* per-thread throttle */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label style={{ color: "var(--text, #e2e8f0)", fontSize: 12 }}>per-thread throttle:</label>
              <input
                type="number"
                className="input"
                value={config.perThreadThrottle}
                onChange={(e) => update("perThreadThrottle", Number(e.target.value))}
                style={{ width: 80, padding: "3px 6px", fontSize: 11, textAlign: "right" }}
              />
            </div>

            {/* live scan */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>live scan:</span>
              <input type="checkbox" checked={config.liveScan} onChange={(e) => update("liveScan", e.target.checked)} />
            </label>

            {/* key path */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>key path:</span>
              <input type="checkbox" checked={config.keyPath} onChange={(e) => update("keyPath", e.target.checked)} />
            </label>

            {/* key server */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>key server:</span>
              <input type="checkbox" checked={config.keyServer} onChange={(e) => update("keyServer", e.target.checked)} />
            </label>

            {/* filter */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>filter:</label>
              <input
                type="text"
                className="input"
                value={config.filter}
                onChange={(e) => update("filter", e.target.value)}
                style={{ width: 140, padding: "3px 6px", fontSize: 11 }}
              />
            </div>

            {/* filter HTTP */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>filter HTTP:</span>
              <input type="checkbox" checked={config.filterHttp} onChange={(e) => update("filterHttp", e.target.checked)} />
            </label>

            {/* flag new domains */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>flag new domains:</span>
              <input type="checkbox" checked={config.flagNewDomains} onChange={(e) => update("flagNewDomains", e.target.checked)} />
            </label>

            {/* require consistent evidence */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>require consistent evidence:</span>
              <input type="checkbox" checked={config.requireConsistentEvidence} onChange={(e) => update("requireConsistentEvidence", e.target.checked)} />
            </label>

            {/* quantitative confirmations */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>quantitative confirmations:</label>
              <input
                type="number"
                className="input"
                value={config.quantitativeConfirmations}
                onChange={(e) => update("quantitativeConfirmations", Number(e.target.value))}
                style={{ width: 80, padding: "3px 6px", fontSize: 11, textAlign: "right" }}
              />
            </div>

            {/* include path in cachebusters */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>include path in cachebusters:</span>
              <input type="checkbox" checked={config.includePathInCachebusters} onChange={(e) => update("includePathInCachebusters", e.target.checked)} />
            </label>

            {/* custom header cachebuster */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>custom header cachebuster:</label>
              <input
                type="text"
                className="input"
                value={config.customHeaderCachebuster}
                placeholder="X-Cache-Buster"
                onChange={(e) => update("customHeaderCachebuster", e.target.value)}
                style={{ width: 140, padding: "3px 6px", fontSize: 11 }}
              />
            </div>

            {/* only report unique params */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>only report unique params:</span>
              <input type="checkbox" checked={config.onlyReportUniqueParams} onChange={(e) => update("onlyReportUniqueParams", e.target.checked)} />
            </label>

            {/* request */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>request:</span>
              <input type="checkbox" checked={config.request} onChange={(e) => update("request", e.target.checked)} />
            </label>

            {/* use assetnote params */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>use assetnote params:</span>
              <input type="checkbox" checked={config.useAssetnoteParams} onChange={(e) => update("useAssetnoteParams", e.target.checked)} />
            </label>

            {/* bruteforce */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>bruteforce:</span>
              <input type="checkbox" checked={config.bruteforce} onChange={(e) => update("bruteforce", e.target.checked)} />
            </label>

            {/* max one per host */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>max one per host:</span>
              <input type="checkbox" checked={config.maxOnePerHost} onChange={(e) => update("maxOnePerHost", e.target.checked)} />
            </label>

            {/* probe header transformations */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>probe header transformations:</span>
              <input type="checkbox" checked={config.probeHeaderTransformations} onChange={(e) => update("probeHeaderTransformations", e.target.checked)} />
            </label>

            {/* carpet bomb */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>carpet bomb:</span>
              <input type="checkbox" checked={config.carpetBomb} onChange={(e) => update("carpetBomb", e.target.checked)} />
            </label>

            {/* identify smuggle mutations */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>identify smuggle mutations:</span>
              <input type="checkbox" checked={config.identifySmuggleMutations} onChange={(e) => update("identifySmuggleMutations", e.target.checked)} />
            </label>

            {/* rotation increment */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>rotation increment:</label>
              <input
                type="number"
                className="input"
                value={config.rotationIncrement}
                onChange={(e) => update("rotationIncrement", Number(e.target.value))}
                style={{ width: 80, padding: "3px 6px", fontSize: 11, textAlign: "right" }}
              />
            </div>

            {/* max param length */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>max param length:</label>
              <input
                type="number"
                className="input"
                value={config.maxParamLength}
                onChange={(e) => update("maxParamLength", Number(e.target.value))}
                style={{ width: 80, padding: "3px 6px", fontSize: 11, textAlign: "right" }}
              />
            </div>

            {/* name in issue */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>name in issue:</span>
              <input type="checkbox" checked={config.nameInIssue} onChange={(e) => update("nameInIssue", e.target.checked)} />
            </label>

            {/* poison only */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>poison only:</span>
              <input type="checkbox" checked={config.poisonOnly} onChange={(e) => update("poisonOnly", e.target.checked)} />
            </label>

            {/* baseline size */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>baseline size:</label>
              <input
                type="number"
                className="input"
                value={config.baselineSize}
                onChange={(e) => update("baselineSize", Number(e.target.value))}
                style={{ width: 80, padding: "3px 6px", fontSize: 11, textAlign: "right" }}
              />
            </div>
          </div>

          {/* ================= COLUMN 2 ================= */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {/* thread pool size */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label style={{ color: "var(--accent, #38bdf8)" }}>thread pool size:</label>
              <input
                type="number"
                className="input"
                value={config.threadPoolSize}
                onChange={(e) => update("threadPoolSize", Number(e.target.value))}
                style={{ width: 80, padding: "3px 6px", fontSize: 11, textAlign: "right" }}
              />
            </div>

            {/* use key */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>use key:</span>
              <input type="checkbox" checked={config.useKey} onChange={(e) => update("useKey", e.target.checked)} />
            </label>

            {/* key status */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>key status:</span>
              <input type="checkbox" checked={config.keyStatus} onChange={(e) => update("keyStatus", e.target.checked)} />
            </label>

            {/* key input name */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>key input name:</span>
              <input type="checkbox" checked={config.keyInputName} onChange={(e) => update("keyInputName", e.target.checked)} />
            </label>

            {/* mimetype-filter */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>mimetype-filter:</label>
              <input
                type="text"
                className="input"
                value={config.mimetypeFilter}
                onChange={(e) => update("mimetypeFilter", e.target.value)}
                style={{ width: 140, padding: "3px 6px", fontSize: 11 }}
              />
            </div>

            {/* skip vulnerable hosts */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>skip vulnerable hosts:</span>
              <input type="checkbox" checked={config.skipVulnerableHosts} onChange={(e) => update("skipVulnerableHosts", e.target.checked)} />
            </label>

            {/* report to organizer */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>report to organizer:</span>
              <input type="checkbox" checked={config.reportToOrganizer} onChange={(e) => update("reportToOrganizer", e.target.checked)} />
            </label>

            {/* quantile factor */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>quantile factor:</label>
              <input
                type="number"
                className="input"
                value={config.quantileFactor}
                onChange={(e) => update("quantileFactor", Number(e.target.value))}
                style={{ width: 80, padding: "3px 6px", fontSize: 11, textAlign: "right" }}
              />
            </div>

            {/* include query-param in cachebusters */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span style={{ color: "var(--accent, #38bdf8)" }}>include query-param in cachebusters:</span>
              <input type="checkbox" checked={config.includeQueryParamInCachebusters} onChange={(e) => update("includeQueryParamInCachebusters", e.target.checked)} />
            </label>

            {/* include via in cachebusters */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span style={{ color: "var(--accent, #38bdf8)" }}>include via in cachebusters:</span>
              <input type="checkbox" checked={config.includeViaInCachebusters} onChange={(e) => update("includeViaInCachebusters", e.target.checked)} />
            </label>

            {/* learn observed words */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>learn observed words:</span>
              <input type="checkbox" checked={config.learnObservedWords} onChange={(e) => update("learnObservedWords", e.target.checked)} />
            </label>

            {/* response-headers */}
            <label
              style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}
              title="Extract words from the target response headers, and use these to guess params"
            >
              <span>response-headers:</span>
              <input type="checkbox" checked={config.responseHeaders} onChange={(e) => update("responseHeaders", e.target.checked)} />
            </label>

            {/* use basic wordlist (synced with Wordlist Catalog Inbuilt toggle) */}
            <label
              style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}
              title="Synced with Wordlist Catalog › Inbuilt Wordlist toggle"
            >
              <span style={{ color: "var(--accent, #38bdf8)" }}>use basic wordlist:</span>
              <input
                type="checkbox"
                checked={catalog.inbuiltEnabled}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setInbuiltEnabled(checked);
                  update("useBasicWordlist", checked);
                }}
              />
            </label>

            {/* use custom wordlist (reflects Wordlist Catalog Global / Program / GAP toggles) */}
            <label
              style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}
              title="Controlled by Wordlist Catalog toggles (Global Custom, Program Custom, JS Recon GAP)"
            >
              <span style={{ color: "var(--accent, #38bdf8)" }}>use custom wordlist:</span>
              <input
                type="checkbox"
                checked={
                  config.useCustomWordlist &&
                  (catalog.globalCustom.enabled || catalog.programCustom.enabled || catalog.gap.enabled)
                }
                onChange={(e) => update("useCustomWordlist", e.target.checked)}
              />
            </label>

            {/* skip uncacheable */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>skip uncacheable:</span>
              <input type="checkbox" checked={config.skipUncacheable} onChange={(e) => update("skipUncacheable", e.target.checked)} />
            </label>

            {/* max one per host+status */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>max one per host+status:</span>
              <input type="checkbox" checked={config.maxOnePerHostStatus} onChange={(e) => update("maxOnePerHostStatus", e.target.checked)} />
            </label>

            {/* scan identified params */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>scan identified params:</span>
              <input type="checkbox" checked={config.scanIdentifiedParams} onChange={(e) => update("scanIdentifiedParams", e.target.checked)} />
            </label>

            {/* try cache poison */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span style={{ color: "var(--warn, #f59e0b)" }}>try cache poison:</span>
              <input type="checkbox" checked={config.tryCachePoison} onChange={(e) => update("tryCachePoison", e.target.checked)} />
            </label>

            {/* try _ bypass */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>try _ bypass:</span>
              <input type="checkbox" checked={config.tryUnderscoreBypass} onChange={(e) => update("tryUnderscoreBypass", e.target.checked)} />
            </label>

            {/* force bucketsize */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>force bucketsize:</label>
              <input
                type="number"
                className="input"
                value={config.forceBucketsize}
                onChange={(e) => update("forceBucketsize", Number(e.target.value))}
                style={{ width: 80, padding: "3px 6px", fontSize: 11, textAlign: "right" }}
              />
            </div>

            {/* lowercase headers */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>lowercase headers:</span>
              <input type="checkbox" checked={config.lowercaseHeaders} onChange={(e) => update("lowercaseHeaders", e.target.checked)} />
            </label>

            {/* canary */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>canary:</label>
              <input
                type="text"
                className="input"
                value={config.canary}
                onChange={(e) => update("canary", e.target.value)}
                style={{ width: 140, padding: "3px 6px", fontSize: 11 }}
              />
            </div>

            {/* tunnelling retry count */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>tunnelling retry count:</label>
              <input
                type="number"
                className="input"
                value={config.tunnellingRetryCount}
                onChange={(e) => update("tunnellingRetryCount", Number(e.target.value))}
                style={{ width: 80, padding: "3px 6px", fontSize: 11, textAlign: "right" }}
              />
            </div>
          </div>

          {/* ================= COLUMN 3 ================= */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {/* infinite scan */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>infinite scan:</span>
              <input type="checkbox" checked={config.infiniteScan} onChange={(e) => update("infiniteScan", e.target.checked)} />
            </label>

            {/* key method */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>key method:</span>
              <input type="checkbox" checked={config.keyMethod} onChange={(e) => update("keyMethod", e.target.checked)} />
            </label>

            {/* key content-type */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>key content-type:</span>
              <input type="checkbox" checked={config.keyContentType} onChange={(e) => update("keyContentType", e.target.checked)} />
            </label>

            {/* key header names */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>key header names:</span>
              <input type="checkbox" checked={config.keyHeaderNames} onChange={(e) => update("keyHeaderNames", e.target.checked)} />
            </label>

            {/* resp-filter */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>resp-filter:</label>
              <input
                type="text"
                className="input"
                value={config.respFilter}
                onChange={(e) => update("respFilter", e.target.value)}
                style={{ width: 140, padding: "3px 6px", fontSize: 11 }}
              />
            </div>

            {/* skip flagged hosts */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>skip flagged hosts:</span>
              <input type="checkbox" checked={config.skipFlaggedHosts} onChange={(e) => update("skipFlaggedHosts", e.target.checked)} />
            </label>

            {/* confirmations */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>confirmations:</label>
              <input
                type="number"
                className="input"
                value={config.confirmations}
                onChange={(e) => update("confirmations", Number(e.target.value))}
                style={{ width: 80, padding: "3px 6px", fontSize: 11, textAlign: "right" }}
              />
            </div>

            {/* quantitative diff keys */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>quantitative diff keys:</label>
              <input
                type="text"
                className="input"
                value={config.quantitativeDiffKeys}
                onChange={(e) => update("quantitativeDiffKeys", e.target.value)}
                style={{ width: 100, padding: "3px 6px", fontSize: 11 }}
              />
            </div>

            {/* include origin in cachebusters */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span style={{ color: "var(--accent, #38bdf8)" }}>include origin in cachebusters:</span>
              <input type="checkbox" checked={config.includeOriginInCachebusters} onChange={(e) => update("includeOriginInCachebusters", e.target.checked)} />
            </label>

            {/* misc header cachebusters */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>misc header cachebusters:</span>
              <input type="checkbox" checked={config.miscHeaderCachebusters} onChange={(e) => update("miscHeaderCachebusters", e.target.checked)} />
            </label>

            {/* skip boring words */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>skip boring words:</span>
              <input type="checkbox" checked={config.skipBoringWords} onChange={(e) => update("skipBoringWords", e.target.checked)} />
            </label>

            {/* response-body */}
            <label
              style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}
              title="Extract words from the target response body, and use these to guess params"
            >
              <span>response-body:</span>
              <input type="checkbox" checked={config.responseBody} onChange={(e) => update("responseBody", e.target.checked)} />
            </label>

            {/* use bonus wordlist */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>use bonus wordlist:</span>
              <input type="checkbox" checked={config.useBonusWordlist} onChange={(e) => update("useBonusWordlist", e.target.checked)} />
            </label>

            {/* custom wordlist path */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>custom wordlist path:</label>
              <input
                type="text"
                className="input"
                value={config.customWordlistPath}
                placeholder="/path/to/params.txt"
                onChange={(e) => update("customWordlistPath", e.target.value)}
                style={{ width: 140, padding: "3px 6px", fontSize: 11 }}
              />
            </div>

            {/* dynamic keyload */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>dynamic keyload:</span>
              <input type="checkbox" checked={config.dynamicKeyload} onChange={(e) => update("dynamicKeyload", e.target.checked)} />
            </label>

            {/* probe identified params */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>probe identified params:</span>
              <input type="checkbox" checked={config.probeIdentifiedParams} onChange={(e) => update("probeIdentifiedParams", e.target.checked)} />
            </label>

            {/* fuzz detect */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>fuzz detect:</span>
              <input type="checkbox" checked={config.fuzzDetect} onChange={(e) => update("fuzzDetect", e.target.checked)} />
            </label>

            {/* twitchy cache poison */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>twitchy cache poison:</span>
              <input type="checkbox" checked={config.twitchyCachePoison} onChange={(e) => update("twitchyCachePoison", e.target.checked)} />
            </label>

            {/* rotation interval */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>rotation interval:</label>
              <input
                type="number"
                className="input"
                value={config.rotationInterval}
                onChange={(e) => update("rotationInterval", Number(e.target.value))}
                style={{ width: 80, padding: "3px 6px", fontSize: 11, textAlign: "right" }}
              />
            </div>

            {/* max bucketsize */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>max bucketsize:</label>
              <input
                type="number"
                className="input"
                value={config.maxBucketsize}
                onChange={(e) => update("maxBucketsize", Number(e.target.value))}
                style={{ width: 80, padding: "3px 6px", fontSize: 11, textAlign: "right" }}
              />
            </div>

            {/* include Hyphenated-Pascal-Case headers */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>include Hyphenated-Pascal-Case headers:</span>
              <input type="checkbox" checked={config.includeHyphenatedPascalCaseHeaders} onChange={(e) => update("includeHyphenatedPascalCaseHeaders", e.target.checked)} />
            </label>

            {/* force canary */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label>force canary:</label>
              <input
                type="text"
                className="input"
                value={config.forceCanary}
                onChange={(e) => update("forceCanary", e.target.value)}
                style={{ width: 140, padding: "3px 6px", fontSize: 11 }}
              />
            </div>

            {/* abort on tunnel failure */}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
              <span>abort on tunnel failure:</span>
              <input type="checkbox" checked={config.abortOnTunnelFailure} onChange={(e) => update("abortOnTunnelFailure", e.target.checked)} />
            </label>
          </div>
        </div>

        {/* Footer Actions */}
        <div
          style={{
            padding: "12px 20px",
            borderTop: "1px solid var(--border, #333948)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "var(--panel-2, #171a21)",
          }}
        >
          {/* User Requested Optional Setting */}
          <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 12, userSelect: "none" }}>
            <input
              type="checkbox"
              checked={showDialogPreference}
              onChange={(e) => onToggleShowDialogPreference(e.target.checked)}
            />
            <span style={{ color: "var(--muted, #94a3b8)" }}>
              Always show this attack settings popup before mining
            </span>
          </label>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button
              className="btn"
              onClick={handleReset}
              style={{ fontSize: 12, padding: "6px 12px" }}
            >
              Reset Visible Settings
            </button>
            <button
              className="btn primary"
              onClick={() => onStart({ ...config, useBasicWordlist: catalog.inbuiltEnabled })}
              style={{ fontSize: 12, padding: "6px 20px", fontWeight: 600 }}
            >
              {submitLabel}
            </button>
            <button
              className="btn"
              onClick={onCancel}
              style={{ fontSize: 12, padding: "6px 14px" }}
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
