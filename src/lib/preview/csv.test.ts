import { describe, expect, it } from "vitest";
import { MAX_CSV_ROWS, detectCsvDelimiter, isNumericValue, parseCsv, parseCsvNumber, queryCsvRows } from "./csv";

describe("CSV parsing", () => {
  it("detects the most consistent delimiter", () => {
    expect(detectCsvDelimiter("a,b,c\n1,2,3\n")).toBe(",");
    expect(detectCsvDelimiter("a;b;c\n1;2;3\n")).toBe(";");
    expect(detectCsvDelimiter("a\tb\n1\t2\n")).toBe("\t");
    expect(detectCsvDelimiter("a|b\n1|2\n")).toBe("|");
    expect(detectCsvDelimiter("x", "data.tsv")).toBe("\t");
    expect(detectCsvDelimiter("1,5;2,5\n3,5;4,5\n")).toBe(";");
  });

  it("parses quoted fields, escaped quotes and embedded line breaks", () => {
    const table = parseCsv('name,note\n"Doe, Jane","Says ""hi""\nsecond line"\n');
    expect(table.delimiter).toBe(",");
    expect(table.rows).toEqual([
      ["name", "note"],
      ["Doe, Jane", 'Says "hi"\nsecond line'],
    ]);
    expect(table.columnCount).toBe(2);
    expect(table.totalRows).toBe(2);
  });

  it("handles CRLF endings, ragged rows and numeric column detection", () => {
    const table = parseCsv("a;b;c\r\n1;2,5\r\n3;4;x;extra\r\n", ";");
    expect(table.rows).toEqual([
      ["a", "b", "c"],
      ["1", "2,5"],
      ["3", "4", "x", "extra"],
    ]);
    expect(table.columnCount).toBe(4);
    expect(table.numericColumns).toEqual([true, true, false, false]);
  });

  it("limits the number of rendered rows", () => {
    const content = Array.from({ length: MAX_CSV_ROWS + 5 }, (_, index) => `${index},x`).join("\n");
    const table = parseCsv(content, ",");
    expect(table.rows).toHaveLength(MAX_CSV_ROWS);
    expect(table.totalRows).toBe(MAX_CSV_ROWS + 5);
    expect(table.truncatedRows).toBe(true);
  });

  it("recognizes localized numbers", () => {
    expect(isNumericValue("1.234,56")).toBe(true);
    expect(isNumericValue("-12.5")).toBe(true);
    expect(isNumericValue("3e10")).toBe(true);
    expect(isNumericValue("12 %")).toBe(true);
    expect(isNumericValue("abc")).toBe(false);
    expect(isNumericValue("2024-01-01")).toBe(false);
  });

  it("parses localized numbers and filters/sorts rows cleanly", () => {
    expect(parseCsvNumber("1.234,56")).toBeCloseTo(1234.56, 2);
    expect(parseCsvNumber("1,234.56")).toBeCloseTo(1234.56, 2);
    expect(parseCsvNumber("-12,5 %")).toBeCloseTo(-12.5, 2);
    expect(parseCsvNumber("")).toBeNull();
    expect(parseCsvNumber("Text")).toBeNull();

    const rows = [
      ["E 10", "1.200,00"],
      ["E 2", "900,50"],
      ["E 3", ""],
      ["E 1", "2.500,00"],
    ];

    const numericAsc = queryCsvRows(rows, { sortColumn: 1, sortDirection: "asc", numeric: true });
    expect(numericAsc.map((entry) => entry.cells[0])).toEqual(["E 2", "E 10", "E 1", "E 3"]);

    const numericDesc = queryCsvRows(rows, { sortColumn: 1, sortDirection: "desc", numeric: true });
    expect(numericDesc.map((entry) => entry.cells[0])).toEqual(["E 1", "E 10", "E 2", "E 3"]);

    const naturalAlpha = queryCsvRows(rows, { sortColumn: 0, sortDirection: "asc", numeric: false });
    expect(naturalAlpha.map((entry) => entry.cells[0])).toEqual(["E 1", "E 2", "E 3", "E 10"]);

    const filtered = queryCsvRows(rows, { filter: "e 2" });
    expect(filtered.map((entry) => entry.cells[0])).toEqual(["E 2"]);
  });
});
