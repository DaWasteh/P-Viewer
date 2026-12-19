import type { MenuEntry } from "$lib/ContextMenu.svelte";
import { MAX_SPLIT_PANES, type WorkspacePane } from "$lib/files/splitLayout";
import {
  bulkCloseTargets,
  extensionOfName,
  type BulkClose,
  type DocumentTab,
  type TabMove,
  type TabSort,
} from "$lib/files/tabs";

export interface TabMenuDependencies {
  tabs: readonly DocumentTab[];
  panes: readonly WorkspacePane[];
  multiPane: boolean;
  desktop: boolean;
  isMac: boolean;
  closedTabCount: number;
  fileManagerName: string;
  closeTab: (tabId: string) => void;
  closeTabs: (ids: readonly string[], keepId?: string) => void;
  closeSplitPane: (paneId: string) => void;
  addAnotherSplitPane: () => void;
  openTabInSplit: (tabId: string) => void;
  togglePinned: (tabId: string, pinned: boolean) => void;
  transferTab: (tabId: string) => void;
  reopenClosedTab: () => void;
  moveTab: (tabId: string, kind: TabMove) => void;
  sortTabs: (kind: TabSort) => void;
  copyText: (text: string) => void;
  revealInFileManager: (path: string) => void;
  openTerminalAt: (path: string) => void;
  reloadTab: (tabId: string) => void;
}

function buildCloseEntries(tab: DocumentTab, tabId: string, deps: TabMenuDependencies, primary: string): MenuEntry[] {
  const targets = (kind: BulkClose) => bulkCloseTargets(deps.tabs, tabId, kind);
  const close = (kind: BulkClose) => () =>
    deps.closeTabs(targets(kind), kind === "others" || kind === "folder" ? tabId : undefined);
  const extension = extensionOfName(tab.document.name);
  return [
    { label: "Schließen", shortcut: `${primary}+W`, action: () => deps.closeTab(tabId) },
    { label: "Andere schließen", disabled: targets("others").length === 0, action: close("others") },
    { label: "Rechts schließen", disabled: targets("right").length === 0, action: close("right") },
    { label: "Links schließen", disabled: targets("left").length === 0, action: close("left") },
    { label: "Alle schließen", action: close("all") },
    { label: "Gespeicherte schließen", disabled: targets("saved").length === 0, title: "Schließt nur Tabs ohne ungespeicherte Änderungen", action: close("saved") },
    {
      label: "Weitere schließen",
      children: [
        { label: extension ? `Alle .${extension}-Tabs schließen` : "Alle Tabs ohne Endung schließen", disabled: targets("extension").length === 0, action: close("extension") },
        { label: "Andere Tabs aus diesem Ordner schließen", disabled: targets("folder").length === 0, title: "Nur genau dieser Ordner, ohne Unterordner", action: close("folder") },
      ],
    },
  ];
}

function buildOrderAndCopyEntries(tab: DocumentTab, tabId: string, hasFile: boolean, deps: TabMenuDependencies): MenuEntry[] {
  const group = deps.tabs.filter((candidate) => Boolean(candidate.pinned) === Boolean(tab.pinned));
  const groupIndex = group.indexOf(tab);
  return [
    {
      label: "Verschieben",
      children: [
        { label: "Nach links", disabled: groupIndex <= 0, action: () => deps.moveTab(tabId, "left") },
        { label: "Nach rechts", disabled: groupIndex >= group.length - 1, action: () => deps.moveTab(tabId, "right") },
        { label: "An den Anfang", disabled: groupIndex <= 0, action: () => deps.moveTab(tabId, "start") },
        { label: "Ans Ende", disabled: groupIndex >= group.length - 1, action: () => deps.moveTab(tabId, "end") },
      ],
    },
    {
      label: "Tabs sortieren",
      disabled: deps.tabs.length < 2,
      children: [
        { label: "Nach Name", action: () => deps.sortTabs("name") },
        { label: "Nach Dateityp", action: () => deps.sortTabs("type") },
        { label: "Nach Ordner", action: () => deps.sortTabs("folder") },
      ],
    },
    {
      label: "Kopieren",
      children: [
        { label: "Dateiname", action: () => deps.copyText(tab.document.name) },
        { label: "Vollständiger Pfad", disabled: !hasFile, action: () => deps.copyText(tab.document.path) },
        { label: "Relativer Pfad", disabled: true, title: "P-Viewer kennt keinen Projektordner, zu dem ein relativer Pfad eindeutig wäre." },
      ],
    },
  ];
}

export function buildTabMenu(tabId: string, deps: TabMenuDependencies): MenuEntry[] {
  const tab = deps.tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return [];
  const index = deps.tabs.indexOf(tab);
  const hasFile = Boolean(tab.document.path) && !tab.document.untitled;
  const primary = deps.isMac ? "Cmd" : "Strg";
  const shownPane = deps.panes.find((pane) => pane.tabId === tabId);
  const splitEntry: MenuEntry = shownPane && deps.multiPane
    ? { label: "Aus Splitscreen entfernen", action: () => deps.closeSplitPane(shownPane.id) }
    : {
        label: "Nebeneinander öffnen",
        disabled: deps.panes.length >= MAX_SPLIT_PANES,
        action: () => (shownPane ? deps.addAnotherSplitPane() : deps.openTabInSplit(tabId)),
      };

  return [
    ...buildCloseEntries(tab, tabId, deps, primary),
    { separator: true },
    splitEntry,
    { label: tab.pinned ? "Loslösen" : "Anheften", action: () => deps.togglePinned(tabId, !tab.pinned) },
    { label: "Duplizieren", disabled: true, title: "Zwei Ansichten derselben Datei würden konkurrierende Fassungen erzeugen; P-Viewer bietet das daher noch nicht an." },
    { label: "In neues Fenster verschieben", disabled: !deps.desktop || deps.tabs.length < 2, action: () => deps.transferTab(tabId) },
    { label: "Geschlossenen Tab wieder öffnen", shortcut: `${primary}+Umschalt+T`, disabled: deps.closedTabCount === 0, action: () => deps.reopenClosedTab() },
    { separator: true },
    ...buildOrderAndCopyEntries(tab, tabId, hasFile, deps),
    { separator: true },
    { label: deps.fileManagerName, disabled: !hasFile || !deps.desktop, action: () => deps.revealInFileManager(tab.document.path) },
    { label: "Terminal hier öffnen", disabled: !hasFile || !deps.desktop, action: () => deps.openTerminalAt(tab.document.path) },
    { label: "Neu laden", disabled: !hasFile || !deps.desktop || index < 0, action: () => deps.reloadTab(tabId) },
  ];
}
