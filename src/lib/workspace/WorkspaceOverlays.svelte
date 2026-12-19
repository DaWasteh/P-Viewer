<script lang="ts">
  import type { Component } from "svelte";
  import ContextMenu, { type MenuEntry } from "$lib/ContextMenu.svelte";
  import type { CloseDialogRequest } from "$lib/files/CloseTabsDialog.svelte";
  import type { AppSettings } from "$lib/settings/settings";

  interface Props {
    activeTheme: "dark" | "light";
    contextMenu: { tabId: string; x: number; y: number } | null;
    tabMenuEntries: MenuEntry[];
    searchMenu: { x: number; y: number } | null;
    searchMenuEntries: MenuEntry[];
    splitMenu: { x: number; y: number } | null;
    splitMenuEntries: MenuEntry[];
    closeDialog: CloseDialogRequest | null;
    settingsOpen: boolean;
    settings: AppSettings;
    updateOpen: boolean;
    dirtyCount: number;
    onCloseContextMenu: () => void;
    onCloseSearchMenu: () => void;
    onCloseSplitMenu: () => void;
    onSettingsChange: (next: AppSettings) => void;
    onSettingsClose: () => void;
    onSettingsReset: () => void;
    onSaveAllDirty: () => Promise<boolean>;
    onInstallingChange: (installing: boolean) => void;
    onUpdateClose: () => void;
  }

  let {
    activeTheme,
    contextMenu,
    tabMenuEntries,
    searchMenu,
    searchMenuEntries,
    splitMenu,
    splitMenuEntries,
    closeDialog,
    settingsOpen,
    settings,
    updateOpen,
    dirtyCount,
    onCloseContextMenu,
    onCloseSearchMenu,
    onCloseSplitMenu,
    onSettingsChange,
    onSettingsClose,
    onSettingsReset,
    onSaveAllDirty,
    onInstallingChange,
    onUpdateClose,
  }: Props = $props();

  let SettingsPanelComponent = $state.raw<Component<any> | null>(null);
  let UpdatePanelComponent = $state.raw<Component<any> | null>(null);
  let CloseTabsDialogComponent = $state.raw<Component<any> | null>(null);

  $effect(() => {
    if (settingsOpen && !SettingsPanelComponent) {
      void import("$lib/settings/SettingsPanel.svelte").then((mod) => {
        SettingsPanelComponent = mod.default as Component<any>;
      });
    }
  });

  $effect(() => {
    if (updateOpen && !UpdatePanelComponent) {
      void import("$lib/update/UpdatePanel.svelte").then((mod) => {
        UpdatePanelComponent = mod.default as Component<any>;
      });
    }
  });

  $effect(() => {
    if (closeDialog && !CloseTabsDialogComponent) {
      void import("$lib/files/CloseTabsDialog.svelte").then((mod) => {
        CloseTabsDialogComponent = mod.default as Component<any>;
      });
    }
  });
</script>

{#if contextMenu}
  <ContextMenu
    items={tabMenuEntries}
    x={contextMenu.x}
    y={contextMenu.y}
    label="Tab-Aktionen"
    light={activeTheme === "light"}
    onClose={onCloseContextMenu}
  />
{/if}

{#if searchMenu}
  <ContextMenu
    items={searchMenuEntries}
    x={searchMenu.x}
    y={searchMenu.y}
    label="Suchen und Ersetzen"
    light={activeTheme === "light"}
    onClose={onCloseSearchMenu}
  />
{/if}

{#if splitMenu}
  <ContextMenu
    items={splitMenuEntries}
    x={splitMenu.x}
    y={splitMenu.y}
    label="Tab-Splitscreen"
    light={activeTheme === "light"}
    onClose={onCloseSplitMenu}
  />
{/if}

{#if closeDialog && CloseTabsDialogComponent}
  <CloseTabsDialogComponent request={closeDialog} light={activeTheme === "light"} />
{/if}

{#if settingsOpen && SettingsPanelComponent}
  <SettingsPanelComponent
    {settings}
    {activeTheme}
    onChange={onSettingsChange}
    onClose={onSettingsClose}
    onReset={onSettingsReset}
  />
{/if}

{#if updateOpen && UpdatePanelComponent}
  <UpdatePanelComponent
    {activeTheme}
    hasUnsavedChanges={dirtyCount > 0}
    unsavedCount={dirtyCount}
    onSave={onSaveAllDirty}
    onInstalling={onInstallingChange}
    onClose={onUpdateClose}
  />
{/if}
