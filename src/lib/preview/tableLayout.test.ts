import { describe, expect, it } from "vitest";
import { computeTableLayout } from "./tableLayout";

describe("content-aware table column layout", () => {
  it("keeps compact columns like 'E 2' completely unwrapped next to long prose columns", () => {
    // Mirrors a real pay-grade / specification table where col 0 is "E 2" (has a space!)
    // and cols 1..2 hold multi-sentence descriptions.
    const result = computeTableLayout(
      [
        { naturalWidth: 56, minWidth: 42 },
        { naturalWidth: 920, minWidth: 135 },
        { naturalWidth: 840, minWidth: 145 },
      ],
      { maxWidth: 860, proseWidth: 860, allowBreakout: false },
    );

    expect(result.overflows).toBe(false);
    expect(result.tableWidth).toBe(860);
    // Col 0 must receive its full naturalWidth so "E 2" never splits onto two lines.
    expect(result.columnWidths[0]).toBeGreaterThanOrEqual(56);
    expect(result.columnWidths[1]).toBeGreaterThan(350);
    expect(result.columnWidths[2]).toBeGreaterThan(350);
    expect(result.columnWidths.reduce((a, b) => a + b, 0)).toBe(860);
  });

  it("protects multiple short columns and balances remaining long columns by sqrt(content)", () => {
    const result = computeTableLayout(
      [
        { naturalWidth: 58, minWidth: 40 }, // "E 2"
        { naturalWidth: 105, minWidth: 68 }, // "12.500,00 €"
        { naturalWidth: 420, minWidth: 110 }, // medium description
        { naturalWidth: 1680, minWidth: 130 }, // very long description (4x wider)
      ],
      { maxWidth: 900, proseWidth: 860, allowBreakout: true },
    );

    expect(result.overflows).toBe(false);
    expect(result.breakout).toBe(true);
    expect(result.wrapWidth).toBe(900);
    expect(result.columnWidths[0]).toBe(58);
    expect(result.columnWidths[1]).toBe(105);
    // The 4x longer prose column receives substantially more width than the medium one.
    expect(result.columnWidths[3]).toBeGreaterThan(result.columnWidths[2]);
    expect(result.columnWidths.reduce((a, b) => a + b, 0)).toBe(900);
  });

  it("expands wide tables beyond proseWidth up to available viewport width without scrolling", () => {
    const result = computeTableLayout(
      [
        { naturalWidth: 60, minWidth: 44 },
        { naturalWidth: 240, minWidth: 110 },
        { naturalWidth: 160, minWidth: 95 },
        { naturalWidth: 160, minWidth: 95 },
        { naturalWidth: 520, minWidth: 120 },
      ],
      { maxWidth: 1520, proseWidth: 860, allowBreakout: true },
    );

    // Total natural width is 1140 <= 1520 -> breaks out to 1140px with zero wrapping.
    expect(result.breakout).toBe(true);
    expect(result.overflows).toBe(false);
    expect(result.tableWidth).toBe(1140);
    expect(result.wrapWidth).toBe(1140);
    expect(result.columnWidths).toEqual([60, 240, 160, 160, 520]);
  });

  it("aligns compact tables to proseWidth proportionally without breaking out", () => {
    const result = computeTableLayout(
      [
        { naturalWidth: 60, minWidth: 44 },
        { naturalWidth: 340, minWidth: 110 },
      ],
      { maxWidth: 1520, proseWidth: 860, allowBreakout: true },
    );

    expect(result.breakout).toBe(false);
    expect(result.overflows).toBe(false);
    expect(result.tableWidth).toBe(860);
    expect(result.columnWidths[0]).toBeGreaterThanOrEqual(60);
    expect(result.columnWidths[1]).toBeGreaterThan(result.columnWidths[0] * 4);
  });

  it("triggers clean horizontal scrolling when too many columns exceed available space", () => {
    const columns = [
      { naturalWidth: 56, minWidth: 40 }, // "E 2"
      ...Array.from({ length: 8 }, () => ({ naturalWidth: 130, minWidth: 90 })),
    ];
    const result = computeTableLayout(columns, {
      maxWidth: 520,
      proseWidth: 520,
      allowBreakout: false,
    });

    expect(result.overflows).toBe(true);
    expect(result.wrapWidth).toBe(520);
    expect(result.tableWidth).toBeGreaterThan(520);
    // Even under horizontal overflow, "E 2" stays unwrapped and every column remains readable.
    expect(result.columnWidths[0]).toBe(56);
    for (let i = 1; i < result.columnWidths.length; i += 1) {
      expect(result.columnWidths[i]).toBeGreaterThanOrEqual(110);
    }
  });

  it("caps an unbreakable giant token so it cannot starve neighboring columns", () => {
    const result = computeTableLayout(
      [
        { naturalWidth: 56, minWidth: 42 }, // "E 2"
        { naturalWidth: 1400, minWidth: 1400 }, // 180-char URL without spaces
        { naturalWidth: 400, minWidth: 110 },
      ],
      { maxWidth: 860, proseWidth: 860, allowBreakout: false },
    );

    expect(result.overflows).toBe(false);
    expect(result.columnWidths[0]).toBe(56);
    expect(result.columnWidths[2]).toBeGreaterThanOrEqual(220);
    expect(result.columnWidths.reduce((a, b) => a + b, 0)).toBe(860);
  });

  it("returns an empty result for zero columns", () => {
    expect(computeTableLayout([], { maxWidth: 860, proseWidth: 860 })).toEqual({
      columnWidths: [],
      tableWidth: 0,
      wrapWidth: 0,
      breakout: false,
      overflows: false,
    });
  });
});
