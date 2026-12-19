/**
 * Pointer drag and keyboard resize helpers shared by the split editor/preview
 * divider (`DocumentPane.svelte`) and multi-tab splitscreen dividers (`+page.svelte`).
 */

export function beginHorizontalResize(
  event: PointerEvent,
  container: HTMLElement | null,
  onMove: (event: PointerEvent, bounds: DOMRect) => void,
  onStateChange: (resizing: boolean) => void,
): boolean {
  if (event.button !== 0 || !container) return false;
  event.preventDefault();
  const divider = event.currentTarget as HTMLElement;
  divider.setPointerCapture(event.pointerId);
  onStateChange(true);
  const bounds = container.getBoundingClientRect();
  const move = (moveEvent: PointerEvent) => onMove(moveEvent, bounds);
  const end = () => {
    onStateChange(false);
    divider.removeEventListener("pointermove", move);
    divider.removeEventListener("pointerup", end);
    divider.removeEventListener("pointercancel", end);
  };
  divider.addEventListener("pointermove", move);
  divider.addEventListener("pointerup", end);
  divider.addEventListener("pointercancel", end);
  return true;
}

export type DividerKeyAction =
  | { kind: "delta"; delta: number }
  | { kind: "min" }
  | { kind: "max" }
  | { kind: "center" };

export function parseDividerKey(event: KeyboardEvent): DividerKeyAction | null {
  const step = event.shiftKey ? 0.1 : 0.02;
  if (event.key === "ArrowLeft") return { kind: "delta", delta: -step };
  if (event.key === "ArrowRight") return { kind: "delta", delta: step };
  if (event.key === "Home") return { kind: "min" };
  if (event.key === "End") return { kind: "max" };
  if (event.key === "Enter") return { kind: "center" };
  return null;
}
