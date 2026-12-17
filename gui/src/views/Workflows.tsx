// Caido-Style Workflows Feature for Brainproxy.
// Provides visual node graph automation, triggers, conditions,
// transformations, QuickJS script execution, live testing, and AI workflow generation.

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type WheelEvent } from "react";
import { useApp } from "../store";
import { Icon } from "../ui/Icons";
import { Split } from "../ui/Split";
import { confirm } from "../ui/Confirm";
import { useActions } from "../ui/useActions.ts";
import {
  type Workflow,
  type WorkflowGroup,
  type WorkflowNode,
  type WorkflowConnection,
  type WorkflowType,
  type NodeType,
  type ExecutionLog,
  type ExecutionResult,
  DEFAULT_GROUPS,
  DEFAULT_WORKFLOWS,
  NODE_CATALOG,
  createNode,
  executeWorkflow,
  generateWorkflowFromPrompt,
} from "./workflowsEngine";

const SAMPLE_PRESETS: { name: string; type: "request" | "response" | "convert"; raw: string }[] = [
  {
    name: "API Request (GET /api/v1/users)",
    type: "request",
    raw: "GET /api/v1/users HTTP/1.1\r\nHost: api.target.internal\r\nUser-Agent: Mozilla/5.0 (Workbench)\r\nAccept: application/json\r\n\r\n",
  },
  {
    name: "JSON Post Request (POST /api/auth/login)",
    type: "request",
    raw: 'POST /api/auth/login HTTP/1.1\r\nHost: api.target.internal\r\nContent-Type: application/json\r\nContent-Length: 39\r\n\r\n{"username":"admin","password":"password"}',
  },
  {
    name: "Analytics Request (GET /telemetry/events)",
    type: "request",
    raw: "GET /telemetry/events?uid=99281 HTTP/1.1\r\nHost: analytics.google.com\r\nAccept: */*\r\n\r\n",
  },
  {
    name: "403 Forbidden Response",
    type: "response",
    raw: 'HTTP/1.1 403 Forbidden\r\nServer: nginx\r\nContent-Type: application/json\r\nContent-Length: 29\r\n\r\n{"error":"Access Restricted"}',
  },
  {
    name: "Raw JWT Token (Convert)",
    type: "convert",
    raw: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFsaWNlIFNlY3VyaXR5IiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
  },
];

// Node width and estimated height for accurate socket anchor math
const NODE_WIDTH = 260;
const NODE_HEIGHT = 145;

