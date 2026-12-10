export function displayReferencedFiles(text: string): string {
  // Older and current clients send file references in a trailing prompt block.
  // Keep the journal intact and expose only filenames in conversation views.
  if (typeof text !== "string") return "";
  if (!text.trimEnd().endsWith("</referenced_files>")) return text;
  return text.replace(
    /(?:^|\r?\n\r?\n)<referenced_files>\r?\n((?:- (?:upload|path)=[^\r\n]+\r?\n)+)<\/referenced_files>\s*$/,
    (_block, lines: string) => {
      const names = lines.trimEnd().split(/\r?\n/).map((line) => {
        const path = line.replace(/^- (?:upload|path)=/, "").split(" workspace=")[0]!;
        return path.split(/[\\/]/).pop() || path;
      });
      return "\n\n" + names.map((name) => `📎 ${name}`).join("\n");
    },
  ).replace(/^\n\n📎/, "📎");
}
