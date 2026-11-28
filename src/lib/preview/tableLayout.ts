/**
 * Content-aware table column layout for document previews (Markdown, Notebook, LaTeX).
 *
 * CSS `table-layout: auto` distributes deficits linearly across `(max - min)`,
 * which starves compact columns containing spaces (such as "E 2", dates, or
 * short labels) whenever another column holds long prose. Combined with a fixed
 * reading-column width, wide tables also fail to use available viewport space.
 *
 * This module measures each column's real rendered single-line width (`naturalWidth`)
 * and longest-word width (`minWidth`), caches those measurements per table until
 * content/font/images change, and allocates widths via water-filling so compact
 * columns stay unwrapped while long columns balance cleanly across available width.
 */

export interface ColumnMetrics {
  /** Single-line unwrapped width of the column in CSS px (padding + border included). */
  naturalWidth: number;
  /** Longest unbreakable word/element width of the column in CSS px. */
  minWidth: number;
}

export interface TableLayoutOptions {
  /** Maximum width the table wrapper may occupy (typically scroller.clientWidth - gutter). */
  maxWidth: number;
  /** Width of the surrounding prose column (e.g. 860px in reading mode). */
  proseWidth: number;
  /** Whether wide tables may break out wider than `proseWidth` up to `maxWidth`. */
  allowBreakout?: boolean;
}

export interface TableLayoutResult {
  columnWidths: number[];
  tableWidth: number;
  wrapWidth: number;
  breakout: boolean;
  overflows: boolean;
}

/** Safety margin per column to prevent subpixel rounding / HiDPI scaling from triggering wraps. */
const SUBPIXEL_BUFFER_PX = 2;
/** Smallest practical width floor for non-empty columns (capped by naturalWidth). */
const MIN_COLUMN_FLOOR_PX = 44;
/** Compact columns up to this width stay unwrapped before horizontal scrolling kicks in. */
const COMPACT_PROTECT_PX = 115;
/** Readable wrap width for wide prose columns before triggering horizontal overflow. */
const WIDE_READABLE_MIN_PX = 110;
/** Upper bound on a single column's word-floor so one giant URL cannot starve every other column. */
const MAX_WORD_FLOOR_RATIO = 0.35;
const MIN_WORD_FLOOR_CAP_PX = 120;

/**
 * Computes balanced pixel widths for every column in a table.
 *
 * 1. If the entire table fits unwrapped within the effective available width, every
 *    column gets at least its `naturalWidth`; any extra room up to `proseWidth`
 *    (never blowing past `effectiveMax`) is distributed proportionally to `naturalWidth`.
 * 2. If wrapping is needed and minimum readable widths fit within `effectiveMax`,
 *    water-filling locks every compact column at 100% of its `naturalWidth` first
 *    (so values like "E 2" never split across two lines), then distributes remaining
 *    space among long wrapping columns weighted by `sqrt(naturalWidth)`.
 * 3. If even readable minimums exceed `effectiveMax`, columns keep readable widths
 *    and the table overflows cleanly into its horizontal scroll wrapper.
 */
