import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { reportReceiverLink } from "./report-receiver";

const originalLocation = window.location;
function visit(url: string) {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: new URL(url),
  });
}

beforeEach(() => {
  vi.stubEnv("DEV", false);
  vi.stubEnv("VITE_BACKEND_BASE_URL", "");
});

afterEach(() => {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: originalLocation,
  });
  delete window.echo;
  vi.unstubAllEnvs();
});

it.each([
  ["https://echo.example/", "https://echo.example/", false],
  ["https://echo.example:8443/index.html", "https://echo.example:8443/", false],
  ["https://echo.example/ui/index.html", "https://echo.example/ui/", false],
  ["http://localhost:15743/ui/", "http://localhost:15743/ui/", true],
  [
    "http://127.0.0.1:15743/receiver/index.html",
    "http://127.0.0.1:15743/receiver/",
    true,
  ],
  ["https://[::1]:8111/", "https://[::1]:8111/", true],
] as const)(
  "shares only the public receiver entry for %s",
  (source, root, local) => {
    visit(
      source +
        "?access_token=fixture&echoBackend=https://other.example#/workspace/private?code=ABCD1234ABCD",
    );
    window.sessionStorage.setItem("echoBackend", "https://cached.example");
    expect(reportReceiverLink()).toEqual({
      url: root + "#/receive-report",
      local,
    });
  },
);

it.each([
  "http://echo.example/",
  "http://localhost.example/",
  "http://192.168.1.20/",
  "http://0.0.0.0/",
  "https://user:fixture@echo.example/",
  "https://echo.example/workspace/private/",
  "https://echo.example/ui/private/index.html",
  "file:///index.html",
  "echo-app://app/index.html",
])("does not advertise a receiver at %s", (url) => {
  visit(url);
  expect(reportReceiverLink()).toBeNull();
});

it.each(["electron", "shell"])(
  "hides the private %s renderer address",
  (bridge) => {
    visit("http://127.0.0.1:45231/index.html#/workspace");
    window.echo = {
      isElectron: bridge === "electron",
      isEchoShell: bridge === "shell",
      backendBaseURL: window.location.origin,
    };
    expect(reportReceiverLink()).toBeNull();
  },
);

it("does not advertise a URL that would select another backend", () => {
  visit("https://echo.example/ui/");
  vi.stubEnv("VITE_BACKEND_BASE_URL", "https://gateway.example/");
  expect(reportReceiverLink()).toBeNull();
  vi.stubEnv("VITE_BACKEND_BASE_URL", "https://echo.example/");
  expect(reportReceiverLink()?.url).toBe(
    "https://echo.example/ui/#/receive-report",
  );
  vi.stubEnv("DEV", true);
  visit("http://localhost:3000/?echoBackend=http://localhost:8310");
  expect(reportReceiverLink()).toBeNull();
});
