import { describe, expect, it } from "vitest";

import { tokenizeStreamingCode } from "./code-streaming-highlight";

describe("tokenizeStreamingCode", () => {
  it("highlights TypeScript keywords, strings, numbers, functions, types, and comments", () => {
    const src = `// greet user\nexport async function greet(name: User): Promise<number> {\n  const msg = "hi";\n  return 42;\n}`;
    const tokens = tokenizeStreamingCode(src, "ts");
    expect(tokens.map((t) => t.text).join("")).toBe(src);
    expect(tokens.some((t) => t.kind === "comment" && t.text.includes("greet user"))).toBe(true);
    expect(tokens.some((t) => t.kind === "keyword" && t.text === "async")).toBe(true);
    expect(tokens.some((t) => t.kind === "function" && t.text === "greet")).toBe(true);
    expect(tokens.some((t) => t.kind === "type" && t.text === "User")).toBe(true);
    expect(tokens.some((t) => t.kind === "string" && t.text === '"hi"')).toBe(true);
    expect(tokens.some((t) => t.kind === "number" && t.text === "42")).toBe(true);
  });

  it("highlights JSON object keys as property tokens and values as strings/numbers", () => {
    const src = `{"model": "echo-ai", "score": 9.6}`;
    const tokens = tokenizeStreamingCode(src, "json");
    expect(tokens.map((t) => t.text).join("")).toBe(src);
    expect(tokens.some((t) => t.kind === "property" && t.text === '"model"')).toBe(true);
    expect(tokens.some((t) => t.kind === "string" && t.text === '"echo-ai"')).toBe(true);
    expect(tokens.some((t) => t.kind === "number" && t.text === "9.6")).toBe(true);
  });

  it("highlights Python hash comments and keywords cleanly", () => {
    const src = `# compute\ndef add(a, b):\n    return a + b`;
    const tokens = tokenizeStreamingCode(src, "python");
    expect(tokens.map((t) => t.text).join("")).toBe(src);
    expect(tokens.some((t) => t.kind === "comment" && t.text === "# compute")).toBe(true);
    expect(tokens.some((t) => t.kind === "keyword" && t.text === "def")).toBe(true);
  });
});
