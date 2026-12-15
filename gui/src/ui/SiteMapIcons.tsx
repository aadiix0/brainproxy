// Translucent severity-tinted glass folder icons (distinct open & closed silhouettes)
// and colorful resource-type leaf badges for the Site map explorer tree.

import { useId } from "react";
import type { Risk } from "../api";
import type { SiteMapLeafKind } from "../views/siteMapHelpers.ts";

export type FolderSeverityTone = Risk | "none";

interface FolderPalette {
  stroke: string;
  backTop: string;
  backBottom: string;
  frontTop: string;
  frontBottom: string;
  sheen: string;
}

const FOLDER_PALETTES: Record<FolderSeverityTone, FolderPalette> = {
  critical: {
    stroke: "#a855f7",
    backTop: "rgba(168, 85, 247, 0.42)",
    backBottom: "rgba(139, 92, 246, 0.22)",
    frontTop: "rgba(192, 132, 252, 0.34)",
    frontBottom: "rgba(147, 51, 234, 0.14)",
    sheen: "rgba(233, 213, 255, 0.6)",
  },
  high: {
    stroke: "#f43f5e",
    backTop: "rgba(244, 63, 94, 0.42)",
    backBottom: "rgba(225, 29, 72, 0.22)",
    frontTop: "rgba(251, 113, 133, 0.34)",
    frontBottom: "rgba(225, 29, 72, 0.14)",
    sheen: "rgba(255, 228, 230, 0.58)",
  },
  medium: {
    stroke: "#f59e0b",
    backTop: "rgba(245, 158, 11, 0.42)",
    backBottom: "rgba(217, 119, 6, 0.22)",
    frontTop: "rgba(251, 191, 36, 0.34)",
    frontBottom: "rgba(217, 119, 6, 0.14)",
    sheen: "rgba(254, 243, 199, 0.62)",
  },
  low: {
    stroke: "#22c55e",
    backTop: "rgba(34, 197, 94, 0.4)",
    backBottom: "rgba(22, 163, 74, 0.2)",
    frontTop: "rgba(74, 222, 128, 0.32)",
    frontBottom: "rgba(22, 163, 74, 0.13)",
    sheen: "rgba(220, 252, 231, 0.6)",
  },
  info: {
    stroke: "#3b82f6",
    backTop: "rgba(59, 130, 246, 0.42)",
    backBottom: "rgba(37, 99, 235, 0.2)",
    frontTop: "rgba(96, 165, 250, 0.34)",
    frontBottom: "rgba(37, 99, 235, 0.13)",
    sheen: "rgba(219, 234, 254, 0.62)",
  },
  none: {
    stroke: "#60a5fa",
    backTop: "rgba(96, 165, 250, 0.34)",
    backBottom: "rgba(59, 130, 246, 0.16)",
    frontTop: "rgba(147, 197, 253, 0.26)",
    frontBottom: "rgba(59, 130, 246, 0.1)",
    sheen: "rgba(219, 234, 254, 0.55)",
  },
};

/**
 * Translucent tinted glass folder icon with distinct Closed and Open silhouettes.
 * Colors follow the rolled-up finding severity (or clean sky-slate when no issues).
 */
