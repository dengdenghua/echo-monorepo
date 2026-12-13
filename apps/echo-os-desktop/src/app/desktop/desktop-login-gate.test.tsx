// @vitest-environment-options { "url": "http://127.0.0.1:13000/" }
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Navigate, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { getToken } from "@/core/auth/api";
import { AuthProvider, useAuth } from "@/providers/AuthProvider";
import { renderWithProviders } from "@/test/harness";
import { usesDesktopOwnerLogin } from "./desktop-login-gate";
import { DesktopShellPage } from "./page";

const backend = "http://127.0.0.1:18000";
const marker = document.createElement("meta");
const desktopOwnerLogin = vi.fn();

beforeEach(() => {
  marker.name = "echo-desktop";
  marker.content = "managed";
  document.head.append(marker);
  desktopOwnerLogin.mockReset();
  vi.stubGlobal("echo", {
    isEchoShell: true,
    backendBaseURL: backend,
    auth: { desktopOwnerLogin },
  });
});

afterEach(() => {
  marker.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("requires an enabled main login and a packaged local shell without appliance authentication", () => {
  expect(usesDesktopOwnerLogin(false, true)).toBe(true);
  expect(usesDesktopOwnerLogin(true, true)).toBe(false);
  expect(usesDesktopOwnerLogin(null, true)).toBe(false);
  expect(usesDesktopOwnerLogin(false, false)).toBe(false);
  expect(usesDesktopOwnerLogin(false, undefined)).toBe(false);
  marker.remove();
  expect(usesDesktopOwnerLogin(false, true)).toBe(false);
});

it.each(["", "http://127.0.0.1:65536", "http://127.0.0.1.example.test:8000"])(
  "refuses an unmanaged backend %s",
  (url) => {
    window.echo!.backendBaseURL = url;
    expect(usesDesktopOwnerLogin(false, true)).toBe(false);
  },
);

function SignedIn() {
  const { user, logout } = useAuth();
  if (!user) return <Navigate to="/desktop?returnTo=/tv" replace />;
  return <button onClick={() => void logout()}>{user.actor_id}</button>;
}

it("enters the requested route only after explicit owner sign-in and stays signed out after logout", async () => {
  // The API client skips session storage in test mode.
  vi.stubEnv("MODE", "production");
  const owner = {
    user_id: "local:owner",
    actor_id: "local:owner",
    username: "owner",
  };
  const user = userEvent.setup();
  desktopOwnerLogin
    .mockResolvedValueOnce({ ok: false, reason: "forbidden" })
    .mockResolvedValueOnce({ ok: true, user: owner, access_token: "fixture" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      if (input === backend + "/api/auth/status") {
        return Response.json({
          enabled: true,
          allow_registration: false,
          credential_present: false,
        });
      }
      if (input === backend + "/api/auth/me") return Response.json(owner);
      if (input === backend + "/api/auth/logout")
        return new Response(null, { status: 204 });
      if (input === "/api/appliance/auth/status")
        return new Response(null, { status: 404 });
      throw new Error("Unexpected test request");
    }),
  );
  renderWithProviders(
    <AuthProvider>
      <Routes>
        <Route path="/desktop" element={<DesktopShellPage />} />
        <Route path="/tv" element={<SignedIn />} />
      </Routes>
    </AuthProvider>,
    { initialRoute: "/desktop?returnTo=/tv" },
  );
  const button = await screen.findByTestId("desktop-owner-login");
  expect(desktopOwnerLogin).not.toHaveBeenCalled();
  await user.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent("Login failed");
  expect(getToken()).toBeFalsy();
  await user.click(button);
  const signOut = await screen.findByRole("button", { name: "local:owner" });
  expect(getToken()).toBe("fixture");
  expect(sessionStorage.getItem("echo_desktop_owner_sign_in")).toBe("explicit");
  await user.click(signOut);
  expect(await screen.findByTestId("desktop-owner-login")).toBeEnabled();
  expect(getToken()).toBeFalsy();
  expect(sessionStorage.getItem("echo_desktop_owner_sign_in")).toBeNull();
  expect(desktopOwnerLogin).toHaveBeenCalledTimes(2);
});
