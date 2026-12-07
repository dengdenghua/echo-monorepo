/**
 * Safe recursive-descent Spotlight math evaluator & unit converter.
 * Never uses eval() or dynamic Function evaluation.
 */

export interface SpotlightEvalResult {
  kind: "math" | "unit";
  expression: string;
  formatted: string;
  copyText: string;
  subtitle: string;
}

function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return "";
  if (Math.abs(n - Math.round(n)) < 1e-10) return String(Math.round(n));
  return Number(n.toFixed(6)).toString();
}

function safeMathEvaluate(raw: string): number | null {
  const normalized = raw
    .trim()
    .replace(/^=\s*/, "")
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/（/g, "(")
    .replace(/）/g, ")");
  if (!normalized || normalized.length > 120) return null;
  // Require at least one explicit math operator so bare IDs/numbers aren't evaluated
  if (!/[+\-*/%^()]/.test(normalized)) return null;
  if (/^[+-]?\d+(\.\d+)?$/.test(normalized)) return null;
  if (!/^[0-9+\-*/%^().\s]+$/.test(normalized)) return null;

  const tokens: string[] = [];
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = "";
      let dotSeen = false;
      while (i < normalized.length && /[0-9.]/.test(normalized[i]!)) {
        if (normalized[i] === ".") {
          if (dotSeen) return null;
          dotSeen = true;
        }
        numStr += normalized[i];
        i += 1;
      }
      if (numStr === "." || Number.isNaN(Number(numStr))) return null;
      tokens.push(numStr);
      continue;
    }
    tokens.push(ch);
    i += 1;
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (peek() === "+" || peek() === "-") {
      const op = consume();
      const right = parseTerm();
      if (right === null) return null;
      left = op === "+" ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parsePower();
    if (left === null) return null;
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = consume();
      const right = parsePower();
      if (right === null) return null;
      if ((op === "/" || op === "%") && right === 0) return null;
      left = op === "*" ? left * right : op === "/" ? left / right : left % right;
    }
    return left;
  };

  const parsePower = (): number | null => {
    const base = parseUnary();
    if (base === null) return null;
    if (peek() === "^") {
      consume();
      const exp = parsePower();
      if (exp === null) return null;
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number | null => {
    if (peek() === "+") {
      consume();
      return parseUnary();
    }
    if (peek() === "-") {
      consume();
      const v = parseUnary();
      return v === null ? null : -v;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number | null => {
    const tok = peek();
    if (tok === undefined) return null;
    if (tok === "(") {
      consume();
      const inner = parseExpr();
      if (inner === null || consume() !== ")") return null;
      return inner;
    }
    if (/^[0-9.]+$/.test(tok)) {
      consume();
      return Number(tok);
    }
    return null;
  };

  const result = parseExpr();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) {
    return null;
  }
  return result;
}

interface UnitSpec {
  category: string;
  factorToBase: number;
  label: string;
}

const UNITS: Record<string, UnitSpec> = {
  b: { category: "data", factorToBase: 1, label: "B" },
  byte: { category: "data", factorToBase: 1, label: "B" },
  bytes: { category: "data", factorToBase: 1, label: "B" },
  kb: { category: "data", factorToBase: 1024, label: "KB" },
  mb: { category: "data", factorToBase: 1024 ** 2, label: "MB" },
  gb: { category: "data", factorToBase: 1024 ** 3, label: "GB" },
  tb: { category: "data", factorToBase: 1024 ** 4, label: "TB" },
  mm: { category: "length", factorToBase: 0.001, label: "mm" },
  cm: { category: "length", factorToBase: 0.01, label: "cm" },
  m: { category: "length", factorToBase: 1, label: "m" },
  km: { category: "length", factorToBase: 1000, label: "km" },
  in: { category: "length", factorToBase: 0.0254, label: "in" },
  ft: { category: "length", factorToBase: 0.3048, label: "ft" },
  mi: { category: "length", factorToBase: 1609.344, label: "mi" },
  g: { category: "mass", factorToBase: 0.001, label: "g" },
  kg: { category: "mass", factorToBase: 1, label: "kg" },
  lb: { category: "mass", factorToBase: 0.45359237, label: "lb" },
  oz: { category: "mass", factorToBase: 0.028349523125, label: "oz" },
  s: { category: "time", factorToBase: 1, label: "s" },
  sec: { category: "time", factorToBase: 1, label: "s" },
  min: { category: "time", factorToBase: 60, label: "min" },
  h: { category: "time", factorToBase: 3600, label: "h" },
  hr: { category: "time", factorToBase: 3600, label: "h" },
  d: { category: "time", factorToBase: 86400, label: "d" },
};

function convertTemperature(value: number, fromRaw: string, toRaw: string): SpotlightEvalResult | null {
  const norm = (u: string) => u.replace("°", "").replace("℃", "c").replace("℉", "f").toLowerCase();
  const f = norm(fromRaw);
  const t = norm(toRaw);
  if (!["c", "f", "k"].includes(f) || !["c", "f", "k"].includes(t) || f === t) return null;

  const celsius = f === "c" ? value : f === "f" ? ((value - 32) * 5) / 9 : value - 273.15;
  const out = t === "c" ? celsius : t === "f" ? (celsius * 9) / 5 + 32 : celsius + 273.15;
  const label = t === "k" ? "K" : `°${t.toUpperCase()}`;
  const formattedNum = formatNumber(out);
  const formatted = `${formattedNum} ${label}`;
  return {
    kind: "unit",
    expression: `${value} ${f === "k" ? "K" : `°${f.toUpperCase()}`} → ${label}`,
    formatted,
    copyText: formatted,
    subtitle: "温度换算 · 回车复制结果",
  };
}

function tryUnitConversion(raw: string): SpotlightEvalResult | null {
  const match =
    /^\s*(-?\d+(?:\.\d+)?)\s*([a-zA-Z°℃℉]+)\s*(?:to|in|->|=>|转|=)\s*([a-zA-Z°℃℉]+)\s*$/i.exec(
      raw,
    );
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  const fromKey = match[2]!;
  const toKey = match[3]!;

  const temp = convertTemperature(value, fromKey, toKey);
  if (temp) return temp;

  const fromSpec = UNITS[fromKey.toLowerCase()];
  const toSpec = UNITS[toKey.toLowerCase()];
  if (!fromSpec || !toSpec || fromSpec.category !== toSpec.category || fromSpec === toSpec) {
    return null;
  }
  const converted = (value * fromSpec.factorToBase) / toSpec.factorToBase;
  const formattedNum = formatNumber(converted);
  if (!formattedNum) return null;
  const formatted = `${formattedNum} ${toSpec.label}`;
  return {
    kind: "unit",
    expression: `${value} ${fromSpec.label} → ${toSpec.label}`,
    formatted,
    copyText: formatted,
    subtitle: "单位换算 · 回车复制结果",
  };
}

export function evaluateSpotlightExpression(raw: string): SpotlightEvalResult | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;

  const unitRes = tryUnitConversion(trimmed);
  if (unitRes) return unitRes;

  const mathVal = safeMathEvaluate(trimmed);
  if (mathVal === null) return null;
  const formatted = formatNumber(mathVal);
  if (!formatted) return null;
  return {
    kind: "math",
    expression: `${trimmed.replace(/^=\s*/, "")} =`,
    formatted,
    copyText: formatted,
    subtitle: "即时计算 · 回车复制结果",
  };
}
