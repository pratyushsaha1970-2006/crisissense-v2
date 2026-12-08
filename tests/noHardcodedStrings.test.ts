import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ALLOW_LIST = new Set(["AI", "Gemini", "ID", "NDRF", "SDRF", "km"]);

function stripAllowListedWords(text: string): string {
  return text
    .split(/([^A-Za-z]+)/)
    .map((part) => (ALLOW_LIST.has(part) ? "" : part))
    .join("");
}

function collectComponentFiles(): string[] {
  const componentsDir = path.resolve(process.cwd(), "client", "src", "components");
  return readdirSync(componentsDir)
    .filter((name) => name.endsWith(".tsx"))
    .map((name) => path.join(componentsDir, name));
}

function lineAt(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (source.charCodeAt(i) === 10) {
      line += 1;
    }
  }
  return line;
}

function skipString(source: string, pos: number, quote: string): number {
  let i = pos + 1;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (quote === "`" && ch === "$" && source[i + 1] === "{") {
      i = skipBraceBlock(source, i + 1, false);
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    i += 1;
  }
  return source.length;
}

function skipLineComment(source: string, pos: number): number {
  const nl = source.indexOf("\n", pos);
  return nl === -1 ? source.length : nl + 1;
}

function skipBlockComment(source: string, pos: number): number {
  const end = source.indexOf("*/", pos + 2);
  return end === -1 ? source.length : end + 2;
}

function isJsxStart(source: string, pos: number): boolean {
  if (source[pos] !== "<") return false;
  if (source[pos + 1] === ">") return true;
  if (!/[A-Za-z]/.test(source[pos + 1] ?? "")) return false;
  // Distinguish JSX `<Tag` from TS generic calls/types like `Record<string>` or `useState<string>()`
  let k = pos - 1;
  while (k >= 0 && /\s/.test(source[k]!)) {
    k -= 1;
  }
  if (k < 0) return true;
  const prev = source[k]!;
  // After `return`, `(`, `{`, `:`, `?`, `=`, `,`, `&&`, `||`, `!`, `=>`
  if ("({:?=,!&|;>".includes(prev)) {
    return true;
  }
  const before = source.slice(Math.max(0, k - 6), k + 1);
  if (/\breturn$/.test(before)) {
    return true;
  }
  return false;
}

function skipTagHeader(
  source: string,
  pos: number,
  collected: { line: number; text: string }[]
): { nextPos: number; selfClosing: boolean } {
  let i = pos + 1;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(source, i, ch);
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i = skipBlockComment(source, i);
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      i = skipLineComment(source, i);
      continue;
    }
    if (ch === "{") {
      i = scanJsxInExpression(source, i, collected);
      continue;
    }
    if (ch === "=" && source[i + 1] === ">") {
      i += 2;
      continue;
    }
    if (ch === "/" && source[i + 1] === ">") {
      return { nextPos: i + 2, selfClosing: true };
    }
    if (ch === ">") {
      return { nextPos: i + 1, selfClosing: false };
    }
    i += 1;
  }
  return { nextPos: source.length, selfClosing: true };
}

function scanJsxElement(
  source: string,
  pos: number,
  collected: { line: number; text: string }[]
): number {
  const { nextPos, selfClosing } = skipTagHeader(source, pos, collected);
  if (selfClosing) {
    return nextPos;
  }

  let i = nextPos;
  let textStart = i;

  const flushText = (end: number) => {
    const raw = source.slice(textStart, end);
    const trimmed = raw.trim();
    if (trimmed.length > 0) {
      collected.push({ line: lineAt(source, textStart), text: trimmed });
    }
  };

  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "{") {
      flushText(i);
      i = scanJsxInExpression(source, i, collected);
      textStart = i;
      continue;
    }
    if (ch === "<") {
      flushText(i);
      if (source[i + 1] === "/") {
        const closeEnd = source.indexOf(">", i + 2);
        return closeEnd === -1 ? source.length : closeEnd + 1;
      }
      if (source[i + 1] === ">" || /[A-Za-z]/.test(source[i + 1] ?? "")) {
        i = scanJsxElement(source, i, collected);
        textStart = i;
        continue;
      }
    }
    i += 1;
  }
  return source.length;
}

function skipBraceBlock(
  source: string,
  pos: number,
  scanJsx: boolean,
  collected?: { line: number; text: string }[]
): number {
  let i = pos + 1;
  let depth = 1;
  while (i < source.length && depth > 0) {
    const ch = source[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(source, i, ch);
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i = skipBlockComment(source, i);
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      i = skipLineComment(source, i);
      continue;
    }
    if (scanJsx && collected && isJsxStart(source, i)) {
      i = scanJsxElement(source, i, collected);
      continue;
    }
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
    }
    i += 1;
  }
  return i;
}

function scanJsxInExpression(
  source: string,
  pos: number,
  collected: { line: number; text: string }[]
): number {
  return skipBraceBlock(source, pos, true, collected);
}

function extractJsxTextNodes(source: string): { line: number; text: string }[] {
  const collected: { line: number; text: string }[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(source, i, ch);
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i = skipBlockComment(source, i);
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      i = skipLineComment(source, i);
      continue;
    }
    if (isJsxStart(source, i)) {
      i = scanJsxElement(source, i, collected);
      continue;
    }
    i += 1;
  }
  return collected;
}

describe("UI components i18n coverage", () => {
  it("contains no hardcoded JSX text nodes with 3+ consecutive Latin letters outside t() and allow-list", () => {
    const files = collectComponentFiles();
    expect(files.length).toBeGreaterThanOrEqual(6);

    const allViolations: string[] = [];
    for (const filePath of files) {
      const rel = path.relative(process.cwd(), filePath);
      const nodes = extractJsxTextNodes(readFileSync(filePath, "utf8"));
      for (const node of nodes) {
        const cleaned = stripAllowListedWords(node.text);
        if (/[A-Za-z]{3,}/.test(cleaned)) {
          allViolations.push(`${rel}:${node.line}: "${node.text}"`);
        }
      }
    }

    expect(allViolations).toEqual([]);
  });
});
