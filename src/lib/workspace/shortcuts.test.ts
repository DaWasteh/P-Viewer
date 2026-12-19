import { describe, expect, it } from "vitest";
import { resolveWorkspaceShortcut } from "./shortcuts";

function keyEvent(init: Partial<KeyboardEvent>): KeyboardEvent {
  return {
    key: "",
    code: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...init,
  } as KeyboardEvent;
}

describe("workspace keyboard shortcuts", () => {
  it("resolves direct tab selection chords per platform", () => {
    expect(resolveWorkspaceShortcut(keyEvent({ code: "Digit3", altKey: true }), { isMac: false, searchAvailable: true }))
      .toEqual({ kind: "select-tab-digit", digit: 3 });
    expect(resolveWorkspaceShortcut(keyEvent({ code: "Digit9", metaKey: true }), { isMac: true, searchAvailable: true }))
      .toEqual({ kind: "select-tab-digit", digit: 9 });
    expect(resolveWorkspaceShortcut(keyEvent({ code: "Numpad3", altKey: true }), { isMac: false, searchAvailable: true }))
      .toBeNull();
  });

  it("resolves primary file, view, split, search and zoom shortcuts", () => {
    const win = { isMac: false, searchAvailable: true };
    expect(resolveWorkspaceShortcut(keyEvent({ key: "s", ctrlKey: true }), win)).toEqual({ kind: "save", forceDialog: false });
    expect(resolveWorkspaceShortcut(keyEvent({ key: "S", ctrlKey: true, shiftKey: true }), win)).toEqual({ kind: "save", forceDialog: true });
    expect(resolveWorkspaceShortcut(keyEvent({ key: "r", ctrlKey: true, shiftKey: true }), win)).toEqual({ kind: "mode", mode: "view" });
    expect(resolveWorkspaceShortcut(keyEvent({ code: "Backslash", ctrlKey: true }), win)).toEqual({ kind: "toggle-splitscreen" });
    expect(resolveWorkspaceShortcut(keyEvent({ key: "h", ctrlKey: true }), win)).toEqual({ kind: "search", mode: "replace" });
    expect(resolveWorkspaceShortcut(keyEvent({ key: "h", ctrlKey: true, shiftKey: true }), win)).toEqual({ kind: "search", mode: "batch" });
    expect(resolveWorkspaceShortcut(keyEvent({ key: "f", metaKey: true, altKey: true }), { isMac: true, searchAvailable: true })).toEqual({ kind: "search", mode: "replace" });
    expect(resolveWorkspaceShortcut(keyEvent({ key: "f", ctrlKey: true }), { isMac: false, searchAvailable: false })).toBeNull();
    expect(resolveWorkspaceShortcut(keyEvent({ key: "+", ctrlKey: true }), win)).toEqual({ kind: "zoom", direction: 1 });
    expect(resolveWorkspaceShortcut(keyEvent({ key: "0", ctrlKey: true }), win)).toEqual({ kind: "zoom", direction: 0 });
  });
});
