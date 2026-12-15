// Bespoke colorful 15x15 vector icons for the new-gen floating context menus.
// Each tool and action family has a distinct, high-craft color accent so menus scan at a glance.

import type { MenuIconName } from "./menuHelpers";

export function MenuIcon({ name }: { name: MenuIconName }) {
  switch (name) {
    case "replay":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M13 6.2A5.2 5.2 0 1 0 12.6 11" stroke="#38bdf8" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M10.4 6.2H13.4V3.2" stroke="#7dd3fc" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "organiser":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="2.4" fill="#10b981" fillOpacity="0.18" stroke="#34d399" strokeWidth="1.35" />
          <path d="M2.6 6.4H13.4" stroke="#34d399" strokeWidth="1.35" />
          <path d="M6.2 9.4H9.8" stroke="#6ee7b7" strokeWidth="1.45" strokeLinecap="round" />
        </svg>
      );
    case "fuzzer":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M9.1 1.8L3.8 8.7H7.9L6.8 14.2L12.2 7.2H8.1L9.1 1.8Z" fill="#f59e0b" fillOpacity="0.24" stroke="#fbbf24" strokeWidth="1.35" strokeLinejoin="round" />
        </svg>
      );
    case "auth":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="6.2" cy="8.4" r="3.1" fill="#818cf8" fillOpacity="0.2" stroke="#818cf8" strokeWidth="1.4" />
          <path d="M8.8 7.2L13.6 3.6M11.7 5L13 6.4M10.1 6.2L11.2 7.4" stroke="#a5b4fc" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case "access":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 2L13 4.2V7.9C13 11.1 10.9 13.4 8 14.3C5.1 13.4 3 11.1 3 7.9V4.2L8 2Z" fill="#f43f5e" fillOpacity="0.2" stroke="#fb7185" strokeWidth="1.35" strokeLinejoin="round" />
          <path d="M6.1 8.1L7.4 9.4L10.1 6.6" stroke="#fda4af" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "diff":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2" y="3" width="5.2" height="10" rx="1.5" fill="#a855f7" fillOpacity="0.2" stroke="#c084fc" strokeWidth="1.3" />
          <rect x="8.8" y="3" width="5.2" height="10" rx="1.5" fill="#38bdf8" fillOpacity="0.18" stroke="#60a5fa" strokeWidth="1.3" />
        </svg>
      );
    case "codec":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M5.6 4.2L2.4 8L5.6 11.8" stroke="#2dd4bf" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M10.4 4.2L13.6 8L10.4 11.8" stroke="#34d399" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M9 3.4L7 12.6" stroke="#a7f3d0" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      );
    case "js":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="1.8" y="1.8" width="12.4" height="12.4" rx="3" fill="#facc15" />
          <path d="M6.6 6.2V10.1C6.6 11 6 11.5 5.1 11.5C4.5 11.5 4.1 11.2 3.9 10.8" stroke="#18181b" strokeWidth="1.45" strokeLinecap="round" />
          <path d="M11.6 7.1C11.3 6.5 10.7 6.2 10 6.2C9.1 6.2 8.6 6.7 8.6 7.4C8.6 8.1 9.1 8.4 10.1 8.7C11.1 9 11.7 9.4 11.7 10.2C11.7 11 11 11.6 9.9 11.6C9 11.6 8.4 11.2 8.1 10.6" stroke="#18181b" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case "scan":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="5.3" stroke="#fb923c" strokeWidth="1.35" strokeDasharray="3 2" />
          <circle cx="8" cy="8" r="2.2" fill="#f97316" fillOpacity="0.3" stroke="#fdba74" strokeWidth="1.35" />
        </svg>
      );
    case "crawl":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="4" cy="4.2" r="1.8" fill="#38bdf8" fillOpacity="0.25" stroke="#38bdf8" strokeWidth="1.3" />
          <circle cx="12" cy="4.2" r="1.8" fill="#22d3ee" fillOpacity="0.25" stroke="#22d3ee" strokeWidth="1.3" />
          <circle cx="8" cy="11.8" r="1.8" fill="#818cf8" fillOpacity="0.25" stroke="#818cf8" strokeWidth="1.3" />
          <path d="M5.6 5.4L7.2 10.1M10.4 5.4L8.8 10.1M5.8 4.2H10.2" stroke="#94a3b8" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      );
    case "finding":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3.5 13.8V2.8" stroke="#f87171" strokeWidth="1.5" strokeLinecap="round" />
          <path d="M3.8 3.2H12.4L10.4 6.2L12.4 9.2H3.8V3.2Z" fill="#ef4444" fillOpacity="0.24" stroke="#f87171" strokeWidth="1.35" strokeLinejoin="round" />
        </svg>
      );
    case "poc":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 2L10.2 6.2L14 6.8L11.1 9.6L11.8 13.5L8 11.5L4.2 13.5L4.9 9.6L2 6.8L5.8 6.2L8 2Z" fill="#f97316" fillOpacity="0.22" stroke="#fb923c" strokeWidth="1.3" strokeLinejoin="round" />
        </svg>
      );
    case "csrf":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2.2" y="3" width="11.6" height="10" rx="2" fill="#f97316" fillOpacity="0.18" stroke="#fb923c" strokeWidth="1.35" />
          <path d="M5 7.4L7.2 9.4L11 5.8" stroke="#fdba74" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "clickjack":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2" y="2.6" width="8.6" height="7.4" rx="1.6" stroke="#fb7185" strokeWidth="1.3" strokeDasharray="2 1.6" />
          <rect x="5.4" y="6" width="8.6" height="7.4" rx="1.6" fill="#f43f5e" fillOpacity="0.18" stroke="#fda4af" strokeWidth="1.3" />
        </svg>
      );
    case "copy":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="5.4" y="5.4" width="8" height="8" rx="1.8" fill="#60a5fa" fillOpacity="0.16" stroke="#60a5fa" strokeWidth="1.35" />
          <path d="M10.4 5.2V3.8C10.4 3.1 9.8 2.6 9.1 2.6H3.9C3.2 2.6 2.6 3.2 2.6 3.9V9.1C2.6 9.8 3.1 10.4 3.8 10.4H5.2" stroke="#93c5fd" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      );
    case "curl":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2" y="2.8" width="12" height="10.4" rx="2.2" fill="#0ea5e9" fillOpacity="0.16" stroke="#38bdf8" strokeWidth="1.3" />
          <path d="M4.8 6.3L7 8.1L4.8 9.9M8.3 10H11.2" stroke="#7dd3fc" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "url":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M6.6 9.4L9.4 6.6" stroke="#93c5fd" strokeWidth="1.4" strokeLinecap="round" />
          <path d="M8.8 10.6L7.4 12C6.3 13.1 4.5 13.1 3.4 12C2.3 10.9 2.3 9.1 3.4 8L4.8 6.6" stroke="#60a5fa" strokeWidth="1.4" strokeLinecap="round" />
          <path d="M7.2 5.4L8.6 4C9.7 2.9 11.5 2.9 12.6 4C13.7 5.1 13.7 6.9 12.6 8L11.2 9.4" stroke="#38bdf8" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case "code":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M5.4 4.8L2.5 8L5.4 11.2M10.6 4.8L13.5 8L10.6 11.2" stroke="#67e8f9" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "note":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3.2 2.6H12.8V10.4L10.2 13.4H3.2V2.6Z" fill="#eab308" fillOpacity="0.18" stroke="#facc15" strokeWidth="1.35" strokeLinejoin="round" />
          <path d="M5.5 6H10.5M5.5 8.6H8.8" stroke="#fde047" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      );
    case "highlight":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="5.2" cy="5.6" r="2.2" fill="#f43f5e" />
          <circle cx="10.8" cy="5.6" r="2.2" fill="#f59e0b" />
          <circle cx="5.2" cy="10.6" r="2.2" fill="#22c55e" />
          <circle cx="10.8" cy="10.6" r="2.2" fill="#3b82f6" />
        </svg>
      );
    case "folder":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2.2 4.4C2.2 3.6 2.8 3 3.6 3H6.3L7.6 4.4H12.4C13.2 4.4 13.8 5 13.8 5.8V11.6C13.8 12.4 13.2 13 12.4 13H3.6C2.8 13 2.2 12.4 2.2 11.6V4.4Z" fill="#38bdf8" fillOpacity="0.2" stroke="#60a5fa" strokeWidth="1.35" strokeLinejoin="round" />
        </svg>
      );
    case "edit":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3 13L4.2 9.4L10.8 2.8C11.3 2.3 12.1 2.3 12.6 2.8L13.2 3.4C13.7 3.9 13.7 4.7 13.2 5.2L6.6 11.8L3 13Z" fill="#94a3b8" fillOpacity="0.16" stroke="#cbd5e1" strokeWidth="1.3" strokeLinejoin="round" />
        </svg>
      );
    case "delete":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3.2 4.5H12.8M5.8 4.5V3.1C5.8 2.7 6.1 2.4 6.5 2.4H9.5C9.9 2.4 10.2 2.7 10.2 3.1V4.5M4.5 4.5L5.1 12.5C5.2 13.1 5.7 13.5 6.3 13.5H9.7C10.3 13.5 10.8 13.1 10.9 12.5L11.5 4.5" stroke="#f87171" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "encode":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="3" y="7" width="10" height="6.6" rx="1.8" fill="#14b8a6" fillOpacity="0.2" stroke="#2dd4bf" strokeWidth="1.35" />
          <path d="M5.4 7V5.2C5.4 3.8 6.5 2.6 8 2.6C9.5 2.6 10.6 3.8 10.6 5.2V7" stroke="#5eead4" strokeWidth="1.35" strokeLinecap="round" />
        </svg>
      );
    case "decode":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="3" y="7" width="10" height="6.6" rx="1.8" fill="#22c55e" fillOpacity="0.2" stroke="#4ade80" strokeWidth="1.35" />
          <path d="M5.4 7V5.2C5.4 3.8 6.5 2.6 8 2.6C9.1 2.6 10 3.2 10.4 4.1" stroke="#86efac" strokeWidth="1.35" strokeLinecap="round" />
        </svg>
      );
    case "hash":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M6.2 2.6L4.6 13.4M11.4 2.6L9.8 13.4M2.8 6H13.2M2.4 10H12.8" stroke="#c084fc" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case "search":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="7.1" cy="7.1" r="4.1" stroke="#93c5fd" strokeWidth="1.45" />
          <path d="M10.4 10.4L13.5 13.5" stroke="#60a5fa" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case "globe":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" fill="#38bdf8" fillOpacity="0.14" stroke="#38bdf8" strokeWidth="1.3" />
          <ellipse cx="8" cy="8" rx="2.5" ry="5.5" stroke="#7dd3fc" strokeWidth="1.2" />
          <path d="M2.8 8H13.2" stroke="#7dd3fc" strokeWidth="1.2" />
        </svg>
      );
    case "swap":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3 5.5H12.5M10.2 3.2L12.8 5.5L10.2 7.8" stroke="#38bdf8" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M13 10.5H3.5M5.8 8.2L3.2 10.5L5.8 12.8" stroke="#a78bfa" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "send":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2.4 7.7L13.4 2.8L9.8 13.4L7.8 8.9L2.4 7.7Z" fill="#38bdf8" fillOpacity="0.22" stroke="#38bdf8" strokeWidth="1.35" strokeLinejoin="round" />
        </svg>
      );
    case "sparkles":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 2L9.4 6.2L13.6 7.6L9.4 9L8 13.2L6.6 9L2.4 7.6L6.6 6.2L8 2Z" fill="#60a5fa" fillOpacity="0.25" stroke="#60a5fa" strokeWidth="1.3" strokeLinejoin="round" />
        </svg>
      );
    case "check":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3.2 8.4L6.4 11.6L12.8 4.8" stroke="#4da3ff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "plus":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" fill="#34d399" fillOpacity="0.16" stroke="#34d399" strokeWidth="1.3" />
          <path d="M8 5.2V10.8M5.2 8H10.8" stroke="#6ee7b7" strokeWidth="1.45" strokeLinecap="round" />
        </svg>
      );
    case "export":
      return (
        <svg className="menu-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 2.8V9.8M5.4 7.4L8 10L10.6 7.4" stroke="#38bdf8" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M3 11.4V12.4C3 13 3.5 13.4 4.1 13.4H11.9C12.5 13.4 13 13 13 12.4V11.4" stroke="#93c5fd" strokeWidth="1.35" strokeLinecap="round" />
        </svg>
      );
  }
}
