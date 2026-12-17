// Caido-style Workflow Engine for Brainproxy.
// Provides visual node graph data structures, execution pipeline,
// triggers, condition branching, transformations, QuickJS-compatible script runner,
// and workflow generation templates.

export type WorkflowType = "passive" | "active" | "convert";

export type NodeCategory = "trigger" | "condition" | "modifier" | "action";

export type NodeType =
  // Triggers
  | "on_intercept_request"
  | "on_intercept_response"
  | "active_trigger"
  | "convert_trigger"
  // Conditions
  | "condition"
  | "if_else_script"
  | "scope_filter"
  // Modifiers
  | "match_replace"
  | "set_header"
  | "remove_header"
  | "set_body"
  | "encode_decode"
  // Actions
  | "javascript"
  | "send_replay"
  | "send_fuzzer"
  | "drop_request"
  | "create_finding"
  | "webhook_notify";

export interface NodeSocket {
  id: string;
  name: string;
  type: "string" | "bytes" | "boolean" | "http_request" | "http_response" | "any";
  description?: string;
}

export interface WorkflowNode {
  id: string;
  type: NodeType;
  alias: string;
  name: string;
  category: NodeCategory;
  x: number;
  y: number;
  config: Record<string, any>;
  inputs: NodeSocket[];
  outputs: NodeSocket[];
}

export interface WorkflowConnection {
  id: string;
  fromNodeId: string;
  fromSocket: string;
  toNodeId: string;
  toSocket: string;
}

export interface WorkflowGroup {
  id: string;
  name: string;
  description?: string;
  collapsed?: boolean;
}

export interface WorkflowStats {
  totalRuns: number;
  matches: number;
  errors: number;
  lastRunAt: string | null;
}

