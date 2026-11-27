import { describe, expect, it } from "vitest";

import { safeHttpUrl, safeIframeSrc } from "./safe-url";

describe("safeHttpUrl", () => {
  it("allows http and https URLs without credentials", () => {
    expect(safeHttpUrl("https://example.com/docs?q=1#top")).toBe(
      "https://example.com/docs?q=1#top",
    );
    expect(safeHttpUrl("  http://127.0.0.1:8080/status  ")).toBe(
      "http://127.0.0.1:8080/status",
    );
  });

  it("rejects unsafe schemes, relative URLs, and embedded credentials", () => {
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeHttpUrl("vbscript:msgbox(1)")).toBeNull();
    expect(safeHttpUrl("file:///etc/passwd")).toBeNull();
    expect(safeHttpUrl("/relative/path")).toBeNull();
    expect(safeHttpUrl("https://user:pass@example.com/")).toBeNull();
    expect(safeHttpUrl("")).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });
});

describe("safeIframeSrc", () => {
  it("allows same-origin relative paths, blob URLs, and http/https URLs", () => {
    expect(safeIframeSrc("/api/files/sample.pdf")).toBe(
      "/api/files/sample.pdf",
    );
    expect(safeIframeSrc("blob:http://127.0.0.1:13319/abc-123")).toBe(
      "blob:http://127.0.0.1:13319/abc-123",
    );
    expect(safeIframeSrc("https://docs.example.com/manual.pdf")).toBe(
      "https://docs.example.com/manual.pdf",
    );
    expect(safeIframeSrc("http://127.0.0.1:8188")).toBe(
      "http://127.0.0.1:8188",
    );
  });

  it("rejects protocol-relative URLs, embedded credentials, and dangerous schemes", () => {
    expect(safeIframeSrc("//evil.example/payload.html")).toBeNull();
    expect(safeIframeSrc("javascript:alert(1)")).toBeNull();
    expect(safeIframeSrc("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeIframeSrc("vbscript:msgbox(1)")).toBeNull();
    expect(safeIframeSrc("file:///C:/Windows/win.ini")).toBeNull();
    expect(safeIframeSrc("https://user:pass@example.com/a.pdf")).toBeNull();
    expect(safeIframeSrc("   ")).toBeNull();
  });
});
