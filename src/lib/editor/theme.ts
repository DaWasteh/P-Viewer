import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { oneDark } from "@codemirror/theme-one-dark";

interface Palette {
  fg: string;
  bg: string;
  caret: string;
  gutterBorder: string;
  gutterFg: string;
  gutterBg: string;
  activeLine: string;
  activeGutterFg: string;
  activeGutterBg: string;
  selectionBg: string;
  selectionFg: string;
  foldFg: string;
  foldBg: string;
  tooltipBorder: string;
  tooltipFg: string;
  tooltipBg: string;
  acSelectedFg: string;
  acSelectedBg: string;
  syncFlash: string;
}

const DARK_PALETTE: Palette = {
  fg: "#dfe2ea", bg: "#111318", caret: "#9ba8ff",
  gutterBorder: "#272b34", gutterFg: "#626a79", gutterBg: "#13161b",
  activeLine: "#171b23", activeGutterFg: "#aeb5c3", activeGutterBg: "#1a1e27",
  selectionBg: "#39447a !important", selectionFg: "#f1f3f8",
  foldFg: "#9ba4b6", foldBg: "#262b36",
  tooltipBorder: "#363b48", tooltipFg: "#e7e9ef", tooltipBg: "#1d2028",
  acSelectedFg: "#fff", acSelectedBg: "#39447a", syncFlash: "#2d3766 !important",
};

const LIGHT_PALETTE: Palette = {
  fg: "#232733", bg: "#fbfbfc", caret: "#465dd2",
  gutterBorder: "#e1e3e9", gutterFg: "#969cab", gutterBg: "#f5f6f8",
  activeLine: "#f2f4fa", activeGutterFg: "#525968", activeGutterBg: "#e9ebf2",
  selectionBg: "#cdd5ff !important", selectionFg: "#232733",
  foldFg: "#636b7a", foldBg: "#e7e9ef",
  tooltipBorder: "#d4d7df", tooltipFg: "#252934", tooltipBg: "#ffffff",
  acSelectedFg: "#1e2538", acSelectedBg: "#dce2ff", syncFlash: "#dde3ff !important",
};

const DARK_GUTTER_THEME = EditorView.theme(
  {
    ".cm-gutters": { backgroundColor: "#1e2229", color: "#929bab", borderRight: "1px solid #303640" },
    ".cm-activeLineGutter": { backgroundColor: "#252a33", color: "#c5ccd8" },
  },
  { dark: true },
);

function editorTheme(mode: "dark" | "light", size: number): Extension {
  const dark = mode === "dark";
  const p = dark ? DARK_PALETTE : LIGHT_PALETTE;
  return EditorView.theme(
    {
      "&": { height: "100%", color: p.fg, backgroundColor: p.bg, fontSize: `${size}px` },
      ".cm-scroller": { overflow: "auto", fontFamily: 'var(--font-mono, "JetBrains Mono", "Cascadia Code", monospace)', lineHeight: "1.65" },
      ".cm-content": { minHeight: "100%", padding: "16px 0 70px", caretColor: p.caret },
      ".cm-line": { padding: "0 18px 0 8px" },
      ".cm-gutters": { borderRight: `1px solid ${p.gutterBorder}`, color: p.gutterFg, backgroundColor: p.gutterBg },
      ".cm-activeLine": { backgroundColor: p.activeLine },
      ".cm-activeLineGutter": { color: p.activeGutterFg, backgroundColor: p.activeGutterBg },
      ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": { backgroundColor: p.selectionBg },
      "::selection": { color: p.selectionFg },
      ".cm-cursor, .cm-dropCursor": { borderLeftColor: p.caret },
      ".cm-foldPlaceholder": { border: "0", color: p.foldFg, backgroundColor: p.foldBg },
      ".cm-tooltip": { border: `1px solid ${p.tooltipBorder}`, color: p.tooltipFg, backgroundColor: p.tooltipBg },
      ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": { color: p.acSelectedFg, backgroundColor: p.acSelectedBg },
      ".cm-sync-flash": { backgroundColor: p.syncFlash },
      "&.cm-focused": { outline: "none" },
    },
    { dark },
  );
}

export function editorThemeExtensions(mode: "dark" | "light", size: number): Extension[] {
  return mode === "dark" ? [DARK_GUTTER_THEME, oneDark, editorTheme(mode, size)] : [editorTheme(mode, size)];
}