export function computeTableLayout(
  columns: readonly ColumnMetrics[],
  options: TableLayoutOptions,
): TableLayoutResult {
  const count = columns.length;
  if (count === 0) {
    return { columnWidths: [], tableWidth: 0, wrapWidth: 0, breakout: false, overflows: false };
  }

  const maxWidth = Math.max(160, Math.floor(options.maxWidth));
  const proseWidth = Math.max(160, Math.min(maxWidth, Math.floor(options.proseWidth)));
  const effectiveMax = options.allowBreakout ? maxWidth : proseWidth;
  const wordCap = Math.max(MIN_WORD_FLOOR_CAP_PX, Math.floor(effectiveMax * MAX_WORD_FLOOR_RATIO));

  const nat = columns.map((col) => Math.max(24, Math.ceil(col.naturalWidth)));
  const floor = columns.map((col, index) => {
    const rawMin = Math.max(24, Math.ceil(col.minWidth));
    const cappedWord = Math.min(nat[index], Math.min(rawMin, wordCap));
    return Math.min(nat[index], Math.max(cappedWord, MIN_COLUMN_FLOOR_PX));
  });

  const totalNat = sum(nat);

  // Regime 1: Entire table fits unwrapped within effectiveMax.
  if (totalNat <= effectiveMax) {
    const targetWidth = Math.min(effectiveMax, Math.max(totalNat, proseWidth));
    const extra = Math.max(0, targetWidth - totalNat);
    const columnWidths =
      extra === 0
        ? [...nat]
        : distributeIntegerBudget(
            nat,
            extra,
            nat.map((value) => value),
            nat.map(() => Number.POSITIVE_INFINITY),
          );
    const tableWidth = sum(columnWidths);
    const wrapWidth = Math.min(effectiveMax, Math.max(proseWidth, tableWidth));
    return {
      columnWidths,
      tableWidth,
      wrapWidth,
      breakout: Boolean(options.allowBreakout) && wrapWidth > proseWidth,
      overflows: false,
    };
  }

  // Minimum readable width per column before horizontal scrolling takes over.
  const minReadable = nat.map((natural, index) =>
    natural <= COMPACT_PROTECT_PX
      ? natural
      : Math.min(natural, Math.max(floor[index], WIDE_READABLE_MIN_PX)),
  );
  const totalMinReadable = sum(minReadable);

  // Regime 3: Too many columns for effectiveMax -> keep every column readable and scroll horizontally.
  if (totalMinReadable > effectiveMax) {
    const columnWidths = nat.map((natural, index) => {
      if (natural <= 160) return natural;
      const comfortable = Math.round(130 + Math.sqrt(natural) * 4);
      return Math.min(natural, Math.max(minReadable[index], Math.min(280, comfortable)));
    });
    const tableWidth = sum(columnWidths);
    const wrapWidth = effectiveMax;
    return {
      columnWidths,
      tableWidth,
      wrapWidth,
      breakout: Boolean(options.allowBreakout) && wrapWidth > proseWidth,
      overflows: tableWidth > wrapWidth,
    };
  }

  // Regime 2: Fits in effectiveMax with wrapping on long columns.
  // Start from `floor`, then water-fill from shortest columns upward so short labels
  // (like "E 2", dates, codes, short headings) hit 100% of their naturalWidth.
  const targetWidth = effectiveMax;
  const widths = [...floor];
  let remaining = targetWidth - sum(widths);

  // Stage 2a: Progressive water-filling of columns that fit below the rising water level.
  const unsatisfied = new Set<number>();
  for (let i = 0; i < count; i += 1) {
    if (widths[i] < nat[i]) unsatisfied.add(i);
  }

  while (unsatisfied.size > 0 && remaining > 0) {
    let shortestLevel = Number.POSITIVE_INFINITY;
    for (const index of unsatisfied) {
      if (nat[index] < shortestLevel) shortestLevel = nat[index];
    }

    let costToLevel = 0;
    for (const index of unsatisfied) {
      const target = Math.min(nat[index], shortestLevel);
      if (target > widths[index]) costToLevel += target - widths[index];
    }

    if (costToLevel > remaining) break;

    for (const index of [...unsatisfied]) {
      const target = Math.min(nat[index], shortestLevel);
      if (target > widths[index]) {
        remaining -= target - widths[index];
        widths[index] = target;
      }
      if (widths[index] >= nat[index]) unsatisfied.delete(index);
    }
  }

  // Stage 2b: Protect any still-unsatisfied compact columns (<= COMPACT_PROTECT_PX)
  // before spreading remaining space across long wrapping columns.
  if (remaining > 0 && unsatisfied.size > 0) {
    const compactPending = [...unsatisfied]
      .filter((index) => nat[index] <= COMPACT_PROTECT_PX)
      .sort((a, b) => nat[a] - nat[b]);
    for (const index of compactPending) {
      const need = nat[index] - widths[index];
      if (need <= remaining) {
        widths[index] = nat[index];
        remaining -= need;
        unsatisfied.delete(index);
      }
    }
  }

  // Stage 2c: Distribute leftover space among remaining wrapping columns weighted by sqrt(nat),
  // capped at each column's naturalWidth so no column gets wider than its own content.
  if (remaining > 0 && unsatisfied.size > 0) {
    const weights = nat.map((value, index) => (unsatisfied.has(index) ? Math.sqrt(value) : 0));
    const balanced = distributeIntegerBudget(widths, remaining, weights, nat);
    for (let i = 0; i < count; i += 1) widths[i] = balanced[i];
  }

  const tableWidth = sum(widths);
  const wrapWidth = effectiveMax;
  return {
    columnWidths: widths,
    tableWidth,
    wrapWidth,
    breakout: Boolean(options.allowBreakout) && wrapWidth > proseWidth,
    overflows: false,
  };
}

