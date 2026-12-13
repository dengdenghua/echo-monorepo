import { afterEach, describe, expect, test, vi } from "vitest";

import { apiGet } from "@/core/api/request";
import { _writeToken } from "@/core/auth/api";

import {
  getBackendBaseURL,
  getBackendTransportBaseURL,
  getBackendWebSocketBaseURL,
  getControlPlaneBaseURL,
  getEchoBaseURL,
  getPublicAssetURL,
} from ".";

const ORIGINAL_LOCATION = window.location;

function setLocation(url: string) {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: new URL(url),
  });
}

describe("backend base URL resolution", () => {
  afterEach(() => {
    window.sessionStorage.clear();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: ORIGINAL_LOCATION,
    });
    delete window.echo;
  });

  test("uses Vite proxy-relative URLs in dev mode by default", () => {
    setLocation("http://localhost:3000/#/workspace/agents");

    expect(getBackendBaseURL()).toBe("");
    expect(getControlPlaneBaseURL()).toBe("");
    expect(getEchoBaseURL()).toBe("/api");
    expect(getBackendWebSocketBaseURL()).toBe("ws://localhost:3000");
  });

  test("keeps authenticated control-plane requests on the current loopback origin", () => {
    setLocation("http://127.0.0.1:3000/#/workspace/agents");

    expect(getBackendBaseURL()).toBe("");
    expect(getControlPlaneBaseURL()).toBe("");
  });

  test.each([
    "https://echo.example/?echoBackend=https://other.example#/workspace",
    "https://echo.example/#/tv?echoBackend=http://127.0.0.1:8000",
    "https://echo.example/#/tv",
    "http://127.0.0.1:15743/receiver/#/tv?echoBackend=http://localhost:8310",
  ])("keeps production Web sessions on the serving origin at %s", (url) => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_BACKEND_BASE_URL", "");
    vi.stubEnv("VITE_ECHO_BASE_URL", "");
    setLocation(url);
    window.sessionStorage.setItem("echoBackend", "https://cached.example");

    expect(getBackendBaseURL()).toBe("");
    expect(getControlPlaneBaseURL()).toBe("");
    expect(getEchoBaseURL()).toBe("/api");
    expect(getBackendTransportBaseURL()).toBe("");
    expect(getBackendWebSocketBaseURL()).toBe(
      window.location.origin.replace(/^http/, "ws"),
    );
    expect(window.sessionStorage.getItem("echoBackend")).toBe("https://cached.example");
  });

  test("uses the production Web build configuration despite runtime overrides", () => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_BACKEND_BASE_URL", "https://gateway.example/v2/");
    vi.stubEnv("VITE_ECHO_BASE_URL", "/configured-api/");
    setLocation("https://echo.example/?echoBackend=https://other.example");
    window.sessionStorage.setItem("echoBackend", "http://127.0.0.1:8000");
    window.echo = { isElectron: false, backendBaseURL: "https://untrusted.example" };

    expect(getBackendBaseURL()).toBe("https://gateway.example/v2");
    expect(getControlPlaneBaseURL()).toBe("https://gateway.example/v2");
    expect(getBackendWebSocketBaseURL()).toBe("wss://gateway.example/v2");
    expect(getEchoBaseURL()).toBe("https://echo.example/configured-api");
  });

  test("keeps authenticated inbox refreshes on the original production service", async () => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("MODE", "production");
    vi.stubEnv("VITE_BACKEND_BASE_URL", "");
    setLocation("https://echo.example/#/tv");
    _writeToken("synthetic-session", { actor_id: "local:owner" });
    const fetchInbox = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ items: [] }),
    );
    vi.stubGlobal("fetch", fetchInbox);
    const inbox = "/api/comparison-handoffs/inbox";

    await apiGet(inbox);
    window.sessionStorage.setItem("echoBackend", "https://other.example");
    setLocation("https://echo.example/#/tv?echoBackend=https://another.example");
    await apiGet(inbox);

    expect(fetchInbox).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetchInbox.mock.calls) {
      expect(url).toBe(inbox);
      expect(new Headers(init.headers).get("Authorization")).toBe("Bearer synthetic-session");
    }
  });

  test.each([
    "https://other.example",
    "http://localhost.example:8310",
    "http://127.0.0.1:8000/path",
    "http://127.0.0.1:8000/?redirect=1",
    "http://localhost:8310/?",
    "http://localhost:8310/#",
    "http://user@localhost:8310",
    "http://0.0.0.0:8310",
    "file:///example",
  ])("rejects a non-local or malformed dev override in URL and cache: %s", (value) => {
    setLocation("http://localhost:3000/?echoBackend=" + encodeURIComponent(value));
    expect(getBackendBaseURL()).toBe("");
    expect(window.sessionStorage.getItem("echoBackend")).toBeNull();

    setLocation("http://localhost:3000/#/tv");
    window.sessionStorage.setItem("echoBackend", value);
    expect(getEchoBaseURL()).toBe("/api");
    expect(getBackendWebSocketBaseURL()).toBe("ws://localhost:3000");
    expect(window.sessionStorage.getItem("echoBackend")).toBeNull();
  });

  test("allows cached IPv6 loopback debugging only on a local dev page", () => {
    window.sessionStorage.setItem("echoBackend", "https://[::1]:8443/");
    setLocation("https://dev.example/#/tv?echoBackend=http://localhost:8000");
    expect(getBackendBaseURL()).toBe("");
    setLocation("http://[::1]:3000/#/tv");
    expect(getBackendBaseURL()).toBe("https://[::1]:8443");
    expect(getBackendWebSocketBaseURL()).toBe("wss://[::1]:8443");
  });

  test("lets runtime backend query param override dev proxy defaults", () => {
    setLocation(
      "http://localhost:3000/?echoBackend=http%3A%2F%2F127.0.0.1%3A8000%2F#/workspace/realtime/new",
    );

    expect(getBackendBaseURL()).toBe("http://127.0.0.1:8000");
    expect(getControlPlaneBaseURL()).toBe("http://127.0.0.1:8000");
    expect(getEchoBaseURL()).toBe("http://127.0.0.1:8000/api");
    expect(window.sessionStorage.getItem("echoBackend")).toBe(
      "http://127.0.0.1:8000",
    );
  });

  test("reads runtime backend query param from hash-router routes", () => {
    setLocation(
      "http://localhost:3000/#/workspace/realtime/new?echoBackend=http%3A%2F%2Flocalhost%3A8001%2F",
    );

    expect(getBackendBaseURL()).toBe("http://localhost:8001");
    expect(getEchoBaseURL()).toBe("http://localhost:8001/api");
    expect(window.sessionStorage.getItem("echoBackend")).toBe(
      "http://localhost:8001",
    );
  });

  test("prefers shell query runtime backend over hash route query", () => {
    setLocation(
      "http://localhost:3000/?echoBackend=http%3A%2F%2F127.0.0.1%3A8000%2F#/workspace/realtime/new?echoBackend=http%3A%2F%2Flocalhost%3A8001",
    );

    expect(getBackendBaseURL()).toBe("http://127.0.0.1:8000");
    expect(getEchoBaseURL()).toBe("http://127.0.0.1:8000/api");
  });

  test("lets Electron-injected runtime backend override dev proxy defaults", () => {
    setLocation("http://localhost:3000/?echoBackend=http://localhost:8000#/workspace/realtime/new");
    window.sessionStorage.setItem("echoBackend", "http://localhost:8111");
    window.echo = {
      backendBaseURL: "http://127.0.0.1:8765/",
      isElectron: true,
    };

    expect(getBackendBaseURL()).toBe("http://127.0.0.1:8765");
    expect(getBackendTransportBaseURL()).toBe("http://127.0.0.1:8765");
    expect(getBackendWebSocketBaseURL()).toBe("ws://127.0.0.1:8765");
    expect(getEchoBaseURL()).toBe("http://127.0.0.1:8765/api");
    expect(window.sessionStorage.getItem("echoBackend")).toBe("http://localhost:8111");
  });

  test("ignores URL and cache when Electron has no usable IPC address", () => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_BACKEND_BASE_URL", "https://build.example");
    setLocation("http://localhost:3000/#/tv?echoBackend=http://localhost:8000");
    window.echo = { isElectron: true, backendBaseURL: "javascript:alert(1)" };
    window.sessionStorage.setItem("echoBackend", "http://localhost:8111");
    expect(getBackendBaseURL()).toBe("");
    expect(getBackendWebSocketBaseURL()).toBe("");
    expect(getEchoBaseURL()).toBe("/api");
  });

  test("keeps packaged Electron HTTP on its app origin and WebSockets on loopback", () => {
    setLocation(
      "echo-app://app/index.html?echoBackend=http%3A%2F%2Fevil.example#/workspace/realtime/new",
    );
    window.echo = {
      backendBaseURL: "http://127.0.0.1:8765/",
      isElectron: true,
    };

    expect(getBackendBaseURL()).toBe("");
    expect(getEchoBaseURL()).toBe("/api");
    expect(getBackendTransportBaseURL()).toBe("http://127.0.0.1:8765");
    expect(getBackendWebSocketBaseURL()).toBe("ws://127.0.0.1:8765");
  });

  test.each([
    "app://app/index.html?echoBackend=https://elsewhere.example",
    "app://app/#/workspace/realtime/new?echoBackend=https://elsewhere.example",
    "app://app/index.html",
  ])("pins every Echo Shell transport to its IPC address at %s", (url) => {
    setLocation(url);
    window.sessionStorage.setItem("echoBackend", "https://cached.example");
    window.echo = { isEchoShell: true, isElectron: false, backendBaseURL: "http://127.0.0.1:8365/" };
    expect(getBackendBaseURL()).toBe("http://127.0.0.1:8365");
    expect(getControlPlaneBaseURL()).toBe("http://127.0.0.1:8365");
    expect(getBackendTransportBaseURL()).toBe("http://127.0.0.1:8365");
    expect(getBackendWebSocketBaseURL()).toBe("ws://127.0.0.1:8365");
    expect(getEchoBaseURL()).toBe("http://127.0.0.1:8365/api");
    expect(window.sessionStorage.getItem("echoBackend")).toBe("https://cached.example");
  });

  test("honors a remote address explicitly configured by Echo Shell", () => {
    setLocation("app://app/#/?echoBackend=http://127.0.0.1:8000");
    window.echo = { isEchoShell: true, isElectron: false, backendBaseURL: "https://managed.example/" };
    expect(getEchoBaseURL()).toBe("https://managed.example/api");
    expect(getBackendWebSocketBaseURL()).toBe("wss://managed.example");
  });

  test.each(["", "javascript:alert(1)"])("never falls back to another server for a bad Shell address %s", (backendBaseURL) => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_BACKEND_BASE_URL", "https://build.example");
    vi.stubEnv("VITE_ECHO_BASE_URL", "https://build.example/api");
    setLocation("app://app/index.html?echoBackend=http://elsewhere.example");
    window.sessionStorage.setItem("echoBackend", "https://cached.example");
    window.echo = { isEchoShell: true, isElectron: false, backendBaseURL };
    expect(getBackendBaseURL()).toBe("");
    expect(getControlPlaneBaseURL()).toBe("");
    expect(getBackendTransportBaseURL()).toBe("");
    expect(getBackendWebSocketBaseURL()).toBe("");
    expect(getEchoBaseURL()).toBe("/api");
  });

  test("uses the verified dev launcher's same-origin API proxy and its separate socket address", () => {
    setLocation("http://127.0.0.1:13310/?echoBackend=http://localhost:8080#/workspace/design");
    window.echo = { isElectron: true, useDevApiProxy: true, backendBaseURL: "http://127.0.0.1:18310" };
    expect(getBackendBaseURL()).toBe("");
    expect(getControlPlaneBaseURL()).toBe("");
    expect(getEchoBaseURL()).toBe("/api");
    expect(getBackendWebSocketBaseURL()).toBe("ws://127.0.0.1:18310");
  });

  test("resolves bundled community assets through Vite's public base", () => {
    expect(getPublicAssetURL("/community/memory-video(1).jpg")).toBe(
      "/community/memory-video(1).jpg",
    );
  });

  test("rejects unsafe runtime backend protocols", () => {
    setLocation(
      "http://localhost:3000/?echoBackend=javascript%3Aalert%281%29#/workspace/agents",
    );

    expect(getBackendBaseURL()).toBe("");
    expect(getEchoBaseURL()).toBe("/api");
    expect(window.sessionStorage.getItem("echoBackend")).toBeNull();
  });
});
