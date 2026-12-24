// The app's views as the sidebar lists them, with their default Go to shortcuts.

import type { Tab } from "./store";
import type { Action } from "./ui/actions.ts";

export interface NavItem {
  id: Tab;
  label: string;
  icon: string;
  /** The default chord of Go to this view. */
  keys?: string;
}

/** Sidebar: tools grouped by what you're doing. */
export const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Recon",
    items: [
      { id: "dashboard", label: "Overview", icon: "overview", keys: "Mod+1" },
      { id: "target", label: "Site map", icon: "sitemap", keys: "Mod+2" },
      { id: "proxy", label: "Proxy", icon: "proxy", keys: "Mod+3" },
    ],
  },
  {
    group: "Arsenal",
    items: [
      { id: "repeater", label: "Replay", icon: "replay", keys: "Mod+4" },
      { id: "authAnalyzer", label: "Auth Analyzer", icon: "shield" },
      { id: "organiser", label: "Organiser", icon: "organiser" },
      { id: "logger", label: "Logger", icon: "logger" },
      { id: "fuzzer", label: "Fuzzer", icon: "fuzzer", keys: "Mod+5" },
      { id: "access", label: "Access", icon: "access", keys: "Mod+7" },
    ],
  },
  {
    group: "Results",
    items: [
      { id: "oob", label: "Callbacks", icon: "callbacks", keys: "Mod+9" },
      { id: "workflow", label: "Workflows", icon: "workflow" },
      { id: "mcp", label: "MCP", icon: "mcp", keys: "Mod+0" },
    ],
  },
  {
    group: "Tools",
    items: [
      { id: "decoder", label: "Codec", icon: "codec" },
      { id: "comparer", label: "Diff", icon: "diff" },
      { id: "sequencer", label: "Sequencer", icon: "scans" },
      { id: "paramMiner", label: "Param Miner", icon: "paramMiner" },
    ],
  },
];

export const SETTINGS_NAV: NavItem = { id: "settings", label: "Settings", icon: "settings", keys: "Mod+," };

/** Where an action applies, in words ("In Replay"). */
export function whereLabel(where: string | undefined): string {
  if (!where || where === "global") return "Anywhere";
  if (where === "editor") return "In a message editor";
  if (where === "dialog") return "In a dialog";
  const item = [...NAV.flatMap((g) => g.items), SETTINGS_NAV].find((i) => i.id === where);
  return `In ${item?.label ?? where}`;
}

/** Go to each of a view's sub-tabs (`show` opens the view on it), for the palette. */
export function subTabActions<S extends string>(tab: Tab, label: string, subs: readonly (readonly [S, string])[], show: (sub: S) => void): Action[] {
  return subs.map(([id, sub]) => ({ id: `go.${tab}.${id}`, title: `${label} › ${sub}`, group: "Go to", run: () => show(id) }));
}
