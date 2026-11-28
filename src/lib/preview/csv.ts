export type CsvDelimiter = "," | ";" | "\t" | "|";
export type CsvDelimiterChoice = CsvDelimiter | "auto";

export const MAX_CSV_ROWS = 5_000;
export const MAX_CSV_COLUMNS = 256;
export const MAX_CSV_CELLS = 20_000;
export const MAX_CSV_CHARACTERS = 4_000_000;

export interface CsvTable {
  delimiter: CsvDelimiter;
  rows: string[][];
  columnCount: number;
  totalRows: number;
  truncatedRows: boolean;
  truncatedColumns: boolean;
  numericColumns: boolean[];
  warning?: string;
}

const DELIMITERS: CsvDelimiter[] = [",", ";", "\t", "|"];

export function delimiterLabel(delimiter: CsvDelimiter): string {
  switch (delimiter) {
    case ",":
      return "Komma";
    case ";":
      return "Semikolon";
    case "\t":
      return "Tabulator";
    default:
      return "Pipe";
  }
}

export function detectCsvDelimiter(content: string, fileName = ""): CsvDelimiter {
  if (/\.(?:tsv|tab)$/i.test(fileName)) return "\t";
  const sample = content.slice(0, 65_536).split(/\r\n|\r|\n/).filter((line) => line.trim()).slice(0, 25);
  if (sample.length === 0) return ",";

  // Candidates are ordered by how unlikely they are to appear inside free text or
  // numbers: a consistent semicolon beats a comma used as a decimal separator.
  const ranked: CsvDelimiter[] = ["\t", ";", "|", ","];
  let best: CsvDelimiter = ",";
  let bestScore = 0;
  for (const delimiter of ranked) {
    const counts = sample.map((line) => countOutsideQuotes(line, delimiter));
    const nonZero = counts.filter((count) => count > 0);
    if (nonZero.length === 0) continue;
    const consistency = nonZero.filter((count) => count === nonZero[0]).length / nonZero.length;
    const coverage = nonZero.length / sample.length;
    const score = coverage * consistency;
    if (score > bestScore + 1e-9) {
      best = delimiter;
      bestScore = score;
    }
  }
  return best;
}

function countOutsideQuotes(line: string, delimiter: string): number {
  let count = 0;
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      quoted = !quoted;
    } else if (!quoted && character === delimiter) {
      count += 1;
    }
  }
  return count;
}