export interface Workflow {
  id: string;
  name: string;
  groupId: string;
  type: WorkflowType;
  enabled: boolean;
  description: string;
  nodes: WorkflowNode[];
  connections: WorkflowConnection[];
  stats: WorkflowStats;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowStepLog {
  nodeId: string;
  nodeName: string;
  nodeAlias: string;
  category: NodeCategory;
  status: "success" | "skipped" | "error";
  branch?: "true" | "false" | "default";
  inputSummary: string;
  outputSummary: string;
  durationMs: number;
  error?: string;
}

export interface ExecutionLog {
  id: string;
  workflowId: string;
  workflowName: string;
  timestamp: string;
  durationMs: number;
  status: "success" | "skipped" | "dropped" | "error";
  summary: string;
  steps: WorkflowStepLog[];
  initialMessage?: string;
  resultMessage?: string;
}

export interface ExecutionContext {
  type: "request" | "response" | "convert";
  raw: string;
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  status?: number;
  inScope?: boolean;
  variables?: Record<string, any>;
}

export interface ExecutionResult {
  output: string;
  dropped: boolean;
  steps: WorkflowStepLog[];
  handoffs: { view: "repeater" | "fuzzer"; raw: string; note?: string }[];
  findings: { title: string; severity: string; description: string }[];
  notifications: string[];
  error?: string;
}

export const NODE_CATALOG: {
  type: NodeType;
  name: string;
  category: NodeCategory;
  description: string;
  defaultConfig: Record<string, any>;
  inputs: NodeSocket[];
  outputs: NodeSocket[];
}[] = [
  // Triggers
  {
    type: "on_intercept_request",
    name: "On Intercept Request",
    category: "trigger",
    description: "Triggered whenever an HTTP request passes through proxy interception.",
    defaultConfig: { method: "ALL", urlPattern: "", inScopeOnly: false },
    inputs: [],
    outputs: [{ id: "request", name: "Request", type: "http_request" }],
  },
  {
    type: "on_intercept_response",
    name: "On Intercept Response",
    category: "trigger",
    description: "Triggered whenever an HTTP response passes through proxy interception.",
    defaultConfig: { statusPattern: "", inScopeOnly: false },
    inputs: [],
    outputs: [{ id: "response", name: "Response", type: "http_response" }],
  },
  {
    type: "active_trigger",
    name: "Active Trigger",
    category: "trigger",
    description: "Invoked manually on-demand on an active request or response.",
    defaultConfig: { label: "Run Workflow" },
    inputs: [],
    outputs: [{ id: "data", name: "Data", type: "any" }],
  },
  {
    type: "convert_trigger",
    name: "Convert Trigger",
    category: "trigger",
    description: "Takes raw text or byte stream for conversion and data manipulation.",
    defaultConfig: { inputFormat: "text" },
    inputs: [],
    outputs: [{ id: "data", name: "Input", type: "string" }],
  },

  // Conditions
  {
    type: "condition",
    name: "If / Else Condition",
    category: "condition",
    description: "Evaluates condition expressions and routes flow to True or False branches.",
    defaultConfig: { target: "url", operator: "matches_regex", value: ".*" },
    inputs: [{ id: "input", name: "In", type: "any" }],
    outputs: [
      { id: "true", name: "True", type: "any" },
      { id: "false", name: "False", type: "any" },
    ],
  },
  {
    type: "if_else_script",
    name: "If / Else JavaScript",
    category: "condition",
    description: "Evaluates custom JavaScript code returning true or false.",
    defaultConfig: {
      code: `// Return true or false\nfunction test(context) {\n  const host = context.headers?.['host'] || '';\n  return host.includes('api');\n}`,
    },
    inputs: [{ id: "input", name: "In", type: "any" }],
    outputs: [
      { id: "true", name: "True", type: "any" },
      { id: "false", name: "False", type: "any" },
    ],
  },
  {
    type: "scope_filter",
    name: "Scope Guard",
    category: "condition",
    description: "Branches execution based on whether target is within scope.",
    defaultConfig: { requireInScope: true },
    inputs: [{ id: "input", name: "In", type: "any" }],
    outputs: [
      { id: "true", name: "In Scope", type: "any" },
      { id: "false", name: "Out of Scope", type: "any" },
    ],
  },

  // Modifiers
  {
    type: "match_replace",
    name: "Match & Replace",
    category: "modifier",
    description: "Replaces text or patterns across headers, body, or URL.",
    defaultConfig: { location: "body", matchRegex: "", replaceText: "", isRegex: true },
    inputs: [{ id: "input", name: "In", type: "any" }],
    outputs: [{ id: "output", name: "Out", type: "any" }],
  },
  {
    type: "set_header",
    name: "Set Header",
    category: "modifier",
    description: "Sets or updates an HTTP header value.",
    defaultConfig: { headerName: "Authorization", headerValue: "Bearer <token>" },
    inputs: [{ id: "input", name: "In", type: "any" }],
    outputs: [{ id: "output", name: "Out", type: "any" }],
  },
  {
    type: "remove_header",
    name: "Remove Header",
    category: "modifier",
    description: "Removes an HTTP header from request or response.",
    defaultConfig: { headerName: "X-Requested-With" },
    inputs: [{ id: "input", name: "In", type: "any" }],
    outputs: [{ id: "output", name: "Out", type: "any" }],
  },
  {
    type: "set_body",
    name: "Set Body",
    category: "modifier",
    description: "Replaces the entire HTTP body with specified content.",
    defaultConfig: { body: "{}" },
    inputs: [{ id: "input", name: "In", type: "any" }],
    outputs: [{ id: "output", name: "Out", type: "any" }],
  },
  {
    type: "encode_decode",
    name: "Encode / Decode",
    category: "modifier",
    description: "Applies encoding, decoding, or hashing transformations.",
    defaultConfig: { transform: "base64_decode" },
    inputs: [{ id: "input", name: "In", type: "string" }],
    outputs: [{ id: "output", name: "Out", type: "string" }],
  },

  // Actions
  {
    type: "javascript",
    name: "JavaScript Node",
    category: "action",
    description: "Executes custom JavaScript transformation logic.",
    defaultConfig: {
      code: `// Modify request, response, or raw input\nfunction run(data, context) {\n  // data is current string or object\n  return data;\n}`,
    },
    inputs: [{ id: "input", name: "In", type: "any" }],
    outputs: [{ id: "output", name: "Out", type: "any" }],
  },
  {
    type: "send_replay",
    name: "Send to Replay",
    category: "action",
    description: "Sends the transformed request directly to Replay workbench.",
    defaultConfig: { note: "Dispatched from Workflow", folder: "workflows" },
    inputs: [{ id: "input", name: "In", type: "http_request" }],
    outputs: [{ id: "output", name: "Out", type: "http_request" }],
  },
  {
    type: "send_fuzzer",
    name: "Send to Fuzzer",
    category: "action",
    description: "Dispatches the request to the Fuzzer engine.",
    defaultConfig: { note: "Workflow target" },
    inputs: [{ id: "input", name: "In", type: "http_request" }],
    outputs: [{ id: "output", name: "Out", type: "http_request" }],
  },
  {
    type: "drop_request",
    name: "Drop Request",
    category: "action",
    description: "Blocks and drops the intercepted request in proxy.",
    defaultConfig: { reason: "Blocked by Workflow policy" },
    inputs: [{ id: "input", name: "In", type: "any" }],
    outputs: [],
  },
  {
    type: "create_finding",
    name: "Create Finding",
    category: "action",
    description: "Records a security finding into the project findings store.",
    defaultConfig: { title: "Suspicious Parameter Detected", severity: "medium", description: "Flagged by workflow rule." },
    inputs: [{ id: "input", name: "In", type: "any" }],
    outputs: [{ id: "output", name: "Out", type: "any" }],
  },
  {
    type: "webhook_notify",
    name: "Webhook Alert",
    category: "action",
    description: "Sends an alert notification with event payload.",
    defaultConfig: { webhookUrl: "https://discord.com/api/webhooks/...", message: "Workflow Alert Triggered" },
    inputs: [{ id: "input", name: "In", type: "any" }],
    outputs: [{ id: "output", name: "Out", type: "any" }],
  },
];

export function createNode(type: NodeType, alias: string, x = 100, y = 100): WorkflowNode {
  const item = NODE_CATALOG.find((n) => n.type === type);
  if (!item) throw new Error(`Unknown node type: ${type}`);
  return {
    id: `node_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type: item.type,
    alias: alias.startsWith("$") ? alias : `$${alias}`,
    name: item.name,
    category: item.category,
    x,
    y,
    config: { ...item.defaultConfig },
    inputs: JSON.parse(JSON.stringify(item.inputs)),
    outputs: JSON.parse(JSON.stringify(item.outputs)),
  };
}

export function parseRawHttpMessage(raw: string, isResponse = false): {
  firstLine: string;
  method?: string;
  url?: string;
  protocol?: string;
  status?: number;
  statusText?: string;
  headers: Record<string, string>;
  body: string;
} {
  const normalized = raw.replace(/\r\n/g, "\n");
  const splitIdx = normalized.indexOf("\n\n");
  const headerPart = splitIdx >= 0 ? normalized.slice(0, splitIdx) : normalized;
  const body = splitIdx >= 0 ? normalized.slice(splitIdx + 2) : "";

  const lines = headerPart.split("\n");
  const firstLine = lines[0] ?? "";
  const headers: Record<string, string> = {};

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const colonIdx = line.indexOf(":");
    if (colonIdx > 0) {
      const key = line.slice(0, colonIdx).trim().toLowerCase();
      const val = line.slice(colonIdx + 1).trim();
      headers[key] = val;
    }
  }

  if (isResponse) {
    const parts = firstLine.split(" ");
    const status = parseInt(parts[1] ?? "200", 10);
    const statusText = parts.slice(2).join(" ");
    return { firstLine, protocol: parts[0], status, statusText, headers, body };
  } else {
    const parts = firstLine.split(" ");
    const method = parts[0] || "GET";
    const url = parts[1] || "/";
    const protocol = parts[2] || "HTTP/1.1";
    return { firstLine, method, url, protocol, headers, body };
  }
}

export function rebuildRawHttpMessage(parsed: {
  firstLine: string;
  headers: Record<string, string>;
  body: string;
}): string {
  const headerLines = [parsed.firstLine];
  for (const [key, val] of Object.entries(parsed.headers)) {
    // Format header names nicely
    const titleKey = key
      .split("-")
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
      .join("-");
    headerLines.push(`${titleKey}: ${val}`);
  }
  return `${headerLines.join("\r\n")}\r\n\r\n${parsed.body}`;
}

export function evaluateCondition(
  config: { target: string; operator: string; value: string },
  context: ExecutionContext
): boolean {
  const { target, operator, value } = config;
  let subject = "";

  if (target === "url") {
    subject = context.url ?? "";
  } else if (target === "method") {
    subject = context.method ?? "";
  } else if (target === "status") {
    subject = context.status !== undefined ? String(context.status) : "";
  } else if (target === "body") {
    subject = context.body ?? "";
  } else if (target.startsWith("header:") || target === "header") {
    const headerName = target.startsWith("header:") ? target.slice(7).trim().toLowerCase() : value.toLowerCase();
    subject = context.headers?.[headerName] ?? "";
  } else {
    subject = context.raw;
  }

  switch (operator) {
    case "matches_regex": {
      try {
        const re = new RegExp(value, "i");
        return re.test(subject);
      } catch {
        return false;
      }
    }
    case "contains":
      return subject.toLowerCase().includes(value.toLowerCase());
    case "not_contains":
      return !subject.toLowerCase().includes(value.toLowerCase());
    case "equals":
      return subject.trim() === value.trim();
    case "exists":
      return subject.length > 0;
    default:
      return true;
  }
}

export function applyMatchReplace(
  raw: string,
  config: { location: string; matchRegex: string; replaceText: string; isRegex?: boolean },
  isResponse = false
): string {
  const { location, matchRegex, replaceText, isRegex = true } = config;
  if (!matchRegex && matchRegex !== "") return raw;

  if (location === "body") {
    const parsed = parseRawHttpMessage(raw, isResponse);
    let newBody = parsed.body;
    if (isRegex) {
      try {
        const re = new RegExp(matchRegex, "g");
        newBody = parsed.body.replace(re, replaceText);
      } catch {
        newBody = parsed.body.split(matchRegex).join(replaceText);
      }
    } else {
      newBody = parsed.body.split(matchRegex).join(replaceText);
    }
    parsed.body = newBody;
    // update content-length if present
    if (parsed.headers["content-length"]) {
      parsed.headers["content-length"] = String(new TextEncoder().encode(newBody).length);
    }
    return rebuildRawHttpMessage(parsed);
  }

  // Location is entire message or headers
  if (isRegex) {
    try {
      const re = new RegExp(matchRegex, "g");
      return raw.replace(re, replaceText);
    } catch {
      return raw.split(matchRegex).join(replaceText);
    }
  }
  return raw.split(matchRegex).join(replaceText);
}

export function applyHeaderMod(
  raw: string,
  action: "set" | "remove",
  headerName: string,
  headerValue = "",
  isResponse = false
): string {
  const parsed = parseRawHttpMessage(raw, isResponse);
  const key = headerName.trim().toLowerCase();
  if (action === "set") {
    parsed.headers[key] = headerValue;
  } else {
    delete parsed.headers[key];
  }
  return rebuildRawHttpMessage(parsed);
}

export function applyEncodeDecode(input: string, transform: string): string {
  try {
    switch (transform) {
      case "base64_encode":
        return btoa(unescape(encodeURIComponent(input)));
      case "base64_decode":
        return decodeURIComponent(escape(atob(input.trim())));
      case "url_encode":
        return encodeURIComponent(input);
      case "url_decode":
        return decodeURI(input);
      case "hex_encode":
        return Array.from(new TextEncoder().encode(input))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
      case "hex_decode": {
        const clean = input.replace(/\s+/g, "");
        const bytes = new Uint8Array(clean.length / 2);
        for (let i = 0; i < clean.length; i += 2) {
          bytes[i / 2] = parseInt(clean.slice(i, i + 2), 16);
        }
        return new TextDecoder().decode(bytes);
      }
      case "jwt_decode": {
        const parts = input.trim().split(".");
        if (parts.length >= 2) {
          const header = decodeURIComponent(escape(atob(parts[0])));
          const payload = decodeURIComponent(escape(atob(parts[1])));
          return `Header:\n${JSON.stringify(JSON.parse(header), null, 2)}\n\nPayload:\n${JSON.stringify(
            JSON.parse(payload),
            null,
            2
          )}`;
        }
        return input;
      }
      default:
        return input;
    }
  } catch (err: any) {
    return `Error: ${err?.message || "Transformation failed"}`;
  }
}

/**
 * Executes an entire workflow given an ExecutionContext.
 * Returns the transformed output, dropped status, step logs, and any dispatched handoffs.
 */
export function executeWorkflow(workflow: Workflow, initialContext: ExecutionContext): ExecutionResult {
  const steps: WorkflowStepLog[] = [];
  const handoffs: ExecutionResult["handoffs"] = [];
  const findings: ExecutionResult["findings"] = [];
  const notifications: string[] = [];

  let currentRaw = initialContext.raw;
  let dropped = false;

  // Prepare active context with parsed metadata
  const parsed = initialContext.type === "convert" ? null : parseRawHttpMessage(currentRaw, initialContext.type === "response");
  const context: ExecutionContext = {
    ...initialContext,
    raw: currentRaw,
    method: parsed?.method ?? initialContext.method,
    url: parsed?.url ?? initialContext.url,
    headers: parsed?.headers ?? initialContext.headers ?? {},
    body: parsed?.body ?? initialContext.body ?? "",
    status: parsed?.status ?? initialContext.status,
    variables: { ...(initialContext.variables ?? {}) },
  };

  // Find root trigger node
  const triggerNode = workflow.nodes.find((n) => n.category === "trigger") ?? workflow.nodes[0];
  if (!triggerNode) {
    return { output: currentRaw, dropped: false, steps: [], handoffs: [], findings: [], notifications: [] };
  }

  // Execution graph traversal using queue
  const visited = new Set<string>();
  const queue: { nodeId: string; fromBranch?: string }[] = [{ nodeId: triggerNode.id }];

  while (queue.length > 0 && !dropped) {
    const { nodeId } = queue.shift()!;
    if (visited.has(nodeId)) continue;
    visited.add(nodeId);

    const node = workflow.nodes.find((n) => n.id === nodeId);
    if (!node) continue;

    const stepStart = performance.now();
    let stepStatus: "success" | "skipped" | "error" = "success";
    let branch: "true" | "false" | "default" = "default";
    let inputSummary = currentRaw.slice(0, 100);
    let outputSummary = "";
    let stepError: string | undefined;

    try {
      switch (node.type) {
        case "on_intercept_request": {
          const { method, urlPattern } = node.config;
          const methodMatch = method === "ALL" || !method || context.method?.toUpperCase() === method.toUpperCase();
          const urlMatch = !urlPattern || (context.url && new RegExp(urlPattern, "i").test(context.url));
          if (!methodMatch || !urlMatch) {
            stepStatus = "skipped";
          }
          outputSummary = `Request intercepted (${context.method} ${context.url || "/"})`;
          break;
        }

        case "on_intercept_response": {
          const { statusPattern } = node.config;
          const statusMatch = !statusPattern || (context.status && new RegExp(statusPattern).test(String(context.status)));
          if (!statusMatch) {
            stepStatus = "skipped";
          }
          outputSummary = `Response intercepted (Status ${context.status || 200})`;
          break;
        }

        case "condition": {
          const result = evaluateCondition(node.config as any, context);
          branch = result ? "true" : "false";
          outputSummary = `Condition evaluated to ${result}`;
          break;
        }

        case "if_else_script": {
          let result = false;
          try {
            // QuickJS-like JS evaluation
            const fn = new Function("context", `${node.config.code}; return test(context);`);
            result = Boolean(fn(context));
          } catch (e: any) {
            stepError = e.message;
            result = false;
          }
          branch = result ? "true" : "false";
          outputSummary = `Script condition returned ${result}`;
          break;
        }

        case "scope_filter": {
          const inScope = Boolean(context.inScope);
          branch = inScope ? "true" : "false";
          outputSummary = inScope ? "Target in scope" : "Target out of scope";
          break;
        }

        case "match_replace": {
          currentRaw = applyMatchReplace(currentRaw, node.config as any, context.type === "response");
          outputSummary = `Match & replace applied (${node.config.location})`;
          break;
        }

        case "set_header": {
          const { headerName, headerValue } = node.config;
          if (headerName) {
            // resolve reference syntax $[alias] if needed
            let val = headerValue ?? "";
            if (val.startsWith("$[") && val.endsWith("]")) {
              const refKey = val.slice(2, -1);
              val = context.variables?.[refKey] ?? val;
            }
            currentRaw = applyHeaderMod(currentRaw, "set", headerName, val, context.type === "response");
            if (context.headers) context.headers[headerName.toLowerCase()] = val;
            outputSummary = `Set header: ${headerName} = ${val}`;
          }
          break;
        }

        case "remove_header": {
          const { headerName } = node.config;
          if (headerName) {
            currentRaw = applyHeaderMod(currentRaw, "remove", headerName, "", context.type === "response");
            if (context.headers) delete context.headers[headerName.toLowerCase()];
            outputSummary = `Removed header: ${headerName}`;
          }
          break;
        }

        case "set_body": {
          const parsedMsg = parseRawHttpMessage(currentRaw, context.type === "response");
          parsedMsg.body = node.config.body ?? "";
          if (parsedMsg.headers["content-length"]) {
            parsedMsg.headers["content-length"] = String(new TextEncoder().encode(parsedMsg.body).length);
          }
          currentRaw = rebuildRawHttpMessage(parsedMsg);
          context.body = parsedMsg.body;
          outputSummary = `Body set (${parsedMsg.body.length} bytes)`;
          break;
        }

        case "encode_decode": {
          currentRaw = applyEncodeDecode(currentRaw, node.config.transform || "base64_decode");
          outputSummary = `Transformed via ${node.config.transform}`;
          break;
        }

        case "javascript": {
          try {
            const fn = new Function("data", "context", `${node.config.code}; return run(data, context);`);
            const res = fn(currentRaw, context);
            if (typeof res === "string") {
              currentRaw = res;
            } else if (res && typeof res === "object") {
              currentRaw = JSON.stringify(res, null, 2);
            }
            outputSummary = "JavaScript executed successfully";
          } catch (e: any) {
            stepError = e.message;
            stepStatus = "error";
            outputSummary = `JS Error: ${e.message}`;
          }
          break;
        }

        case "drop_request": {
          dropped = true;
          outputSummary = `Request dropped: ${node.config.reason || "Workflow rule"}`;
          break;
        }

        case "send_replay": {
          handoffs.push({ view: "repeater", raw: currentRaw, note: node.config.note });
          outputSummary = "Dispatched request to Replay";
          break;
        }

        case "send_fuzzer": {
          handoffs.push({ view: "fuzzer", raw: currentRaw, note: node.config.note });
          outputSummary = "Dispatched request to Fuzzer";
          break;
        }

        case "create_finding": {
          findings.push({
            title: node.config.title || "Workflow Finding",
            severity: node.config.severity || "medium",
            description: node.config.description || "Generated by workflow execution.",
          });
          outputSummary = `Created finding: ${node.config.title}`;
          break;
        }

        case "webhook_notify": {
          notifications.push(node.config.message || "Workflow notification triggered");
          outputSummary = `Notification logged: ${node.config.message}`;
          break;
        }

        default:
          outputSummary = "Step executed";
          break;
      }
    } catch (err: any) {
      stepStatus = "error";
      stepError = err?.message || String(err);
      outputSummary = `Failed: ${stepError}`;
    }

    const durationMs = Math.round((performance.now() - stepStart) * 100) / 100;
    steps.push({
      nodeId: node.id,
      nodeName: node.name,
      nodeAlias: node.alias,
      category: node.category,
      status: stepStatus,
      branch: branch !== "default" ? branch : undefined,
      inputSummary,
      outputSummary,
      durationMs,
      error: stepError,
    });

    if (stepStatus === "error") {
      break;
    }

    // Determine downstream connected nodes
    const outgoingConns = workflow.connections.filter((c) => c.fromNodeId === node.id);
    for (const conn of outgoingConns) {
      // If node branched (e.g. condition), only take matching branch socket
      if (node.category === "condition" && branch !== "default") {
        if (conn.fromSocket === branch) {
          queue.push({ nodeId: conn.toNodeId, fromBranch: branch });
        }
      } else {
        queue.push({ nodeId: conn.toNodeId });
      }
    }
  }

  return {
    output: currentRaw,
    dropped,
    steps,
    handoffs,
    findings,
    notifications,
  };
}

export const DEFAULT_GROUPS: WorkflowGroup[] = [
  { id: "grp_auth", name: "Authentication & Tokens", description: "Inject bearer tokens, refresh cookies, and decode JWTs" },
  { id: "grp_security", name: "Security & Blocklists", description: "Drop analytics, bypass 403 filters, and flag sensitive responses" },
  { id: "grp_tampering", name: "Traffic Tampering", description: "Match & Replace URLs, rewrite host headers, and JSON transformers" },
  { id: "grp_custom", name: "Custom Automations", description: "User-defined QuickJS scripts and integrations" },
];

export const DEFAULT_WORKFLOWS: Workflow[] = [
  {
    id: "wf_auth_inject",
    name: "Auto-Add Authorization Header",
    groupId: "grp_auth",
    type: "passive",
    enabled: true,
    description: "Injects Bearer token to API endpoints automatically during interception.",
    nodes: [
      {
        ...createNode("on_intercept_request", "$start", 60, 60),
        config: { method: "ALL", urlPattern: "/api/", inScopeOnly: false },
      },
      {
        ...createNode("condition", "$check_api", 60, 180),
        config: { target: "url", operator: "contains", value: "/api/" },
      },
      {
        ...createNode("set_header", "$inject_auth", 60, 310),
        config: { headerName: "Authorization", headerValue: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..." },
      },
    ],
    connections: [
      { id: "c1", fromNodeId: "", fromSocket: "request", toNodeId: "", toSocket: "input" },
      { id: "c2", fromNodeId: "", fromSocket: "true", toNodeId: "", toSocket: "input" },
    ],
    stats: { totalRuns: 14, matches: 14, errors: 0, lastRunAt: new Date(Date.now() - 3600000).toISOString() },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "wf_telemetry_blocker",
    name: "Drop Analytics & Telemetry",
    groupId: "grp_security",
    type: "passive",
    enabled: true,
    description: "Drops requests to Google Analytics, Segment, Datadog, and telemetry domains.",
    nodes: [
      {
        ...createNode("on_intercept_request", "$start", 60, 60),
        config: { method: "ALL", urlPattern: "analytics|telemetry|doubleclick|mixpanel|datadoghq", inScopeOnly: false },
      },
      {
        ...createNode("drop_request", "$drop", 60, 190),
        config: { reason: "Dropped tracking endpoint" },
      },
    ],
    connections: [
      { id: "c1", fromNodeId: "", fromSocket: "request", toNodeId: "", toSocket: "input" },
    ],
    stats: { totalRuns: 82, matches: 82, errors: 0, lastRunAt: new Date(Date.now() - 1800000).toISOString() },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "wf_jwt_decoder",
    name: "JWT Token Convert & Inspector",
    groupId: "grp_auth",
    type: "convert",
    enabled: true,
    description: "Takes raw JWT strings and decodes header, payload, and claims JSON.",
    nodes: [
      {
        ...createNode("convert_trigger", "$start", 60, 60),
        config: { inputFormat: "text" },
      },
      {
        ...createNode("encode_decode", "$decode", 60, 180),
        config: { transform: "jwt_decode" },
      },
    ],
    connections: [
      { id: "c1", fromNodeId: "", fromSocket: "data", toNodeId: "", toSocket: "input" },
    ],
    stats: { totalRuns: 5, matches: 5, errors: 0, lastRunAt: new Date(Date.now() - 7200000).toISOString() },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "wf_403_bypass",
    name: "403 Bypass Prober (Headers)",
    groupId: "grp_security",
    type: "active",
    enabled: true,
    description: "Adds X-Original-URL and X-Forwarded-For headers to probe for 403 access bypasses.",
    nodes: [
      {
        ...createNode("active_trigger", "$start", 60, 60),
        config: { label: "Probe 403 Bypass" },
      },
      {
        ...createNode("set_header", "$bypass_header", 60, 180),
        config: { headerName: "X-Original-URL", headerValue: "/admin" },
      },
      {
        ...createNode("set_header", "$ip_bypass", 60, 300),
        config: { headerName: "X-Forwarded-For", headerValue: "127.0.0.1" },
      },
      {
        ...createNode("send_replay", "$dispatch", 60, 420),
        config: { note: "403 Bypass Probe", folder: "bypass_checks" },
      },
    ],
    connections: [
      { id: "c1", fromNodeId: "", fromSocket: "data", toNodeId: "", toSocket: "input" },
      { id: "c2", fromNodeId: "", fromSocket: "output", toNodeId: "", toSocket: "input" },
      { id: "c3", fromNodeId: "", fromSocket: "output", toNodeId: "", toSocket: "input" },
    ],
    stats: { totalRuns: 0, matches: 0, errors: 0, lastRunAt: null },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

// Link default nodes by ID
for (const wf of DEFAULT_WORKFLOWS) {
  for (let i = 0; i < wf.nodes.length - 1; i++) {
    if (wf.connections[i]) {
      wf.connections[i].fromNodeId = wf.nodes[i].id;
      wf.connections[i].toNodeId = wf.nodes[i + 1].id;
    }
  }
}

/**
 * AI & Preset Workflow Generator
 * Automatically creates complete node graphs from natural language descriptions or templates.
 */
export function generateWorkflowFromPrompt(
  prompt: string,
  type: WorkflowType,
  groupId: string
): Workflow {
  const p = prompt.toLowerCase();
  const id = `wf_gen_${Date.now()}`;
  let name = "Generated Workflow";
  let description = prompt;
  const nodes: WorkflowNode[] = [];
  const connections: WorkflowConnection[] = [];

  // Determine trigger
  if (type === "convert") {
    nodes.push({ ...createNode("convert_trigger", "$start", 80, 60) });
  } else if (type === "active") {
    nodes.push({ ...createNode("active_trigger", "$start", 80, 60) });
  } else {
    // Passive
    if (p.includes("response") || p.includes("status") || p.includes("403") || p.includes("500")) {
      nodes.push({ ...createNode("on_intercept_response", "$start", 80, 60) });
    } else {
      nodes.push({ ...createNode("on_intercept_request", "$start", 80, 60) });
    }
  }

  let y = 190;

  if (p.includes("drop") || p.includes("block") || p.includes("filter out")) {
    name = "Block Traffic Rule";
    const cond = createNode("condition", "$check_target", 80, y);
    cond.config = {
      target: "url",
      operator: "matches_regex",
      value: p.match(/(?:drop|block)\s+([a-zA-Z0-9_.-]+)/)?.[1] || "analytics|telemetry",
    };
    nodes.push(cond);
    y += 130;

    const drop = createNode("drop_request", "$drop", 80, y);
    drop.config = { reason: "Blocked by workflow generator rule" };
    nodes.push(drop);

    connections.push({ id: "c1", fromNodeId: nodes[0].id, fromSocket: "request", toNodeId: cond.id, toSocket: "input" });
    connections.push({ id: "c2", fromNodeId: cond.id, fromSocket: "true", toNodeId: drop.id, toSocket: "input" });
  } else if (p.includes("header") || p.includes("auth") || p.includes("bearer") || p.includes("token")) {
    name = "Header Injection Workflow";
    const headerName = p.match(/(?:header|add)\s+([a-zA-Z0-9_-]+)/)?.[1] || "Authorization";
    const headerVal = p.includes("bearer") ? "Bearer <secret_token>" : "CustomValue";

    const cond = createNode("condition", "$check_scope", 80, y);
    cond.config = { target: "url", operator: "matches_regex", value: ".*" };
    nodes.push(cond);
    y += 130;

    const setHeader = createNode("set_header", "$set_hdr", 80, y);
    setHeader.config = { headerName, headerValue: headerVal };
    nodes.push(setHeader);

    connections.push({ id: "c1", fromNodeId: nodes[0].id, fromSocket: nodes[0].outputs[0]?.id || "output", toNodeId: cond.id, toSocket: "input" });
    connections.push({ id: "c2", fromNodeId: cond.id, fromSocket: "true", toNodeId: setHeader.id, toSocket: "input" });
  } else if (p.includes("replace") || p.includes("rewrite")) {
    name = "Match & Replace Workflow";
    const mr = createNode("match_replace", "$rewrite", 80, y);
    mr.config = {
      location: p.includes("body") ? "body" : "headers",
      matchRegex: "staging.api.local",
      replaceText: "prod.api.com",
      isRegex: false,
    };
    nodes.push(mr);
    connections.push({ id: "c1", fromNodeId: nodes[0].id, fromSocket: nodes[0].outputs[0]?.id || "output", toNodeId: mr.id, toSocket: "input" });
  } else if (p.includes("script") || p.includes("javascript") || p.includes("custom js") || p.includes("hmac")) {
    name = "Custom Script Automation";
    const js = createNode("javascript", "$custom_script", 80, y);
    js.config = {
      code: `// Custom generated QuickJS automation\nfunction run(data, context) {\n  // Transform data or calculate signatures\n  return data;\n}`,
    };
    nodes.push(js);
    connections.push({ id: "c1", fromNodeId: nodes[0].id, fromSocket: nodes[0].outputs[0]?.id || "output", toNodeId: js.id, toSocket: "input" });
  } else {
    name = "Custom Workflow Pipeline";
    const cond = createNode("condition", "$filter", 80, y);
    nodes.push(cond);
    y += 130;
    const js = createNode("javascript", "$process", 80, y);
    nodes.push(js);

    connections.push({ id: "c1", fromNodeId: nodes[0].id, fromSocket: nodes[0].outputs[0]?.id || "output", toNodeId: cond.id, toSocket: "input" });
    connections.push({ id: "c2", fromNodeId: cond.id, fromSocket: "true", toNodeId: js.id, toSocket: "input" });
  }

  return {
    id,
    name,
    groupId,
    type,
    enabled: true,
    description,
    nodes,
    connections,
    stats: { totalRuns: 0, matches: 0, errors: 0, lastRunAt: null },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}
