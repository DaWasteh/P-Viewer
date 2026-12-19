export interface MarkdownHeading {
  id: string;
  depth: number;
  text: string;
  chunkIndex?: number;
}

export interface MarkdownChunk {
  index: number;
  startLine: number;
  endLine: number;
  source: string;
}

export const MAX_MARKDOWN_CHARACTERS = 10_000_000;
export const MAX_MARKDOWN_LINES = 200_000;
export const MAX_MARKDOWN_HEADINGS = 1_000;
const MAX_INLINE_MARKERS_PER_LINE = 4_000;
const LARGE_MARKDOWN_CHARACTERS = 80_000;
const LARGE_MARKDOWN_LINES = 1_500;
const DEFAULT_CHUNK_LINES = 280;
const DEFAULT_CHUNK_CHARS = 28_000;

const FENCE_OPEN = /^[ ]{0,3}(`{3,}|~{3,})/;
const ATX_HEADING = /^[ ]{0,3}(#{1,6})(?:[ \t]+|$)(.*?)(?:[ \t]+#+[ \t]*)?$/;
const HTML_CONTAINER_OPEN = /^<(div|details|table|section|article|blockquote|figure)\b[^>]*>$/i;
const HTML_CONTAINER_CLOSE = /^<\/(div|details|table|section|article|blockquote|figure)\s*>$/i;
const LINK_REF_DEF = /^[ ]{0,3}\[[^\]\^][^\]]*\]:[ \t]*\S/;
const FOOTNOTE_DEF = /^[ ]{0,3}\[\^[^\]]+\]:/;

function isInlineMarker(code: number): boolean {
  // []*_`$|>
  return (
    code === 91 || code === 93 || code === 42 || code === 95 ||
    code === 96 || code === 36 || code === 124 || code === 62
  );
}

/**
 * Guards against extreme or pathological inputs (e.g. tens of thousands of
 * unclosed inline markers on a single line that can trigger backtracking)
 * while permitting large real-world Markdown files with many tables and blocks.
 */
export function guardMarkdown(source: string): void {
  if (source.length > MAX_MARKDOWN_CHARACTERS) {
    throw new Error(
      `Markdown-Vorschau auf ${MAX_MARKDOWN_CHARACTERS.toLocaleString("de-DE")} Zeichen begrenzt; der Quelltext bleibt vollständig verfügbar.`,
    );
  }
  let lines = 1;
  let lineMarkers = 0;
  for (let i = 0; i < source.length; i += 1) {
    const code = source.charCodeAt(i);
    if (code === 10) {
      lines += 1;
      if (lines > MAX_MARKDOWN_LINES) {
        throw new Error(
          `Markdown-Vorschau auf ${MAX_MARKDOWN_LINES.toLocaleString("de-DE")} Zeilen begrenzt; der Quelltext bleibt vollständig verfügbar.`,
        );
      }
      lineMarkers = 0;
    } else if (isInlineMarker(code)) {
      lineMarkers += 1;
      if (lineMarkers > MAX_INLINE_MARKERS_PER_LINE) {
        throw new Error("Dieses Markdown enthält eine extrem komplexe Zeile für die Live-Vorschau; bitte den Editor verwenden.");
      }
    }
  }
}

export function shouldChunkMarkdown(source: string): boolean {
  if (source.length > LARGE_MARKDOWN_CHARACTERS) return true;
  let lines = 1;
  for (let i = 0; i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10 && ++lines > LARGE_MARKDOWN_LINES) return true;
  }
  return false;
}

interface ScanState {
  fenceChar: string;
  fenceLength: number;
  inMath: boolean;
  htmlDepth: number;
}