export function parseCsv(
  content: string,
  delimiterChoice: CsvDelimiterChoice = "auto",
  fileName = "",
): CsvTable {
  if (content.length > MAX_CSV_CHARACTERS) return {
    delimiter: delimiterChoice === "auto" ? detectCsvDelimiter(content, fileName) : delimiterChoice,
    rows: [], columnCount: 0, totalRows: 0, truncatedRows: true,
    truncatedColumns: false, numericColumns: [],
    warning: "CSV-Vorschau auf 4 Millionen Zeichen begrenzt. Der vollständige Quelltext bleibt im Editor verfügbar.",
  };
  const delimiter =
    delimiterChoice === "auto" ? detectCsvDelimiter(content, fileName) : delimiterChoice;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let explicitRecord = false;
  let totalRows = 0;
  let truncatedColumns = false;
  let truncatedRows = false;
  let columnCount = 0;

  const finishField = () => {
    if (row.length < MAX_CSV_COLUMNS) row.push(field);
    else truncatedColumns = true;
    field = "";
  };
  const finishRow = () => {
    finishField();
    const empty = !explicitRecord && row.length === 1 && row[0] === "";
    if (!empty) {
      totalRows += 1;
      columnCount = Math.max(columnCount, row.length);
      const rowLimit = Math.min(MAX_CSV_ROWS, Math.floor(MAX_CSV_CELLS / Math.max(1, columnCount)));
      if (rows.length > rowLimit) { rows.length = rowLimit; truncatedRows = true; }
      if (rows.length < rowLimit) {
        rows.push(row);
      } else {
        truncatedRows = true;
      }
    }
    row = [];
    explicitRecord = false;
  };

  for (let index = 0; index < content.length; index += 1) {
    const character = content[index];
    if (quoted) {
      if (character === '"') {
        if (content[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"' && field === "") {
      quoted = true;
      explicitRecord = true;
    } else if (character === delimiter) {
      finishField();
    } else if (character === "\r") {
      if (content[index + 1] === "\n") index += 1;
      finishRow();
    } else if (character === "\n") {
      finishRow();
    } else {
      field += character;
    }
  }
  const warning = quoted ? "Nicht geschlossenes Anführungszeichen: Die letzte CSV-Zeile ist unvollständig." : undefined;
  if (field !== "" || row.length > 0 || explicitRecord) finishRow();

  // The table pads short rows: budget the rectangle, not just stored values.
  const visibleRows = Math.min(MAX_CSV_ROWS, Math.floor(MAX_CSV_CELLS / Math.max(1, columnCount)));
  if (rows.length > visibleRows) { rows.length = visibleRows; truncatedRows = true; }
  const numericColumns = Array.from({ length: columnCount }, (_, column) => {
    const values = rows.slice(1).map((entry) => entry[column] ?? "").filter((value) => value.trim());
    return values.length > 0 && values.every((value) => isNumericValue(value));
  });

  return {
    delimiter,
    rows,
    columnCount,
    totalRows,
    truncatedRows,
    truncatedColumns,
    numericColumns,
    warning,
  };
}

export function isNumericValue(value: string): boolean {
  return /^\s*[-+]?(?:\d{1,3}(?:[.,\s]\d{3})*|\d+)(?:[.,]\d+)?(?:\s*%|(?:[eE][-+]?\d+))?\s*$/.test(value);
}

/** Parses localized CSV numbers (e.g. "1.234,56", "1,234.56", "-12.5", "12 %") for sorting. */
export function parseCsvNumber(value: string): number | null {
  const cleaned = value.trim().replace(/\s*%$/, "").replace(/\s+/g, "");
  if (!cleaned) return null;
  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");
  let normalized = cleaned;
  if (lastComma >= 0 && lastDot >= 0) {
    normalized =
      lastComma > lastDot
        ? cleaned.replace(/\./g, "").replace(",", ".")
        : cleaned.replace(/,/g, "");
  } else if (lastComma >= 0) {
    const commaCount = (cleaned.match(/,/g) ?? []).length;
    normalized = commaCount > 1 ? cleaned.replace(/,/g, "") : cleaned.replace(",", ".");
  } else if (lastDot >= 0) {
    const dotCount = (cleaned.match(/\./g) ?? []).length;
    if (dotCount > 1) normalized = cleaned.replace(/\./g, "");
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

export interface IndexedCsvRow {
  /** 0-based index inside the table's body rows. */
  index: number;
  cells: string[];
}

/** Filters and optionally sorts CSV rows without mutating the parsed source rows. */
export function queryCsvRows(
  rows: readonly string[][],
  options: {
    filter?: string;
    sortColumn?: number | null;
    sortDirection?: "asc" | "desc";
    numeric?: boolean;
  } = {},
): IndexedCsvRow[] {
  const needle = (options.filter ?? "").trim().toLowerCase();
  let entries: IndexedCsvRow[] = rows.map((cells, index) => ({ index, cells }));
  if (needle) {
    entries = entries.filter((entry) =>
      entry.cells.some((cell) => cell.toLowerCase().includes(needle)),
    );
  }

  const column = options.sortColumn;
  if (column !== null && column !== undefined && column >= 0) {
    const sign = options.sortDirection === "desc" ? -1 : 1;
    const numeric = Boolean(options.numeric);
    entries = [...entries].sort((left, right) => {
      const a = (left.cells[column] ?? "").trim();
      const b = (right.cells[column] ?? "").trim();
      // Empty cells always sort to the end regardless of direction.
      if (!a && !b) return left.index - right.index;
      if (!a) return 1;
      if (!b) return -1;
      if (numeric) {
        const na = parseCsvNumber(a);
        const nb = parseCsvNumber(b);
        if (na !== null && nb !== null && na !== nb) return (na - nb) * sign;
      }
      const compared = a.localeCompare(b, "de", { numeric: true, sensitivity: "base" });
      return compared !== 0 ? compared * sign : left.index - right.index;
    });
  }
  return entries;
}
