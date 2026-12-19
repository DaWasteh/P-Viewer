import type { ViewMode } from "$lib/files/types";

export type ShortcutAction =
  | { kind: "select-tab-digit"; digit: number }
  | { kind: "cycle-tab"; direction: -1 | 1 }
  | { kind: "close-tab" }
  | { kind: "reopen-tab" }
  | { kind: "new-window" }
  | { kind: "new-document" }
  | { kind: "open-document" }
  | { kind: "save"; forceDialog: boolean }
  | { kind: "mode"; mode: ViewMode }
  | { kind: "toggle-splitscreen" }
  | { kind: "open-settings" }
  | { kind: "open-update" }
  | { kind: "search"; mode: "find" | "replace" | "batch" }
  | { kind: "zoom"; direction: -1 | 0 | 1 };

export interface ShortcutContext {
  isMac: boolean;
  searchAvailable: boolean;
}

const MODE_SHORTCUTS: Record<string, ViewMode> = { e: "edit", r: "view", p: "split" };
const SHIFTED_ACTIONS: Record<string, ShortcutAction> = {
  t: { kind: "reopen-tab" },
  n: { kind: "new-window" },
  u: { kind: "open-update" },
};
const PLAIN_ACTIONS: Record<string, ShortcutAction> = {
  w: { kind: "close-tab" },
  n: { kind: "new-document" },
  o: { kind: "open-document" },
  ",": { kind: "open-settings" },
};

function resolveSearchShortcut(event: KeyboardEvent, key: string, isMac: boolean): ShortcutAction | null {
  if (key === "f" && !event.shiftKey) {
    if (!event.altKey) return { kind: "search", mode: "find" };
    if (isMac) return { kind: "search", mode: "replace" };
  }
  if (key === "h" && !event.altKey) {
    if (event.shiftKey) return { kind: "search", mode: "batch" };
    if (!isMac) return { kind: "search", mode: "replace" };
  }
  return null;
}

function resolveZoomShortcut(event: KeyboardEvent): ShortcutAction | null {
  if (event.altKey) return null;
  if (event.key === "+" || event.key === "=" || event.code === "NumpadAdd") return { kind: "zoom", direction: 1 };
  if (event.key === "-" || event.code === "NumpadSubtract") return { kind: "zoom", direction: -1 };
  if (!event.shiftKey && (event.key === "0" || event.code === "Numpad0")) return { kind: "zoom", direction: 0 };
  return null;
}

function resolvePrimaryShortcut(event: KeyboardEvent, key: string): ShortcutAction | null {
  if (key === "tab") return { kind: "cycle-tab", direction: event.shiftKey ? -1 : 1 };
  if (key === "s") return { kind: "save", forceDialog: event.shiftKey };
  if (event.code === "Backslash" && !event.altKey && !event.shiftKey) return { kind: "toggle-splitscreen" };
  if (event.shiftKey) {
    if (key in MODE_SHORTCUTS) return { kind: "mode", mode: MODE_SHORTCUTS[key] };
    return SHIFTED_ACTIONS[key] ?? null;
  }
  return PLAIN_ACTIONS[key] ?? null;
}

/** Maps a keyboard event to a workspace shortcut action, or null when unhandled. */
export function resolveWorkspaceShortcut(event: KeyboardEvent, context: ShortcutContext): ShortcutAction | null {
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
  const tabChord = context.isMac
    ? event.metaKey && !event.ctrlKey && !event.altKey
    : event.altKey && !event.ctrlKey && !event.metaKey;
  if (digit && tabChord && !event.shiftKey) {
    return { kind: "select-tab-digit", digit: Number(digit) };
  }
  if (!event.ctrlKey && !event.metaKey) return null;

  const key = event.key.toLowerCase();
  return (
    resolvePrimaryShortcut(event, key) ??
    (context.searchAvailable ? resolveSearchShortcut(event, key, context.isMac) : null) ??
    resolveZoomShortcut(event)
  );
}
