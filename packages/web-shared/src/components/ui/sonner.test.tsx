import { act, render, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { expect, it, vi } from "vitest";

import { Toaster } from "./sonner";

it("mounts toasts on <body>, outside the #root stacking context", async () => {
  const root = document.createElement("div");
  root.id = "root";
  document.body.appendChild(root);
  const { unmount } = render(<Toaster />, { container: root });

  act(() => {
    toast("saved");
  });

  const toaster = await new Promise<Element | null>((resolve) =>
    setTimeout(
      () => resolve(document.querySelector("[data-sonner-toaster]")),
      0,
    ),
  );
  expect(toaster).not.toBeNull();
  expect(root.contains(toaster)).toBe(false);

  unmount();
  root.remove();
});

it("adapts to #/tv dark surface and dismisses active toasts when crossing routes", async () => {
  const dismissSpy = vi.spyOn(toast, "dismiss");
  window.location.hash = "#/tv";
  const { unmount } = render(<Toaster />);

  try {
    await waitFor(() => {
      const toaster = document.querySelector("[data-sonner-toaster]");
      expect(toaster).toHaveAttribute("data-sonner-theme", "dark");
    });

    act(() => {
      window.location.hash = "#/desktop";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });

    expect(dismissSpy).toHaveBeenCalled();
    await waitFor(() => {
      const toaster = document.querySelector("[data-sonner-toaster]");
      expect(toaster).toHaveAttribute("data-sonner-theme", "light");
    });
  } finally {
    dismissSpy.mockRestore();
    window.location.hash = "";
    unmount();
  }
});
