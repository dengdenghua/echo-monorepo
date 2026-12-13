/**
 * Fast, synchronous, zero-dependency lexical syntax highlighter for streaming
 * code blocks. Keeps exact <pre><code> geometry identical to Shiki so the
 * stream -> settled swap has zero height or width jump while giving instant
 * live syntax colors during token generation.
 */

export type StreamTokenKind =
  | "plain"
  | "keyword"
  | "string"
  | "comment"
  | "number"
  | "type"
  | "function"
  | "property"
  | "tag";

export interface StreamCodeToken {
  kind: StreamTokenKind;
  text: string;
}

const MAX_HIGHLIGHT_CHARS = 24_000;

const COMMON_KEYWORDS = new Set([
  "abstract",
  "as",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "data",
  "def",
  "default",
  "defer",
  "del",
  "delete",
  "do",
  "elif",
  "else",
  "enum",
  "except",
  "export",
  "extends",
  "false",
  "final",
  "finally",
  "fn",
  "for",
  "from",
  "fun",
  "func",
  "function",
  "go",
  "if",
  "impl",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "internal",
  "is",
  "lambda",
  "let",
  "match",
  "mut",
  "namespace",
  "new",
  "nil",
  "None",
  "null",
  "object",
  "of",
  "override",
  "package",
  "pass",
  "private",
  "protected",
  "pub",
  "public",
  "raise",
  "readonly",
  "return",
  "sealed",
  "select",
  "self",
  "static",
  "struct",
  "super",
  "suspend",
  "switch",
  "this",
  "throw",
  "throws",
  "trait",
  "true",
  "True",
  "False",
  "try",
  "type",
  "typeof",
  "undefined",
  "use",
  "val",
  "var",
  "void",
  "when",
  "where",
  "while",
  "with",
  "yield",
]);

const SQL_KEYWORDS = new Set([
  "select",
  "from",
  "where",
  "join",
  "left",
  "right",
  "inner",
  "outer",
  "on",
  "group",
  "by",
  "order",
  "limit",
  "offset",
  "insert",
  "into",
  "values",
  "update",
  "set",
  "delete",
  "create",
  "table",
  "index",
  "alter",
  "drop",
  "as",
  "and",
  "or",
  "not",
  "null",
  "is",
  "in",
  "distinct",
  "having",
  "union",
  "all",
  "case",
  "when",
  "then",
  "else",
  "end",
  "with",
]);

const HASH_COMMENT_LANGS = new Set([
  "py",
  "python",
  "sh",
  "bash",
  "zsh",
  "shell",
  "yaml",
  "yml",
  "toml",
  "rb",
  "ruby",
  "r",
  "perl",
  "dockerfile",
  "makefile",
  "ini",
]);

const MARKUP_LANGS = new Set(["html", "htm", "xml", "svg"]);

function isIdentStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    ch === "_" ||
    ch === "$"
  );
}

function isIdentPart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return isIdentStart(ch) || (code >= 48 && code <= 57);
}

function isDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 48 && code <= 57;
}

function pushToken(
  tokens: StreamCodeToken[],
  kind: StreamTokenKind,
  text: string,
): void {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.kind === kind) {
    last.text += text;
    return;
  }
  tokens.push({ kind, text });
}

