import { describe, expect, it } from "vitest";

import { isPackagedShell } from "./backend-bootstrap-overlay";

describe("isPackagedShell", () => {
  it("recognizes the secure packaged desktop protocol", () => {
    expect(
      isPackagedShell({
        location: { protocol: "echo-app:" },
        echo: { isElectron: true },
      }),
    ).toBe(true);
    expect(
      isPackagedShell({
        location: { protocol: "app:" },
        echo: { isEchoShell: true },
      }),
    ).toBe(true);
  });

  it("requires both the Echo Shell bridge and the managed loopback page", () => {
    const page = document.implementation.createHTMLDocument();
    const shell = {
      location: new URL("http://127.0.0.1:13310/"),
      document: page,
      echo: { isEchoShell: true },
    };
    expect(isPackagedShell(shell)).toBe(false);
    const marker = page.createElement("meta");
    marker.name = "echo-desktop";
    marker.content = "development";
    page.head.append(marker);
    expect(isPackagedShell(shell)).toBe(false);
    marker.content = "managed";
    expect(isPackagedShell(shell)).toBe(true);
    expect(isPackagedShell({ ...shell, echo: undefined })).toBe(false);
    expect(isPackagedShell({ ...shell, echo: { isElectron: true } })).toBe(false);
  });

  it.each([
    "http://localhost:13310/",
    "http://127.0.0.1.example.test/",
    "https://127.0.0.1:13310/",
  ])("rejects a managed marker on %s", (url) => {
    const page = document.implementation.createHTMLDocument();
    page.head.innerHTML = '<meta name="echo-desktop" content="managed">';
    expect(
      isPackagedShell({
        location: new URL(url),
        document: page,
        echo: { isEchoShell: true },
      }),
    ).toBe(false);
  });

  it("rejects legacy file URLs and ordinary web sessions", () => {
    expect(
      isPackagedShell({
        location: { protocol: "file:" },
        echo: { isElectron: true },
      }),
    ).toBe(false);
    expect(
      isPackagedShell({
        location: { protocol: "http:" },
        echo: { isElectron: false },
      }),
    ).toBe(false);
  });
});
