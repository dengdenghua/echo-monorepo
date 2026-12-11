import { describe, expect, it } from "vitest";

import {
  hotspotModelConfig,
  hotspotOpenCodeConfig,
  hotspotSshTunnelCommand,
  parseHotspotInvitationText,
} from "./hotspot-config";

describe("hotspot-config helpers", () => {
  it("builds SSH tunnel command and rejects out-of-range ports", () => {
    expect(hotspotSshTunnelCommand(18322, 8322, "alice@devbox")).toBe(
      "ssh -N -L 18322:127.0.0.1:8322 alice@devbox",
    );
    expect(() => hotspotSshTunnelCommand(0)).toThrow("1 到 65535");
    expect(() => hotspotSshTunnelCommand(18322, 70000)).toThrow("1 到 65535");
    expect(hotspotModelConfig(18322)).toContain("127.0.0.1:18322/v1");
    expect(hotspotOpenCodeConfig(18322, "gpt-5.4")).toContain("echo_hotspot/gpt-5.4");
  });

  it("parses JSON invitation bundles and key-value text snippets", () => {
    const parsedJson = parseHotspotInvitationText(
      JSON.stringify({
        id: "m1",
        label: "同事乙",
        token: "secret-tok",
        base_url: "http://127.0.0.1:18322/v1",
        task_url: "http://127.0.0.1:8322/members/m1",
      }),
    );
    expect(parsedJson).toEqual({
      baseUrl: "http://127.0.0.1:18322/v1",
      token: "secret-tok",
      taskUrl: "http://127.0.0.1:8322/members/m1",
      label: "同事乙",
    });

    const parsedText = parseHotspotInvitationText(
      "模型地址: https://example.com/v1\n访问凭证: invite-123",
    );
    expect(parsedText).toEqual({
      baseUrl: "https://example.com/v1",
      token: "invite-123",
    });

    expect(parseHotspotInvitationText("not valid invitation")).toBeNull();
  });
});
