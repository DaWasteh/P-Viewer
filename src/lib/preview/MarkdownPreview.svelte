<script lang="ts">
  import { tick, onMount } from "svelte";
  import { ChevronDown, ChevronsDownUp, ChevronsUpDown, ListTree, Maximize2 } from "@lucide/svelte";
  import { resolveDocumentReference } from "$lib/files/paths";
  import { rememberScroll } from "./scrollMemory";
  import { collectAnchors, type PreviewSyncController, type SourceAnchor } from "./sync";
  import {
    createLazyTableLayout,
    invalidateTableMeasurements,
    layoutTables,
    type LazyTableLayout,
  } from "./tableLayout";
  import {
    applyFoldVisibility,
    copyCodeText,
    decorateCodeBlocks,
    decorateHeadings,
    indexFragmentTargets,
    isHeadingElement,
    resolveLocalImagesIn,
  } from "./markdownDom";
  import "katex/dist/katex.min.css";
  import "highlight.js/styles/github-dark-dimmed.css";
  import "./markdown-body.css";
  import {
    decodeMarkdownFragment,
    planMarkdownRender,
    renderMarkdownChunk,
    type MarkdownChunk,
    type MarkdownHeading,
  } from "./markdown";

  interface Props {
    content: string;
    path?: string;
    fontSize?: number;
    theme?: "dark" | "light";
    wideMode?: boolean;
    scrollMemory?: { top: number };
    /** Split view synchronisation with the editor (issue #2). */
    sync?: PreviewSyncController;
    onOpenPath?: (path: string) => void;
    onWideModeChange?: (wide: boolean) => void;
  }

  interface RenderedChunkEntry {
    index: number;
    html: string;
  }

  let {
    content,
    path = "",
    fontSize = 16,
    theme = "dark",
    wideMode = false,
    scrollMemory,
    sync,
    onOpenPath = () => undefined,
    onWideModeChange = () => undefined,
  }: Props = $props();

  let rendered = $state("");
  let renderedChunks = $state<RenderedChunkEntry[]>([]);
  let chunkedMode = $state(false);
  let totalChunks = $state(0);
  let headings = $state<MarkdownHeading[]>([]);
  let activeHeadingId = $state("");
  let renderError = $state("");
  let showOutline = $state(false);
  let previewHost: HTMLDivElement;
  let articleScroll: HTMLDivElement;
  let outlineHost = $state<HTMLElement | null>(null);
  let article = $state.raw<HTMLElement | null>(null);

  let layoutFrame = 0;
  let outlineFrame = 0;
  let chunkTimer = 0;
  let renderGeneration = 0;
  let hasRenderedOnce = false;
  let lastRenderedPath = "";

  // Active progressive chunking state (plain non-reactive fields to avoid re-triggering effects).
  let pendingChunks: MarkdownChunk[] = [];
  let pendingReferenceBlock = "";
  let pendingSlugCounts = new Map<string, number>();
  let nextChunkIndex = 0;
  let decoratedChunkCount = 0;
  let allCollapsedState = false;
  const fragmentMap = new Map<string, HTMLElement>();
  let lazyTables: LazyTableLayout | null = null;

  const LAZY_TABLE_THRESHOLD = 12;

  function tableOptions() {
    return { scroller: articleScroll, allowBreakout: !wideMode };
  }

  function resetLazyTables(): void {
    lazyTables?.disconnect();
    lazyTables = null;
  }

  function ensureLazyTables(): LazyTableLayout | null {
    if (!article) return null;
    lazyTables ??= createLazyTableLayout(article, tableOptions);
    return lazyTables;
  }

  function scheduleTableLayout(invalidate = false): void {
    if (!article) return;
    if (invalidate && !lazyTables) invalidateTableMeasurements(article);
    cancelAnimationFrame(layoutFrame);
    layoutFrame = requestAnimationFrame(() => {
      if (!article) return;
      if (lazyTables) lazyTables.relayout(invalidate);
      else layoutTables(article, tableOptions());
      invalidateAnchors();
    });
  }

  function fragmentTarget(id: string): HTMLElement | undefined {
    const direct = fragmentMap.get(id) ?? fragmentMap.get(`user-content-${id}`);
    if (direct?.isConnected) return direct;
    if (!article) return undefined;
    fragmentMap.clear();
    indexFragmentTargets(article, fragmentMap);
    return fragmentMap.get(id) ?? fragmentMap.get(`user-content-${id}`);
  }

  function updateActiveHeading(): void {
    if (!article || !articleScroll || headings.length === 0) {
      activeHeadingId = "";
      return;
    }
    const threshold = articleScroll.getBoundingClientRect().top + 56;
    let currentId = headings[0]?.id ?? "";
    for (const heading of headings) {
      const element = fragmentTarget(heading.id);
      if (!element || element.getClientRects().length === 0) continue;
      if (element.getBoundingClientRect().top <= threshold) currentId = heading.id;
      else break;
    }
    if (currentId !== activeHeadingId) {
      activeHeadingId = currentId;
      outlineHost
        ?.querySelector<HTMLElement>(`button[data-heading-id="${CSS.escape(currentId)}"]`)
        ?.scrollIntoView({ block: "nearest" });
    }
  }

  function scheduleOutlineSync(): void {
    cancelAnimationFrame(outlineFrame);
    outlineFrame = requestAnimationFrame(updateActiveHeading);
  }

  onMount(() => {
    const observer = new ResizeObserver(([entry]) => {
      showOutline = entry.contentRect.width >= 720;
      scheduleTableLayout(false);
      invalidateAnchors();
    });
    observer.observe(previewHost);
    return () => {
      cancelAnimationFrame(layoutFrame);
      cancelAnimationFrame(outlineFrame);
      window.clearTimeout(chunkTimer);
      resetLazyTables();
      observer.disconnect();
    };
  });

  $effect(() => {
    const scroller = articleScroll;
    if (!scroller) return;
    const observer = new ResizeObserver(() => scheduleTableLayout(false));
    observer.observe(scroller);
    scroller.addEventListener("scroll", scheduleOutlineSync, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", scheduleOutlineSync);
    };
  });

  $effect(() => {
    fontSize;
    if (article) scheduleTableLayout(true);
  });

  $effect(() => {
    wideMode;
    showOutline;
    if (article) scheduleTableLayout(false);
  });

  // Source anchors are measured once per layout, never on every scroll event.
  let anchorCache: SourceAnchor[] | null = null;
  function invalidateAnchors(): void {
    anchorCache = null;
    sync?.previewChanged();
  }

  $effect(() => {
    const controller = sync;
    if (!controller || !articleScroll) return;
    return controller.attachPreview({
      scroller: articleScroll,
      anchors: () => (anchorCache ??= article ? collectAnchors(article, articleScroll) : []),
      flashLine,
    });
  });

  $effect(() => {
    const current = article;
    if (!current) return;
    const observer = new ResizeObserver(() => invalidateAnchors());
    observer.observe(current);
    const loaded = () => { scheduleTableLayout(true); invalidateAnchors(); };
    const toggled = () => { scheduleTableLayout(false); invalidateAnchors(); };
    current.addEventListener("load", loaded, true);
    current.addEventListener("toggle", toggled, true);
    return () => {
      observer.disconnect();
      current.removeEventListener("load", loaded, true);
      current.removeEventListener("toggle", toggled, true);
    };
  });

  function elementForLine(line: number): HTMLElement | null {
    let best: HTMLElement | null = null;
    for (const element of article?.querySelectorAll<HTMLElement>("[data-source-start]") ?? []) {
      const start = Number(element.dataset.sourceStart);
      const end = Number(element.dataset.sourceEnd ?? start);
      if (start <= line && line <= end && element.getClientRects().length > 0) best = element;
      else if (start > line) break;
    }
    return best;
  }

  function flashLine(line: number): void {
    const element = elementForLine(Math.floor(line));
    if (!element) return;
    element.classList.remove("sync-flash");
    void element.offsetWidth;
    element.classList.add("sync-flash");
    window.setTimeout(() => element.classList.remove("sync-flash"), 700);
  }

  const INTERACTIVE = "a[href], button, input, select, textarea, label, summary, details, [contenteditable='true']";

  function navigateFromClick(event: MouseEvent, target: Element): boolean {
    if (!sync) return false;
    const forced = event.ctrlKey || event.metaKey;
    if (!forced && (!sync.clickNavigationEnabled || target.closest(INTERACTIVE))) return false;
    if (!forced && window.getSelection()?.isCollapsed === false) return false;
    const source = target.closest<HTMLElement>("[data-source-start]");
    if (!source) return false;
    const line = Number(source.dataset.sourceStart);
    if (!Number.isFinite(line) || !sync.navigateToSource(line)) return false;
    event.preventDefault();
    return true;
  }

  function renderNextChunkBatch(generation: number, budgetMs = 10, minChunks = 1): void {
    if (generation !== renderGeneration || nextChunkIndex >= pendingChunks.length) return;
    const started = performance.now();
    const added: RenderedChunkEntry[] = [];
    while (nextChunkIndex < pendingChunks.length) {
      const chunk = pendingChunks[nextChunkIndex];
      const out = renderMarkdownChunk(chunk, pendingSlugCounts, pendingReferenceBlock);
      added.push({ index: chunk.index, html: out.html });
      nextChunkIndex += 1;
      if (added.length >= minChunks && performance.now() - started >= budgetMs) break;
    }
    if (added.length > 0) {
      renderedChunks = [...renderedChunks, ...added];
    }
    if (nextChunkIndex < pendingChunks.length) {
      chunkTimer = window.setTimeout(() => renderNextChunkBatch(generation, 10, 1), 0);
    }
  }

  function ensureRenderedThrough(targetChunkIndex: number): void {
    if (!chunkedMode || nextChunkIndex > targetChunkIndex) return;
    window.clearTimeout(chunkTimer);
    const generation = renderGeneration;
    const added: RenderedChunkEntry[] = [];
    const limit = Math.min(pendingChunks.length, targetChunkIndex + 1);
    while (nextChunkIndex < limit) {
      const chunk = pendingChunks[nextChunkIndex];
      const out = renderMarkdownChunk(chunk, pendingSlugCounts, pendingReferenceBlock);
      added.push({ index: chunk.index, html: out.html });
      nextChunkIndex += 1;
    }
    if (added.length > 0) renderedChunks = [...renderedChunks, ...added];
    if (nextChunkIndex < pendingChunks.length) {
      chunkTimer = window.setTimeout(() => renderNextChunkBatch(generation, 10, 1), 0);
    }
  }

  function executeRender(source: string): void {
    window.clearTimeout(chunkTimer);
    const generation = ++renderGeneration;
    resetLazyTables();
    fragmentMap.clear();
    decoratedChunkCount = 0;
    allCollapsedState = false;
    pendingChunks = [];
    pendingReferenceBlock = "";
    pendingSlugCounts = new Map();
    nextChunkIndex = 0;

    try {
      const plan = planMarkdownRender(source);
      renderError = "";
      if (plan.mode === "single") {
        chunkedMode = false;
        totalChunks = 0;
        renderedChunks = [];
        rendered = plan.html;
        headings = plan.headings;
      } else {
        chunkedMode = true;
        rendered = "";
        pendingChunks = plan.chunks;
        pendingReferenceBlock = plan.referenceBlock;
        totalChunks = plan.chunks.length;
        headings = plan.initialHeadings;
        renderedChunks = [];
        // Render the initial viewport immediately, then stream the rest in non-blocking slices.
        renderNextChunkBatch(generation, 16, Math.min(2, plan.chunks.length));
      }
    } catch (error) {
      chunkedMode = false;
      totalChunks = 0;
      renderedChunks = [];
      rendered = "";
      headings = [];
      renderError = error instanceof Error ? error.message : String(error);
    }
  }

  $effect(() => {
    const source = content;
    const currentPath = path;
    const immediate = !hasRenderedOnce || currentPath !== lastRenderedPath;
    hasRenderedOnce = true;
    lastRenderedPath = currentPath;
    if (immediate) {
      executeRender(source);
      return () => window.clearTimeout(chunkTimer);
    }
    const delay = source.length > 80_000 ? 260 : 120;
    const timer = window.setTimeout(() => executeRender(source), delay);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(chunkTimer);
    };
  });

  function decorateSingleArticle(): void {
    if (!article) return;
    article.onclick = handleArticleClick;
    fragmentMap.clear();
    decorateHeadings(article);
    decorateCodeBlocks(article);
    indexFragmentTargets(article, fragmentMap);
    applyFoldVisibility(article);
    const tableCount = article.querySelectorAll("table").length;
    if (tableCount > LAZY_TABLE_THRESHOLD) {
      ensureLazyTables()?.observe(article);
    } else {
      resetLazyTables();
      layoutTables(article, tableOptions());
    }
    invalidateAnchors();
    scheduleOutlineSync();
    const currentPath = path;
    void resolveLocalImagesIn(article, currentPath, () => path === currentPath);
  }

  function decorateNewChunks(): void {
    if (!article) return;
    article.onclick = handleArticleClick;
    const chunkNodes = article.querySelectorAll<HTMLElement>(":scope > .md-chunk");
    const lazy = ensureLazyTables();
    const currentPath = path;
    let addedAny = false;
    for (let i = decoratedChunkCount; i < chunkNodes.length; i += 1) {
      const chunkEl = chunkNodes[i];
      decorateHeadings(chunkEl);
      if (allCollapsedState) {
        for (const heading of chunkEl.querySelectorAll<HTMLElement>(":scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6")) {
          heading.dataset.collapsed = "true";
        }
      }
      decorateCodeBlocks(chunkEl);
      indexFragmentTargets(chunkEl, fragmentMap);
      lazy?.observe(chunkEl);
      void resolveLocalImagesIn(chunkEl, currentPath, () => path === currentPath);
      addedAny = true;
    }
    decoratedChunkCount = chunkNodes.length;
    if (addedAny) {
      if (allCollapsedState) applyFoldVisibility(article);
      invalidateAnchors();
      scheduleOutlineSync();
    }
  }

  $effect(() => {
    rendered;
    path;
    if (chunkedMode || !article) return;
    void tick().then(decorateSingleArticle);
  });

  $effect(() => {
    renderedChunks.length;
    path;
    if (!chunkedMode || !article) return;
    void tick().then(decorateNewChunks);
  });

  function updateFoldVisibility(): void {
    if (!article) return;
    applyFoldVisibility(article);
    scheduleTableLayout(false);
    invalidateAnchors();
    scheduleOutlineSync();
  }

  function setAllCollapsed(collapsed: boolean): void {
    if (!article) return;
    allCollapsedState = collapsed;
    const selector = chunkedMode
      ? ":scope > .md-chunk > h1, :scope > .md-chunk > h2, :scope > .md-chunk > h3, :scope > .md-chunk > h4, :scope > .md-chunk > h5, :scope > .md-chunk > h6"
      : ":scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6";
    for (const heading of article.querySelectorAll<HTMLElement>(selector)) {
      if (collapsed) heading.dataset.collapsed = "true";
      else delete heading.dataset.collapsed;
    }
    updateFoldVisibility();
  }

  async function openHeading(id: string, chunkIndex?: number): Promise<void> {
    if (chunkedMode) {
      const targetChunk = chunkIndex ?? headings.find((entry) => entry.id === id)?.chunkIndex;
      if (targetChunk !== undefined) ensureRenderedThrough(targetChunk);
      else if (nextChunkIndex < pendingChunks.length) ensureRenderedThrough(pendingChunks.length - 1);
    }
    await tick();
    if (allCollapsedState) setAllCollapsed(false);
    await tick();
    fragmentTarget(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function handleCodeCopy(copyButton: HTMLButtonElement): void {
    const codeBlock = copyButton.closest(".code-block");
    const text = codeBlock?.querySelector("pre code")?.textContent ?? codeBlock?.querySelector("pre")?.textContent ?? "";
    const tools = copyButton.closest<HTMLElement>(".code-block-tools");
    void copyCodeText(text).then((copied) => {
      if (!copied || !copyButton.isConnected) return;
      copyButton.textContent = "Kopiert";
      copyButton.dataset.copied = "true";
      if (tools) tools.dataset.copied = "true";
      window.setTimeout(() => {
        if (!copyButton.isConnected) return;
        copyButton.textContent = "Kopieren";
        delete copyButton.dataset.copied;
        if (tools) delete tools.dataset.copied;
      }, 1_500);
    });
  }

  function handleAnchorClick(event: MouseEvent, anchor: HTMLAnchorElement): void {
    const href = anchor.getAttribute("href") ?? "";
    if (href.startsWith("#")) {
      event.preventDefault();
      void openHeading(decodeMarkdownFragment(href.slice(1)));
      return;
    }
    if (/^(https?:|mailto:)/i.test(href)) {
      event.preventDefault();
      if ("__TAURI_INTERNALS__" in window) {
        void import("@tauri-apps/plugin-opener").then(({ openUrl }) => openUrl(href));
      } else {
        window.open(href, "_blank", "noopener,noreferrer");
      }
      return;
    }
    event.preventDefault();
    const resolved = resolveDocumentReference(path, href);
    if (resolved) onOpenPath(resolved);
  }

  function handleArticleClick(event: MouseEvent): void {
    const target = event.target as Element;
    const copyButton = target.closest<HTMLButtonElement>(".code-copy-button");
    if (copyButton) { handleCodeCopy(copyButton); return; }

    const foldButton = target.closest<HTMLButtonElement>(".heading-fold");
    if (foldButton) {
      const heading = foldButton.parentElement;
      if (heading && isHeadingElement(heading)) {
        if (heading.dataset.collapsed === "true") delete heading.dataset.collapsed;
        else heading.dataset.collapsed = "true";
        updateFoldVisibility();
      }
      return;
    }
    if ((event.ctrlKey || event.metaKey) && navigateFromClick(event, target)) return;
    const anchor = target.closest<HTMLAnchorElement>("a[href]");
    if (anchor) handleAnchorClick(event, anchor);
    else navigateFromClick(event, target);
  }
</script>

<div
  class:light={theme === "light"}
  class:wide={wideMode}
  class:outline-hidden={!showOutline || headings.length === 0}
  class="markdown-preview"
  bind:this={previewHost}
  style={`--preview-font-size: ${fontSize}px`}
>
  <div class="preview-toolbar">
    <button class:active={showOutline} aria-pressed={showOutline} aria-label="Gliederung" title="Gliederung ein-/ausblenden" onclick={() => (showOutline = !showOutline)}>
      <ListTree size={15} aria-hidden="true" />
      <span>Gliederung</span>
    </button>
    <span class="separator"></span>
    <button aria-label="Aufklappen" title="Alle Abschnitte aufklappen" onclick={() => setAllCollapsed(false)}>
      <ChevronsUpDown size={15} aria-hidden="true" />
      <span>Aufklappen</span>
    </button>
    <button aria-label="Einklappen" title="Alle Abschnitte einklappen" onclick={() => setAllCollapsed(true)}>
      <ChevronsDownUp size={15} aria-hidden="true" />
      <span>Einklappen</span>
    </button>
    <span class="separator"></span>
    <button
      class:active={wideMode}
      aria-pressed={wideMode}
      aria-label="Volle Breite"
      title={wideMode ? "Auf angenehme Lesebreite wechseln (breite Tabellen nutzen weiterhin den freien Platz)" : "Volle Fensterbreite für das gesamte Dokument verwenden"}
      onclick={() => onWideModeChange(!wideMode)}
    >
      <Maximize2 size={14} aria-hidden="true" />
      <span>Volle Breite</span>
    </button>
    {#if chunkedMode && renderedChunks.length < totalChunks}
      <span class="render-progress" role="status" aria-live="polite">
        Wird gerendert: {renderedChunks.length} / {totalChunks} Abschnitte …
      </span>
    {/if}
  </div>

  <div class="preview-grid">
    {#if showOutline && headings.length > 0}
      <aside class="outline" aria-label="Dokumentgliederung" bind:this={outlineHost}>
        <div class="outline-title">INHALT</div>
        {#each headings as heading (heading.id)}
          <button
            class:active={activeHeadingId === heading.id}
            aria-current={activeHeadingId === heading.id ? "location" : undefined}
            data-heading-id={heading.id}
            style={`--heading-depth: ${heading.depth}`}
            title={heading.text}
            onclick={() => {
              activeHeadingId = heading.id;
              void openHeading(heading.id, heading.chunkIndex);
            }}
          >
            <ChevronDown size={11} aria-hidden="true" />
            <span>{heading.text}</span>
          </button>
        {/each}
      </aside>
    {/if}

    <div class="article-scroll" bind:this={articleScroll} use:rememberScroll={scrollMemory}>
      {#if renderError}
        <div class="render-error" role="alert">
          <strong>Markdown konnte nicht gerendert werden.</strong>
          <span>{renderError}</span>
        </div>
      {:else if content.trim()}
        <!-- The unified pipeline parses raw HTML and sanitizes the HAST (rehype-sanitize) before this point. -->
        <article class:light={theme === "light"} class="markdown-body" bind:this={article}>
          {#if chunkedMode}
            {#each renderedChunks as chunk (chunk.index)}
              <div class="md-chunk" data-chunk-index={chunk.index}>{@html chunk.html}</div>
            {/each}
          {:else}
            {@html rendered}
          {/if}
        </article>
      {:else}
        <div class="empty-preview">
          <strong>Leeres Markdown-Dokument</strong>
          <span>Überschriften, Tabellen, Formeln und Aufgaben erscheinen hier.</span>
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .markdown-preview {
    container-type: inline-size;
    display: grid;
    min-width: 0;
    min-height: 0;
    width: 100%;
    height: 100%;
    grid-template-rows: 36px minmax(0, 1fr);
    color: #d8dbe4;
    background: #111318;
  }

  .preview-toolbar {
    display: flex;
    align-items: center;
    gap: 3px;
    padding: 0 8px;
    border-bottom: 1px solid #292d36;
    background: #171a20;
  }

  .preview-toolbar button {
    display: flex;
    height: 27px;
    align-items: center;
    gap: 5px;
    padding: 0 7px;
    border: 0;
    border-radius: 5px;
    color: #929aa9;
    background: transparent;
    cursor: pointer;
    font-size: 10px;
  }

  .preview-toolbar button:hover,
  .preview-toolbar button.active {
    color: #e1e4eb;
    background: #242833;
  }

  .render-progress {
    margin-left: auto;
    padding: 0 8px;
    color: #8f99ad;
    font-size: 10px;
    white-space: nowrap;
  }

  .separator {
    width: 1px;
    height: 18px;
    margin: 0 3px;
    background: #30343e;
  }

  .preview-grid {
    display: grid;
    min-width: 0;
    min-height: 0;
    grid-template-columns: 205px minmax(0, 1fr);
  }

  .outline-hidden .preview-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .outline {
    overflow: auto;
    padding: 13px 8px 30px;
    border-right: 1px solid #292d36;
    background: #13161b;
  }

  .outline-title {
    padding: 0 8px 8px;
    color: #656e7e;
    font-size: 9px;
    font-weight: 750;
    letter-spacing: 0.14em;
  }

  .outline button {
    display: flex;
    width: 100%;
    height: 26px;
    align-items: center;
    gap: 3px;
    padding: 0 6px 0 calc(4px + (var(--heading-depth) - 1) * 9px);
    overflow: hidden;
    border: 0;
    border-radius: 4px;
    color: #9098a8;
    background: transparent;
    cursor: pointer;
    text-align: left;
    white-space: nowrap;
  }

  .outline button:hover {
    color: #e0e3ea;
    background: #20242c;
  }

  .outline button.active {
    color: #e8ecff;
    background: #232a42;
    box-shadow: inset 2px 0 0 #7183e7;
    font-weight: 600;
  }

  .outline button span {
    overflow: hidden;
    font-size: 10px;
    text-overflow: ellipsis;
  }

  .article-scroll {
    min-width: 0;
    min-height: 0;
    overflow: auto;
    scroll-behavior: smooth;
  }

  .markdown-body :global(.sync-flash) {
    animation: sync-flash 650ms ease-out;
  }

  @keyframes sync-flash {
    from {
      background-color: rgb(113 131 231 / 28%);
      box-shadow: 0 0 0 4px rgb(113 131 231 / 28%);
    }
  }

  .markdown-body {
    width: min(860px, calc(100% - 48px));
    min-height: 100%;
    margin: 0 auto;
    padding: 38px 0 110px;
    font-size: var(--preview-font-size);
  }

  .markdown-preview.wide .markdown-body {
    width: calc(100% - 48px);
  }

  .render-error,
  .empty-preview {
    display: flex;
    min-height: 100%;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    gap: 8px;
    padding: 24px;
    color: #737c8d;
    text-align: center;
  }

  .render-error strong {
    color: #ef9a9f;
  }

  .render-error span,
  .empty-preview span {
    max-width: 580px;
    font-size: 12px;
  }

  .empty-preview strong {
    color: #aab0bd;
    font-size: 13px;
  }

  .markdown-preview.light {
    color: #2b303a;
    background: #fff;
  }

  .light .preview-toolbar,
  .light .outline {
    border-color: #dfe2e8;
    background: #f6f7f9;
  }

  .light .preview-toolbar button:hover,
  .light .preview-toolbar button.active,
  .light .outline button:hover {
    color: #242935;
    background: #e8eaf0;
  }

  .light .outline button.active {
    color: #253686;
    background: #e3e8fb;
    box-shadow: inset 2px 0 0 #5369d8;
  }

  .light .render-progress {
    color: #636b7a;
  }

  .light .separator {
    background: #d8dbe2;
  }

  @container (max-width: 600px) {
    .preview-grid {
      grid-template-columns: 165px minmax(0, 1fr);
    }

    .markdown-body {
      width: calc(100% - 38px);
    }
  }

  @container (max-width: 440px) {
    .preview-toolbar button span {
      display: none;
    }
  }
</style>
