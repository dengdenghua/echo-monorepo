import { useEffect } from "react";

import { SkydiveMiniPill } from "./skydive-mini-pill";

/**
 * Frameless transparent host route (`#/voice-pill`) rendered inside Echo Shell's
 * standalone always-on-top floating window so the Skydive voice pill hovers
 * across every desktop application.
 */
export function SkydiveMiniWindowPage() {
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlBg = html.style.background;
    const prevBodyBg = body.style.background;
    html.style.background = "transparent";
    body.style.background = "transparent";
    return () => {
      html.style.background = prevHtmlBg;
      body.style.background = prevBodyBg;
    };
  }, []);

  return (
    <main
      data-testid="skydive-mini-window-page"
      className="flex h-screen w-screen items-center justify-center bg-transparent p-3"
    >
      <SkydiveMiniPill standalone />
    </main>
  );
}

export default SkydiveMiniWindowPage;