function sum(values: readonly number[]): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

/**
 * Distributes an integer `budget` onto `base` values proportionally to `weights`,
 * respecting per-column `caps` and preserving the exact integer sum.
 */
function distributeIntegerBudget(
  base: readonly number[],
  budget: number,
  weights: readonly number[],
  caps: readonly number[],
): number[] {
  const result = [...base];
  let remaining = Math.max(0, Math.floor(budget));
  const active = new Set<number>();
  for (let i = 0; i < result.length; i += 1) {
    if (weights[i] > 0 && result[i] < caps[i]) active.add(i);
  }

  while (remaining > 0 && active.size > 0) {
    let totalWeight = 0;
    for (const index of active) totalWeight += weights[index];
    if (totalWeight <= 0) break;

    let progress = false;
    const fractions: Array<{ index: number; frac: number }> = [];
    let distributedThisPass = 0;

    for (const index of [...active]) {
      const exactShare = (remaining * weights[index]) / totalWeight;
      const room = caps[index] - result[index];
      if (exactShare >= room) {
        const added = Math.floor(room);
        result[index] += added;
        distributedThisPass += added;
        active.delete(index);
        if (added > 0) progress = true;
      } else {
        const whole = Math.floor(exactShare);
        result[index] += whole;
        distributedThisPass += whole;
        if (whole > 0) progress = true;
        fractions.push({ index, frac: exactShare - whole });
      }
    }

    remaining -= distributedThisPass;

    // If no column was capped during this pass, hand out the rounding remainder to the largest fractional parts.
    if (remaining > 0 && fractions.length === active.size) {
      fractions.sort((a, b) => b.frac - a.frac);
      for (const entry of fractions) {
        if (remaining <= 0) break;
        if (result[entry.index] < caps[entry.index]) {
          result[entry.index] += 1;
          remaining -= 1;
          progress = true;
        }
      }
      break;
    }

    if (!progress) break;
  }

  return result;
}

// ---------------------------------------------------------------------------
// DOM integration: wrapping, caching, measuring and applying column layouts
// ---------------------------------------------------------------------------

const LAYOUT_COLGROUP_ATTR = "data-pviewer-layout";
const measurementCache = new WeakMap<HTMLTableElement, ColumnMetrics[] | null>();

/** Clears cached measurements (call when font size changes or an image loads). */
export function invalidateTableMeasurements(root: ParentNode): void {
  for (const table of root.querySelectorAll<HTMLTableElement>("table")) {
    measurementCache.delete(table);
  }
}

/**
 * Ensures every top-level table inside `root` sits inside a scrollable `.table-wrap`
 * container (preserving existing wrappers like `.latex-table-wrap`).
 */
export function wrapTables(root: ParentNode): void {
  for (const table of Array.from(root.querySelectorAll<HTMLTableElement>("table"))) {
    // Nested tables stay inside their parent cell.
    if (table.parentElement?.closest("table")) continue;
    const parent = table.parentElement;
    if (!parent) continue;
    if (parent.classList.contains("table-wrap") || parent.classList.contains("latex-table-wrap")) {
      continue;
    }
    const wrapper = table.ownerDocument.createElement("div");
    wrapper.className = "table-wrap";
    parent.insertBefore(wrapper, table);
    wrapper.append(table);
  }
}

/** Returns true when raw HTML explicitly specifies table/column/cell widths. */
function hasAuthorWidths(table: HTMLTableElement): boolean {
  if (table.hasAttribute("width") || table.style.width) {
    // Ignore our own managed width marker.
    if (table.dataset.pviewerManaged !== "true") return true;
  }
  for (const col of Array.from(table.children).flatMap((child) =>
    child.tagName === "COLGROUP" && !child.hasAttribute(LAYOUT_COLGROUP_ATTR)
      ? Array.from(child.children)
      : child.tagName === "COL"
        ? [child]
        : [],
  )) {
    if (col.hasAttribute("width") || (col as HTMLElement).style.width) return true;
  }
  for (const row of Array.from(table.rows)) {
    if (row.closest("table") !== table) continue;
    for (const cell of Array.from(row.cells)) {
      if (cell.hasAttribute("width") || cell.style.width) return true;
    }
  }
  return false;
}

/**
 * Picks one `colSpan === 1` cell per logical column index (handling rowSpan / colSpan grids).
 * Returns null if any column only exists inside spanning cells, in which case we keep native auto layout.
 */
