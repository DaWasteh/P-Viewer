import { isRelativeImageSource, readLocalImages } from "$lib/files/localImages";

export function isHeadingElement(element: Element): element is HTMLHeadingElement {
  return /^H[1-6]$/.test(element.tagName);
}

function headingDepth(heading: HTMLHeadingElement): number {
  return Number(heading.tagName.slice(1));
}

export async function copyCodeText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.append(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function decorateCodeBlocks(container: ParentNode): void {
  for (const pre of Array.from(container.querySelectorAll<HTMLPreElement>("pre"))) {
    if (pre.parentElement?.classList.contains("code-block")) continue;
    const parent = pre.parentElement;
    if (!parent) continue;
    const wrapper = document.createElement("div");
    wrapper.className = "code-block";
    parent.insertBefore(wrapper, pre);
    wrapper.append(pre);

    const tools = document.createElement("div");
    tools.className = "code-block-tools";
    const code = pre.querySelector("code");
    const langMatch = code?.className.match(/\blanguage-([\w-]+)\b/);
    if (langMatch && !/^(?:txt|text|plain|plaintext|nohighlight)$/i.test(langMatch[1])) {
      const badge = document.createElement("span");
      badge.className = "code-block-lang";
      badge.textContent = langMatch[1];
      tools.append(badge);
    }
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = "code-copy-button";
    copyButton.setAttribute("aria-label", "Codeblock kopieren");
    copyButton.title = "Code in die Zwischenablage kopieren";
    copyButton.textContent = "Kopieren";
    tools.append(copyButton);
    wrapper.prepend(tools);
  }
}

export function decorateHeadings(container: ParentNode): void {
  for (const heading of container.querySelectorAll<HTMLHeadingElement>(":scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6")) {
    if (heading.querySelector(":scope > .heading-fold")) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "heading-fold";
    button.setAttribute("aria-label", `Abschnitt ${heading.textContent ?? ""} einklappen`);
    button.setAttribute("aria-expanded", "true");
    button.innerHTML = '<span aria-hidden="true">⌄</span>';
    heading.prepend(button);
  }
}

/** Collects all top-level block elements in reading order (supporting both flat and chunked articles). */
function topLevelBlocks(article: HTMLElement): HTMLElement[] {
  const blocks: HTMLElement[] = [];
  for (const child of Array.from(article.children)) {
    if (child.classList.contains("md-chunk")) {
      for (const nested of Array.from(child.children)) blocks.push(nested as HTMLElement);
    } else {
      blocks.push(child as HTMLElement);
    }
  }
  return blocks;
}

/** Indexes fragment targets (`id` and `a[name]`) inside `container` for O(1) scroll and anchor lookup. */
export function indexFragmentTargets(container: ParentNode, targetMap: Map<string, HTMLElement>): void {
  for (const element of container.querySelectorAll<HTMLElement>("[id], a[name]")) {
    if (element.id && !targetMap.has(element.id)) targetMap.set(element.id, element);
    const name = element.getAttribute("name");
    if (name && !targetMap.has(name)) targetMap.set(name, element);
  }
}

export function applyFoldVisibility(article: HTMLElement): void {
  const collapsedLevels: number[] = [];
  for (const element of topLevelBlocks(article)) {
    if (isHeadingElement(element)) {
      const level = headingDepth(element);
      while (collapsedLevels.length > 0 && collapsedLevels[collapsedLevels.length - 1] >= level) {
        collapsedLevels.pop();
      }
      element.hidden = collapsedLevels.length > 0;
      const button = element.querySelector<HTMLButtonElement>(":scope > .heading-fold");
      const collapsed = element.dataset.collapsed === "true";
      button?.setAttribute("aria-expanded", String(!collapsed));
      if (collapsed) collapsedLevels.push(level);
    } else {
      element.hidden = collapsedLevels.length > 0;
    }
  }
}

function collectPendingImages(container: ParentNode, currentPath: string) {
  return Array.from(container.querySelectorAll<HTMLImageElement>("img"))
    .map((image) => ({ image, source: image.dataset.localSource ?? image.getAttribute("src") ?? "" }))
    .filter(
      ({ image, source }) =>
        isRelativeImageSource(source) &&
        (image.dataset.localSource !== source || image.dataset.localPath !== currentPath),
    );
}

function markImageError(image: HTMLImageElement, message: string): void {
  image.removeAttribute("src");
  image.classList.remove("local-image-loading");
  image.classList.add("local-image-error");
  image.title = message;
}

export async function resolveLocalImagesIn(
  container: ParentNode,
  currentPath: string,
  isCurrent: () => boolean,
): Promise<void> {
  // A <picture> source wins over its <img>, but a relative one cannot load
  // from the app origin; dropping it lets the resolved <img> show instead.
  for (const source of container.querySelectorAll<HTMLSourceElement>("picture > source[srcset]")) {
    const candidate = source.getAttribute("srcset")?.trim().split(/\s+/)[0] ?? "";
    if (isRelativeImageSource(candidate)) source.remove();
  }
  if (!currentPath) return;
  const pending = collectPendingImages(container, currentPath);
  if (pending.length === 0) return;

  for (const { image, source } of pending) {
    image.dataset.localSource = source;
    image.dataset.localPath = currentPath;
    image.removeAttribute("src");
    image.classList.add("local-image-loading");
  }

  try {
    const payloads = await readLocalImages(currentPath, pending.map(({ source }) => source));
    const bySource = new Map(payloads.map((payload) => [payload.source, payload]));
    for (const { image, source } of pending) {
      if (!image.isConnected || !isCurrent() || image.dataset.localPath !== currentPath || image.dataset.localSource !== source) continue;
      const payload = bySource.get(source);
      image.classList.remove("local-image-loading");
      if (payload?.dataUrl) {
        image.src = payload.dataUrl;
        image.title = payload.path ?? source;
        image.classList.remove("local-image-error");
      } else {
        markImageError(image, payload?.error ?? "Lokales Bild konnte nicht geladen werden.");
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    for (const { image, source } of pending) {
      if (!image.isConnected || !isCurrent() || image.dataset.localPath !== currentPath || image.dataset.localSource !== source) continue;
      markImageError(image, message);
    }
  }
}