export function GlassFolderIcon({
  open,
  tone,
}: {
  open: boolean;
  tone: FolderSeverityTone;
}) {
  const pal = FOLDER_PALETTES[tone];
  const uid = useId().replace(/:/g, "");
  const gid = `gf-${tone}-${open ? "o" : "c"}-${uid}`;

  if (open) {
    return (
      <svg
        className={`st-folder-svg st-folder-open tone-${tone}`}
        width="17"
        height="16"
        viewBox="0 0 18 16"
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={`${gid}-back`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={pal.backTop} />
            <stop offset="100%" stopColor={pal.backBottom} />
          </linearGradient>
          <linearGradient id={`${gid}-front`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={pal.frontTop} />
            <stop offset="100%" stopColor={pal.frontBottom} />
          </linearGradient>
        </defs>
        {/* Back folder shell with upper tab */}
        <path
          d="M1.75 3.6C1.75 2.55 2.6 1.75 3.65 1.75H6.6C7.18 1.75 7.72 2.04 8.05 2.52L8.75 3.55H14.35C15.4 3.55 16.25 4.4 16.25 5.45V11.9C16.25 12.95 15.4 13.8 14.35 13.8H3.65C2.6 13.8 1.75 12.95 1.75 11.9V3.6Z"
          fill={`url(#${gid}-back)`}
          stroke={pal.stroke}
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        {/* Tilted open front flap */}
        <path
          d="M2.6 6.45C2.75 5.75 3.36 5.25 4.08 5.25H15.55C16.38 5.25 17 6 16.84 6.82L15.65 12.55C15.5 13.28 14.86 13.8 14.12 13.8H3.1C2.25 13.8 1.62 13.02 1.79 12.18L2.6 6.45Z"
          fill={`url(#${gid}-front)`}
          stroke={pal.stroke}
          strokeWidth="1.15"
          strokeLinejoin="round"
        />
        {/* Subtle glass top edge highlight */}
        <path
          d="M4.2 6.35H15.3"
          stroke={pal.sheen}
          strokeWidth="0.9"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  return (
    <svg
      className={`st-folder-svg st-folder-closed tone-${tone}`}
      width="17"
      height="16"
      viewBox="0 0 18 16"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${gid}-back`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={pal.backTop} />
          <stop offset="100%" stopColor={pal.backBottom} />
        </linearGradient>
        <linearGradient id={`${gid}-front`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={pal.frontTop} />
          <stop offset="100%" stopColor={pal.frontBottom} />
        </linearGradient>
      </defs>
      {/* Back folder tab */}
      <path
        d="M1.75 3.7C1.75 2.65 2.6 1.85 3.65 1.85H6.7C7.28 1.85 7.82 2.14 8.15 2.62L8.95 3.75H14.35C15.4 3.75 16.25 4.6 16.25 5.65V12.1C16.25 13.15 15.4 14 14.35 14H3.65C2.6 14 1.75 13.15 1.75 12.1V3.7Z"
        fill={`url(#${gid}-back)`}
        stroke={pal.stroke}
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      {/* Closed translucent front pocket */}
      <rect
        x="1.75"
        y="4.85"
        width="14.5"
        height="9.15"
        rx="2.1"
        fill={`url(#${gid}-front)`}
        stroke={pal.stroke}
        strokeWidth="1.15"
      />
      {/* Top glass sheen */}
      <path
        d="M3.5 6.05H14.5"
        stroke={pal.sheen}
        strokeWidth="0.9"
        strokeLinecap="round"
      />
    </svg>
  );
}

const EXT_BADGE_LABELS: Partial<Record<SiteMapLeafKind, { text: string; fontSize: number; tight?: boolean }>> = {
  css: { text: "CSS", fontSize: 5.3 },
  php: { text: "PHP", fontSize: 5.2 },
  jsp: { text: "JSP", fontSize: 5.3 },
  asp: { text: "ASP", fontSize: 5.2 },
  aspx: { text: "ASPX", fontSize: 4.3, tight: true },
  html: { text: "HTM", fontSize: 5.0 },
  xml: { text: "XML", fontSize: 5.1 },
  png: { text: "PNG", fontSize: 5.1 },
  jpg: { text: "JPG", fontSize: 5.2 },
  gif: { text: "GIF", fontSize: 5.4 },
  svg: { text: "SVG", fontSize: 5.2 },
  pdf: { text: "PDF", fontSize: 5.2 },
};

/**
 * Colorful rounded-square leaf icons matching the JS icon aesthetic across
 * web scripts, images, stylesheets, markup, data formats, and server pages.
 */
export function LeafResourceIcon({ kind }: { kind: SiteMapLeafKind }) {
  if (kind === "js") {
    return (
      <span className="st-leaf-badge st-leaf-js" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <rect x="0.8" y="0.8" width="14.4" height="14.4" rx="3.4" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeOpacity="0.48" strokeWidth="1" />
          <path d="M6.4 5.3V9.6C6.4 10.45 5.88 10.9 5.05 10.9C4.55 10.9 4.18 10.72 3.92 10.42" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
          <path d="M11.6 6.2C11.35 5.7 10.8 5.35 10.1 5.35C9.25 5.35 8.68 5.8 8.68 6.45C8.68 7.12 9.22 7.42 10.15 7.72C11.1 8.02 11.75 8.38 11.75 9.28C11.75 10.22 10.98 10.9 9.9 10.9C9.05 10.9 8.38 10.52 8.05 9.95" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      </span>
    );
  }

  if (kind === "json") {
    return (
      <span className="st-leaf-badge st-leaf-json" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <rect x="0.8" y="0.8" width="14.4" height="14.4" rx="3.4" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeOpacity="0.48" strokeWidth="1" />
          <path d="M6.1 4.6C5.25 4.6 4.85 5.05 4.85 5.85V6.95C4.85 7.5 4.5 7.95 3.95 8C4.5 8.05 4.85 8.5 4.85 9.05V10.15C4.85 10.95 5.25 11.4 6.1 11.4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M9.9 4.6C10.75 4.6 11.15 5.05 11.15 5.85V6.95C11.15 7.5 11.5 7.95 12.05 8C11.5 8.05 11.15 8.5 11.15 9.05V10.15C11.15 10.95 10.75 11.4 9.9 11.4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="8" cy="6.6" r="0.85" fill="currentColor" />
          <circle cx="8" cy="9.4" r="0.85" fill="currentColor" />
        </svg>
      </span>
    );
  }

  const extMeta = EXT_BADGE_LABELS[kind];
  if (extMeta) {
    return (
      <span className={`st-leaf-badge st-leaf-${kind}`} aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <rect x="0.8" y="0.8" width="14.4" height="14.4" rx="3.4" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeOpacity="0.48" strokeWidth="1" />
          <text
            x="8"
            y="10.15"
            textAnchor="middle"
            fill="currentColor"
            fontSize={extMeta.fontSize}
            fontWeight="750"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
            letterSpacing={extMeta.tight ? "-0.35" : "-0.15"}
            textLength={extMeta.tight ? "12.4" : undefined}
            lengthAdjust={extMeta.tight ? "spacingAndGlyphs" : undefined}
          >
            {extMeta.text}
          </text>
        </svg>
      </span>
    );
  }

  if (kind === "api") {
    return (
      <span className="st-leaf-badge st-leaf-api" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <rect x="0.8" y="0.8" width="14.4" height="14.4" rx="3.4" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeOpacity="0.48" strokeWidth="1" />
          <path d="M6.2 4.8C5.4 4.8 5 5.25 5 6V7.1C5 7.6 4.65 8 4.15 8C4.65 8 5 8.4 5 8.9V10C5 10.75 5.4 11.2 6.2 11.2" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M9.8 4.8C10.6 4.8 11 5.25 11 6V7.1C11 7.6 11.35 8 11.85 8C11.35 8 11 8.4 11 8.9V10C11 10.75 10.6 11.2 9.8 11.2" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="8" cy="8" r="1" fill="currentColor" />
        </svg>
      </span>
    );
  }

  if (kind === "auth") {
    return (
      <span className="st-leaf-badge st-leaf-auth" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <rect x="0.8" y="0.8" width="14.4" height="14.4" rx="3.4" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeOpacity="0.48" strokeWidth="1" />
          <circle cx="6.5" cy="7.5" r="2" stroke="currentColor" strokeWidth="1.3" />
          <path d="M8.3 8.5L11.8 11.5M10.4 10.3L11.5 9.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      </span>
    );
  }

  if (kind === "asset") {
    return (
      <span className="st-leaf-badge st-leaf-asset" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <rect x="0.8" y="0.8" width="14.4" height="14.4" rx="3.4" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeOpacity="0.48" strokeWidth="1" />
          <path d="M8 4.2L11.6 8L8 11.8L4.4 8L8 4.2Z" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
          <circle cx="8" cy="8" r="1.1" fill="currentColor" />
        </svg>
      </span>
    );
  }

  // Standard web page / general endpoint: crisp lined document icon
  return (
    <span className="st-leaf-badge st-leaf-page" aria-hidden="true">
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
        <path
          d="M3.5 2.2C3.5 1.65 3.95 1.2 4.5 1.2H9.6L12.5 4.1V13.8C12.5 14.35 12.05 14.8 11.5 14.8H4.5C3.95 14.8 3.5 14.35 3.5 13.8V2.2Z"
          fill="currentColor"
          fillOpacity="0.09"
          stroke="currentColor"
          strokeOpacity="0.55"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        <path d="M5.6 6.8H10.4M5.6 9.2H10.4M5.6 11.6H8.6" stroke="currentColor" strokeOpacity="0.72" strokeWidth="1.1" strokeLinecap="round" />
      </svg>
    </span>
  );
}

/** Burp Suite Pro–style circular severity & confidence indicator (`!`, `?`, or `i`). */
export function BurpIssueIcon({
  severity,
  confidence,
}: {
  severity: Risk;
  confidence?: string;
}) {
  const conf = (confidence || "").toLowerCase();
  const isTentative = conf === "low" || conf === "tentative" || conf === "medium";

  if (severity === "info") {
    return (
      <svg className="st-burp-iss-icon sev-info" width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" fill="currentColor" />
        <circle cx="8" cy="5.1" r="0.95" fill="var(--bg)" />
        <rect x="7.2" y="7" width="1.6" height="4.4" rx="0.8" fill="var(--bg)" />
      </svg>
    );
  }

  if (isTentative) {
    return (
      <svg className={`st-burp-iss-icon sev-${severity}`} width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" fill="currentColor" fillOpacity="0.14" />
        <path
          d="M6.35 6.3C6.35 5.35 7.05 4.75 8.02 4.75C8.98 4.75 9.65 5.3 9.65 6.18C9.65 6.88 9.25 7.3 8.55 7.72C8.08 8 7.92 8.28 7.92 8.85V9.1"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
        />
        <circle cx="7.95" cy="11.2" r="0.9" fill="currentColor" />
      </svg>
    );
  }

  return (
    <svg className={`st-burp-iss-icon sev-${severity}`} width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" fill="currentColor" />
      <rect x="7.2" y="4.3" width="1.6" height="4.8" rx="0.8" fill="#ffffff" />
      <circle cx="8" cy="11.15" r="0.95" fill="#ffffff" />
    </svg>
  );
}

