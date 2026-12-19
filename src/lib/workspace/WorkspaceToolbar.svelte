<script lang="ts">
  import {
    AppWindow,
    ArrowDownUp,
    ChevronDown,
    CircleArrowUp,
    Columns2,
    Eye,
    FileOutput,
    FilePlus2,
    FolderOpen,
    Pencil,
    Save,
    Search,
    Settings2,
    SquareSplitHorizontal,
  } from "@lucide/svelte";
  import FileTypeSelector from "$lib/files/FileTypeSelector.svelte";
  import type { ViewMode } from "$lib/files/types";
  import type { SyncMode } from "$lib/preview/sync";

  interface Props {
    documentName: string;
    untitled: boolean;
    dirty: boolean;
    binaryDocument: boolean;
    restoring: boolean;
    busy: boolean;
    installingUpdate: boolean;
    mode: ViewMode;
    multiPane: boolean;
    paneCount: number;
    splitMenuOpen: boolean;
    searchAvailable: boolean;
    searchMenuOpen: boolean;
    syncAvailable: boolean;
    effectiveSyncMode: SyncMode;
    updateOpen: boolean;
    settingsOpen: boolean;
    onNewDocument: () => void;
    onNewWindow: () => void;
    onOpenDocument: () => void;
    onSave: (forceDialog: boolean) => void;
    onModeChange: (mode: ViewMode) => void;
    onSplitClick: (anchor: DOMRect) => void;
    onSearchClick: (anchor: DOMRect) => void;
    onToggleSync: () => void;
    onUpdateFileType: (fileName: string) => void;
    onOpenUpdate: () => void;
    onOpenSettings: () => void;
  }

  let {
    documentName,
    untitled,
    dirty,
    binaryDocument,
    restoring,
    busy,
    installingUpdate,
    mode,
    multiPane,
    paneCount,
    splitMenuOpen,
    searchAvailable,
    searchMenuOpen,
    syncAvailable,
    effectiveSyncMode,
    updateOpen,
    settingsOpen,
    onNewDocument,
    onNewWindow,
    onOpenDocument,
    onSave,
    onModeChange,
    onSplitClick,
    onSearchClick,
    onToggleSync,
    onUpdateFileType,
    onOpenUpdate,
    onOpenSettings,
  }: Props = $props();
</script>

