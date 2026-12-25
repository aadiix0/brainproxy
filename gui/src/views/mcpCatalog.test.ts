import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_MCP_CONFIG,
  MCP_EXCLUDED,
  MCP_TOOLS,
  buildClientConfig,
  buildCliArgsFromTool,
  evaluateApproval,
  normalizeMcpState,
  parseJsonArgs,
  validateServerBounds,
} from "./mcpCatalog.ts";

test("MCP catalog covers all four groups with unique tool names", () => {
  const names = new Set(MCP_TOOLS.map((t) => t.name));
  assert.equal(names.size, MCP_TOOLS.length);
  const groups = new Set(MCP_TOOLS.map((t) => t.group));
  assert.deepEqual(
    [...groups].sort(),
    ["fuzz_codec_diff_seq", "proxy_replay", "scanner_findings_oob", "scope_sitemap_auth"],
  );
  assert.ok(MCP_EXCLUDED.length >= 15);
});

test("buildClientConfig generates schema-accurate snippets for OpenCode, VS Code, Codex, and HuntBot", () => {
  const opencodeLocal = buildClientConfig({
    client: "opencode",
    mode: "local",
    config: DEFAULT_MCP_CONFIG,
    projectPath: "/tmp/demo.bpdb",
    disabledTools: [],
  });
  const parsedLocal = JSON.parse(opencodeLocal.content);
  assert.equal(parsedLocal.$schema, "https://opencode.ai/config.json");
  assert.equal(parsedLocal.mcp.servers.brainproxy.type, "local");
  assert.ok(Array.isArray(parsedLocal.mcp.servers.brainproxy.command));

  const opencodeRemote = buildClientConfig({
    client: "opencode",
    mode: "remote",
    config: DEFAULT_MCP_CONFIG,
    projectPath: "/tmp/demo.bpdb",
    disabledTools: [],
  });
  const parsedRemote = JSON.parse(opencodeRemote.content);
  assert.equal(parsedRemote.mcp.servers.brainproxy.type, "remote");
  assert.match(parsedRemote.mcp.servers.brainproxy.url, /http:\/\/127\.0\.0\.1:8787\/mcp/);

  const vscode = buildClientConfig({
    client: "vscode",
    mode: "local",
    config: DEFAULT_MCP_CONFIG,
    projectPath: "/tmp/demo.bpdb",
    disabledTools: [],
  });
  assert.equal(JSON.parse(vscode.content).servers.brainproxy.type, "stdio");

  const codex = buildClientConfig({
    client: "codex",
    mode: "local",
    config: DEFAULT_MCP_CONFIG,
    projectPath: "/tmp/demo.bpdb",
    disabledTools: [],
  });
  assert.equal(codex.language, "toml");
  assert.match(codex.content, /\[mcp_servers\.brainproxy\]/);

  const orch = buildClientConfig({
    client: "orchestrator",
    mode: "remote",
    config: DEFAULT_MCP_CONFIG,
    projectPath: "/tmp/demo.bpdb",
    disabledTools: ["race_run"],
  });
  const parsedOrch = JSON.parse(orch.content);
  assert.ok(parsedOrch.agents.includes("hackbot"));
  assert.ok(parsedOrch.agents.includes("huntbot"));
  assert.ok(parsedOrch.disabledTools.includes("race_run"));

  const liveUrl = "http://127.0.0.1:9876/mcp";
  const liveToken = "tok_test_bearer_123";
  const expectedAuth = `Bearer ${liveToken}`;

  const orchLive = JSON.parse(
    buildClientConfig({
      client: "orchestrator",
      mode: "remote",
      config: DEFAULT_MCP_CONFIG,
      projectPath: "/tmp/shared.bpdb",
      activeProjectPath: "/tmp/active.bpdb",
      disabledTools: [],
      httpUrl: liveUrl,
      httpAuthToken: liveToken,
      httpTokenFile: "/home/user/.local/share/brainproxy/mcp-http-token",
    }).content,
  );
  assert.equal(orchLive.mcp.transport, "http");
  assert.equal(orchLive.mcp.url, liveUrl);
  assert.equal(orchLive.mcp.headers.Authorization, expectedAuth);
  assert.equal(orchLive.mcp.tokenFile, "/home/user/.local/share/brainproxy/mcp-http-token");
  assert.equal(orchLive.mcp.routing, "active_open_project");
  assert.equal(orchLive.activeProjectHint, "/tmp/active.bpdb");

  const orchRedacted = JSON.parse(
    buildClientConfig({
      client: "orchestrator",
      mode: "remote",
      config: DEFAULT_MCP_CONFIG,
      projectPath: "/tmp/shared.bpdb",
      activeProjectPath: "/tmp/active.bpdb",
      disabledTools: [],
      httpUrl: liveUrl,
      httpTokenFile: "/home/user/.local/share/brainproxy/mcp-http-token",
    }).content,
  );
  assert.equal(orchRedacted.mcp.headers.Authorization, "Bearer <BRAINPROXY_MCP_TOKEN>");
  assert.equal(orchRedacted.mcp.tokenFile, "/home/user/.local/share/brainproxy/mcp-http-token");

  const opencodeLive = JSON.parse(
    buildClientConfig({
      client: "opencode",
      mode: "remote",
      config: DEFAULT_MCP_CONFIG,
      projectPath: "/tmp/demo.bpdb",
      disabledTools: [],
      httpUrl: liveUrl,
      httpAuthToken: liveToken,
    }).content,
  );
  assert.equal(opencodeLive.mcp.servers.brainproxy.url, liveUrl);
  assert.equal(opencodeLive.mcp.servers.brainproxy.headers.Authorization, expectedAuth);

  const vscodeLive = JSON.parse(
    buildClientConfig({
      client: "vscode",
      mode: "remote",
      config: DEFAULT_MCP_CONFIG,
      projectPath: "/tmp/demo.bpdb",
      disabledTools: [],
      httpUrl: liveUrl,
      httpAuthToken: liveToken,
    }).content,
  );
  assert.equal(vscodeLive.servers.brainproxy.type, "http");
  assert.equal(vscodeLive.servers.brainproxy.url, liveUrl);
  assert.equal(vscodeLive.servers.brainproxy.headers.Authorization, expectedAuth);

  const codexLive = buildClientConfig({
    client: "codex",
    mode: "remote",
    config: DEFAULT_MCP_CONFIG,
    projectPath: "/tmp/demo.bpdb",
    disabledTools: [],
    httpUrl: liveUrl,
    httpAuthToken: liveToken,
  });
  assert.equal(codexLive.language, "toml");
  assert.match(codexLive.content, /url = "http:\/\/127\.0\.0\.1:9876\/mcp"/);
  assert.match(codexLive.content, /Authorization = "Bearer tok_test_bearer_123"/);
});

