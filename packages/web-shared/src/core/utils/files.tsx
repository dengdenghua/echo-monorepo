import {
  BookOpenTextIcon,
  CompassIcon,
  FileArchiveIcon,
  FileCodeIcon,
  FileCogIcon,
  FilePlayIcon,
  FileTextIcon,
  ImageIcon,
} from "lucide-react";

const extensionMap: Record<string, string> = {
  // Text & logs
  txt: "text",
  csv: "csv",
  tsv: "tsv",
  log: "text",
  out: "text",
  err: "text",
  lock: "text",
  org: "text",
  adoc: "text",
  asciidoc: "text",
  conf: "text",
  config: "text",
  properties: "text",
  props: "text",

  // Diffs & patches
  diff: "diff",
  patch: "diff",

  // JavaScript/TypeScript ecosystem
  js: "javascript",
  jsx: "jsx",
  ts: "typescript",
  tsx: "tsx",
  mjs: "javascript",
  cjs: "javascript",
  mts: "typescript",
  cts: "typescript",

  // Web & vector markup
  html: "html",
  htm: "html",
  css: "css",
  scss: "scss",
  sass: "sass",
  less: "less",
  vue: "vue",
  svelte: "svelte",
  astro: "astro",
  svg: "xml",

  // Shaders
  frag: "glsl",
  vert: "glsl",
  glsl: "glsl",
  geom: "glsl",
  tesc: "glsl",
  tese: "glsl",
  comp: "glsl",
  shader: "glsl",
  wgsl: "wgsl",
  hlsl: "hlsl",
  fx: "hlsl",

  // Python
  py: "python",
  pyi: "python",
  pyw: "python",

  // Java/JVM
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  scala: "scala",
  groovy: "groovy",

  // C/C++/CUDA/Objective-C
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hxx: "cpp",
  hh: "cpp",
  cu: "cpp",
  cuh: "cpp",
  mm: "cpp",
  m: "objective-c",

  // C#
  cs: "csharp",

  // Go
  go: "go",

  // Rust
  rs: "rust",

  // Ruby
  rb: "ruby",
  rake: "ruby",

  // PHP
  php: "php",

  // Shell / PowerShell / Batch
  sh: "bash",
  bash: "bash",
  zsh: "zsh",
  fish: "fish",
  ksh: "bash",
  csh: "bash",
  ps1: "powershell",
  psm1: "powershell",
  psd1: "powershell",
  bat: "batch",
  cmd: "batch",

  // Config & Data
  json: "json",
  jsonc: "jsonc",
  json5: "json5",
  jsonl: "json",
  ndjson: "json",
  geojson: "json",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  xml: "xml",
  ini: "ini",
  cfg: "ini",
  editorconfig: "ini",
  env: "dotenv",

  // Markdown & Docs
  md: "markdown",
  mdx: "mdx",
  rst: "rst",
  tex: "latex",
  bib: "bibtex",

  // SQL
  sql: "sql",

  // Other languages
  swift: "swift",
  dart: "dart",
  lua: "lua",
  r: "r",
  matlab: "matlab",
  julia: "jl",
  elm: "elm",
  haskell: "haskell",
  hs: "haskell",
  elixir: "elixir",
  ex: "elixir",
  clj: "clojure",
  cljs: "clojure",
  nix: "nix",
  sol: "solidity",
  ml: "ocaml",
  mli: "ocaml",
  fs: "fsharp",
  fsx: "fsharp",
  erl: "erlang",
  hrl: "erlang",
  pl: "perl",
  pm: "perl",
  awk: "awk",
  nim: "nim",
  cr: "crystal",
  f90: "fortran",
  f95: "fortran",
  asm: "asm",
  s: "asm",
  sv: "verilog",
  vhd: "vhdl",

  // Infrastructure
  dockerfile: "dockerfile",
  docker: "docker",
  tf: "terraform",
  tfvars: "terraform",
  hcl: "hcl",

  // Build & Config
  makefile: "makefile",
  mk: "makefile",
  just: "makefile",
  cmake: "cmake",
  gradle: "groovy",

  // Git
  gitignore: "git-commit",
  gitattributes: "git-commit",

  // Misc
  graphql: "graphql",
  gql: "graphql",
  proto: "protobuf",
  prisma: "prisma",
  wasm: "wasm",
  zig: "zig",
  v: "v",
};

const specialBasenameMap: Record<string, string> = {
  dockerfile: "dockerfile",
  containerfile: "dockerfile",
  makefile: "makefile",
  gnumakefile: "makefile",
  justfile: "makefile",
  "cmakelists.txt": "cmake",
  readme: "text",
  license: "text",
  licence: "text",
  copying: "text",
  authors: "text",
  changelog: "text",
  procfile: "text",
  gemfile: "text",
  rakefile: "text",
  ".env": "dotenv",
  ".gitignore": "git-commit",
  ".gitattributes": "git-commit",
  ".dockerignore": "git-commit",
  ".eslintignore": "git-commit",
  ".prettierignore": "git-commit",
  ".npmignore": "git-commit",
  ".editorconfig": "text",
  ".npmrc": "text",
  ".nvmrc": "text",
  ".bashrc": "text",
  ".zshrc": "text",
  ".profile": "text",
  ".prettierrc": "json",
  ".eslintrc": "json",
  ".babelrc": "json",
};

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "ico",
  "svg",
  "avif",
  "jfif",
]);

