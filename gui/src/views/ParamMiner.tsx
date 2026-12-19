import { useState, useEffect, useRef, useSyncExternalStore, type ChangeEvent } from "react";
import { cancelCli, run } from "../api";
import { useApp } from "../store";
import {
  ParamMinerConfig,
  ParamMinerMode,
  PORT_SWIGGER_RESOURCES,
  DiscoveredItem,
  buildSequentialWordlistStages,
  getActiveCanary,
  harvestWordsFromText,
  parseProbeTarget,
} from "./paramMinerEngine";
import {
  clearGlobalCustomFile,
  clearProgramCustomFile,
  getCatalogSnapshot,
  getCatalogTotalActiveCount,
  getGapParamsForProject,
  getProgramCustomWords,
  loadGlobalCustomWords,
  loadProgramCustomForProject,
  loadSavedAttackConfig,
  refreshGapParams,
  saveAttackConfig,
  saveGlobalCustomFile,
  saveProgramCustomFile,
  setGapEnabled,
  setGlobalCustomEnabled,
  setInbuiltEnabled,
  setProgramCustomEnabled,
  subscribeCatalog,
} from "./paramMinerCatalog";
import {
  analyzeProbeAgainstBaseline,
  buildBaselineProfile,
  buildMultiParamProbeRequest,
  decodeSendResponse,
  getEffectiveBucketSize,
  getEffectiveWorkerCount,
  makeCanaryToken,
  shouldAttachCachebuster,
  type ProbeHttpResponse,
  type ProbeParamEntry,
} from "./paramMinerProber";
import { recordLoggerEntry } from "./loggerStore";
import { ParamMinerDialog } from "./ParamMinerDialog";

function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "3px 8px",
        borderRadius: 999,
        border: `1px solid ${checked ? "var(--accent, #38bdf8)" : "var(--border, #334155)"}`,
        background: checked ? "rgba(56, 189, 248, 0.16)" : "var(--panel, #171a22)",
        color: checked ? "var(--accent, #38bdf8)" : "var(--muted, #94a3b8)",
        fontSize: 11,
        fontWeight: 600,
        cursor: "pointer",
        userSelect: "none",
      }}
    >
      <span
        style={{
          width: 8,
          height: 8,
          borderRadius: "50%",
          background: checked ? "var(--accent, #38bdf8)" : "var(--muted, #64748b)",
        }}
      />
      <span>{checked ? "ON" : "OFF"}</span>
    </button>
  );
}

