import type { PointerEvent as ReactPointerEvent } from "react";

/* Only the focused tile follows a pointer. D-pad focus needs no layout reads. */
const pointerAt = new WeakMap<HTMLElement, { x: number; y: number }>();
const tiltFrame = new WeakMap<HTMLElement, number>();
const TILT_DEG = 4;
const SHIFT_PX = 2.5;

export function motionReduced(element: HTMLElement) {
  return (
    element.closest<HTMLElement>(".echo-tv")?.dataset.reduceMotion === "true" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    window.matchMedia("(forced-colors: active), (update: slow)").matches
  );
}

export function trackTilt(button: HTMLElement, x: number, y: number) {
  pointerAt.set(button, { x, y });
  if (tiltFrame.has(button)) return;
  tiltFrame.set(
    button,
    requestAnimationFrame(() => {
      tiltFrame.delete(button);
      const point = pointerAt.get(button);
      if (!point || document.activeElement !== button || !button.hasAttribute("data-pointer"))
        return;
      const surface = button.firstElementChild;
      const box = button.getBoundingClientRect();
      const width =
        (surface instanceof HTMLElement && surface.offsetWidth) || box.width;
      const height =
        (surface instanceof HTMLElement && surface.offsetHeight) || box.height;
      if (!width || !height) return;
      const clamp = (value: number) => Math.min(1, Math.max(0, value));
      const px = clamp((point.x - box.left) / width);
      const py = clamp((point.y - box.top) / height);
      const nx = px * 2 - 1,
        ny = py * 2 - 1;
      const style = button.style;
      style.setProperty("--tv-tilt-x", (-ny * TILT_DEG).toFixed(2));
      style.setProperty("--tv-tilt-y", (nx * TILT_DEG).toFixed(2));
      style.setProperty("--tv-shift-x", (-nx * SHIFT_PX).toFixed(2));
      style.setProperty("--tv-shift-y", (-ny * SHIFT_PX).toFixed(2));
    }),
  );
}

export function resetTilt(button: HTMLElement) {
  const frame = tiltFrame.get(button);
  if (frame !== undefined) cancelAnimationFrame(frame);
  tiltFrame.delete(button);
  pointerAt.delete(button);
  button.removeAttribute("data-pointer");
  for (const name of [
    "--tv-tilt-x",
    "--tv-tilt-y",
    "--tv-shift-x",
    "--tv-shift-y",
  ])
    button.style.removeProperty(name);
}

export function pointTile(event: ReactPointerEvent<HTMLButtonElement>) {
  if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
  const button = event.currentTarget;
  // A stationary cursor can emit moves while a D-pad scrolls the launcher.
  if (document.activeElement !== button) {
    if (!event.movementX && !event.movementY) return;
    button.focus({ preventScroll: true });
  }
  if (motionReduced(button)) {
    if (button.hasAttribute("data-pointer")) resetTilt(button);
    return;
  }
  if (!button.hasAttribute("data-pointer")) button.setAttribute("data-pointer", "");
  trackTilt(button, event.clientX, event.clientY);
}