<nav class="toolbar" aria-label="Dokumentaktionen">
  <div class="tool-group">
    <button class="icon-button" title="Neu (Strg/Cmd+N)" onclick={onNewDocument} disabled={busy}>
      <FilePlus2 size={17} aria-hidden="true" />
      <span class="sr-only">Neues Dokument</span>
    </button>
    <button class="icon-button" title="Neues Fenster (Strg/Cmd+Umschalt+N)" onclick={onNewWindow} disabled={busy}>
      <AppWindow size={17} aria-hidden="true" />
      <span class="sr-only">Neues Fenster</span>
    </button>
    <button class="icon-button" title="Öffnen (Strg/Cmd+O)" onclick={onOpenDocument} disabled={busy}>
      <FolderOpen size={17} aria-hidden="true" />
      <span class="sr-only">Dokument öffnen</span>
    </button>
    <button class="icon-button" title="Speichern (Strg/Cmd+S)" onclick={() => onSave(false)} disabled={busy || binaryDocument || restoring || (!dirty && !untitled)}>
      <Save size={17} aria-hidden="true" />
      <span class="sr-only">Dokument speichern</span>
    </button>
    <button class="icon-button" title={binaryDocument ? "Bilder und PDF werden nur angezeigt" : "Speichern unter (Strg/Cmd+Umschalt+S)"} onclick={() => onSave(true)} disabled={busy || binaryDocument || restoring}>
      <FileOutput size={17} aria-hidden="true" />
      <span class="sr-only">Dokument speichern unter</span>
    </button>
  </div>

  <div class="mode-switch" aria-label="Ansichtsmodus">
    <button class:active={mode === "edit" && !binaryDocument} aria-pressed={mode === "edit" && !binaryDocument} onclick={() => onModeChange("edit")} title="Bearbeiten (Strg/Cmd+Umschalt+E)" disabled={binaryDocument}>
      <Pencil size={15} aria-hidden="true" />
      <span>Edit</span>
    </button>
    <button class:active={mode === "view" || binaryDocument} aria-pressed={mode === "view" || binaryDocument} onclick={() => onModeChange("view")} title="Ansehen (Strg/Cmd+Umschalt+R)" disabled={binaryDocument}>
      <Eye size={15} aria-hidden="true" />
      <span>View</span>
    </button>
    <button class:active={mode === "split" && !binaryDocument} aria-pressed={mode === "split" && !binaryDocument} onclick={() => onModeChange("split")} title="Geteilt (Strg/Cmd+Umschalt+P)" disabled={binaryDocument}>
      <Columns2 size={15} aria-hidden="true" />
      <span>Split</span>
    </button>
  </div>

  <button
    class="splitscreen-button"
    class:active={multiPane || splitMenuOpen}
    aria-haspopup={multiPane ? "menu" : undefined}
    aria-expanded={multiPane ? splitMenuOpen : undefined}
    aria-pressed={!multiPane ? false : undefined}
    title={multiPane ? "Tab-Splitscreen verwalten" : "Dokumente nebeneinander anzeigen (Strg/Cmd+\\)"}
    disabled={busy || installingUpdate}
    onclick={(event) => onSplitClick(event.currentTarget.getBoundingClientRect())}
  >
    <SquareSplitHorizontal size={14} aria-hidden="true" />
    <span>{multiPane ? `Splitscreen (${paneCount})` : "Splitscreen"}</span>
    {#if multiPane}<ChevronDown size={11} aria-hidden="true" />{/if}
  </button>

  <button
    class="search-button"
    class:active={searchMenuOpen}
    aria-haspopup="menu"
    aria-expanded={searchMenuOpen}
    title="Suchen und Ersetzen (Strg/Cmd+F, Strg+H)"
    disabled={!searchAvailable}
    onclick={(event) => onSearchClick(event.currentTarget.getBoundingClientRect())}
  >
    <Search size={14} aria-hidden="true" />
    <span>Suchen</span>
    <ChevronDown size={11} aria-hidden="true" />
  </button>

  {#if syncAvailable}
    <button
      class="sync-toggle"
      class:active={effectiveSyncMode !== "off"}
      aria-pressed={effectiveSyncMode !== "off"}
      title={effectiveSyncMode === "off" ? "Scroll-Synchronisation für diesen Tab einschalten" : "Scroll-Synchronisation für diesen Tab ausschalten"}
      onclick={onToggleSync}
    >
      <ArrowDownUp size={14} aria-hidden="true" />
      <span>Sync {effectiveSyncMode === "off" ? "aus" : "an"}</span>
    </button>
  {/if}

  <FileTypeSelector
    fileName={documentName}
    disabled={busy || binaryDocument || restoring}
    onChange={onUpdateFileType}
  />
  <button
    class="icon-button settings-button"
    class:active={updateOpen}
    title="Auf Updates prüfen (Strg/Cmd+Umschalt+U)"
    onclick={onOpenUpdate}
  >
    <CircleArrowUp size={17} aria-hidden="true" />
    <span class="sr-only">Auf Updates prüfen</span>
  </button>
  <button class="icon-button settings-button" class:active={settingsOpen} title="Einstellungen (Strg/Cmd+,)" onclick={onOpenSettings}>
    <Settings2 size={17} aria-hidden="true" />
    <span class="sr-only">Einstellungen öffnen</span>
  </button>
</nav>

<style>
  .toolbar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 10px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }

  .tool-group,
  .mode-switch {
    display: flex;
    align-items: center;
  }

  .tool-group {
    gap: 2px;
    padding-right: 12px;
    border-right: 1px solid var(--border);
  }

  button {
    border: 0;
    cursor: pointer;
  }

  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  button:disabled {
    cursor: default;
    opacity: 0.38;
  }

  .icon-button {
    display: grid;
    width: 32px;
    height: 32px;
    place-items: center;
    border-radius: 6px;
    color: var(--text-muted);
    background: transparent;
  }

  .icon-button:hover:not(:disabled),
  .icon-button.active {
    color: var(--text);
    background: var(--surface-hover);
  }

  .settings-button {
    margin-left: -6px;
  }

  .mode-switch {
    gap: 2px;
    padding: 3px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--inset);
  }

  .mode-switch button {
    display: flex;
    height: 28px;
    align-items: center;
    gap: 6px;
    padding: 0 10px;
    border-radius: 5px;
    color: var(--text-muted);
    background: transparent;
    font-size: 11px;
  }

  .mode-switch button:hover,
  .mode-switch button.active {
    color: var(--text);
  }

  .mode-switch button.active {
    background: var(--surface-raised);
    box-shadow: 0 1px 4px rgb(0 0 0 / 24%);
  }

  .splitscreen-button,
  .search-button,
  .sync-toggle {
    display: flex;
    height: 30px;
    align-items: center;
    gap: 6px;
    margin-left: -4px;
    padding: 0 9px 0 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
    color: var(--text-muted);
    background: var(--inset);
    font-size: 11px;
  }

  .sync-toggle {
    padding: 0 10px;
  }

  .splitscreen-button:hover:not(:disabled),
  .splitscreen-button.active,
  .search-button:hover:not(:disabled),
  .search-button.active,
  .sync-toggle:hover,
  .sync-toggle.active {
    color: var(--text);
  }

  .splitscreen-button.active,
  .sync-toggle.active {
    border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  @media (max-width: 720px) {
    .mode-switch span,
    .splitscreen-button span,
    .search-button span,
    .sync-toggle span {
      display: none;
    }

    .mode-switch button {
      padding: 0 8px;
    }
  }
</style>
