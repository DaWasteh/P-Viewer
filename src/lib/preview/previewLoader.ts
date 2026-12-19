import type { Component } from "svelte";
import { detectFileType } from "$lib/files/fileTypes";
import type { DocumentKind } from "$lib/files/types";

type ComponentLoader = () => Promise<{ default: Component<any> }>;

const PREVIEW_LOADERS: Partial<Record<DocumentKind, ComponentLoader>> = {
  markdown: () => import("./MarkdownPreview.svelte"),
  json: () => import("./JsonPreview.svelte"),
  notebook: () => import("./NotebookPreview.svelte"),
  latex: () => import("./LatexPreview.svelte"),
  html: () => import("./HtmlPreview.svelte"),
  svg: () => import("./SvgPreview.svelte"),
  csv: () => import("./CsvPreview.svelte"),
  image: () => import("./ImagePreview.svelte"),
  pdf: () => import("./PdfPreview.svelte"),
};

const previewCache = new Map<DocumentKind, Component<any>>();
const previewInFlight = new Map<DocumentKind, Promise<Component<any>>>();

let editorPaneCache: Component<any> | null = null;
let editorPaneInFlight: Promise<Component<any>> | null = null;

export function hasSpecializedPreview(kind: DocumentKind): boolean {
  return kind in PREVIEW_LOADERS;
}

export function getCachedPreview(kind: DocumentKind): Component<any> | null {
  return previewCache.get(kind) ?? null;
}

export function loadPreviewComponent(kind: DocumentKind): Promise<Component<any>> | null {
  const cached = previewCache.get(kind);
  if (cached) return Promise.resolve(cached);
  const loader = PREVIEW_LOADERS[kind];
  if (!loader) return null;
  let pending = previewInFlight.get(kind);
  if (!pending) {
    pending = loader()
      .then((module) => {
        const component = module.default as Component<any>;
        previewCache.set(kind, component);
        return component;
      })
      .finally(() => {
        previewInFlight.delete(kind);
      });
    previewInFlight.set(kind, pending);
  }
  return pending;
}

/** Warms the specialized preview chunk while a startup file is still being read from disk. */
export function preloadPreviewForFileName(fileName: string): void {
  const { kind } = detectFileType(fileName);
  if (hasSpecializedPreview(kind)) {
    void loadPreviewComponent(kind)?.catch(() => undefined);
  }
}

export function getCachedEditorPane(): Component<any> | null {
  return editorPaneCache;
}

export function loadEditorPane(): Promise<Component<any>> {
  if (editorPaneCache) return Promise.resolve(editorPaneCache);
  editorPaneInFlight ??= import("$lib/editor/EditorPane.svelte")
    .then((module) => {
      editorPaneCache = module.default as Component<any>;
      return editorPaneCache;
    })
    .finally(() => {
      editorPaneInFlight = null;
    });
  return editorPaneInFlight;
}