export function ParamMinerView() {
  const app = useApp();
  const catalog = useSyncExternalStore(subscribeCatalog, getCatalogSnapshot, getCatalogSnapshot);

  // Active/last target launched via Send to › Param Miner
  const [activeTarget, setActiveTarget] = useState<{
    url: string;
    method: string;
    mode: ParamMinerMode;
    rawRequest: string;
  } | null>(null);

  // Mining Engine Configuration (persisted across Send to launches)
  const [currentConfig, setCurrentConfig] = useState<ParamMinerConfig>(() => loadSavedAttackConfig());
  const [loadingGap, setLoadingGap] = useState(false);
  const [loadingGlobalFile, setLoadingGlobalFile] = useState(false);
  const [loadingProgramFile, setLoadingProgramFile] = useState(false);

  // Settings Modals
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [showWordlistModal, setShowWordlistModal] = useState(false);

  // Mining Runtime State
  const [mining, setMining] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [statusText, setStatusText] = useState("Idle — right-click any request and choose Send to › Param Miner");
  const [activeStageLabel, setActiveStageLabel] = useState<string | null>(null);
  const [progress, setProgress] = useState({ current: 0, total: 0, activeBucket: 0, speedReqPerSec: 0 });
  const [discovered, setDiscovered] = useState<DiscoveredItem[]>([]);
  const [baselineInfo, setBaselineInfo] = useState<{ status: number; length: number; timeMs: number } | null>(null);

  // Selected item for Request/Response Diff Inspector
  const [selectedItem, setSelectedItem] = useState<DiscoveredItem | null>(null);
  const [inspectorTab, setInspectorTab] = useState<"probe" | "baseline" | "diff">("diff");

  const runTokenRef = useRef(0);
  const abortRef = useRef(false);
  const pauseRef = useRef(false);
  const activeCallIdsRef = useRef<Set<string>>(new Set());
  const discoveredSeqRef = useRef(0);
  const globalFileInputRef = useRef<HTMLInputElement>(null);
  const programFileInputRef = useRef<HTMLInputElement>(null);

  // Load per-program custom wordlist metadata & JS Recon GAP parameter count on project change
  useEffect(() => {
    let cancelled = false;
    void loadProgramCustomForProject(app.project);

    setLoadingGap(true);
    refreshGapParams(app.project)
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingGap(false);
      });

    return () => {
      cancelled = true;
    };
  }, [app.project]);

  // Execute mining ONLY when triggered via Send to › Param Miner
  useEffect(() => {
    if (!app.paramMinerLaunchTrigger) return;
    const { mode, targetUrl, raw, targetOrigin, config } = app.paramMinerLaunchTrigger;
    const effectiveCfg = config ?? loadSavedAttackConfig();
    if (config) {
      setCurrentConfig(config);
      saveAttackConfig(config);
    }
    const parsed = parseProbeTarget(targetUrl, raw);
    setActiveTarget({
      url: parsed.url,
      method: parsed.method,
      mode,
      rawRequest: raw ?? "",
    });
    void startMiningWithParams(
      parsed.url,
      parsed.method,
      parsed.host,
      targetOrigin || parsed.origin,
      mode,
      raw ?? "",
      effectiveCfg,
    );
    return () => {
      runTokenRef.current++;
      abortRef.current = true;
      for (const cid of activeCallIdsRef.current) {
        void cancelCli(cid).catch(() => {});
      }
      activeCallIdsRef.current.clear();
    };
  }, [app.paramMinerLaunchTrigger?.key]);

  const handleGlobalFilePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setLoadingGlobalFile(true);
    try {
      const text = await file.text();
      const res = await saveGlobalCustomFile(file.name, text);
      if (res.count === 0) {
        app.toast(`'${file.name}' contained no valid wordlist entries.`, "error");
      } else {
        app.toast(`Loaded global wordlist '${res.fileName}' (${res.count.toLocaleString()} words).`, "info");
      }
    } catch (err: any) {
      app.toast(`Failed to load global wordlist: ${err?.message || err}`, "error");
    } finally {
      setLoadingGlobalFile(false);
    }
  };

  const handleProgramFilePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setLoadingProgramFile(true);
    try {
      const text = await file.text();
      const res = await saveProgramCustomFile(app.project, file.name, text);
      if (res.count === 0) {
        app.toast(`'${file.name}' contained no valid wordlist entries.`, "error");
      } else {
        app.toast(`Loaded program wordlist '${res.fileName}' (${res.count.toLocaleString()} words).`, "info");
      }
    } catch (err: any) {
      app.toast(`Failed to load program wordlist: ${err?.message || err}`, "error");
    } finally {
      setLoadingProgramFile(false);
    }
  };

  const handleRefreshGap = async () => {
    setLoadingGap(true);
    try {
      const items = await refreshGapParams(app.project);
      app.toast(`Synced ${items.length.toLocaleString()} parameter(s) from JS Recon GAP.`, "info");
    } catch (err: any) {
      app.toast(`Failed to refresh JS Recon GAP params: ${err?.message || err}`, "error");
    } finally {
      setLoadingGap(false);
    }
  };

  // Real multi-parameter bucketed probing + 414/431 shrink + recursive binary bisection & confirmation
  const startMiningWithParams = async (
    targetUrl: string,
    targetMethod: string,
    targetHost: string,
    targetOrigin: string,
    mode: ParamMinerMode,
    reqRaw: string,
    cfg: ParamMinerConfig,
  ) => {
    const myToken = ++runTokenRef.current;
    abortRef.current = false;
    pauseRef.current = false;
    setMining(true);
    setIsPaused(false);
    setDiscovered([]);
    setSelectedItem(null);
    setActiveStageLabel(null);
    setStatusText("Preparing enabled wordlist sources from Wordlist Catalog…");

    const snapshot = getCatalogSnapshot();

    // Load only the sources whose Wordlist Catalog toggle is ON
    const [gapWords, programWords, globalWords] = await Promise.all([
      snapshot.gap.enabled ? getGapParamsForProject(app.project, true) : Promise.resolve([]),
      snapshot.programCustom.enabled ? getProgramCustomWords(app.project) : Promise.resolve([]),
      snapshot.globalCustom.enabled ? loadGlobalCustomWords() : Promise.resolve([]),
    ]);

    if (myToken !== runTokenRef.current || abortRef.current) return;

    const harvestedWords = cfg.learnObservedWords && reqRaw ? harvestWordsFromText(reqRaw) : [];

    const stages = buildSequentialWordlistStages({
      config: cfg,
      mode,
      inbuiltEnabled: snapshot.inbuiltEnabled,
      globalCustomEnabled: snapshot.globalCustom.enabled,
      programCustomEnabled: snapshot.programCustom.enabled,
      gapEnabled: snapshot.gap.enabled,
      gapWords,
      programWords,
      globalWords,
      harvestedWords,
    });

    const totalWords = stages.reduce((sum, st) => sum + st.words.length, 0);
    if (totalWords === 0) {
      app.toast(
        "No wordlist candidates to mine. Enable at least one toggle in Wordlist Catalog and ensure it has entries.",
        "error",
      );
      setMining(false);
      setStatusText("Aborted: all enabled Wordlist Catalog sources are empty or disabled.");
      return;
    }

    const isStopped = () => myToken !== runTokenRef.current || abortRef.current;
    const waitWhilePaused = async (label: string) => {
      while (pauseRef.current && !isStopped()) {
        setStatusText(`Mining paused [${label}]…`);
        await new Promise((r) => setTimeout(r, 150));
      }
    };

    const startTime = Date.now();
    let requestsCount = 0;
    let reqSeq = 0;
    let canarySeq = 0;
    const discoveredNames = new Set<string>();
    const foundItems: DiscoveredItem[] = [];

    const sendRealProbe = async (
      rawReq: string,
      logComment: string,
      stageLabel: string,
    ): Promise<ProbeHttpResponse | null> => {
      await waitWhilePaused(stageLabel);
      if (isStopped()) return null;

      const callId = `pm-${myToken}-${++reqSeq}`;
      activeCallIdsRef.current.add(callId);
      try {
        const data = await run<any>(["send", "--no-history", `--target=${targetOrigin}`], {
          stdin: rawReq,
          call: callId,
        });
        if (isStopped()) return null;
        const resp = decodeSendResponse(data);
        requestsCount++;

        recordLoggerEntry({
          tool: "Param Miner",
          method: targetMethod,
          url: targetUrl,
          status: resp.status,
          length: resp.length,
          durationMs: resp.durationMs,
          inScope: app.isUrlInScope(targetUrl),
          comment: logComment,
          rawRequest: rawReq,
          rawResponse: resp.rawText,
        });

        if (cfg.perThreadThrottle > 0) {
          await new Promise((r) => setTimeout(r, cfg.perThreadThrottle));
        }
        return resp;
      } catch (err: any) {
        if (!isStopped()) {
          recordLoggerEntry({
            tool: "Param Miner",
            method: targetMethod,
            url: targetUrl,
            status: 0,
            length: 0,
            durationMs: 0,
            inScope: app.isUrlInScope(targetUrl),
            comment: `${logComment} (error: ${err?.message || "request failed"})`,
            rawRequest: rawReq,
            rawResponse: "",
          });
        }
        return null;
      } finally {
        activeCallIdsRef.current.delete(callId);
      }
    };

    // Step 1: Calibrate baseline across multiple clean cachebusted samples
    setStatusText("Calibrating baseline responses (real HTTP)…");
    setProgress({ current: 0, total: totalWords, activeBucket: 0, speedReqPerSec: 0 });
    const baseCanary = getActiveCanary(cfg);
    const baselineSamplesCount = Math.max(2, Math.min(cfg.baselineSize || 3, 5));
    const baselineSamples: { response: ProbeHttpResponse; cachebusterToken: string }[] = [];

    for (let i = 0; i < baselineSamplesCount; i++) {
      if (isStopped()) break;
      const cbTok = makeCanaryToken(baseCanary, ++canarySeq);
      const baseReq = buildMultiParamProbeRequest({
        rawRequest: reqRaw,
        targetUrl,
        method: targetMethod,
        host: targetHost,
        mode,
        entries: [],
        config: cfg,
        cachebuster: cbTok,
      });
      const resp = await sendRealProbe(baseReq, `Baseline sample ${i + 1}/${baselineSamplesCount}`, "Baseline");
      if (resp && resp.status > 0) {
        baselineSamples.push({ response: resp, cachebusterToken: cbTok });
      }
    }

    if (isStopped()) return;
    if (baselineSamples.length === 0) {
      setMining(false);
      setStatusText("Aborted: failed to reach target during baseline calibration.");
      app.toast("Param Miner could not reach target during baseline calibration.", "error");
      return;
    }

    const baseline = buildBaselineProfile(baselineSamples);
    const avgBaselineMs = Math.round(
      baselineSamples.reduce((s, x) => s + x.response.durationMs, 0) / baselineSamples.length,
    );
    setBaselineInfo({ status: baseline.status, length: baseline.length, timeMs: avgBaselineMs });

    let dynamicBucketSize = getEffectiveBucketSize(cfg, mode);
    let evaluatedTotal = 0;

    const recordDiscovery = (
      paramName: string,
      stageLabel: string,
      probeReq: string,
      probeResp: ProbeHttpResponse,
      confidence: "High" | "Medium" | "Low",
      evidence: string,
      reflected: boolean,
      lengthDelta: number,
    ) => {
      if (discoveredNames.has(paramName)) return;
      discoveredNames.add(paramName);

      const item: DiscoveredItem = {
        id: ++discoveredSeqRef.current,
        name: paramName,
        source: stageLabel as DiscoveredItem["source"],
        mode,
        target: targetUrl,
        status: probeResp.status,
        length: probeResp.length,
        lengthDelta,
        reflected,
        confidence,
        evidence,
        baselineStatus: baseline.status,
        baselineLength: baseline.length,
        baselineResponse: baseline.rawSample,
        probeRequest: probeReq,
        probeResponse: probeResp.rawText,
        timestamp: Date.now(),
      };

      foundItems.push(item);
      setDiscovered([...foundItems]);

      app.recordFeedEvent({
        level: "info",
        source: "Scanner",
        title: `Param Miner [${mode}]: Discovered '${paramName}' (${stageLabel})`,
        detail: `Target: ${targetUrl} | Source: ${stageLabel} | Status: ${probeResp.status} | Length: ${probeResp.length}B (${lengthDelta >= 0 ? "+" : ""}${lengthDelta}B) | Evidence: ${evidence}`,
      });
      app.toast(`Param Miner [${stageLabel}] found: ${paramName}`, "info");
    };

    const verifySingleCandidate = async (candidateName: string, stageLabel: string): Promise<boolean> => {
      if (isStopped() || discoveredNames.has(candidateName)) return false;
      const confirmationsNeeded = Math.max(1, Math.min(cfg.confirmations || 2, 3));
      let lastReq = "";
      let lastResp: ProbeHttpResponse | null = null;
      let lastAnalysis = null;

      for (let c = 0; c < confirmationsNeeded; c++) {
        if (isStopped()) return false;
        const freshEntry: ProbeParamEntry = {
          name: candidateName,
          value: makeCanaryToken(baseCanary, ++canarySeq),
        };
        const confirmReq = buildMultiParamProbeRequest({
          rawRequest: reqRaw,
          targetUrl,
          method: targetMethod,
          host: targetHost,
          mode,
          entries: [freshEntry],
          config: cfg,
          cachebuster: shouldAttachCachebuster(cfg) ? makeCanaryToken(baseCanary, ++canarySeq) : undefined,
        });
        const confirmResp = await sendRealProbe(
          confirmReq,
          `[${stageLabel}] Confirm #${c + 1}: ${candidateName}`,
          stageLabel,
        );
        if (!confirmResp) return false;
        const check = analyzeProbeAgainstBaseline(baseline, confirmResp, [freshEntry]);
        if (check.kind !== "anomaly") {
          return false;
        }
        lastReq = confirmReq;
        lastResp = confirmResp;
        lastAnalysis = check;
      }

      if (lastResp && lastAnalysis) {
        recordDiscovery(
          candidateName,
          stageLabel,
          lastReq,
          lastResp,
          lastAnalysis.confidence,
          lastAnalysis.evidence,
          lastAnalysis.reflected,
          lastAnalysis.lengthDelta,
        );
        return true;
      }
      return false;
    };

    // Recursive binary bisection down to individual isolated parameters
    const bisectChunk = async (entries: ProbeParamEntry[], stageLabel: string): Promise<void> => {
      if (isStopped() || entries.length === 0) return;
      if (entries.length === 1) {
        await verifySingleCandidate(entries[0].name, stageLabel);
        return;
      }

      const mid = Math.floor(entries.length / 2);
      const halves = [entries.slice(0, mid), entries.slice(mid)].filter((h) => h.length > 0);

      for (const half of halves) {
        if (isStopped()) return;
        setStatusText(`[${stageLabel}] Bisecting ${half.length} candidate(s) (${half[0].name} … ${half[half.length - 1].name})…`);
        const freshEntries = half.map((h) => ({
          name: h.name,
          value: makeCanaryToken(baseCanary, ++canarySeq),
        }));
        const halfReq = buildMultiParamProbeRequest({
          rawRequest: reqRaw,
          targetUrl,
          method: targetMethod,
          host: targetHost,
          mode,
          entries: freshEntries,
          config: cfg,
          cachebuster: shouldAttachCachebuster(cfg) ? makeCanaryToken(baseCanary, ++canarySeq) : undefined,
        });
        const halfResp = await sendRealProbe(
          halfReq,
          `[${stageLabel}] Bisect bucket (${freshEntries.length} params)`,
          stageLabel,
        );
        if (!halfResp) continue;
        const analysis = analyzeProbeAgainstBaseline(baseline, halfResp, freshEntries);
        if (analysis.kind === "too_large") {
          await bisectChunk(freshEntries, stageLabel);
        } else if (analysis.kind === "anomaly") {
          if (analysis.reflectedNames.length >= 1 && analysis.reflectedNames.length <= 4 && freshEntries.length > 2) {
            let confirmedAny = false;
            for (const rName of analysis.reflectedNames) {
              if (await verifySingleCandidate(rName, stageLabel)) confirmedAny = true;
            }
            if (!confirmedAny) {
              await bisectChunk(freshEntries, stageLabel);
            }
          } else {
            await bisectChunk(freshEntries, stageLabel);
          }
        }
      }
    };

    const workerCount = getEffectiveWorkerCount(cfg);
    const useCachebuster = shouldAttachCachebuster(cfg);

    // Step 2: Iterate enabled catalog stages concurrently per stage (batched up to 100 params per HTTP request)
    for (let stageIdx = 0; stageIdx < stages.length; stageIdx++) {
      if (isStopped()) break;
      const stage = stages[stageIdx];
      setActiveStageLabel(stage.label);

      let index = 0;
      const runWorker = async () => {
        while (!isStopped()) {
          await waitWhilePaused(stage.label);
          if (isStopped()) break;

          // Claim next bucket synchronously so concurrent workers never overlap chunks
          const start = index;
          if (start >= stage.words.length) break;
          const bucketSize = Math.max(1, dynamicBucketSize);
          const chunkWords = stage.words.slice(start, start + bucketSize);
          index = start + chunkWords.length;
          if (chunkWords.length === 0) break;

          const entries: ProbeParamEntry[] = chunkWords.map((name) => ({
            name,
            value: makeCanaryToken(baseCanary, ++canarySeq),
          }));

          const elapsedSec = Math.max((Date.now() - startTime) / 1000, 0.1);
          const reqPerSec = Math.round((requestsCount / elapsedSec) * 10) / 10;

          setStatusText(
            `Mining [${stage.label}] (${workerCount} workers · ${entries.length} params/req)…`,
          );
          setProgress({
            current: Math.min(evaluatedTotal, totalWords),
            total: totalWords,
            activeBucket: entries.length,
            speedReqPerSec: reqPerSec,
          });

          const bucketReq = buildMultiParamProbeRequest({
            rawRequest: reqRaw,
            targetUrl,
            method: targetMethod,
            host: targetHost,
            mode,
            entries,
            config: cfg,
            cachebuster: useCachebuster ? makeCanaryToken(baseCanary, ++canarySeq) : undefined,
          });

          const resp = await sendRealProbe(
            bucketReq,
            `[${stage.label}] Bucket probe (${entries.length} params: ${entries[0]?.name}..${entries[entries.length - 1]?.name})`,
            stage.label,
          );

          evaluatedTotal += chunkWords.length;

          if (!resp || isStopped()) continue;

          const check = analyzeProbeAgainstBaseline(baseline, resp, entries);
          if (check.kind === "too_large" && entries.length > 1) {
            dynamicBucketSize = Math.min(dynamicBucketSize, Math.max(1, Math.floor(entries.length / 2)));
            setStatusText(
              `[${stage.label}] Target returned HTTP ${resp.status} for ${entries.length} params — shrinking bucket to ${dynamicBucketSize} & bisecting…`,
            );
            await bisectChunk(entries, stage.label);
          } else if (check.kind === "anomaly") {
            setStatusText(`[${stage.label}] ${check.evidence} — isolating in ${entries.length}-param bucket…`);
            if (check.reflectedNames.length >= 1 && check.reflectedNames.length <= 4 && entries.length > 2) {
              let confirmedAny = false;
              for (const rName of check.reflectedNames) {
                if (await verifySingleCandidate(rName, stage.label)) confirmedAny = true;
              }
              if (!confirmedAny) {
                await bisectChunk(entries, stage.label);
              }
            } else {
              await bisectChunk(entries, stage.label);
            }
          }
        }
      };

      const activeWorkers = Math.min(workerCount, Math.max(1, Math.ceil(stage.words.length / Math.max(1, dynamicBucketSize))));
      await Promise.all(Array.from({ length: activeWorkers }, () => runWorker()));
    }

    if (myToken !== runTokenRef.current) return;

    const finalElapsedSec = Math.max((Date.now() - startTime) / 1000, 0.1);
    setProgress({
      current: Math.min(evaluatedTotal, totalWords),
      total: totalWords,
      activeBucket: 0,
      speedReqPerSec: Math.round((requestsCount / finalElapsedSec) * 10) / 10,
    });
    setMining(false);
    setIsPaused(false);
    setActiveStageLabel(null);
    if (!abortRef.current) {
      setStatusText(
        `Mining completed (${requestsCount} HTTP requests across ${stages.length} source(s)). Discovered ${foundItems.length} parameter(s)/header(s).`,
      );
      app.toast(`Param Miner (${mode}) completed! Found ${foundItems.length} item(s).`, "info");
    }
  };

  const handleStop = () => {
    runTokenRef.current++;
    abortRef.current = true;
    for (const cid of activeCallIdsRef.current) {
      void cancelCli(cid).catch(() => {});
    }
    activeCallIdsRef.current.clear();
    setMining(false);
    setIsPaused(false);
    setActiveStageLabel(null);
    setStatusText("Mining stopped.");
  };

  const handleTogglePause = () => {
    pauseRef.current = !pauseRef.current;
    setIsPaused(pauseRef.current);
  };

  const sendToReplayParam = (item: DiscoveredItem) => {
    const parsed = parseProbeTarget(item.target);
    const raw =
      item.probeRequest || `${parsed.method} ${parsed.url} HTTP/1.1\r\nHost: ${parsed.host}\r\nUser-Agent: Mozilla/5.0\r\n\r\n`;
    app.sendToRepeater({
      raw,
      target: parsed.origin,
      title: `Param Miner [${item.mode}]: ${item.name}`,
    });
  };

  const sendToOrganiserParam = (item: DiscoveredItem) => {
    const parsed = parseProbeTarget(item.target);
    app.sendToOrganiser({
      rawRequest: item.probeRequest || `${parsed.method} ${parsed.url} HTTP/1.1\r\nHost: ${parsed.host}\r\n\r\n`,
      rawResponse: item.probeResponse || "",
      target: parsed.origin,
      url: parsed.url,
      statusCode: item.status,
      length: item.length,
      notes: `Param Miner (${item.mode}${item.source ? ` · ${item.source}` : ""}) discovered item: ${item.name} | Reflected: ${item.reflected ? "Yes" : "No"} | Evidence: ${item.evidence}`,
    });
  };

  const sendToFuzzerParam = (item: DiscoveredItem) => {
    const parsed = parseProbeTarget(item.target);
    const raw =
      item.probeRequest?.replace(`${item.name}=`, `§${item.name}§=`) ||
      `${parsed.method} ${parsed.url}?§${item.name}§=1 HTTP/1.1\r\nHost: ${parsed.host}\r\n\r\n`;
    app.sendToFuzzer({
      raw,
      target: parsed.origin,
    });
  };

  const activeModeForCount: ParamMinerMode = activeTarget?.mode ?? "Guess query params";
  const activeWordsCount = getCatalogTotalActiveCount(catalog, activeModeForCount, currentConfig);

  return (
    <div className="fill col" style={{ padding: 20, overflowY: "auto", background: "var(--bg, #0f1217)" }}>
      {/* Top Banner & Quick Controls */}
      <div
        className="row gap"
        style={{
          marginBottom: 16,
          justifyContent: "space-between",
          alignItems: "center",
          borderBottom: "1px solid var(--border, #262c38)",
          paddingBottom: 14,
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 20 }}>⛏️</span>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: "var(--text, #f1f5f9)" }}>
              Param Miner — Parameter Discovery Workbench
            </h2>
          </div>
          <div className="muted small" style={{ marginTop: 4 }}>
            Right-click any request in Proxy, Target, Replay, or Organiser and choose Send to › Param Miner to mine hidden parameters.
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              fontSize: 12,
              cursor: "pointer",
              padding: "6px 10px",
              background: "var(--panel-2, #171a21)",
              borderRadius: 6,
              border: "1px solid var(--border, #2d3545)",
              color: "var(--text, #e2e8f0)",
              userSelect: "none",
            }}
            title="Toggle whether the 3-column attack settings modal opens on Send to › Param Miner or immediately starts mining"
          >
            <input
              type="checkbox"
              checked={app.paramMinerShowDialog}
              onChange={(e) => app.setParamMinerShowDialog(e.target.checked)}
            />
            <span>Show 3-column attack popup on Send to</span>
          </label>

          <button className="btn" onClick={() => setShowConfigModal(true)} style={{ fontSize: 12, padding: "6px 12px" }}>
            ⚙️ Attack Settings
          </button>
          <button className="btn" onClick={() => setShowWordlistModal(true)} style={{ fontSize: 12, padding: "6px 12px" }}>
            📚 Wordlist Catalog ({activeWordsCount.toLocaleString()})
          </button>
        </div>
      </div>

      {/* Main Grid: Target Context & Wordlist Sources + Results & Diff Inspector */}
      <div className="row gap" style={{ alignItems: "flex-start", gap: 20 }}>
        {/* Left Panel: Send-to Target Info + Synced Wordlist Toggles */}
        <div
          className="col"
          style={{
            flex: "0 0 380px",
            background: "var(--panel, #171a22)",
            border: "1px solid var(--border, #262c38)",
            borderRadius: 8,
            padding: 16,
            gap: 14,
          }}
        >
          {/* Active / Last Target (Send-to only) */}
          <div>
            <h3 className="label" style={{ marginBottom: 10, fontSize: 12, textTransform: "uppercase", letterSpacing: 0.5 }}>
              Active Target (Send to › Param Miner)
            </h3>
            {activeTarget ? (
              <div
                style={{
                  background: "var(--panel-2, #101319)",
                  border: "1px solid var(--border, #262c38)",
                  borderRadius: 6,
                  padding: 10,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  fontSize: 12,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <span className="mono" style={{ fontWeight: 700, color: "var(--accent, #38bdf8)" }}>
                    {activeTarget.method}
                  </span>
                  <span
                    style={{
                      fontSize: 11,
                      padding: "2px 8px",
                      borderRadius: 4,
                      background: "rgba(56, 189, 248, 0.12)",
                      color: "var(--accent, #38bdf8)",
                    }}
                  >
                    {activeTarget.mode}
                  </span>
                </div>
                <div className="mono small" style={{ wordBreak: "break-all", color: "var(--text, #e2e8f0)" }}>
                  {activeTarget.url}
                </div>
              </div>
            ) : (
              <div
                style={{
                  background: "var(--panel-2, #101319)",
                  border: "1px dashed var(--border, #334155)",
                  borderRadius: 6,
                  padding: 12,
                  fontSize: 12,
                  color: "var(--muted, #94a3b8)",
                  lineHeight: 1.5,
                }}
              >
                Mining starts from request context. Right-click any request in <strong>Proxy</strong>,{" "}
                <strong>Target</strong>, <strong>Replay</strong>, or <strong>Organiser</strong> and pick{" "}
                <strong>Send to › Param Miner</strong>.
              </div>
            )}
          </div>

          {/* Active Run Controls (Pause / Stop only while mining) */}
          {mining && (
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn" onClick={handleTogglePause} style={{ flex: 1 }}>
                {isPaused ? "▶ Resume" : "⏸ Pause"}
              </button>
              <button className="btn danger" onClick={handleStop} style={{ flex: 1 }}>
                ⏹ Stop
              </button>
            </div>
          )}
        </div>

        {/* Right Panel: Active Status Bar, Discovered Findings Grid & Diff Inspector */}
        <div className="col" style={{ flex: 1, minWidth: 500, gap: 14 }}>
          {/* Active Status Bar */}
          <div
            style={{
              background: "var(--panel, #171a22)",
              border: "1px solid var(--border, #262c38)",
              borderRadius: 8,
              padding: "12px 16px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span
                  style={{
                    display: "inline-block",
                    width: 8,
                    height: 8,
                    borderRadius: "50%",
                    background: mining ? "var(--ok, #22c55e)" : "var(--muted, #64748b)",
                  }}
                />
                <strong style={{ fontSize: 13 }}>{statusText}</strong>
              </div>
              {baselineInfo && (
                <div className="mono small" style={{ color: "var(--muted, #94a3b8)" }}>
                  Baseline: <strong>{baselineInfo.status}</strong> | Length: <strong>{baselineInfo.length} B</strong> | RTT:{" "}
                  <strong>{baselineInfo.timeMs} ms</strong>
                </div>
              )}
            </div>

            {/* Progress Track */}
            <div style={{ background: "var(--panel-2, #101319)", height: 6, borderRadius: 3, overflow: "hidden", marginBottom: 6 }}>
              <div
                style={{
                  height: "100%",
                  width: `${progress.total > 0 ? (progress.current / progress.total) * 100 : 0}%`,
                  background: "var(--accent, #38bdf8)",
                  transition: "width 0.2s ease",
                }}
              />
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--muted, #94a3b8)" }}>
              <span>
                Progress: {progress.current.toLocaleString()} / {progress.total.toLocaleString()} words evaluated
                {activeStageLabel ? ` · Source: ${activeStageLabel}` : ""}
              </span>
              <span>
                Speed: {progress.speedReqPerSec} req/s | Active Bucket: {progress.activeBucket} items
              </span>
            </div>
          </div>

          {/* Discovered Items Table */}
          <div
            style={{
              background: "var(--panel, #171a22)",
              border: "1px solid var(--border, #262c38)",
              borderRadius: 8,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                padding: "10px 14px",
                borderBottom: "1px solid var(--border, #262c38)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                background: "var(--panel-2, #101319)",
              }}
            >
              <strong>Discovered Items ({discovered.length})</strong>
              <span className="muted small">Live events are automatically logged to Feed</span>
            </div>

            <div style={{ maxHeight: 300, overflowY: "auto" }}>
              {discovered.length > 0 ? (
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr style={{ background: "var(--panel-2, #131720)", textAlign: "left", color: "var(--muted, #94a3b8)" }}>
                      <th style={{ padding: "8px 12px" }}>Parameter / Header</th>
                      <th style={{ padding: "8px 12px" }}>Source</th>
                      <th style={{ padding: "8px 12px" }}>Mode</th>
                      <th style={{ padding: "8px 12px" }}>Status</th>
                      <th style={{ padding: "8px 12px" }}>Length (Δ)</th>
                      <th style={{ padding: "8px 12px" }}>Reflected</th>
                      <th style={{ padding: "8px 12px" }}>Evidence</th>
                      <th style={{ padding: "8px 12px" }}>Confidence</th>
                      <th style={{ padding: "8px 12px", textAlign: "right" }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {discovered.map((item) => (
                      <tr
                        key={item.id}
                        onClick={() => setSelectedItem(item)}
                        style={{
                          borderTop: "1px solid var(--border, #262c38)",
                          cursor: "pointer",
                          background: selectedItem?.id === item.id ? "rgba(56, 189, 248, 0.08)" : "transparent",
                        }}
                      >
                        <td style={{ padding: "8px 12px", fontWeight: 600, color: "var(--accent, #38bdf8)" }}>{item.name}</td>
                        <td style={{ padding: "8px 12px" }}>
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 600,
                              padding: "2px 6px",
                              borderRadius: 4,
                              background: "rgba(148, 163, 184, 0.14)",
                              color: "var(--text, #e2e8f0)",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {item.source || "Inbuilt"}
                          </span>
                        </td>
                        <td style={{ padding: "8px 12px" }} className="ellipsis">
                          {item.mode}
                        </td>
                        <td style={{ padding: "8px 12px" }}>{item.status}</td>
                        <td style={{ padding: "8px 12px" }}>
                          {item.length} ({item.lengthDelta > 0 ? `+${item.lengthDelta}` : item.lengthDelta}B)
                        </td>
                        <td style={{ padding: "8px 12px", color: item.reflected ? "var(--ok, #22c55e)" : "var(--muted, #64748b)" }}>
                          {item.reflected ? "Yes" : "No"}
                        </td>
                        <td style={{ padding: "8px 12px", fontSize: 11, color: "var(--muted, #94a3b8)" }} className="ellipsis">
                          {item.evidence}
                        </td>
                        <td
                          style={{
                            padding: "8px 12px",
                            fontWeight: 600,
                            color: item.confidence === "High" ? "var(--ok, #22c55e)" : "var(--accent, #38bdf8)",
                          }}
                        >
                          {item.confidence}
                        </td>
                        <td style={{ padding: "8px 12px", textAlign: "right" }}>
                          <button
                            className="btn small"
                            onClick={(e) => {
                              e.stopPropagation();
                              sendToReplayParam(item);
                            }}
                            style={{ marginRight: 4 }}
                          >
                            Replay
                          </button>
                          <button
                            className="btn small"
                            onClick={(e) => {
                              e.stopPropagation();
                              sendToOrganiserParam(item);
                            }}
                            style={{ marginRight: 4 }}
                          >
                            Organiser
                          </button>
                          <button
                            className="btn small"
                            onClick={(e) => {
                              e.stopPropagation();
                              sendToFuzzerParam(item);
                            }}
                          >
                            Fuzzer
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div
                  style={{
                    padding: 40,
                    textAlign: "center",
                    color: "var(--muted, #64748b)",
                  }}
                >
                  {mining
                    ? "Mining in progress… Evaluating enabled Wordlist Catalog sources sequentially."
                    : "No discovered parameters yet. Right-click any request in Proxy, Target, Replay, or Organiser and select 'Send to › Param Miner'."}
                </div>
              )}
            </div>
          </div>

          {/* Response Diff & Probe Inspector */}
          {selectedItem && (
            <div
              style={{
                background: "var(--panel, #171a22)",
                border: "1px solid var(--border, #262c38)",
                borderRadius: 8,
                padding: 14,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <div>
                  <strong>Inspector: Discovery Diff for '{selectedItem.name}'</strong>
                  <span className="muted small" style={{ marginLeft: 8 }}>
                    ({selectedItem.source || "Inbuilt"} · {selectedItem.evidence})
                  </span>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    className={`btn small ${inspectorTab === "diff" ? "primary" : ""}`}
                    onClick={() => setInspectorTab("diff")}
                  >
                    Diff View
                  </button>
                  <button
                    className={`btn small ${inspectorTab === "probe" ? "primary" : ""}`}
                    onClick={() => setInspectorTab("probe")}
                  >
                    Probe Message
                  </button>
                </div>
              </div>

              {inspectorTab === "diff" ? (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                  <div>
                    <div className="label small" style={{ marginBottom: 4 }}>
                      Baseline Response ({selectedItem.baselineLength} B)
                    </div>
                    <pre
                      className="code"
                      style={{
                        margin: 0,
                        padding: 8,
                        background: "var(--panel-2, #101319)",
                        border: "1px solid var(--border, #262c38)",
                        borderRadius: 4,
                        fontSize: 11,
                        maxHeight: 180,
                        overflowY: "auto",
                      }}
                    >
                      {selectedItem.baselineResponse || `HTTP/1.1 ${selectedItem.baselineStatus} OK\nContent-Length: ${selectedItem.baselineLength}`}
                    </pre>
                  </div>
                  <div>
                    <div className="label small" style={{ marginBottom: 4 }}>
                      Probe Response ({selectedItem.length} B)
                    </div>
                    <pre
                      className="code"
                      style={{
                        margin: 0,
                        padding: 8,
                        background: "var(--panel-2, #101319)",
                        border: "1px solid var(--border, #262c38)",
                        borderRadius: 4,
                        fontSize: 11,
                        maxHeight: 180,
                        overflowY: "auto",
                        color: "var(--ok, #22c55e)",
                      }}
                    >
                      {selectedItem.probeResponse || `HTTP/1.1 ${selectedItem.status} OK\nContent-Length: ${selectedItem.length}`}
                    </pre>
                  </div>
                </div>
              ) : (
                <div>
                  <div className="label small" style={{ marginBottom: 4 }}>
                    Raw Probe Request
                  </div>
                  <pre
                    className="code"
                    style={{
                      margin: 0,
                      padding: 8,
                      background: "var(--panel-2, #101319)",
                      border: "1px solid var(--border, #262c38)",
                      borderRadius: 4,
                      fontSize: 11,
                      maxHeight: 180,
                      overflowY: "auto",
                    }}
                  >
                    {selectedItem.probeRequest}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 3-Column Settings Dialog (Saves Attack Settings for future Send to runs) */}
      {showConfigModal && (
        <ParamMinerDialog
          mode={activeTarget?.mode ?? "Guess query params"}
          targetUrl={activeTarget?.url ?? "Default Attack Settings"}
          initialConfig={currentConfig}
          submitLabel="Save Settings"
          showDialogPreference={app.paramMinerShowDialog}
          onToggleShowDialogPreference={app.setParamMinerShowDialog}
          onStart={(newCfg) => {
            setCurrentConfig(newCfg);
            saveAttackConfig(newCfg);
            setShowConfigModal(false);
            app.toast("Param Miner attack settings saved.", "info");
          }}
          onCancel={() => setShowConfigModal(false)}
        />
      )}

      {/* Wordlist Catalog Modal: 4 Independent ON/OFF Toggles (Zero Preview / Zero Lag) */}
      {showWordlistModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Param Miner Wordlist Catalog">
          <div className="modal-box" style={{ width: 760, maxWidth: "95vw" }}>
            <div
              className="modal-head"
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "12px 16px",
                borderBottom: "1px solid var(--border, #333948)",
              }}
            >
              <strong>Wordlist Catalog — Source Toggles (4 Sources)</strong>
              <button className="icon-btn" onClick={() => setShowWordlistModal(false)}>
                ✕
              </button>
            </div>

            <div className="col gap" style={{ padding: 18, gap: 12 }}>
              {/* Hidden file inputs for local disk selection */}
              <input
                ref={globalFileInputRef}
                type="file"
                accept=".txt,.lst,.wordlist,.csv,text/plain"
                style={{ display: "none" }}
                onChange={(e) => void handleGlobalFilePick(e)}
              />
              <input
                ref={programFileInputRef}
                type="file"
                accept=".txt,.lst,.wordlist,.csv,text/plain"
                style={{ display: "none" }}
                onChange={(e) => void handleProgramFilePick(e)}
              />

              {/* 1. Inbuilt Prebuilt Wordlist Toggle */}
              <div
                style={{
                  background: "var(--panel-2, #101319)",
                  padding: 14,
                  borderRadius: 6,
                  border: `1px solid ${catalog.inbuiltEnabled ? "var(--accent, #38bdf8)" : "var(--border, #262c38)"}`,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13, color: "var(--text, #f1f5f9)" }}>
                      1. Inbuilt Prebuilt Wordlist (Default: ON)
                    </div>
                    <div className="muted small">
                      Bundled PortSwigger Param Miner resources loaded on demand by mode when ON.
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={catalog.inbuiltEnabled}
                    onChange={(next) => setInbuiltEnabled(next)}
                    label="Toggle Inbuilt Prebuilt Wordlist"
                  />
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "4px 12px",
                    fontSize: 11,
                    color: "var(--muted, #94a3b8)",
                    opacity: catalog.inbuiltEnabled ? 1 : 0.55,
                  }}
                >
                  <div>• params: {PORT_SWIGGER_RESOURCES.params.length.toLocaleString()}</div>
                  <div>• headers: {PORT_SWIGGER_RESOURCES.headers.length.toLocaleString()}</div>
                  <div>• assetnote_params: {PORT_SWIGGER_RESOURCES.assetnote_params.length.toLocaleString()}</div>
                  <div>• bonus_params: {PORT_SWIGGER_RESOURCES.bonus_params.length.toLocaleString()}</div>
                  <div>• fat_get: {PORT_SWIGGER_RESOURCES.fat_get.length.toLocaleString()}</div>
                  <div>• boring_headers: {PORT_SWIGGER_RESOURCES.boring_headers.length.toLocaleString()}</div>
                </div>
              </div>

              {/* 2. Global Custom Wordlist Toggle */}
              <div
                style={{
                  background: "var(--panel-2, #101319)",
                  padding: 14,
                  borderRadius: 6,
                  border: `1px solid ${catalog.globalCustom.enabled ? "var(--accent, #38bdf8)" : "var(--border, #262c38)"}`,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13, color: "var(--text, #f1f5f9)" }}>
                      2. Custom Global Wordlist (All Programs)
                    </div>
                    <div className="muted small">
                      Select a local wordlist file stored globally in background storage (no preview lag).
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={catalog.globalCustom.enabled}
                    onChange={(next) => setGlobalCustomEnabled(next)}
                    label="Toggle Custom Global Wordlist"
                  />
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                  <div className="mono small" style={{ color: "var(--text, #cbd5e1)" }}>
                    {catalog.globalCustom.fileName
                      ? `${catalog.globalCustom.fileName} · ${catalog.globalCustom.count.toLocaleString()} words`
                      : "No local file selected"}
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      className="btn small"
                      disabled={loadingGlobalFile}
                      onClick={() => globalFileInputRef.current?.click()}
                    >
                      {loadingGlobalFile ? "Loading…" : catalog.globalCustom.fileName ? "Replace File…" : "Select Local File…"}
                    </button>
                    {catalog.globalCustom.fileName && (
                      <button className="btn small" onClick={() => void clearGlobalCustomFile()}>
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* 3. Program Custom Wordlist Toggle */}
              <div
                style={{
                  background: "var(--panel-2, #101319)",
                  padding: 14,
                  borderRadius: 6,
                  border: `1px solid ${catalog.programCustom.enabled ? "var(--accent, #38bdf8)" : "var(--border, #262c38)"}`,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13, color: "var(--text, #f1f5f9)" }}>
                      3. Program Custom Wordlist (Current Project)
                    </div>
                    <div className="muted small">
                      Select a target/program-specific wordlist from local disk saved to this project (.bpdb).
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={catalog.programCustom.enabled}
                    onChange={(next) => void setProgramCustomEnabled(app.project, next)}
                    label="Toggle Program Custom Wordlist"
                  />
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                  <div className="mono small" style={{ color: "var(--text, #cbd5e1)" }}>
                    {catalog.programCustom.fileName
                      ? `${catalog.programCustom.fileName} · ${catalog.programCustom.count.toLocaleString()} words`
                      : "No program file selected"}
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      className="btn small"
                      disabled={loadingProgramFile}
                      onClick={() => programFileInputRef.current?.click()}
                    >
                      {loadingProgramFile ? "Loading…" : catalog.programCustom.fileName ? "Replace File…" : "Select Local File…"}
                    </button>
                    {catalog.programCustom.fileName && (
                      <button className="btn small" onClick={() => void clearProgramCustomFile(app.project)}>
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* 4. JS Recon GAP Wordlist Toggle */}
              <div
                style={{
                  background: "var(--panel-2, #101319)",
                  padding: 14,
                  borderRadius: 6,
                  border: `1px solid ${catalog.gap.enabled ? "var(--accent, #38bdf8)" : "var(--border, #262c38)"}`,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13, color: "var(--text, #f1f5f9)" }}>
                      4. JS Recon GAP Parameters
                    </div>
                    <div className="muted small">
                      Loads all parameter names directly from the JS Recon GAP database for this project.
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={catalog.gap.enabled}
                    onChange={(next) => setGapEnabled(next)}
                    label="Toggle JS Recon GAP Parameters"
                  />
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                  <div className="mono small" style={{ color: "var(--text, #cbd5e1)" }}>
                    {catalog.gap.count.toLocaleString()} parameter(s) ready in JS Recon GAP
                  </div>
                  <button className="btn small" disabled={loadingGap} onClick={() => void handleRefreshGap()}>
                    {loadingGap ? "Syncing…" : "Refresh from JS Recon"}
                  </button>
                </div>
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginTop: 4,
                  paddingTop: 8,
                  borderTop: "1px solid var(--border, #262c38)",
                }}
              >
                <span className="muted small">
                  Enabled sources run sequentially one by one: JS Recon GAP → Program Custom → Global Custom → Inbuilt
                </span>
                <button className="btn primary" onClick={() => setShowWordlistModal(false)}>
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