function updateScanState(state: ScanState, line: string): void {
  const trimmed = line.trim();
  if (state.fenceChar) {
    const closePattern = state.fenceChar === "`" ? /^`{3,}$/ : /^~{3,}$/;
    if (closePattern.test(trimmed) && trimmed.length >= state.fenceLength) {
      state.fenceChar = "";
      state.fenceLength = 0;
    }
    return;
  }
  const fence = FENCE_OPEN.exec(line);
  if (fence) {
    const marker = fence[1];
    // Backtick info strings cannot contain backticks (CommonMark spec).
    if (marker[0] !== "`" || !line.slice(fence[0].length).includes("`")) {
      state.fenceChar = marker[0];
      state.fenceLength = marker.length;
      return;
    }
  }
  if (trimmed === "$$") {
    state.inMath = !state.inMath;
    return;
  }
  if (!state.inMath) {
    if (HTML_CONTAINER_OPEN.test(trimmed) && !trimmed.endsWith("/>")) state.htmlDepth += 1;
    else if (HTML_CONTAINER_CLOSE.test(trimmed) && state.htmlDepth > 0) state.htmlDepth -= 1;
  }
}

function isTopLevelSafe(state: ScanState): boolean {
  return !state.fenceChar && !state.inMath && state.htmlDepth === 0;
}

function isSafeFollowingLine(nextLine: string | undefined): boolean {
  if (nextLine === undefined) return true;
  if (nextLine.trim() === "") return true;
  // Never split right before an indented continuation, table row, or blockquote.
  return !/^(?:[ \t]|[|>])/.test(nextLine);
}

/**
 * Splits a large Markdown document into top-level chunks outside fenced code
 * blocks, math blocks and HTML containers. Also extracts link reference
 * definitions so reference-style links resolve across chunk boundaries.
 */
export function splitMarkdownChunks(
  source: string,
  targetLines = DEFAULT_CHUNK_LINES,
  targetChars = DEFAULT_CHUNK_CHARS,
): { chunks: MarkdownChunk[]; referenceBlock: string; hasFootnotes: boolean } {
  const lines = source.split(/\r\n|\n|\r/);
  const state: ScanState = { fenceChar: "", fenceLength: 0, inMath: false, htmlDepth: 0 };
  const chunks: MarkdownChunk[] = [];
  const refDefs: string[] = [];
  let hasFootnotes = false;
  let start = 0;
  let chunkChars = 0;

  const pushChunk = (endExclusive: number) => {
    if (endExclusive <= start) return;
    chunks.push({
      index: chunks.length,
      startLine: start + 1,
      endLine: endExclusive,
      source: lines.slice(start, endExclusive).join("\n"),
    });
    start = endExclusive;
    chunkChars = 0;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineCount = i - start;

    // Prefer splitting cleanly right before a heading once the chunk is substantial.
    if (
      isTopLevelSafe(state) &&
      lineCount >= Math.floor(targetLines * 0.5) &&
      ATX_HEADING.test(line)
    ) {
      pushChunk(i);
    }

    updateScanState(state, line);
    chunkChars += line.length + 1;

    if (isTopLevelSafe(state)) {
      if (FOOTNOTE_DEF.test(line)) hasFootnotes = true;
      else if (LINK_REF_DEF.test(line)) refDefs.push(line);

      const reachedTarget = i - start + 1 >= targetLines || chunkChars >= targetChars;
      if (reachedTarget && line.trim() === "" && isSafeFollowingLine(lines[i + 1])) {
        pushChunk(i + 1);
      } else if (i - start + 1 >= targetLines * 3 && isSafeFollowingLine(lines[i + 1])) {
        pushChunk(i + 1);
      }
    }
  }
  pushChunk(lines.length);

  return {
    chunks,
    referenceBlock: refDefs.length > 0 && refDefs.length <= 500 ? refDefs.join("\n") : "",
    hasFootnotes,
  };
}

/** GitHub-compatible heading slugger (matches `rehype-slug` / `github-slugger`). */
export function nextUniqueSlug(raw: string, counts: Map<string, number>): string {
  const base = raw
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
  const count = counts.get(base) ?? 0;
  counts.set(base, count + 1);
  return count === 0 ? base : `${base}-${count}`;
}

function stripInlineHeadingSyntax(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[*_~]+/g, "")
    .replace(/<[^>]+>/g, "")
    .trim();
}

/**
 * Extracts a fast initial outline from chunked Markdown outside code fences
 * so the outline sidebar is usable immediately while chunks render progressively.
 */
export function extractChunkOutline(chunks: readonly MarkdownChunk[]): MarkdownHeading[] {
  const headings: MarkdownHeading[] = [];
  const counts = new Map<string, number>();

  for (const chunk of chunks) {
    const state: ScanState = { fenceChar: "", fenceLength: 0, inMath: false, htmlDepth: 0 };
    for (const line of chunk.source.split("\n")) {
      const wasSafe = isTopLevelSafe(state);
      updateScanState(state, line);
      if (!wasSafe || !isTopLevelSafe(state)) continue;
      const match = ATX_HEADING.exec(line);
      if (!match) continue;
      const text = stripInlineHeadingSyntax(match[2]);
      if (!text) continue;
      headings.push({
        id: nextUniqueSlug(text, counts),
        depth: match[1].length,
        text,
        chunkIndex: chunk.index,
      });
      if (headings.length >= MAX_MARKDOWN_HEADINGS) return headings;
    }
  }
  return headings;
}
