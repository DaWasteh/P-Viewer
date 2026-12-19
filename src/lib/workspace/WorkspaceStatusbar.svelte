<script lang="ts">
  import { countLines, countWords } from "$lib/files/fileTypes";
  import type { OpenDocument } from "$lib/files/types";
  import type { RuntimeInfo } from "$lib/debug/runtime";
  import { APP_VERSION } from "$lib/version";

  interface Props {
    document: OpenDocument;
    binaryDocument: boolean;
    busy: boolean;
    installingUpdate: boolean;
    restoring: boolean;
    cursorLine: number;
    cursorColumn: number;
    selectedCharacters: number;
    debugMode: boolean;
    light?: boolean;
    runtimeInfo: RuntimeInfo;
    tabCount: number;
    onReopenEncoding: (encoding: string) => void;
  }

  let {
    document,
    binaryDocument,
    busy,
    installingUpdate,
    restoring,
    cursorLine,
    cursorColumn,
    selectedCharacters,
    debugMode,
    light = false,
    runtimeInfo,
    tabCount,
    onReopenEncoding,
  }: Props = $props();

  const lineCount = $derived(countLines(document.content));
  let wordCount = $state(0);

  $effect(() => {
    const text = document.content;
    if (text.length <= 100_000) {
      wordCount = countWords(text);
      return;
    }
    // Defer word counting on large documents so opening or typing stays instant.
    const timer = window.setTimeout(() => {
      wordCount = countWords(text);
    }, 180);
    return () => window.clearTimeout(timer);
  });

  const encodings = $derived([
    ...new Set([
      document.encoding,
      "UTF-8",
      "UTF-16LE",
      "UTF-16BE",
      "windows-1252",
      "windows-1251",
      "Shift_JIS",
      "GB18030",
      "EUC-KR",
      "ISO-8859-15",
    ]),
  ]);

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString("de-DE", { maximumFractionDigits: 1 })} KiB`;
    return `${(bytes / 1024 / 1024).toLocaleString("de-DE", { maximumFractionDigits: 2 })} MiB`;
  }

  function lineEndingLabel(value: string): string {
    if (value === "crlf") return "CRLF";
    if (value === "cr") return "CR";
    return "LF";
  }
</script>

<footer class="statusbar" class:light>
  {#if binaryDocument}
    <span>{document.fileType.label}</span>
    <span>{formatBytes(document.size)}</span>
    <span>{document.binary?.mime}</span>
    <span>Schreibgeschützt</span>
  {:else}
    <span>{lineCount.toLocaleString("de-DE")} Zeilen</span>
    <span>{wordCount.toLocaleString("de-DE")} Wörter</span>
    <span>Ln {cursorLine}, Sp {cursorColumn}</span>
    {#if selectedCharacters > 0}<span>{selectedCharacters} ausgewählt</span>{/if}
    <label class="encoding-control" title="Datei mit anderer Kodierung neu lesen (keine Konvertierung)">
      <span class="sr-only">Mit Kodierung neu öffnen</span>
      <select
        disabled={document.untitled || busy || installingUpdate || restoring}
        value={document.encoding}
        onchange={(event) => {
          const selected = event.currentTarget.value;
          event.currentTarget.value = document.encoding;
          onReopenEncoding(selected);
        }}
      >
        {#each encodings as encoding}
          <option value={encoding}>{encoding}</option>
        {/each}
        <option value="">Automatisch erkennen</option>
      </select>{document.hasBom ? " BOM" : ""}
    </label>
    <span>{lineEndingLabel(document.lineEnding)}</span>
    {#if document.readOnly}<span class="warning">Schreibgeschützte Datei</span>{/if}
    {#if document.lossy}<span class="warning">Kodierung mit Ersatzzeichen</span>{/if}
  {/if}
  {#if debugMode}
    <span class="debug-badge" title={runtimeInfo.userAgent}>DEBUG v{APP_VERSION}</span>
    <span title={runtimeInfo.userAgent}>{runtimeInfo.platform} · {runtimeInfo.engine}</span>
    <span>{document.fileType.kind} · {document.content.length.toLocaleString("de-DE")} Zeichen · {tabCount} Tabs</span>
  {/if}
  <span class="path" title={document.path}>{document.path || "Noch nicht gespeichert"}</span>
</footer>

<style>
  .statusbar {
    display: flex;
    align-items: center;
    gap: 13px;
    min-width: 0;
    padding: 0 10px;
    border-top: 1px solid var(--border);
    color: var(--status-text);
    background: var(--chrome);
    font-size: 10px;
  }

  .encoding-control select {
    max-width: 125px;
    border: 0;
    color: inherit;
    background: var(--chrome);
    font: inherit;
    cursor: pointer;
  }

  .path {
    overflow: hidden;
    margin-left: auto;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .warning {
    color: #e6bd72;
  }

  .debug-badge {
    padding: 2px 5px;
    border: 1px solid #5367d2;
    border-radius: 4px;
    color: #c6ceff;
    background: #26305f;
    font-weight: 750;
    letter-spacing: 0.04em;
  }

  .statusbar.light .debug-badge {
    border-color: #8290d8;
    color: #33428c;
    background: #e5e9ff;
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
    .statusbar span:nth-child(2) {
      display: none;
    }
  }
</style>