const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "m4v", "ogv"]);

const AUDIO_EXTENSIONS = new Set([
  "mp3",
  "wav",
  "ogg",
  "oga",
  "m4a",
  "aac",
  "flac",
  "opus",
  "weba",
]);

const ZIP_EXTENSIONS = new Set(["zip", "whl", "jar"]);

const ARCHIVE_EXTENSIONS = new Set([
  "zip",
  "tar",
  "gz",
  "tgz",
  "bz2",
  "xz",
  "7z",
  "rar",
  "zst",
  "whl",
  "jar",
]);

const KNOWN_BINARY_EXTENSIONS = new Set([
  ...IMAGE_EXTENSIONS,
  ...VIDEO_EXTENSIONS,
  ...AUDIO_EXTENSIONS,
  ...ARCHIVE_EXTENSIONS,
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "ttf",
  "otf",
  "woff",
  "woff2",
  "eot",
  "exe",
  "dll",
  "so",
  "dylib",
  "bin",
  "dat",
  "class",
  "pyc",
  "pyo",
  "o",
  "a",
  "lib",
  "dmg",
  "iso",
  "img",
  "msi",
  "deb",
  "rpm",
  "sqlite",
  "sqlite3",
  "db",
  "parquet",
  "arrow",
  "feather",
  "npy",
  "npz",
  "pt",
  "pth",
  "ckpt",
  "onnx",
  "safetensors",
  "gguf",
  "pkl",
  "pickle",
  "h5",
  "hdf5",
  "psd",
  "ai",
  "sketch",
  "fig",
  "blend",
  "fbx",
  "glb",
  "tiff",
  "heic",
]);

export type MediaArtifactKind = "image" | "video" | "audio";

function stripQueryAndHash(filepath: string): string {
  return filepath.split(/[?#]/, 1)[0] ?? filepath;
}

export function getFileName(filepath: string) {
  return stripQueryAndHash(filepath).split(/[/\\]/).pop() ?? "";
}

export function getFileExtension(filepath: string) {
  const fileName = getFileName(filepath);
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0) return "";
  return fileName.slice(dot + 1).toLocaleLowerCase();
}

export function getMediaArtifactKind(
  filepath: string,
): MediaArtifactKind | null {
  const extension = getFileExtension(filepath);
  if (IMAGE_EXTENSIONS.has(extension)) return "image";
  if (VIDEO_EXTENSIONS.has(extension)) return "video";
  if (AUDIO_EXTENSIONS.has(extension)) return "audio";
  return null;
}

export function isZipArtifact(filepath: string): boolean {
  return ZIP_EXTENSIONS.has(getFileExtension(filepath));
}

export function isKnownBinaryExtension(filepath: string): boolean {
  return KNOWN_BINARY_EXTENSIONS.has(getFileExtension(filepath));
}

export function checkCodeFile(
  filepath: string,
):
  | { isCodeFile: true; language: string }
  | { isCodeFile: false; language: null } {
  const fileName = getFileName(filepath).toLocaleLowerCase();
  if (fileName in specialBasenameMap) {
    return {
      isCodeFile: true,
      language: specialBasenameMap[fileName]!,
    };
  }
  if (fileName.startsWith(".env.")) {
    return {
      isCodeFile: true,
      language: "dotenv",
    };
  }
  const extension = getFileExtension(filepath);
  if (extension && extension in extensionMap) {
    return {
      isCodeFile: true,
      language: extensionMap[extension] ?? "text",
    };
  }
  return {
    isCodeFile: false,
    language: null,
  };
}

export function getFileExtensionDisplayName(filepath: string) {
  const fileName = getFileName(filepath);
  const extension = (fileName.split(".").pop() ?? "").toLocaleLowerCase();
  switch (extension) {
    case "doc":
    case "docx":
      return "Word";
    case "md":
      return "Markdown";
    case "txt":
      return "Text";
    case "ppt":
    case "pptx":
      return "PowerPoint";
    case "xls":
    case "xlsx":
      return "Excel";
    default:
      return extension.toUpperCase();
  }
}

export function getFileIcon(filepath: string, className?: string) {
  const extension = getFileExtension(filepath);
  const { isCodeFile } = checkCodeFile(filepath);
  switch (extension) {
    case "skill":
      return <FileCogIcon className={className} />;
    case "html":
      return <CompassIcon className={className} />;
    case "txt":
    case "md":
      return <BookOpenTextIcon className={className} />;
    case "jpg":
    case "jpeg":
    case "jfif":
    case "png":
    case "gif":
    case "bmp":
    case "tiff":
    case "ico":
    case "webp":
    case "avif":
    case "svg":
    case "heic":
      return <ImageIcon className={className} />;
    case "mp3":
    case "wav":
    case "ogg":
    case "oga":
    case "aac":
    case "m4a":
    case "flac":
    case "opus":
    case "weba":
    case "wma":
    case "aiff":
    case "ape":
    case "mp4":
    case "webm":
    case "mov":
    case "m4v":
    case "ogv":
      return <FilePlayIcon className={className} />;
    case "zip":
    case "tar":
    case "gz":
    case "tgz":
    case "bz2":
    case "xz":
    case "7z":
    case "rar":
    case "zst":
    case "whl":
    case "jar":
      return <FileArchiveIcon className={className} />;
    default:
      if (isCodeFile) {
        return <FileCodeIcon className={className} />;
      }
      return <FileTextIcon className={className} />;
  }
}
