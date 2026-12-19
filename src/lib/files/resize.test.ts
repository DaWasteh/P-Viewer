import { describe, expect, it } from "vitest";
import { parseDividerKey } from "./resize";

function key(k: string, shiftKey = false): KeyboardEvent {
  return { key: k, shiftKey } as KeyboardEvent;
}

describe("divider keyboard resizing", () => {
  it("maps arrow, home, end and enter keys to divider actions", () => {
    expect(parseDividerKey(key("ArrowLeft"))).toEqual({ kind: "delta", delta: -0.02 });
    expect(parseDividerKey(key("ArrowRight", true))).toEqual({ kind: "delta", delta: 0.1 });
    expect(parseDividerKey(key("Home"))).toEqual({ kind: "min" });
    expect(parseDividerKey(key("End"))).toEqual({ kind: "max" });
    expect(parseDividerKey(key("Enter"))).toEqual({ kind: "center" });
    expect(parseDividerKey(key("Escape"))).toBeNull();
  });
});