function sampleCellsPerColumn(table: HTMLTableElement): HTMLTableCellElement[] | null {
  const occupied: boolean[][] = [];
  const samples = new Map<number, HTMLTableCellElement>();
  let columnCount = 0;

  const directRows = Array.from(table.rows).filter((row) => row.closest("table") === table);
  for (let rowIndex = 0; rowIndex < directRows.length; rowIndex += 1) {
    const row = directRows[rowIndex];
    occupied[rowIndex] ??= [];
    let col = 0;
    for (const cell of Array.from(row.cells)) {
      while (occupied[rowIndex][col]) col += 1;
      const colSpan = Math.max(1, cell.colSpan || 1);
      const rowSpan = Math.max(1, cell.rowSpan || 1);
      if (colSpan === 1 && !samples.has(col)) samples.set(col, cell);
      for (let r = 0; r < rowSpan; r += 1) {
        occupied[rowIndex + r] ??= [];
        for (let c = 0; c < colSpan; c += 1) {
          occupied[rowIndex + r][col + c] = true;
        }
      }
      col += colSpan;
      if (col > columnCount) columnCount = col;
    }
    // Fast path: once every column in row 0 has a non-spanning sample and there are no pending rowSpans.
    if (rowIndex === 0 && columnCount > 0 && samples.size === columnCount) {
      let hasMultiRowSpan = false;
      for (const cell of Array.from(row.cells)) {
        if ((cell.rowSpan || 1) > 1) { hasMultiRowSpan = true; break; }
      }
      if (!hasMultiRowSpan && directRows.every((candidate) => candidate.cells.length <= columnCount)) {
        break;
      }
    }
  }

  if (columnCount === 0 || samples.size !== columnCount) return null;
  const ordered: HTMLTableCellElement[] = [];
  for (let col = 0; col < columnCount; col += 1) {
    const cell = samples.get(col);
    if (!cell) return null;
    ordered.push(cell);
  }
  return ordered;
}

function measureTableColumns(table: HTMLTableElement): ColumnMetrics[] | null {
  const samples = sampleCellsPerColumn(table);
  if (!samples) return null;

  const existingColgroup = table.querySelector<HTMLTableColElement>(`:scope > colgroup[${LAYOUT_COLGROUP_ATTR}]`);
  existingColgroup?.remove();
  const prevWidth = table.style.width;
  const prevLayout = table.style.tableLayout;
  table.style.width = "";
  table.style.tableLayout = "";

  // Pass 1: measure true single-line unwrapped width of each column.
  table.classList.add("table-measuring-max");
  const naturalWidths = samples.map((cell) => cell.getBoundingClientRect().width + SUBPIXEL_BUFFER_PX);
  table.classList.remove("table-measuring-max");

  // Pass 2: measure longest-word minimum width of each column.
  table.classList.add("table-measuring-min");
  const minWidths = samples.map((cell) => cell.getBoundingClientRect().width + SUBPIXEL_BUFFER_PX);
  table.classList.remove("table-measuring-min");

  table.style.width = prevWidth;
  table.style.tableLayout = prevLayout;

  if (naturalWidths.some((width) => !Number.isFinite(width) || width <= SUBPIXEL_BUFFER_PX)) {
    return null;
  }

  return naturalWidths.map((naturalWidth, index) => ({
    naturalWidth,
    minWidth: Math.min(naturalWidth, Math.max(24, minWidths[index])),
  }));
}

function applyColgroup(
  table: HTMLTableElement,
  widths: readonly number[],
  totalWidth: number,
  usePercentages: boolean,
): void {
  let colgroup = table.querySelector<HTMLTableColElement>(`:scope > colgroup[${LAYOUT_COLGROUP_ATTR}]`);
  if (!colgroup || colgroup.children.length !== widths.length) {
    colgroup?.remove();
    colgroup = table.ownerDocument.createElement("colgroup") as unknown as HTMLTableColElement;
    colgroup.setAttribute(LAYOUT_COLGROUP_ATTR, "auto");
    for (let i = 0; i < widths.length; i += 1) {
      colgroup.append(table.ownerDocument.createElement("col"));
    }
    const caption = table.querySelector(":scope > caption");
    if (caption) caption.after(colgroup);
    else table.prepend(colgroup);
  }
  for (let i = 0; i < widths.length; i += 1) {
    const col = colgroup.children[i] as HTMLElement;
    col.style.width =
      usePercentages && totalWidth > 0
        ? `${((widths[i] / totalWidth) * 100).toFixed(4)}%`
        : `${widths[i]}px`;
  }
}