export function WorkflowsView({ active: _active }: { active: boolean }) {
  const app = useApp();
  const storageKey = `brainproxy:workflows:${app.project ?? "default"}`;

  // Workflows & Groups persistent state
  const [groups, setGroups] = useState<WorkflowGroup[]>(() => {
    try {
      const stored = localStorage.getItem(`${storageKey}:groups`);
      return stored ? JSON.parse(stored) : DEFAULT_GROUPS;
    } catch {
      return DEFAULT_GROUPS;
    }
  });

  const [workflows, setWorkflows] = useState<Workflow[]>(() => {
    try {
      const stored = localStorage.getItem(`${storageKey}:items`);
      return stored ? JSON.parse(stored) : DEFAULT_WORKFLOWS;
    } catch {
      return DEFAULT_WORKFLOWS;
    }
  });

  const [selectedWfId, setSelectedWfId] = useState<string>(() => workflows[0]?.id ?? "");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | WorkflowType>("all");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  // Canvas Viewport Pan & Zoom state
  const [pan, setPan] = useState({ x: 80, y: 40 });
  const [zoom, setZoom] = useState(1);
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  // Interactive Live Wire Connecting state
  const [connectingFrom, setConnectingFrom] = useState<{ nodeId: string; socketId: string; socketX: number; socketY: number } | null>(null);
  const [currentMousePos, setCurrentMousePos] = useState({ x: 0, y: 0 });
  const [hoveredCableId, setHoveredCableId] = useState<string | null>(null);

  // Dragging Node state
  const [draggingNode, setDraggingNode] = useState<{ id: string; startNodeX: number; startNodeY: number; mouseStartX: number; mouseStartY: number } | null>(null);

  // Bottom Dock & Modals
  const [dockOpen, setDockOpen] = useState(false);
  const [dockTab, setDockTab] = useState<"runner" | "logs">("runner");
  const [showNewWfModal, setShowNewWfModal] = useState(false);
  const [showAddGroupModal, setShowAddGroupModal] = useState(false);
  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const [showImportExportModal, setShowImportExportModal] = useState(false);
  const [showAddNodeMenu, setShowAddNodeMenu] = useState(false);

  // Test Runner State
  const [testRawInput, setTestRawInput] = useState(SAMPLE_PRESETS[0].raw);
  const [testResult, setTestResult] = useState<ExecutionResult | null>(null);
  const [executionLogs, setExecutionLogs] = useState<ExecutionLog[]>([]);

  // Viewport container ref
  const viewportRef = useRef<HTMLDivElement>(null);

  // Sync to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(`${storageKey}:groups`, JSON.stringify(groups));
    } catch {
      /* storage unavailable */
    }
  }, [groups, storageKey]);

  useEffect(() => {
    try {
      localStorage.setItem(`${storageKey}:items`, JSON.stringify(workflows));
    } catch {
      /* storage unavailable */
    }
  }, [workflows, storageKey]);

  const activeWf = useMemo(() => workflows.find((w) => w.id === selectedWfId) ?? workflows[0] ?? null, [workflows, selectedWfId]);
  const activeNode = useMemo(() => activeWf?.nodes.find((n) => n.id === selectedNodeId) ?? null, [activeWf, selectedNodeId]);

  // Command palette actions
  useActions([
    {
      id: "workflows.new",
      title: "Workflows › New workflow",
      group: "Workflows",
      where: "In Workflows",
      run: () => setShowNewWfModal(true),
    },
    {
      id: "workflows.generate",
      title: "Workflows › Generate with AI",
      group: "Workflows",
      where: "In Workflows",
      run: () => setShowGenerateModal(true),
    },
    {
      id: "workflows.testRun",
      title: "Workflows › Test run flow",
      group: "Workflows",
      where: "In Workflows",
      keys: "Mod+Enter",
      run: () => {
        setDockOpen(true);
        setDockTab("runner");
        handleRunTest();
      },
    },
  ]);

  // Global mouse handlers for smooth dragging & panning
  useEffect(() => {
    const handleWindowMouseMove = (e: globalThis.MouseEvent) => {
      // Handle node dragging
      if (draggingNode && activeWf) {
        const dx = (e.clientX - draggingNode.mouseStartX) / zoom;
        const dy = (e.clientY - draggingNode.mouseStartY) / zoom;
        const newX = Math.round(draggingNode.startNodeX + dx);
        const newY = Math.round(draggingNode.startNodeY + dy);

        setWorkflows((wfs) =>
          wfs.map((w) => {
            if (w.id !== activeWf.id) return w;
            return {
              ...w,
              nodes: w.nodes.map((n) => (n.id === draggingNode.id ? { ...n, x: newX, y: newY } : n)),
            };
          })
        );
      }

      // Handle canvas background panning
      if (isPanning) {
        const dx = e.clientX - panStartRef.current.x;
        const dy = e.clientY - panStartRef.current.y;
        setPan({
          x: panStartRef.current.panX + dx,
          y: panStartRef.current.panY + dy,
        });
      }

      // Track cursor position for live cable drawing
      if (connectingFrom && viewportRef.current) {
        const rect = viewportRef.current.getBoundingClientRect();
        const mouseCanvasX = (e.clientX - rect.left - pan.x) / zoom;
        const mouseCanvasY = (e.clientY - rect.top - pan.y) / zoom;
        setCurrentMousePos({ x: mouseCanvasX, y: mouseCanvasY });
      }
    };

    const handleWindowMouseUp = () => {
      if (draggingNode) setDraggingNode(null);
      if (isPanning) setIsPanning(false);
    };

    window.addEventListener("mousemove", handleWindowMouseMove);
    window.addEventListener("mouseup", handleWindowMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleWindowMouseMove);
      window.removeEventListener("mouseup", handleWindowMouseUp);
    };
  }, [draggingNode, isPanning, connectingFrom, activeWf, zoom, pan]);

  // Canvas Wheel Zoom
  const handleCanvasWheel = (e: WheelEvent) => {
    e.preventDefault();
    const zoomFactor = e.deltaY < 0 ? 1.08 : 0.92;
    setZoom((z) => Math.min(2.0, Math.max(0.4, z * zoomFactor)));
  };

  // Canvas Background Pan Start
  const handleCanvasMouseDown = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest(".wf-node") || (e.target as HTMLElement).closest(".wf-socket")) return;
    setIsPanning(true);
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    if (connectingFrom) setConnectingFrom(null);
    setShowAddNodeMenu(false);
  };

  // Node Header Drag Start
  const handleNodeMouseDown = (e: MouseEvent, node: WorkflowNode) => {
    if ((e.target as HTMLElement).closest(".wf-socket") || (e.target as HTMLElement).closest("button")) return;
    e.stopPropagation();
    setSelectedNodeId(node.id);
    setDraggingNode({
      id: node.id,
      startNodeX: node.x,
      startNodeY: node.y,
      mouseStartX: e.clientX,
      mouseStartY: e.clientY,
    });
  };

  // Get socket coordinates for node
  const getSocketCoords = useCallback((node: WorkflowNode, socketId: string, isInput: boolean) => {
    if (isInput) {
      return { x: node.x + NODE_WIDTH / 2, y: node.y };
    }
    // Output socket
    if (node.category === "condition") {
      if (socketId === "true") {
        return { x: node.x + NODE_WIDTH * 0.28, y: node.y + NODE_HEIGHT };
      }
      return { x: node.x + NODE_WIDTH * 0.72, y: node.y + NODE_HEIGHT };
    }
    return { x: node.x + NODE_WIDTH / 2, y: node.y + NODE_HEIGHT };
  }, []);

  // Socket Click / Wire Connect
  const handleSocketClick = (node: WorkflowNode, socketId: string, isInput: boolean) => {
    if (!connectingFrom) {
      if (!isInput) {
        const coords = getSocketCoords(node, socketId, false);
        setConnectingFrom({ nodeId: node.id, socketId, socketX: coords.x, socketY: coords.y });
        setCurrentMousePos({ x: coords.x, y: coords.y + 20 });
        app.toast("Click an input socket on another node to connect");
      }
    } else {
      // Connect to target input socket
      if (isInput && connectingFrom.nodeId !== node.id && activeWf) {
        const newConn: WorkflowConnection = {
          id: `conn_${Date.now()}`,
          fromNodeId: connectingFrom.nodeId,
          fromSocket: connectingFrom.socketId,
          toNodeId: node.id,
          toSocket: socketId,
        };

        setWorkflows((wfs) =>
          wfs.map((w) => {
            if (w.id !== activeWf.id) return w;
            return {
              ...w,
              connections: [
                ...w.connections.filter(
                  (c) => !(c.fromNodeId === newConn.fromNodeId && c.fromSocket === newConn.fromSocket && c.toNodeId === newConn.toNodeId)
                ),
                newConn,
              ],
            };
          })
        );
        app.toast("Connection created");
      }
      setConnectingFrom(null);
    }
  };

  // Add Node to Active Workflow
  const handleAddNode = (type: NodeType) => {
    if (!activeWf) return;
    const alias = `$node_${activeWf.nodes.length + 1}`;
    const lowestY = activeWf.nodes.reduce((max, n) => Math.max(max, n.y), 40);
    const newNode = createNode(type, alias, 120, lowestY + 160);

    setWorkflows((wfs) =>
      wfs.map((w) => {
        if (w.id !== activeWf.id) return w;
        return {
          ...w,
          nodes: [...w.nodes, newNode],
        };
      })
    );
    setSelectedNodeId(newNode.id);
    setShowAddNodeMenu(false);
    app.toast(`Added ${newNode.name}`);
  };

  // Delete Node
  const handleDeleteNode = (nodeId: string) => {
    if (!activeWf) return;
    setWorkflows((wfs) =>
      wfs.map((w) => {
        if (w.id !== activeWf.id) return w;
        return {
          ...w,
          nodes: w.nodes.filter((n) => n.id !== nodeId),
          connections: w.connections.filter((c) => c.fromNodeId !== nodeId && c.toNodeId !== nodeId),
        };
      })
    );
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
  };

  // Auto Layout Cleanly Top-Down
  const handleAutoLayout = () => {
    if (!activeWf) return;
    let currentY = 50;
    setWorkflows((wfs) =>
      wfs.map((w) => {
        if (w.id !== activeWf.id) return w;
        const arranged = w.nodes.map((node) => {
          const res = { ...node, x: 120, y: currentY };
          currentY += 175;
          return res;
        });
        return { ...w, nodes: arranged };
      })
    );
    setPan({ x: 100, y: 50 });
    setZoom(1);
    app.toast("Layout organized");
  };

  // Fit View
  const handleFitView = () => {
    if (!activeWf || activeWf.nodes.length === 0) return;
    const minX = Math.min(...activeWf.nodes.map((n) => n.x));
    const minY = Math.min(...activeWf.nodes.map((n) => n.y));
    setPan({ x: Math.max(40, 100 - minX), y: Math.max(40, 60 - minY) });
    setZoom(1);
  };

  // Test Run Execution
  const handleRunTest = useCallback(() => {
    if (!activeWf) return;
    const startTime = performance.now();
    const result = executeWorkflow(activeWf, {
      type:
        activeWf.type === "convert"
          ? "convert"
          : activeWf.type === "passive" && activeWf.nodes[0]?.type === "on_intercept_response"
          ? "response"
          : "request",
      raw: testRawInput,
    });
    const durationMs = Math.round((performance.now() - startTime) * 100) / 100;
    setTestResult(result);

    const newLog: ExecutionLog = {
      id: `log_${Date.now()}`,
      workflowId: activeWf.id,
      workflowName: activeWf.name,
      timestamp: new Date().toLocaleTimeString(),
      durationMs,
      status: result.dropped ? "dropped" : result.steps.some((s) => s.status === "error") ? "error" : "success",
      summary: result.dropped ? "Request dropped" : `Executed ${result.steps.length} steps`,
      steps: result.steps,
      initialMessage: testRawInput,
      resultMessage: result.output,
    };

    setExecutionLogs((logs) => [newLog, ...logs.slice(0, 49)]);

    setWorkflows((wfs) =>
      wfs.map((w) => {
        if (w.id !== activeWf.id) return w;
        return {
          ...w,
          stats: {
            ...w.stats,
            totalRuns: w.stats.totalRuns + 1,
            matches: w.stats.matches + 1,
            lastRunAt: new Date().toISOString(),
          },
        };
      })
    );
  }, [activeWf, testRawInput]);

  // Filter workflows list
  const filteredWorkflows = useMemo(() => {
    return workflows.filter((w) => {
      if (typeFilter !== "all" && w.type !== typeFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const matchName = w.name.toLowerCase().includes(q);
        const matchDesc = w.description.toLowerCase().includes(q);
        const matchNode = w.nodes.some((n) => n.name.toLowerCase().includes(q) || n.alias.toLowerCase().includes(q));
        if (!matchName && !matchDesc && !matchNode) return false;
      }
      return true;
    });
  }, [workflows, typeFilter, search]);

  return (
    <div className="wf-container">
      <Split id="workflows:main" dir="row" initial={0.22}>
        {/* Left Sidebar */}
        <div className="wf-sidebar">
          <div className="wf-sidebar-head">
            <div className="wf-sidebar-title-row">
              <div className="wf-sidebar-title">
                <Icon name="workflow" size={17} />
                <span>Workflows</span>
              </div>
              <span className="badge" style={{ fontSize: 9.5 }}>Caido UI</span>
            </div>

            {/* Segmented Filter Control */}
            <div className="wf-segmented-control">
              {(["all", "passive", "active", "convert"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`wf-segment-btn ${typeFilter === t ? "on" : ""}`}
                  onClick={() => setTypeFilter(t)}
                >
                  {t.charAt(0).toUpperCase() + t.slice(1)} ({t === "all" ? workflows.length : workflows.filter((w) => w.type === t).length})
                </button>
              ))}
            </div>

            <input
              type="text"
              className="wf-search-input"
              placeholder="Filter workflows or nodes…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="wf-action-bar">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              style={{ flex: 1 }}
              onClick={() => setShowNewWfModal(true)}
              title="Create a new workflow"
            >
              + New
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowAddGroupModal(true)}
              title="Add a workflow group"
            >
              + Group
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ color: "var(--accent)", borderColor: "var(--accent)" }}
              onClick={() => setShowGenerateModal(true)}
              title="Generate a workflow with AI"
            >
              ✨ Generate
            </button>
          </div>

          {/* Group and Workflow Tree */}
          <div className="wf-sidebar-list">
            {groups.map((grp) => {
              const grpWorkflows = filteredWorkflows.filter((w) => w.groupId === grp.id);
              const isCollapsed = collapsedGroups[grp.id];

              return (
                <div key={grp.id} style={{ marginBottom: 6 }}>
                  <div
                    className="wf-group-header"
                    onClick={() => setCollapsedGroups((prev) => ({ ...prev, [grp.id]: !prev[grp.id] }))}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <Icon name={isCollapsed ? "expand" : "collapse"} size={11} />
                      <span>{grp.name}</span>
                    </div>
                    <span className="badge" style={{ fontSize: 9.5 }}>{grpWorkflows.length}</span>
                  </div>

                  {!isCollapsed && (
                    <div>
                      {grpWorkflows.length === 0 ? (
                        <div style={{ padding: "6px 14px 6px 28px", fontSize: 11, color: "var(--faint)" }}>
                          No workflows in group
                        </div>
                      ) : (
                        grpWorkflows.map((wf) => (
                          <div
                            key={wf.id}
                            className={`wf-item ${wf.id === activeWf?.id ? "on" : ""}`}
                            onClick={() => {
                              setSelectedWfId(wf.id);
                              setSelectedNodeId(null);
                            }}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: 8, overflow: "hidden" }}>
                              <input
                                type="checkbox"
                                checked={wf.enabled}
                                onChange={(e) => {
                                  e.stopPropagation();
                                  setWorkflows((wfs) =>
                                    wfs.map((w) => (w.id === wf.id ? { ...w, enabled: !w.enabled } : w))
                                  );
                                }}
                                title={wf.enabled ? "Workflow active" : "Workflow bypassed"}
                              />
                              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {wf.name}
                              </span>
                            </div>

                            <span
                              className={
                                wf.type === "passive"
                                  ? "wf-badge-passive"
                                  : wf.type === "active"
                                  ? "wf-badge-active"
                                  : "wf-badge-convert"
                              }
                            >
                              {wf.type.toUpperCase()}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Center Canvas & Right Inspector */}
        <div className="wf-main-content">
          {activeWf ? (
            <>
              {/* Canvas Header Toolbar */}
              <div className="wf-toolbar">
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div className="wf-breadcrumb">
                    <span style={{ color: "var(--muted)" }}>Workflows /</span>
                    <input
                      type="text"
                      className="wf-title-input"
                      value={activeWf.name}
                      onChange={(e) => {
                        const newName = e.target.value;
                        setWorkflows((wfs) =>
                          wfs.map((w) => (w.id === activeWf.id ? { ...w, name: newName } : w))
                        );
                      }}
                    />
                  </div>

                  <span
                    className={
                      activeWf.type === "passive"
                        ? "wf-badge-passive"
                        : activeWf.type === "active"
                        ? "wf-badge-active"
                        : "wf-badge-convert"
                    }
                  >
                    {activeWf.type.toUpperCase()}
                  </span>

                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer", marginLeft: 4 }}>
                    <input
                      type="checkbox"
                      checked={activeWf.enabled}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setWorkflows((wfs) =>
                          wfs.map((w) => (w.id === activeWf.id ? { ...w, enabled: checked } : w))
                        );
                      }}
                    />
                    <span style={{ color: activeWf.enabled ? "var(--text)" : "var(--faint)" }}>
                      {activeWf.enabled ? "Active" : "Bypassed"}
                    </span>
                  </label>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    style={{ display: "flex", alignItems: "center", gap: 5 }}
                    onClick={() => {
                      setDockOpen(true);
                      setDockTab("runner");
                      handleRunTest();
                    }}
                  >
                    <span>▶ Test Run</span>
                  </button>

                  <div style={{ position: "relative" }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setShowAddNodeMenu((v) => !v)}
                    >
                      + Add Node ▾
                    </button>

                    {showAddNodeMenu && (
                      <div
                        className="menu"
                        style={{
                          position: "absolute",
                          right: 0,
                          top: "100%",
                          width: 250,
                          zIndex: 60,
                          maxHeight: 420,
                          overflowY: "auto",
                        }}
                      >
                        <div style={{ padding: "4px 8px", fontSize: 10, fontWeight: 700, color: "var(--muted)", textTransform: "uppercase" }}>
                          Triggers
                        </div>
                        {NODE_CATALOG.filter((n) => n.category === "trigger").map((n) => (
                          <div key={n.type} className="menu-item" onClick={() => handleAddNode(n.type)}>
                            {n.name}
                          </div>
                        ))}

                        <div style={{ padding: "4px 8px", fontSize: 10, fontWeight: 700, color: "var(--muted)", textTransform: "uppercase" }}>
                          Conditions
                        </div>
                        {NODE_CATALOG.filter((n) => n.category === "condition").map((n) => (
                          <div key={n.type} className="menu-item" onClick={() => handleAddNode(n.type)}>
                            {n.name}
                          </div>
                        ))}

                        <div style={{ padding: "4px 8px", fontSize: 10, fontWeight: 700, color: "var(--muted)", textTransform: "uppercase" }}>
                          Modifiers & Transforms
                        </div>
                        {NODE_CATALOG.filter((n) => n.category === "modifier").map((n) => (
                          <div key={n.type} className="menu-item" onClick={() => handleAddNode(n.type)}>
                            {n.name}
                          </div>
                        ))}

                        <div style={{ padding: "4px 8px", fontSize: 10, fontWeight: 700, color: "var(--muted)", textTransform: "uppercase" }}>
                          Actions & Scripts
                        </div>
                        {NODE_CATALOG.filter((n) => n.category === "action").map((n) => (
                          <div key={n.type} className="menu-item" onClick={() => handleAddNode(n.type)}>
                            {n.name}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => {
                      setDockOpen((o) => !o);
                      setDockTab("logs");
                    }}
                  >
                    Logs ({executionLogs.length})
                  </button>

                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={handleAutoLayout}
                    title="Auto arrange nodes top-down"
                  >
                    Auto Layout
                  </button>

                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={handleFitView}
                    title="Center and fit nodes"
                  >
                    Fit
                  </button>

                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setZoom((z) => Math.max(0.5, z - 0.1))}
                    title="Zoom Out"
                  >
                    -
                  </button>
                  <span style={{ fontSize: 11, minWidth: 32, textAlign: "center" }}>{Math.round(zoom * 100)}%</span>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setZoom((z) => Math.min(2.0, z + 0.1))}
                    title="Zoom In"
                  >
                    +
                  </button>

                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setShowImportExportModal(true)}
                    title="Export or Import JSON"
                  >
                    JSON
                  </button>

                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={async () => {
                      if (await confirm("Delete workflow?", `Delete "${activeWf.name}" permanently?`, "Delete", "Cancel")) {
                        setWorkflows((wfs) => wfs.filter((w) => w.id !== activeWf.id));
                        setSelectedWfId(workflows.find((w) => w.id !== activeWf.id)?.id ?? "");
                      }
                    }}
                    title="Delete workflow"
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </div>

              {/* Middle Row: Canvas + Docked Inspector */}
              <div style={{ flex: 1, display: "flex", overflow: "hidden", position: "relative" }}>
                {/* Free-form Pan & Zoom Viewport */}
                <div
                  ref={viewportRef}
                  className={`wf-canvas-viewport ${isPanning ? "panning" : ""}`}
                  onMouseDown={handleCanvasMouseDown}
                  onWheel={handleCanvasWheel}
                >
                  <div
                    className="wf-canvas-layer"
                    style={{
                      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                    }}
                  >
                    {/* SVG Wires Layer */}
                    <svg
                      className="wf-svg-layer"
                      style={{
                        width: 4000,
                        height: 4000,
                      }}
                    >
                      <defs>
                        <marker id="arrow" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                          <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--muted)" />
                        </marker>
                      </defs>

                      {/* Established Connections */}
                      {activeWf.connections.map((conn) => {
                        const fromNode = activeWf.nodes.find((n) => n.id === conn.fromNodeId);
                        const toNode = activeWf.nodes.find((n) => n.id === conn.toNodeId);
                        if (!fromNode || !toNode) return null;

                        const fromCoords = getSocketCoords(fromNode, conn.fromSocket, false);
                        const toCoords = getSocketCoords(toNode, conn.toSocket, true);

                        const deltaY = Math.max(35, Math.abs(toCoords.y - fromCoords.y) * 0.45);
                        const pathData = `M ${fromCoords.x} ${fromCoords.y} C ${fromCoords.x} ${fromCoords.y + deltaY}, ${toCoords.x} ${toCoords.y - deltaY}, ${toCoords.x} ${toCoords.y}`;

                        const isHovered = hoveredCableId === conn.id;
                        const strokeColor =
                          conn.fromSocket === "true"
                            ? "#10b981"
                            : conn.fromSocket === "false"
                            ? "#f43f5e"
                            : "var(--accent)";

                        return (
                          <g
                            key={conn.id}
                            onMouseEnter={() => setHoveredCableId(conn.id)}
                            onMouseLeave={() => setHoveredCableId(null)}
                            style={{ cursor: "pointer" }}
                          >
                            <path
                              d={pathData}
                              fill="none"
                              stroke={strokeColor}
                              strokeWidth={isHovered ? 3.5 : 2.2}
                              strokeDasharray={conn.fromSocket === "false" ? "5 5" : undefined}
                              opacity={isHovered ? 1 : 0.8}
                            />
                            {/* Broad transparent path for clicking to disconnect */}
                            <path
                              d={pathData}
                              fill="none"
                              stroke="transparent"
                              strokeWidth="16"
                              onClick={(e) => {
                                e.stopPropagation();
                                setWorkflows((wfs) =>
                                  wfs.map((w) =>
                                    w.id === activeWf.id
                                      ? { ...w, connections: w.connections.filter((c) => c.id !== conn.id) }
                                      : w
                                  )
                                );
                                app.toast("Disconnected cable");
                              }}
                            >
                              <title>Click to disconnect cable</title>
                            </path>
                          </g>
                        );
                      })}

                      {/* Live Connecting Wire following mouse cursor */}
                      {connectingFrom && (
                        <path
                          d={`M ${connectingFrom.socketX} ${connectingFrom.socketY} C ${connectingFrom.socketX} ${connectingFrom.socketY + 40}, ${currentMousePos.x} ${currentMousePos.y - 40}, ${currentMousePos.x} ${currentMousePos.y}`}
                          fill="none"
                          stroke="var(--accent)"
                          strokeWidth="2.5"
                          strokeDasharray="4 4"
                          opacity="0.9"
                        />
                      )}
                    </svg>

                    {/* Nodes Layer */}
                    {activeWf.nodes.map((node) => {
                      const isSelected = node.id === selectedNodeId;

                      return (
                        <div
                          key={node.id}
                          className={`wf-node ${isSelected ? "selected" : ""}`}
                          style={{
                            left: node.x,
                            top: node.y,
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedNodeId(node.id);
                          }}
                        >
                          {/* Top Input Socket */}
                          {node.category !== "trigger" && (
                            <div
                              className="wf-socket wf-socket-in"
                              title="Input Socket (Drop cable here)"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSocketClick(node, "input", true);
                              }}
                            >
                              <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                                <path d="M12 5v14M19 12l-7 7-7-7" />
                              </svg>
                            </div>
                          )}

                          {/* Node Header */}
                          <div
                            className={`wf-node-head ${node.category}`}
                            onMouseDown={(e) => handleNodeMouseDown(e, node)}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: 6, overflow: "hidden" }}>
                              <span className="wf-node-alias">{node.alias}</span>
                              <span style={{ fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {node.name}
                              </span>
                            </div>
                            <button
                              type="button"
                              className="btn btn-ghost"
                              style={{ padding: "0 4px", height: "auto", fontSize: 12 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteNode(node.id);
                              }}
                              title="Delete node"
                            >
                              ✕
                            </button>
                          </div>

                          {/* Node Body Details */}
                          <div className="wf-node-body">
                            {node.type === "on_intercept_request" && (
                              <div><b>Trigger:</b> {node.config.method || "ALL"} {node.config.urlPattern || "any URL"}</div>
                            )}
                            {node.type === "on_intercept_response" && (
                              <div><b>Trigger:</b> HTTP Response {node.config.statusPattern || "(All status)"}</div>
                            )}
                            {node.type === "condition" && (
                              <div><b>If:</b> {node.config.target} {node.config.operator} <code>"{node.config.value}"</code></div>
                            )}
                            {node.type === "if_else_script" && (
                              <div><b>If/Else:</b> JavaScript boolean evaluate</div>
                            )}
                            {node.type === "match_replace" && (
                              <div><b>Replace in {node.config.location}:</b> <code>"{node.config.matchRegex}"</code> → <code>"{node.config.replaceText}"</code></div>
                            )}
                            {node.type === "set_header" && (
                              <div><b>Set:</b> <code>{node.config.headerName}</code> = {node.config.headerValue}</div>
                            )}
                            {node.type === "remove_header" && (
                              <div><b>Remove:</b> <code>{node.config.headerName}</code></div>
                            )}
                            {node.type === "encode_decode" && (
                              <div><b>Codec:</b> {node.config.transform}</div>
                            )}
                            {node.type === "javascript" && (
                              <div><b>QuickJS:</b> Custom script execution</div>
                            )}
                            {node.type === "drop_request" && (
                              <div style={{ color: "#f43f5e" }}><b>Drop:</b> {node.config.reason || "Policy block"}</div>
                            )}
                            {node.type === "send_replay" && (
                              <div><b>Action:</b> Dispatch to Replay workbench</div>
                            )}
                            {node.type === "create_finding" && (
                              <div><b>Action:</b> Create Finding: {node.config.title}</div>
                            )}
                          </div>

                          {/* Node Footer */}
                          <div className="wf-node-foot">
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              style={{ fontSize: 10, padding: "2px 6px" }}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedNodeId(node.id);
                              }}
                            >
                              Configure
                            </button>
                            <span style={{ color: "var(--faint)", fontSize: 10 }}>{node.category.toUpperCase()}</span>
                          </div>

                          {/* Bottom Output Sockets */}
                          {node.category === "condition" ? (
                            <>
                              <div
                                className="wf-socket wf-socket-true"
                                title="True branch (Click to drag wire)"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSocketClick(node, "true", false);
                                }}
                              >
                                <svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                                  <path d="M12 5v14M19 12l-7 7-7-7" />
                                </svg>
                              </div>
                              <span className="wf-socket-label wf-socket-label-true">True</span>

                              <div
                                className="wf-socket wf-socket-false"
                                title="False branch (Click to drag wire)"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSocketClick(node, "false", false);
                                }}
                              >
                                <svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                                  <path d="M12 5v14M19 12l-7 7-7-7" />
                                </svg>
                              </div>
                              <span className="wf-socket-label wf-socket-label-false">False</span>
                            </>
                          ) : node.type !== "drop_request" ? (
                            <div
                              className="wf-socket wf-socket-out"
                              title="Output Socket (Click to drag wire)"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSocketClick(node, node.outputs[0]?.id || "output", false);
                              }}
                            >
                              <svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                                <path d="M12 5v14M19 12l-7 7-7-7" />
                              </svg>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Docked Right Inspector */}
                {activeNode && (
                  <div className="wf-inspector">
                    <div className="wf-inspector-head">
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span className="wf-node-alias">{activeNode.alias}</span>
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{activeNode.name}</span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => setSelectedNodeId(null)}
                      >
                        ✕
                      </button>
                    </div>

                    <div className="wf-inspector-body">
                      <div className="field">
                        <label className="label">Alias (reference downstream as <code>${activeNode.alias}.data</code>)</label>
                        <input
                          type="text"
                          className="input"
                          value={activeNode.alias}
                          onChange={(e) => {
                            const val = e.target.value;
                            setWorkflows((wfs) =>
                              wfs.map((w) =>
                                w.id === activeWf.id
                                  ? { ...w, nodes: w.nodes.map((n) => (n.id === activeNode.id ? { ...n, alias: val } : n)) }
                                  : w
                              )
                            );
                          }}
                        />
                      </div>

                      {/* Type-specific Fields */}
                      {activeNode.type === "on_intercept_request" && (
                        <>
                          <div className="field">
                            <label className="label">HTTP Method</label>
                            <select
                              className="select"
                              value={activeNode.config.method || "ALL"}
                              onChange={(e) => {
                                const val = e.target.value;
                                setWorkflows((wfs) =>
                                  wfs.map((w) =>
                                    w.id === activeWf.id
                                      ? { ...w, nodes: w.nodes.map((n) => (n.id === activeNode.id ? { ...n, config: { ...n.config, method: val } } : n)) }
                                      : w
                                  )
                                );
                              }}
                            >
                              <option value="ALL">ALL Methods</option>
                              <option value="GET">GET</option>
                              <option value="POST">POST</option>
                              <option value="PUT">PUT</option>
                              <option value="DELETE">DELETE</option>
                              <option value="PATCH">PATCH</option>
                            </select>
                          </div>

                          <div className="field">
                            <label className="label">URL Regex Filter</label>
                            <input
                              type="text"
                              className="input"
                              placeholder="e.g. /api/.* or \.internal"
                              value={activeNode.config.urlPattern || ""}
                              onChange={(e) => {
                                const val = e.target.value;
                                setWorkflows((wfs) =>
                                  wfs.map((w) =>
                                    w.id === activeWf.id
                                      ? { ...w, nodes: w.nodes.map((n) => (n.id === activeNode.id ? { ...n, config: { ...n.config, urlPattern: val } } : n)) }
                                      : w
                                )
                              );
                            }}
                          />
                        </div>
                      </>
                    )}

                    {activeNode.type === "condition" && (
                      <>
                        <div className="field">
                          <label className="label">Target Subject</label>
                          <select
                            className="select"
                            value={activeNode.config.target || "url"}
                            onChange={(e) => {
                              const val = e.target.value;
                              setWorkflows((wfs) =>
                                wfs.map((w) =>
                                  w.id === activeWf.id
                                    ? { ...w, nodes: w.nodes.map((n) => (n.id === activeNode.id ? { ...n, config: { ...n.config, target: val } } : n)) }
                                    : w
                                )
                              );
                            }}
                          >
                            <option value="url">URL Path / Full URL</option>
                            <option value="method">HTTP Method</option>
                            <option value="status">Status Code</option>
                            <option value="body">Request/Response Body</option>
                            <option value="header:host">Header: Host</option>
                            <option value="header:authorization">Header: Authorization</option>
                            <option value="header:content-type">Header: Content-Type</option>
                          </select>
                        </div>

                        <div className="field">
                          <label className="label">Evaluation Operator</label>
                          <select
                            className="select"
                            value={activeNode.config.operator || "matches_regex"}
                            onChange={(e) => {
                              const val = e.target.value;
                              setWorkflows((wfs) =>
                                wfs.map((w) =>
                                  w.id === activeWf.id
                                    ? { ...w, nodes: w.nodes.map((n) => (n.id === activeNode.id ? { ...n, config: { ...n.config, operator: val } } : n)) }
                                    : w
                                )
                              );
                            }}
                          >
                            <option value="matches_regex">Matches Regex</option>
                            <option value="contains">Contains Substring</option>
                            <option value="not_contains">Does Not Contain</option>
                            <option value="equals">Exact Equals</option>
                            <option value="exists">Exists / Non-empty</option>
                          </select>
                        </div>

                        <div className="field">
                          <label className="label">Match Value</label>
                          <input
                            type="text"
                            className="input"
                            value={activeNode.config.value || ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              setWorkflows((wfs) =>
                                wfs.map((w) =>
                                  w.id === activeWf.id
                                    ? { ...w, nodes: w.nodes.map((n) => (n.id === activeNode.id ? { ...n, config: { ...n.config, value: val } } : n)) }
                                    : w
                                )
                              );
                            }}
                          />
                        </div>
                      </>
                    )}

                    {activeNode.type === "match_replace" && (
                      <>
                        <div className="field">
                          <label className="label">Location</label>
                          <select
                            className="select"
                            value={activeNode.config.location || "body"}
                            onChange={(e) => {
                              const val = e.target.value;
                              setWorkflows((wfs) =>
                                wfs.map((w) =>
                                  w.id === activeWf.id
                                    ? { ...w, nodes: w.nodes.map((n) => (n.id === activeNode.id ? { ...n, config: { ...n.config, location: val } } : n)) }
                                    : w
                                )
                              );
                            }}
                          >
                            <option value="body">Body</option>
                            <option value="headers">Headers</option>
                            <option value="entire">Entire Raw Message</option>
                          </select>
                        </div>

                        <div className="field">
                          <label className="label">Match Pattern</label>
                          <input
                            type="text"
                            className="input"
                            value={activeNode.config.matchRegex || ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              setWorkflows((wfs) =>
                                wfs.map((w) =>
                                  w.id === activeWf.id
                                    ? { ...w, nodes: w.nodes.map((n) => (n.id === activeNode.id ? { ...n, config: { ...n.config, matchRegex: val } } : n)) }
                                    : w
                                )
                              );
                            }}
                          />
                        </div>

                        <div className="field">
                          <label className="label">Replacement Text</label>
                          <input
                            type="text"
                            className="input"
                            value={activeNode.config.replaceText || ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              setWorkflows((wfs) =>
                                wfs.map((w) =>
                                  w.id === activeWf.id
                                    ? { ...w, nodes: w.nodes.map((n) => (n.id === activeNode.id ? { ...n, config: { ...n.config, replaceText: val } } : n)) }
                                    : w
                                )
                              );
                            }}
                          />
                        </div>
                      </>
                    )}

                    {activeNode.type === "set_header" && (
                      <>
                        <div className="field">
                          <label className="label">Header Name</label>
                          <input
                            type="text"
                            className="input"
                            placeholder="e.g. Authorization or X-Custom"
                            value={activeNode.config.headerName || ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              setWorkflows((wfs) =>
                                wfs.map((w) =>
                                  w.id === activeWf.id
                                    ? { ...w, nodes: w.nodes.map((n) => (n.id === activeNode.id ? { ...n, config: { ...n.config, headerName: val } } : n)) }
                                    : w
                                )
                              );
                            }}
                          />
                        </div>

                        <div className="field">
                          <label className="label">Header Value</label>
                          <input
                            type="text"
                            className="input"
                            placeholder="e.g. Bearer token123"
                            value={activeNode.config.headerValue || ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              setWorkflows((wfs) =>
                                wfs.map((w) =>
                                  w.id === activeWf.id
                                    ? { ...w, nodes: w.nodes.map((n) => (n.id === activeNode.id ? { ...n, config: { ...n.config, headerValue: val } } : n)) }
                                    : w
                                )
                              );
                            }}
                          />
                        </div>
                      </>
                    )}

                    {activeNode.type === "encode_decode" && (
                      <div className="field">
                        <label className="label">Codec Transformation</label>
                        <select
                          className="select"
                          value={activeNode.config.transform || "base64_decode"}
                          onChange={(e) => {
                            const val = e.target.value;
                            setWorkflows((wfs) =>
                              wfs.map((w) =>
                                w.id === activeWf.id
                                  ? { ...w, nodes: w.nodes.map((n) => (n.id === activeNode.id ? { ...n, config: { ...n.config, transform: val } } : n)) }
                                  : w
                              )
                            );
                          }}
                        >
                          <option value="base64_decode">Base64 Decode</option>
                          <option value="base64_encode">Base64 Encode</option>
                          <option value="url_decode">URL Decode</option>
                          <option value="url_encode">URL Encode</option>
                          <option value="hex_decode">Hex Decode</option>
                          <option value="hex_encode">Hex Encode</option>
                          <option value="jwt_decode">JWT Token Decode & Format</option>
                        </select>
                      </div>
                    )}

                    {(activeNode.type === "javascript" || activeNode.type === "if_else_script") && (
                      <div className="field">
                        <label className="label">QuickJS Script Code</label>
                        <textarea
                          className="input multiline mono full"
                          rows={13}
                          value={activeNode.config.code || ""}
                          onChange={(e) => {
                            const val = e.target.value;
                            setWorkflows((wfs) =>
                              wfs.map((w) =>
                                w.id === activeWf.id
                                  ? { ...w, nodes: w.nodes.map((n) => (n.id === activeNode.id ? { ...n, config: { ...n.config, code: val } } : n)) }
                                  : w
                              )
                            );
                          }}
                        />
                        <span style={{ fontSize: 10, color: "var(--faint)" }}>
                          Available: <code>data</code>, <code>context.url</code>, <code>context.method</code>, <code>context.headers</code>.
                        </span>
                      </div>
                    )}

                    {activeNode.type === "drop_request" && (
                      <div className="field">
                        <label className="label">Drop Reason</label>
                        <input
                          type="text"
                          className="input"
                          value={activeNode.config.reason || ""}
                          onChange={(e) => {
                            const val = e.target.value;
                            setWorkflows((wfs) =>
                              wfs.map((w) =>
                                w.id === activeWf.id
                                  ? { ...w, nodes: w.nodes.map((n) => (n.id === activeNode.id ? { ...n, config: { ...n.config, reason: val } } : n)) }
                                  : w
                              )
                            );
                          }}
                        />
                      </div>
                    )}

                    <div style={{ marginTop: 10, display: "flex", gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        style={{ color: "#f43f5e" }}
                        onClick={() => handleDeleteNode(activeNode.id)}
                      >
                        Remove Node
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Dock: Test Runner & Execution History */}
            {dockOpen && (
              <div className="wf-bottom-dock">
                <div className="wf-dock-head">
                  <div className="wf-dock-tabs">
                    <button
                      type="button"
                      className={`wf-dock-tab ${dockTab === "runner" ? "on" : ""}`}
                      onClick={() => setDockTab("runner")}
                    >
                      Test Runner & Diff
                    </button>
                    <button
                      type="button"
                      className={`wf-dock-tab ${dockTab === "logs" ? "on" : ""}`}
                      onClick={() => setDockTab("logs")}
                    >
                      Execution Traces ({executionLogs.length})
                    </button>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    {dockTab === "runner" && (
                      <>
                        <select
                          className="select"
                          style={{ fontSize: 11, height: 24 }}
                          onChange={(e) => {
                            const preset = SAMPLE_PRESETS.find((p) => p.name === e.target.value);
                            if (preset) setTestRawInput(preset.raw);
                          }}
                        >
                          <option value="">Load Sample Message</option>
                          {SAMPLE_PRESETS.map((p) => (
                            <option key={p.name} value={p.name}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={handleRunTest}
                        >
                          ▶ Run
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => setDockOpen(false)}
                    >
                      ✕
                    </button>
                  </div>
                </div>

                {dockTab === "runner" ? (
                  <div className="wf-dock-body">
                    {/* Left: Input Message */}
                    <div style={{ flex: 1, display: "flex", flexDirection: "column", borderRight: "1px solid var(--border)" }}>
                      <div style={{ padding: "4px 10px", fontSize: 10.5, background: "var(--panel-2)", color: "var(--muted)", fontWeight: 600 }}>
                        INPUT HTTP MESSAGE
                      </div>
                      <textarea
                        className="input multiline mono full"
                        style={{ flex: 1, border: "none", resize: "none", borderRadius: 0, fontSize: 11.5 }}
                        value={testRawInput}
                        onChange={(e) => setTestRawInput(e.target.value)}
                      />
                    </div>

                    {/* Right: Output Message & Path */}
                    <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
                      <div style={{ padding: "4px 10px", fontSize: 10.5, background: "var(--panel-2)", color: "var(--muted)", fontWeight: 600, display: "flex", justifyContent: "space-between" }}>
                        <span>TRANSFORMED RESULT</span>
                        {testResult && (
                          <span style={{ color: testResult.dropped ? "#f43f5e" : "#10b981", fontWeight: 700 }}>
                            {testResult.dropped ? "DROPPED / BLOCKED" : "PASSED / MODIFIED"}
                          </span>
                        )}
                      </div>
                      <textarea
                        readOnly
                        className="input multiline mono full"
                        style={{ flex: 1, border: "none", resize: "none", borderRadius: 0, background: "var(--panel)", fontSize: 11.5 }}
                        value={testResult?.output ?? ""}
                        placeholder="Click 'Run' to test the workflow execution."
                      />
                    </div>
                  </div>
                ) : (
                  <div style={{ flex: 1, overflowY: "auto", padding: 10 }}>
                    {executionLogs.length === 0 ? (
                      <div style={{ textAlign: "center", padding: 30, color: "var(--faint)", fontSize: 12 }}>
                        No execution traces recorded yet. Test run a workflow to see node execution steps.
                      </div>
                    ) : (
                      <table className="table full" style={{ fontSize: 11.5 }}>
                        <thead>
                          <tr>
                            <th>Time</th>
                            <th>Status</th>
                            <th>Summary</th>
                            <th>Duration</th>
                            <th>Steps Fired</th>
                          </tr>
                        </thead>
                        <tbody>
                          {executionLogs.map((log) => (
                            <tr key={log.id}>
                              <td>{log.timestamp}</td>
                              <td>
                                <span
                                  className={
                                    log.status === "success"
                                      ? "wf-badge-passive"
                                      : log.status === "dropped"
                                      ? "wf-badge-active"
                                      : "badge"
                                  }
                                >
                                  {log.status.toUpperCase()}
                                </span>
                              </td>
                              <td>{log.summary}</td>
                              <td>{log.durationMs} ms</td>
                              <td>{log.steps.length}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              flex: 1,
              color: "var(--muted)",
              gap: 12,
            }}
          >
            <Icon name="workflow" size={44} />
            <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text)" }}>Workflows Automation</div>
            <div style={{ fontSize: 12, maxWidth: 360, textAlign: "center", color: "var(--faint)" }}>
              Select a workflow from the left sidebar or generate an automated node graph to begin.
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setShowNewWfModal(true)}
            >
              + Create Workflow
            </button>
          </div>
        )}
      </div>
    </Split>

    {/* --- MODALS --- */}

    {/* New Workflow Modal */}
    {showNewWfModal && (
      <div className="confirm-backdrop">
        <div className="confirm-dialog" role="dialog" aria-modal="true" style={{ width: 440 }}>
          <h2>Create New Workflow</h2>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 14 }}>
            <div className="field">
              <label className="label">Workflow Name</label>
              <input
                type="text"
                className="input"
                id="new-wf-name"
                placeholder="e.g. Add Custom Auth Header"
                defaultValue="Custom Proxy Workflow"
              />
            </div>

            <div className="field">
              <label className="label">Group / Folder</label>
              <select className="select" id="new-wf-group" defaultValue={groups[0]?.id}>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="label">Workflow Type</label>
              <select className="select" id="new-wf-type" defaultValue="passive">
                <option value="passive">Passive (Proxy Intercept)</option>
                <option value="active">Active (On-Demand / Manual)</option>
                <option value="convert">Convert (Data Transformation)</option>
              </select>
            </div>

            <div className="row spread" style={{ marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setShowNewWfModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const name = (document.getElementById("new-wf-name") as HTMLInputElement)?.value || "New Workflow";
                  const groupId = (document.getElementById("new-wf-group") as HTMLSelectElement)?.value || groups[0]?.id || "grp_custom";
                  const type = ((document.getElementById("new-wf-type") as HTMLSelectElement)?.value || "passive") as WorkflowType;

                  const triggerType = type === "convert" ? "convert_trigger" : type === "active" ? "active_trigger" : "on_intercept_request";
                  const trigger = createNode(triggerType, "$start", 120, 60);

                  const newWf: Workflow = {
                    id: `wf_${Date.now()}`,
                    name,
                    groupId,
                    type,
                    enabled: true,
                    description: "Custom user workflow",
                    nodes: [trigger],
                    connections: [],
                    stats: { totalRuns: 0, matches: 0, errors: 0, lastRunAt: null },
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                  };

                  setWorkflows((prev) => [...prev, newWf]);
                  setSelectedWfId(newWf.id);
                  setShowNewWfModal(false);
                  app.toast(`Created "${name}"`);
                }}
              >
                Create
              </button>
            </div>
          </div>
        </div>
      </div>
    )}

    {/* Add Group Modal */}
    {showAddGroupModal && (
      <div className="confirm-backdrop">
        <div className="confirm-dialog" role="dialog" aria-modal="true" style={{ width: 380 }}>
          <h2>Add Workflow Group</h2>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 14 }}>
            <div className="field">
              <label className="label">Group Name</label>
              <input
                type="text"
                className="input"
                id="new-grp-name"
                placeholder="e.g. Bug Bounty Rules"
              />
            </div>

            <div className="row spread" style={{ marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setShowAddGroupModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const name = (document.getElementById("new-grp-name") as HTMLInputElement)?.value;
                  if (!name?.trim()) return;
                  const newGrp: WorkflowGroup = {
                    id: `grp_${Date.now()}`,
                    name: name.trim(),
                  };
                  setGroups((prev) => [...prev, newGrp]);
                  setShowAddGroupModal(false);
                  app.toast(`Created group "${name}"`);
                }}
              >
                Add Group
              </button>
            </div>
          </div>
        </div>
      </div>
    )}

    {/* Generate Workflow Modal */}
    {showGenerateModal && (
      <div className="confirm-backdrop">
        <div className="confirm-dialog" role="dialog" aria-modal="true" style={{ width: 560 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 18 }}>✨</span>
            <h2>Generate Workflow with AI</h2>
          </div>
          <p style={{ fontSize: 12, color: "var(--muted)", margin: "6px 0 14px" }}>
            Describe the logic you want to automate, or select a pre-built template to generate the complete node graph.
          </p>

          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="field">
              <label className="label">Prompt Description</label>
              <textarea
                className="input multiline full"
                id="gen-prompt"
                rows={3}
                placeholder="e.g. Add Authorization: Bearer token to all api.target.com requests, or drop telemetry"
                defaultValue="Add Authorization: Bearer secret_api_token to all requests to /api/ endpoints"
              />
            </div>

            <div className="row gap">
              <div className="field" style={{ flex: 1 }}>
                <label className="label">Type</label>
                <select className="select" id="gen-type" defaultValue="passive">
                  <option value="passive">Passive (Proxy Intercept)</option>
                  <option value="active">Active (On-Demand)</option>
                  <option value="convert">Convert (Transform)</option>
                </select>
              </div>

              <div className="field" style={{ flex: 1 }}>
                <label className="label">Target Group</label>
                <select className="select" id="gen-group" defaultValue={groups[0]?.id}>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="label" style={{ marginBottom: 6 }}>1-Click Templates</label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                {[
                  { label: "Inject Bearer Token to API", desc: "Adds Authorization header on match", prompt: "Add Authorization: Bearer <token> to /api/ requests", type: "passive" },
                  { label: "Drop Analytics & Telemetry", desc: "Blocks tracking endpoints", prompt: "Drop requests to analytics and telemetry domains", type: "passive" },
                  { label: "403 Bypass Header Prober", desc: "Appends X-Original-URL & IP headers", prompt: "Add X-Original-URL: /admin and X-Forwarded-For: 127.0.0.1", type: "active" },
                  { label: "Decode JWT & Show Payload", desc: "Parses tokens in convert workbench", prompt: "Decode JWT token and output claims", type: "convert" },
                ].map((tpl, i) => (
                  <div
                    key={i}
                    className="wf-template-card"
                    onClick={() => {
                      const input = document.getElementById("gen-prompt") as HTMLTextAreaElement;
                      const typeSelect = document.getElementById("gen-type") as HTMLSelectElement;
                      if (input) input.value = tpl.prompt;
                      if (typeSelect) typeSelect.value = tpl.type;
                    }}
                  >
                    <div style={{ fontWeight: 600, fontSize: 11.5 }}>{tpl.label}</div>
                    <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 2 }}>{tpl.desc}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="row spread" style={{ marginTop: 14 }}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setShowGenerateModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const prompt = (document.getElementById("gen-prompt") as HTMLTextAreaElement)?.value || "Custom Flow";
                  const type = ((document.getElementById("gen-type") as HTMLSelectElement)?.value || "passive") as WorkflowType;
                  const groupId = (document.getElementById("gen-group") as HTMLSelectElement)?.value || groups[0]?.id || "grp_custom";

                  const generated = generateWorkflowFromPrompt(prompt, type, groupId);
                  setWorkflows((prev) => [...prev, generated]);
                  setSelectedWfId(generated.id);
                  setShowGenerateModal(false);
                  app.toast(`Generated "${generated.name}" with ${generated.nodes.length} nodes!`);
                }}
              >
                ✨ Generate Workflow
              </button>
            </div>
          </div>
        </div>
      </div>
    )}

    {/* Import / Export JSON Modal */}
    {showImportExportModal && (
      <div className="confirm-backdrop">
        <div className="confirm-dialog" role="dialog" aria-modal="true" style={{ width: 620 }}>
          <h2>Import / Export Workflows (JSON)</h2>
          <p style={{ fontSize: 12, color: "var(--muted)", margin: "6px 0 12px" }}>
            Export current workflows for sharing or import workflows in Caido-compatible JSON format.
          </p>

          <textarea
            className="input multiline mono full"
            rows={12}
            id="json-exchange"
            defaultValue={JSON.stringify(workflows, null, 2)}
          />

          <div className="row spread" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setShowImportExportModal(false)}
            >
              Close
            </button>

            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const text = (document.getElementById("json-exchange") as HTMLTextAreaElement)?.value;
                  if (text) {
                    navigator.clipboard.writeText(text);
                    app.toast("Copied JSON to clipboard");
                  }
                }}
              >
                Copy JSON
              </button>

              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  try {
                    const text = (document.getElementById("json-exchange") as HTMLTextAreaElement)?.value;
                    if (!text) return;
                    const parsed = JSON.parse(text);
                    const list = Array.isArray(parsed) ? parsed : [parsed];
                    setWorkflows((prev) => [...list, ...prev]);
                    setShowImportExportModal(false);
                    app.toast(`Imported ${list.length} workflow(s)`);
                  } catch (e: any) {
                    app.toast(`Import failed: ${e.message}`, "error");
                  }
                }}
              >
                Import
              </button>
            </div>
          </div>
        </div>
      </div>
    )}
  </div>
);
}
