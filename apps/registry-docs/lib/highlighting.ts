import type { FragmentTypeView } from "@graindocs/crawler";
import type { DocNode } from "@graindocs/model";
import type { Token } from "./types.ts";
import { createHighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

const languages = new Map([
  ["python", ["python", "Python"]],
  ["py", ["python", "Python"]],
  ["rust", ["rust", "Rust"]],
  ["rs", ["rust", "Rust"]],
  ["ts", ["typescript", "TypeScript"]],
  ["typescript", ["typescript", "TypeScript"]],
  ["tsx", ["tsx", "TSX"]],
  ["js", ["javascript", "JavaScript"]],
  ["javascript", ["javascript", "JavaScript"]],
  ["jsx", ["jsx", "JSX"]],
  ["json", ["json", "JSON"]],
  ["sh", ["shellscript", "Shell"]],
  ["bash", ["shellscript", "Shell"]],
  ["shell", ["shellscript", "Shell"]],
  ["shellscript", ["shellscript", "Shell"]],
]);

let highlighter: ReturnType<typeof createHighlighterCore> | undefined;
const themes = { light: "github-light-default", dark: "github-dark-default" };
function getHighlighter() {
  highlighter ??= createHighlighterCore({
    engine: createJavaScriptRegexEngine(),
    themes: [import("@shikijs/themes/github-light-default"), import("@shikijs/themes/github-dark-default")],
    langs: [
      import("@shikijs/langs/python"),
      import("@shikijs/langs/rust"),
      import("@shikijs/langs/typescript"),
      import("@shikijs/langs/javascript"),
      import("@shikijs/langs/tsx"),
      import("@shikijs/langs/jsx"),
      import("@shikijs/langs/json"),
      import("@shikijs/langs/shellscript"),
    ],
  });
  return highlighter;
}

export function languageLabel(language?: string) {
  return languages.get(language?.toLowerCase() ?? "")?.[1] ?? "Code";
}

export function codeText(node: DocNode): string {
  const text = node.text ?? (node.kind === "soft-break" || node.kind === "hard-break" ? "\n" : "");
  return text + (node.children ?? []).map(codeText).join("");
}

export async function highlightedParts(
  text: string,
  language?: string,
  parts?: FragmentTypeView["parts"],
): Promise<Array<FragmentTypeView["parts"][number] & { tokens: Token[] }>> {
  const regions = parts ?? [{ text, targets: [] }];
  const grammar = languages.get(language?.toLowerCase() ?? "")?.[0];
  const plain = () => regions.map((region) => ({ ...region, tokens: [{ text: region.text }] }));
  if (!grammar || text.length > 120_000) return plain();
  const { tokens } = (await getHighlighter()).codeToTokens(text, {
    lang: grammar,
    themes,
    defaultColor: "light-dark()",
  });
  let offset = 0;
  let next = 0;
  const flat = tokens.flat();
  return regions.map((region) => {
    const end = offset + region.text.length;
    const runs = [];
    while (offset < end) {
      const token = flat[next];
      const tokenEnd = token ? token.offset + token.content.length : Infinity;
      if (token && tokenEnd <= offset) {
        next++;
        continue;
      }
      if (!token || offset < token.offset) {
        const right = Math.min(end, token?.offset ?? end);
        runs.push({ text: text.slice(offset, right) });
        offset = right;
        continue;
      }
      const right = Math.min(end, tokenEnd);
      const color = token.htmlStyle?.color;
      const fontStyle = token.htmlStyle?.["font-style"] === "italic" ? 1 : undefined;
      runs.push({ text: text.slice(offset, right), color, fontStyle });
      offset = right;
    }
    return { ...region, tokens: runs };
  });
}