export interface LayoutTablesDomOptions {
  /** Scrolling host whose clientWidth bounds wide-table breakout (optional). */
  scroller?: HTMLElement | null;
  /** Horizontal gutter reserved on left+right of `scroller` during breakout (default: 48px). */
  scrollerGutter?: number;
  /** Allow direct top-level `.table-wrap` elements of `root` to expand beyond `root` width. */
  allowBreakout?: boolean;
}

function innerContentWidth(element: HTMLElement): number {
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  const padLeft = style ? Number.parseFloat(style.paddingLeft) || 0 : 0;
  const padRight = style ? Number.parseFloat(style.paddingRight) || 0 : 0;
  return Math.max(0, element.clientWidth - padLeft - padRight);
}

/**
 * Wraps and lays out all visible tables inside `root` based on their content and
 * available width. Cached measurements make subsequent resize passes O(columns) math.
 */
export function layoutTables(root: HTMLElement, options: LayoutTablesDomOptions = {}): void {
  wrapTables(root);
  const scroller = options.scroller ?? null;
  const gutter = options.scrollerGutter ?? 48;
  const rootWidth = innerContentWidth(root);
  if (rootWidth <= 0) return;
  const scrollerMaxWidth = scroller && scroller.clientWidth > 0
    ? Math.max(rootWidth, innerContentWidth(scroller) - gutter)
    : rootWidth;

  for (const table of Array.from(root.querySelectorAll<HTMLTableElement>("table"))) {
    // Nested tables stay under native layout.
    if (table.parentElement?.closest("table")) continue;
    const wrapper = table.parentElement;
    if (!wrapper) continue;
    // Skip collapsed/hidden tables so we never cache zero widths.
    if (wrapper.hidden || table.hidden || wrapper.getClientRects().length === 0) continue;

    // Respect explicit author widths in raw HTML tables.
    if (hasAuthorWidths(table)) {
      table.querySelector(`:scope > colgroup[${LAYOUT_COLGROUP_ATTR}]`)?.remove();
      delete table.dataset.pviewerManaged;
      table.style.tableLayout = "";
      if (!table.hasAttribute("width")) table.style.width = "100%";
      wrapper.classList.remove("table-breakout");
      wrapper.style.removeProperty("--table-wrap-width");
      continue;
    }

    const canBreakout =
      Boolean(options.allowBreakout) &&
      wrapper.parentElement === root &&
      wrapper.classList.contains("table-wrap") &&
      scrollerMaxWidth > rootWidth + 4;

    const parentInnerWidth = wrapper.parentElement ? innerContentWidth(wrapper.parentElement) : 0;
    const proseWidth = canBreakout
      ? rootWidth
      : Math.max(160, parentInnerWidth || rootWidth);
    const maxWidth = canBreakout ? scrollerMaxWidth : proseWidth;

    let metrics = measurementCache.get(table);
    if (metrics === undefined) {
      metrics = measureTableColumns(table);
      if (metrics) measurementCache.set(table, metrics);
    }
    if (!metrics || metrics.length === 0) {
      // Fallback for tables where some columns only appear in colspan cells.
      table.querySelector(`:scope > colgroup[${LAYOUT_COLGROUP_ATTR}]`)?.remove();
      delete table.dataset.pviewerManaged;
      table.style.width = "";
      table.style.tableLayout = "";
      wrapper.classList.remove("table-breakout");
      wrapper.style.removeProperty("--table-wrap-width");
      continue;
    }

    const layout = computeTableLayout(metrics, {
      maxWidth,
      proseWidth,
      allowBreakout: canBreakout,
    });

    table.dataset.pviewerManaged = "true";
    applyColgroup(table, layout.columnWidths, layout.tableWidth, !layout.overflows);
    table.style.tableLayout = "fixed";
    table.style.width = layout.overflows ? `${layout.tableWidth}px` : "100%";

    if (layout.breakout) {
      wrapper.classList.add("table-breakout");
      wrapper.style.setProperty("--table-wrap-width", `${layout.wrapWidth}px`);
    } else {
      wrapper.classList.remove("table-breakout");
      wrapper.style.removeProperty("--table-wrap-width");
    }
  }
}
