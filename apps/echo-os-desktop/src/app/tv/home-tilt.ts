import type { PointerEvent as ReactPointerEvent } from "react";

/* tvOS-style focus: the focused tile tilts toward the pointer, a specular
   sheen follows it and the artwork counter-shifts for parallax. Values are
   written as CSS variables at most once per animation frame. */
const pointerAt = new WeakMap<HTMLElement, { x: number; y: number }>();
const tiltFrame = new WeakMap<HTMLElement, number>();
const TILT_DEG = 8;
const SHIFT_PX = 5;

export function motionReduced(element: HTMLElement) {
  return (
    element.closest<HTMLElement>(".echo-tv")?.dataset.reduceMotion === "true" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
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
      if (!point || !button.isConnected || !button.hasAttribute("data-pointer"))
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
      style.setProperty("--tv-sheen-x", `${(px * 100).toFixed(1)}%`);
      style.setProperty("--tv-sheen-y", `${(py * 100).toFixed(1)}%`);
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
    "--tv-sheen-x",
    "--tv-sheen-y",
    "--tv-shift-x",
    "--tv-shift-y",
  ])
    button.style.removeProperty(name);
}

export function pointTile(event: ReactPointerEvent<HTMLButtonElement>) {
  if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
  const button = event.currentTarget;
  // Like the tvOS focus engine, the pointer moves focus. Synthetic moves
  // (sent after scrolling) carry no movement and must not steal focus.
  if (document.activeElement !== button && (event.movementX || event.movementY))
    button.focus({ preventScroll: true });
  button.setAttribute("data-pointer", "");
  if (!motionReduced(button)) trackTilt(button, event.clientX, event.clientY);
}

export function setFocusLight(
  button: HTMLButtonElement,
  previous: EventTarget | null,
) {
  if (!(previous instanceof HTMLElement)) {
    button.style.removeProperty("--tv-light-origin");
    return;
  }
  const from = previous.getBoundingClientRect();
  const to = button.getBoundingClientRect();
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  const distance = Math.max(Math.abs(dx), Math.abs(dy), 1);
  button.style.setProperty(
    "--tv-light-origin",
    `${50 + (48 * dx) / distance}% ${50 + (48 * dy) / distance}%`,
  );
}
