import { describe, expect, it, vi } from "vitest";
import { createUntitledDocument } from "$lib/files/documents";
import type { DocumentTab } from "$lib/files/tabs";
import { buildTabMenu, type TabMenuDependencies } from "./tabMenu";

function makeTab(id: string, name: string, path = "", pinned = false): DocumentTab {
  const document = { ...createUntitledDocument(name), path, untitled: !path };
  return { id, document, revision: 0, mode: "edit", pinned, recoveryId: `r-${id}` };
}

describe("tab context menu builder", () => {
  it("builds close, split, move and file-action entries for a saved tab", () => {
    const tabs = [makeTab("t1", "a.md", "C:/docs/a.md", true), makeTab("t2", "b.md", "C:/docs/b.md")];
    const closeTab = vi.fn();
    const openTabInSplit = vi.fn();
    const deps: TabMenuDependencies = {
      tabs,
      panes: [{ id: "p1", tabId: "t1", weight: 1 }],
      multiPane: false,
      desktop: true,
      isMac: false,
      closedTabCount: 1,
      fileManagerName: "Im Explorer anzeigen",
      closeTab,
      closeTabs: vi.fn(),
      closeSplitPane: vi.fn(),
      addAnotherSplitPane: vi.fn(),
      openTabInSplit,
      togglePinned: vi.fn(),
      transferTab: vi.fn(),
      reopenClosedTab: vi.fn(),
      moveTab: vi.fn(),
      sortTabs: vi.fn(),
      copyText: vi.fn(),
      revealInFileManager: vi.fn(),
      openTerminalAt: vi.fn(),
      reloadTab: vi.fn(),
    };
    const entries = buildTabMenu("t2", deps);
    const closeEntry = entries.find((entry) => !("separator" in entry) && entry.label === "Schließen");
    expect(closeEntry && !("separator" in closeEntry) ? closeEntry.shortcut : "").toBe("Strg+W");
    const splitEntry = entries.find((entry) => !("separator" in entry) && entry.label === "Nebeneinander öffnen");
    if (splitEntry && !("separator" in splitEntry)) splitEntry.action?.();
    expect(openTabInSplit).toHaveBeenCalledWith("t2");
    expect(buildTabMenu("missing", deps)).toEqual([]);
  });
});
