// Assertive Infosec branding: the "A" mark and the clickable logo.

import { inTauri } from "../api";

export const SITE = "https://assertivesolutions.io";

/** Opens a link in the system browser (the desktop webview would otherwise navigate itself). */
export async function openExternal(url: string) {
  if (inTauri) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else {
    window.open(url, "_blank", "noopener");
  }
}

/** The "AH" monogram: letterform A in text colour, fused H in accent. */
export function AssertiveMark({ size }: { size: number }) {
  return (
    <svg
      width={Math.round(size * 1.25)}
      height={size}
      viewBox="312 372 320 256"
      aria-label="AADIIHacks"
      role="img"
    >
      <path
        d="M320,616.56L442,383.44h64v233.12h-42v-50.95h-77.85l-26.65,50.95H320ZM408.19,523.49H464v-106.65l-55.81,106.65Z"
        fill="var(--text)"
      />
      <path
        d="M464,383.44h42v95.56h76v-95.56h42v233.12h-42v-95.56h-76v95.56h-42V383.44Z"
        fill="var(--accent)"
      />
    </svg>
  );
}

/** The AADIIHacks logo, linking to the site. */
function BrandLink({ className }: { className: string }) {
  return (
    <a
      href={SITE}
      onClick={(e) => {
        e.preventDefault();
        openExternal(SITE);
      }}
      className={className}
      title="AADIIHacks"
    >
      <AssertiveMark size={14} />
      <span className="madeby-word">
        AADII<span>Hacks</span>
      </span>
    </a>
  );
}

/** Welcome screen: who makes brainproxy. */
export function MadeBy() {
  return <BrandLink className="madeby" />;
}

/** Sidebar, above Collapse: the logo, or just the mark when the sidebar is collapsed. */
export function SideBrand({ collapsed }: { collapsed: boolean }) {
  if (collapsed)
    return (
      <a
        href={SITE}
        onClick={(e) => {
          e.preventDefault();
          openExternal(SITE);
        }}
        className="side-brand-mark"
        title="AADIIHacks"
      >
        <AssertiveMark size={18} />
      </a>
    );
  return <BrandLink className="side-brand" />;
}
