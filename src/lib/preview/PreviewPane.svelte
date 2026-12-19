<script lang="ts">
  import { untrack, type Component } from "svelte";
  import { rememberScroll } from "./scrollMemory";
  import {
    getCachedEditorPane,
    getCachedPreview,
    hasSpecializedPreview,
    loadEditorPane,
    loadPreviewComponent,
  } from "./previewLoader";
  import type { DocumentKind, FileTypeInfo } from "$lib/files/types";
  import type { PreviewSyncController } from "./sync";

  interface Props {
    content: string;
    fileName: string;
    path: string;
    fileType: FileTypeInfo;
    binary?: { mime: string; base64: string } | null;
    theme?: "dark" | "light";
    editorFontSize?: number;
    previewFontSize?: number;
    previewWideMode?: boolean;
    wordWrap?: boolean;
    /** Scroll offset of the tab's preview, kept across tab switches and restarts. */
    scrollMemory?: { top: number };
    /** Editor ↔ preview synchronisation; only the Markdown preview takes part. */
    sync?: PreviewSyncController;
    onOpenPath?: (path: string) => void;
    onWideModeChange?: (wide: boolean) => void;
  }

  let {
    content,
    fileName,
    path,
    fileType,
    binary = null,
    theme = "dark",
    editorFontSize = 14,
    previewFontSize = 16,
    previewWideMode = false,
    wordWrap = true,
    scrollMemory,
    sync,
    onOpenPath = () => undefined,
    onWideModeChange = () => undefined,
  }: Props = $props();

  let SpecializedPreview = $state.raw<Component<any> | null>(untrack(() => getCachedPreview(fileType.kind)));
  let CodeEditorPane = $state.raw<Component<any> | null>(getCachedEditorPane());
  let previewLoading = $state(false);
  let previewLoadError = $state("");
  let previewRequest = 0;

  const PROSE_KINDS = new Set<DocumentKind>(["markdown", "latex", "notebook"]);

  const specialized = $derived(hasSpecializedPreview(fileType.kind));
  const sourceNotice = $derived(
    fileType.language === "astro"
      ? "Astro-Quelltextansicht – Frontmatter und Projektcode werden nicht ausgeführt."
      : fileType.language === "svelte" || fileType.language === "vue"
        ? "Komponenten-Quelltextansicht – Dokumentcode wird nicht ausgeführt."
        : "",
  );

  $effect(() => {
    const kind = fileType.kind;
    const request = ++previewRequest;
    previewLoadError = "";

    const cached = getCachedPreview(kind);
    if (cached) {
      SpecializedPreview = cached;
      previewLoading = false;
      return;
    }

    SpecializedPreview = null;
    const pending = loadPreviewComponent(kind);
    if (!pending) {
      previewLoading = false;
      return;
    }

    previewLoading = true;
    void pending
      .then((component) => {
        if (request !== previewRequest) return;
        SpecializedPreview = component;
      })
      .catch((error) => {
        if (request !== previewRequest) return;
        previewLoadError = error instanceof Error ? error.message : String(error);
      })
      .finally(() => {
        if (request === previewRequest) previewLoading = false;
      });
  });

  $effect(() => {
    if (fileType.kind === "code" && !CodeEditorPane) {
      void loadEditorPane().then((component) => {
        CodeEditorPane = component;
      });
    }
  });
</script>

{#if specialized}
  {#if SpecializedPreview}
    <SpecializedPreview
      {content}
      {fileName}
      {path}
      {binary}
      {theme}
      wideMode={previewWideMode}
      {onOpenPath}
      {onWideModeChange}
      {scrollMemory}
      sync={fileType.kind === "markdown" ? sync : undefined}
      fontSize={PROSE_KINDS.has(fileType.kind) ? previewFontSize : editorFontSize}
    />
  {:else if previewLoadError}
    <div class:light={theme === "light"} class="preview-state error" role="alert">
      <strong>Vorschau konnte nicht geladen werden.</strong>
      <span>{previewLoadError}</span>
    </div>
  {:else if previewLoading}
    <div class:light={theme === "light"} class="preview-state">
      <span class="spinner"></span>
      <span>Formatvorschau wird geladen …</span>
    </div>
  {/if}
{:else if fileType.kind === "code"}
  <div class:with-notice={Boolean(sourceNotice)} class="code-preview">
    {#if sourceNotice}
      <div class:light={theme === "light"} class="source-notice">{sourceNotice}</div>
    {/if}
    {#if CodeEditorPane}
      <CodeEditorPane
        value={content}
        {fileName}
        readOnly
        {theme}
        fontSize={editorFontSize}
        {wordWrap}
      />
    {/if}
  </div>
{:else}
  <div class:light={theme === "light"} class:wide={previewWideMode} class:monospace={/\.(?:log|srt|vtt|ass|ssa|sha256|md5|pem|crt|csr|pub|asc|sln)$/i.test(fileName)} class="text-preview" use:rememberScroll={scrollMemory}>
    {#if content}
      <pre style={`font-size: ${previewFontSize}px`}>{content}</pre>
    {:else}
      <div class="empty-text">
        <strong>Leeres Textdokument</strong>
        <span>Der Inhalt erscheint hier in einer ruhigen Leseansicht.</span>
      </div>
    {/if}
  </div>
{/if}

<style>
  .code-preview {
    display: grid;
    grid-template-rows: minmax(0, 1fr);
    width: 100%;
    height: 100%;
    min-height: 0;
  }

  .code-preview.with-notice {
    grid-template-rows: auto minmax(0, 1fr);
  }

  .source-notice {
    min-height: 34px;
    padding: 8px 12px;
    border-bottom: 1px solid #2a2e38;
    color: #aab1c0;
    background: #171a20;
    font-size: 11px;
  }

  .source-notice.light {
    border-color: #d9dce3;
    color: #646c7a;
    background: #f2f3f6;
  }

  .preview-state,
  .empty-text {
    display: flex;
    width: 100%;
    height: 100%;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    gap: 8px;
    color: #737c8d;
    background: #111318;
    text-align: center;
  }

  .preview-state.error strong {
    color: #ef9a9f;
  }

  .preview-state.light {
    color: #687181;
    background: #fff;
  }

  .preview-state span,
  .empty-text span {
    max-width: 620px;
    font-size: 11px;
  }

  .spinner {
    width: 20px;
    height: 20px;
    border: 2px solid #484f5d;
    border-top-color: #8796ed;
    border-radius: 50%;
    animation: spin 700ms linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .text-preview {
    width: 100%;
    height: 100%;
    overflow: auto;
    color: #d6d9e1;
    background: #111318;
  }

  .text-preview pre {
    width: min(900px, calc(100% - 50px));
    min-height: 100%;
    margin: 0 auto;
    padding: 38px 0 100px;
    font-family: Inter, ui-sans-serif, system-ui, sans-serif;
    line-height: 1.75;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .text-preview.wide pre,
  .text-preview.monospace pre {
    width: calc(100% - 48px);
  }

  /* Logs, subtitles, checksums and PEM blocks are column oriented and read better in a monospace face. */
  .text-preview.monospace pre {
    font-family: var(--font-mono);
    font-size: 0.92em;
    line-height: 1.6;
  }

  .empty-text strong {
    color: #aab0bd;
    font-size: 13px;
  }

  .text-preview.light {
    color: #303641;
    background: #fff;
  }
</style>
