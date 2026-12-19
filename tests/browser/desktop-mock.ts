import type { Page } from "@playwright/test";

function installMockBridge({ name, content }: { name: string; content: string }) {
  const TINY_PNG_BASE64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVQIW2P8z8Dwn4GBgYGJAQoAADgVAgLkOfJKAAAAAElFTkSuQmCC";
  const w = window as any;
  let sequence = 0;
  const callbacks = new Map<number, (event: unknown) => void>();
  const listeners = new Map<string, number[]>();
  const control = (w.__testNative = {
    calls: [] as any[],
    pending: {} as Record<string, (value: unknown) => void>,
    deferred: ["compile_latex", "open_full_html_preview", "download_and_install_update"],
    emit(event: string, payload: unknown) {
      for (const id of listeners.get(event) ?? []) callbacks.get(id)?.({ event, payload, id });
    },
    pendingPaths: [`C:/fixtures/${name}`] as string[],
    transferredTabs: [] as Array<{ tab: string; dropX: number | null; dropY: number | null }>,
    moveResult: { moved: true, window: "main-2", created: true } as unknown,
    dialogAnswer: undefined as string | undefined,
    sessionRestore: [] as string[],
    recovery: {} as Record<string, string>,
    documents: {} as Record<string, string>,
    writeError: "" as string,
    storeEntries: undefined as unknown,
    openDocuments(paths: string[]) { control.pendingPaths.push(...paths); control.emit("open-documents", null); },
    transferTabs(tabs: Array<{ tab: string; dropX: number | null; dropY: number | null }>) {
      control.transferredTabs.push(...tabs);
      control.emit("tabs-transferred", null);
    },
  });

  const handlers: Record<string, (args: any) => unknown> = {
    "plugin:event|listen": (args) => { listeners.set(args.event, [...(listeners.get(args.event) ?? []), args.handler]); return args.handler; },
    "plugin:event|unlisten": () => null,
    "plugin:window|close": () => { control.emit("tauri://close-requested", null); return null; },
    take_pending_document_paths: () => control.pendingPaths.splice(0),
    take_transferred_tabs: () => control.transferredTabs.splice(0),
    move_tab_to_window: () => control.moveResult,
    open_new_window: () => "main-2",
    read_document: (args) => {
      const text = control.documents[args.path] ?? content;
      return { path: args.path, name: args.path.split("/").pop(), content: text, encoding: "UTF-8", hasBom: false, lineEnding: "lf", size: text.length, lossy: false, version: "fixture-version" };
    },
    session_take_restore: () => control.sessionRestore.splice(0),
    session_read_recovery: (args) => control.recovery[args.id] ?? null,
    read_binary_document: (args) => ({
      path: args.path,
      name: args.path.split("/").pop(),
      size: 87,
      mime: args.kind === "pdf" ? "application/pdf" : "image/png",
      base64: args.kind === "pdf" ? content : TINY_PNG_BASE64,
    }),
    write_document: (args) => {
      if (control.writeError) throw control.writeError;
      return { path: args.path, size: args.content.length, version: "written-version" };
    },
    "plugin:store|load": () => 1,
    "plugin:store|set": (args) => { if (args.key === "entries") control.storeEntries = args.value; return null; },
    "plugin:store|get": (args) => (args.key === "entries" ? [control.storeEntries ?? null, control.storeEntries !== undefined] : null),
    "plugin:path|resolve_directory": () => "C:/test-profile",
    detect_latex_engines: () => [{ id: "test", label: "Mock compiler", available: true }],
    "plugin:dialog|message": (args) => control.dialogAnswer ?? args.buttons?.OkCancelCustom?.[0] ?? "Ok",
    updater_configuration: () => ({ configured: true, currentVersion: "0.1.4" }),
    check_for_update: () => ({ configured: true, currentVersion: "0.1.4", available: true, version: "0.1.5" }),
  };

  w.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback(callback: (event: unknown) => void) { callbacks.set(++sequence, callback); return sequence; },
    unregisterCallback(id: number) { callbacks.delete(id); },
    async invoke(command: string, args: any = {}) {
      control.calls.push({ command, args });
      if (control.deferred.includes(command)) return new Promise((accept) => { control.pending[command] = accept; });
      const handler = handlers[command];
      return handler ? handler(args) : null;
    },
  };
  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
}

/** Test-only IPC boundary. Never bundled into the desktop app. */
export async function mockDesktop(page: Page, name: string, content: string) {
  await page.addInitScript(installMockBridge, { name, content });
}

export function fixturePdf(pageCount: number): string {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${pageCount} /Kids [${Array.from({ length: pageCount }, (_, i) => `${i + 3} 0 R`).join(" ")}] >>`];
  for (let i = 0; i < pageCount; i++) objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << >> >>");
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((body, index) => { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${body}\nendobj\n`; });
  const start = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return btoa(pdf);
}