export function tokenizeStreamingCode(
  code: string,
  language: string,
): StreamCodeToken[] {
  if (!code) return [];
  const norm = String(language || "text").trim().toLowerCase();
  if (
    norm === "text" ||
    norm === "plain" ||
    norm === "txt" ||
    norm === "ansi" ||
    code.length > MAX_HIGHLIGHT_CHARS
  ) {
    return [{ kind: "plain", text: code }];
  }

  const tokens: StreamCodeToken[] = [];
  const isSql = norm === "sql" || norm === "postgres" || norm === "sqlite";
  const isJson = norm === "json" || norm === "jsonc";
  const isMarkup = MARKUP_LANGS.has(norm);
  const hashComment = HASH_COMMENT_LANGS.has(norm);
  const len = code.length;
  let i = 0;

  while (i < len) {
    const ch = code[i]!;
    const next = i + 1 < len ? code[i + 1]! : "";

    // HTML/XML comment <!-- ... -->
    if (isMarkup && code.startsWith("<!--", i)) {
      const end = code.indexOf("-->", i + 4);
      const stop = end === -1 ? len : end + 3;
      pushToken(tokens, "comment", code.slice(i, stop));
      i = stop;
      continue;
    }

    // Line comments: // or -- (SQL) or # (Python/Shell/YAML)
    if (
      (ch === "/" && next === "/") ||
      (isSql && ch === "-" && next === "-") ||
      (hashComment && ch === "#")
    ) {
      const nl = code.indexOf("\n", i);
      const stop = nl === -1 ? len : nl;
      pushToken(tokens, "comment", code.slice(i, stop));
      i = stop;
      continue;
    }

    // Block comments: /* ... */
    if (ch === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      const stop = end === -1 ? len : end + 2;
      pushToken(tokens, "comment", code.slice(i, stop));
      i = stop;
      continue;
    }

    // Quoted strings: "...", '...', `...`
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      let j = i + 1;
      while (j < len) {
        const c = code[j]!;
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === quote) {
          j += 1;
          break;
        }
        if (quote !== "`" && c === "\n") break;
        j += 1;
      }
      const literal = code.slice(i, j);
      // In JSON, keys followed by `:` get property color.
      if (isJson && quote === '"') {
        let k = j;
        while (k < len && (code[k] === " " || code[k] === "\t")) k += 1;
        pushToken(tokens, code[k] === ":" ? "property" : "string", literal);
      } else {
        pushToken(tokens, "string", literal);
      }
      i = j;
      continue;
    }

    // Markup tags <tagName or </tagName
    if (isMarkup && ch === "<" && (next === "/" || isIdentStart(next))) {
      let j = i + (next === "/" ? 2 : 1);
      while (j < len && (isIdentPart(code[j]!) || code[j] === "-")) j += 1;
      pushToken(tokens, "tag", code.slice(i, j));
      i = j;
      continue;
    }

    // Decorators / annotations: @Component
    if (ch === "@" && next && isIdentStart(next)) {
      let j = i + 2;
      while (j < len && isIdentPart(code[j]!)) j += 1;
      pushToken(tokens, "type", code.slice(i, j));
      i = j;
      continue;
    }

    // Numeric literals (including 0x..., floats, underscores)
    if (isDigit(ch) && (i === 0 || !isIdentPart(code[i - 1]!))) {
      let j = i + 1;
      while (j < len && /[0-9a-fA-FxXoObB._]/.test(code[j]!)) j += 1;
      pushToken(tokens, "number", code.slice(i, j));
      i = j;
      continue;
    }

    // Identifiers, keywords, types, functions
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < len && isIdentPart(code[j]!)) j += 1;
      const word = code.slice(i, j);
      if (isSql && SQL_KEYWORDS.has(word.toLowerCase())) {
        pushToken(tokens, "keyword", word);
      } else if (COMMON_KEYWORDS.has(word)) {
        pushToken(tokens, "keyword", word);
      } else if (word[0] && word[0] >= "A" && word[0] <= "Z" && /[a-z]/.test(word)) {
        pushToken(tokens, "type", word);
      } else {
        let k = j;
        while (k < len && code[k] === " ") k += 1;
        if (code[k] === "(") {
          pushToken(tokens, "function", word);
        } else {
          pushToken(tokens, "plain", word);
        }
      }
      i = j;
      continue;
    }

    pushToken(tokens, "plain", ch);
    i += 1;
  }

  return tokens;
}

/** Palette aligned with Shiki one-light / one-dark-pro so settle transition is seamless. */
export const STREAM_TOKEN_CLASSES: Record<StreamTokenKind, string> = {
  plain: "",
  keyword: "text-[#a626a4] dark:text-[#c678dd]",
  string: "text-[#50a14f] dark:text-[#98c379]",
  comment: "text-[#a0a1a7] dark:text-[#5c6370] italic",
  number: "text-[#986801] dark:text-[#d19a66]",
  type: "text-[#c18401] dark:text-[#e5c07b]",
  function: "text-[#4078f2] dark:text-[#61afef]",
  property: "text-[#e45649] dark:text-[#e06c75]",
  tag: "text-[#e45649] dark:text-[#e06c75]",
};