test("evaluateApproval enforces exclusions, scope, read-only, overrides, and auto-approve toggle", () => {
  const sendTool = MCP_TOOLS.find((t) => t.name === "send")!;
  const histTool = MCP_TOOLS.find((t) => t.name === "history_list")!;

  assert.equal(
    evaluateApproval({
      tool: undefined,
      toolName: "findings_remove",
      config: DEFAULT_MCP_CONFIG,
      disabledTools: [],
      toolRules: {},
      scopeStatus: "local",
    }).action,
    "block",
  );

  assert.equal(
    evaluateApproval({
      tool: sendTool,
      toolName: "send",
      config: { ...DEFAULT_MCP_CONFIG, requireScope: true },
      disabledTools: [],
      toolRules: {},
      scopeStatus: "out_of_scope",
    }).action,
    "block",
  );

  assert.equal(
    evaluateApproval({
      tool: sendTool,
      toolName: "send",
      config: { ...DEFAULT_MCP_CONFIG, readOnlyMode: true },
      disabledTools: [],
      toolRules: {},
      scopeStatus: "in_scope",
    }).action,
    "block",
  );

  assert.equal(
    evaluateApproval({
      tool: sendTool,
      toolName: "send",
      config: { ...DEFAULT_MCP_CONFIG, autoApprove: false },
      disabledTools: [],
      toolRules: {},
      scopeStatus: "in_scope",
    }).action,
    "ask",
  );

  assert.equal(
    evaluateApproval({
      tool: sendTool,
      toolName: "send",
      config: { ...DEFAULT_MCP_CONFIG, autoApprove: true, autoApproveMode: "all_in_scope" },
      disabledTools: [],
      toolRules: {},
      scopeStatus: "in_scope",
    }).action,
    "allow",
  );

  assert.equal(
    evaluateApproval({
      tool: sendTool,
      toolName: "send",
      config: { ...DEFAULT_MCP_CONFIG, autoApprove: true, autoApproveMode: "all_in_scope" },
      disabledTools: [],
      toolRules: { send: "always" },
      scopeStatus: "in_scope",
    }).action,
    "ask",
  );

  assert.equal(
    evaluateApproval({
      tool: histTool,
      toolName: "history_list",
      config: { ...DEFAULT_MCP_CONFIG, autoApprove: false },
      disabledTools: [],
      toolRules: {},
      scopeStatus: "local",
    }).action,
    "allow",
  );
});

test("buildCliArgsFromTool, parseJsonArgs, validateServerBounds, and normalizeMcpState work safely", () => {
  const sendTool = MCP_TOOLS.find((t) => t.name === "send")!;
  assert.deepEqual(buildCliArgsFromTool(sendTool, { url: "https://example.test", method: "POST" }), [
    "send",
    "--method",
    "POST",
    "https://example.test",
  ]);
  assert.equal(parseJsonArgs("[1,2]").ok, false);
  assert.equal(parseJsonArgs('{"limit": 10}').ok, true);
  assert.ok(validateServerBounds({ ...DEFAULT_MCP_CONFIG, port: 70000 }) !== null);
  assert.equal(validateServerBounds(DEFAULT_MCP_CONFIG), null);
  const norm = normalizeMcpState({ config: { port: -5, secretEnvNames: ["UNSAFE", "BRAINPROXY_SECRET_OK"] } });
  assert.equal(norm.config.port, 8787);
  assert.deepEqual(norm.config.secretEnvNames, ["BRAINPROXY_SECRET_OK"]);
});
