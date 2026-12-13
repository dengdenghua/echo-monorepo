"use strict";
// Desktop backend runtime.
//
// Production installers are self-contained: electron-builder copies the
// PyInstaller backend into resources/backend and packaged Electron processes
// may start only that executable.  They never create a venv, consult a system
// `uv`, or download Python dependencies at first launch.
//
// The uv-managed path below is deliberately development-only.  It keeps the
// unpackaged `--smoke-test-backend` workflow useful without becoming a hidden
// network or host-tool fallback in a released installer.

const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { app } = require("electron");
const { requirePackagedOpenCode } = require("@echo/electron-shared/opencode-runtime.cjs");
const {
  terminateBackendChild,
  writeBackendPidFile,
  removeBackendPidFile,
  reapStaleBackendPid,
} = require("@echo/electron-shared/backend-process.cjs");
const backendAddress = require("./backend-address.cjs");

const PACKAGED_CODEX_VERSION = "0.162.0";
const IS_WINDOWS = process.platform === "win32";

// Shared provenance of the codex 0.162.0 rust closure — identical across
// platforms because the same crates ship in every native package.
const CODEX_SOURCE_COMMIT = "c1382380de69521303b416720a52f42d51af6248";
const CODEX_CARGO_LOCK_SHA256 =
  "49fe417bcafe3f69f1f6636e23274f90d37e75e388127a76888c39001a4f8117";
const RATATUI_VERSION = "0.30.2";
const RATATUI_CRATE_SHA256 =
  "3274ba0a2c5e1bcad2a2005d20f4dc59dad26b2eb0940fb094500dba4099d57d";
const RIPGREP_VERSION = "15.2.0";
const RIPGREP_SOURCE_COMMIT = "e89fff89ac9af12e8d4ce9d5fd07beb408ca730f";
const RIPGREP_CARGO_LOCK_SHA256 =
  "7a7d39cda8a03930e578f1dbb724e055771901842eca239e03b01e19da946a64";

// License texts reviewed once per codex release; shared by every platform.
const SHARED_LICENSE_FILES = [
  {
    relative: "LICENSE",
    expectedSha256:
      "d17f227e4df5da1600391338865ce0f3055211760a36688f816941d58232d8dc",
  },
  {
    relative: "NOTICE",
    expectedSha256:
      "9d71575ecfd9a843fc1677b0efb08053c6ba9fd686a0de1a6f5382fd3c220915",
  },
  {
    relative: "third-party/codex-rust/THIRD_PARTY_LICENSES.md",
    expectedSha256:
      "72de1154b17f9d9e73ac1ff3e749dd7a2e5b2f945ddc35826007611c2bd25fef",
  },
  {
    relative: "third-party/ratatui/LICENSE",
    expectedSha256:
      "50eb43e8d742c9c61a9391e42b2184fce54dbd1893a1bb1c85b8c9ee217ab1f5",
  },
  {
    relative: "third-party/ripgrep/COPYING",
    expectedSha256:
      "01c266bced4a434da0051174d6bee16a4c82cf634e2679b6155d40d75012390f",
  },
  {
    relative: "third-party/ripgrep/THIRD_PARTY_LICENSES.html",
    expectedSha256:
      "d55f9ff28424dafc02ff01c2c054cb6bde273c904d6e13708d4ace1ab27b56a5",
  },
  {
    relative: "third-party/ripgrep/THIRD_PARTY_LICENSES.md",
    expectedSha256:
      "4b0bade6d5a1b64f7300db89b0c5190da9e66adc15298acae4dd2a7697c7549b",
  },
  {
    relative: "third-party/ripgrep/LICENSE-MIT",
    expectedSha256:
      "0f96a83840e146e43c0ec96a22ec1f392e0680e6c1226e6f3ba87e0740af850f",
  },
  {
    relative: "third-party/ripgrep/UNLICENSE",
    expectedSha256:
      "7e12e5df4bae12cb21581ba157ced20e1986a0508dd10d0e8a4ab9a4cf94e85c",
  },
];

// Linux vendor tree files shared by both linux profiles. Mirrors the darwin
// layout and additionally bundles bwrap (bubblewrap), the sandbox helper used
// on Linux instead of the Windows sandbox artifacts.
const LINUX_VENDOR_FILES = [
  { relative: "bin/codex", executable: true },
  { relative: "bin/codex-code-mode-host", executable: true },
  { relative: "codex-path/rg", executable: true },
  { relative: "codex-resources/zsh/bin/zsh", executable: true },
  { relative: "codex-resources/bwrap", executable: true },
  { relative: "codex-package.json" },
  ...SHARED_LICENSE_FILES,
  {
    relative: "third-party/codex-rust/THIRD_PARTY_LICENSES-codex-cli.html",
    expectedSha256:
      "7b1aa4f2b848e7f0e88adcf17e7a7184b454945e66a1d2967854b8a5183cb00d",
  },
];

// linux-native are musl ELF executables; magic is the 4-byte ELF header.
const LINUX_ARM64_PROFILE = {
  platformPackage: "@openai/codex-linux-arm64",
  integrity:
    "sha512-6NYWwy09FsZ+/0Dz/bvV/yz3aFhkNzj86fSiux9Ax9VMBOID5nPdwd51OySm7fy8TMRud4fgJFELSi3Enc1s7Q==",
  target: "aarch64-unknown-linux-musl",
  fileHashPhase: "pre-package",
  executableName: "codex",
  executableMagic: "7f454c46", // first 4 bytes hex, ELF 64-bit
  files: LINUX_VENDOR_FILES,
};

const LINUX_X64_PROFILE = {
  platformPackage: "@openai/codex-linux-x64",
  integrity:
    "sha512-qHWp6oKpf456PqjberGN8avs8zChv2oS+UuDiqVFYAuDOhq6vBc1drh8jEsnR7dBX+zcw03PN5VLtePGlMcC3w==",
  target: "x86_64-unknown-linux-musl",
  fileHashPhase: "pre-package",
  executableName: "codex",
  executableMagic: "7f454c46", // first 4 bytes hex, ELF 64-bit
  files: LINUX_VENDOR_FILES,
};

// Platform profile: which native package is pinned, where its executable
// lives, how the manifest was produced, and how executables are identified.
// Profiles are keyed by `platform/arch`; linux mirrors the darwin layout plus
// the bwrap (bubblewrap) sandbox helper, and its executables are ELF.
const CODEX_PROFILE = IS_WINDOWS
  ? {
      platformPackage: "@openai/codex-win32-x64",
      integrity:
        "sha512-W8kqHaqpW0qPz71E0rRT5dq+socGz1BbJyYN7o3SP1TWQt8Zl6ML74R9Hvt/xn1NNLVlDTRfXqNmaMkte6yEMQ==",
      target: "x86_64-pc-windows-msvc",
      fileHashPhase: "pre-authenticode",
      executableName: "codex.exe",
      executableMagic: "4d5a", // first 2 bytes hex, Windows PE ("MZ")
      files: [
        { relative: "bin/codex.exe", executable: true },
        { relative: "bin/codex-code-mode-host.exe", executable: true },
        {
          relative: "codex-resources/codex-command-runner.exe",
          executable: true,
        },
        {
          relative: "codex-resources/codex-windows-sandbox-setup.exe",
          executable: true,
        },
        { relative: "codex-path/rg.exe", executable: true },
        { relative: "codex-package.json" },
        ...SHARED_LICENSE_FILES,
        {
          relative:
            "third-party/codex-rust/THIRD_PARTY_LICENSES-codex-cli.html",
          expectedSha256:
            "7b1aa4f2b848e7f0e88adcf17e7a7184b454945e66a1d2967854b8a5183cb00d",
        },
        {
          relative:
            "third-party/codex-rust/THIRD_PARTY_LICENSES-code-mode-host.html",
          expectedSha256:
            "3d0d447d99ebd115a11d1c21cba0c647ed31cdde805e34b6048ac339c744b74e",
        },
        {
          relative:
            "third-party/codex-rust/THIRD_PARTY_LICENSES-windows-sandbox.html",
          expectedSha256:
            "5a54dbd5ce12664d4b3a7b841bca95fea8e99cd37a97f6e21138faf0e8ba76eb",
        },
        {
          relative: "third-party/codex-native/NATIVE_PROVENANCE.json",
          expectedSha256:
            "5f3387fd6b2bb618e3b8e889dd5aa11d9d3aa118f1997f53f78a901e2d049564",
        },
        {
          relative: "third-party/codex-native/NATIVE_THIRD_PARTY_NOTICES.md",
          expectedSha256:
            "d29f6f45e7ba6ca221326de7690739fe489709f222dc7270ab6f32feae9332fd",
        },
      ],
    }
  : process.platform === "linux"
    ? process.arch === "arm64"
      ? LINUX_ARM64_PROFILE
      : LINUX_X64_PROFILE
    : process.arch === "arm64"
      ? {
          platformPackage: "@openai/codex-darwin-arm64",
          integrity:
            "sha512-hyiGlMCbZog7IY2TcSWzXbsmtUnynT93QA4utqGlVmFlmz8TurADk3LV28zqUIdgh9GLOzumDIdHQbYieo9Nqw==",
          target: "aarch64-apple-darwin",
          fileHashPhase: "pre-codesign",
          executableName: "codex",
          executableMagic: "cffaedfe", // first 4 bytes hex, Mach-O 64-bit LE
          files: [
            { relative: "bin/codex", executable: true },
            { relative: "bin/codex-code-mode-host", executable: true },
            { relative: "codex-path/rg", executable: true },
            { relative: "codex-resources/zsh/bin/zsh", executable: true },
            { relative: "codex-package.json" },
            ...SHARED_LICENSE_FILES,
            {
              relative:
                "third-party/codex-rust/THIRD_PARTY_LICENSES-codex-cli.html",
              expectedSha256:
                "7b1aa4f2b848e7f0e88adcf17e7a7184b454945e66a1d2967854b8a5183cb00d",
            },
          ],
        }
      : {
          platformPackage: "@openai/codex-darwin-x64",
          integrity:
            "sha512-4XzCUJgEDDdme6VWDEKvbWDA6f+470d4xhhorYUgNBZwY8Dq5NYqvWkO33rnc1vjxkqSj+SwkymHxRMxL6h1CA==",
          target: "x86_64-apple-darwin",
          fileHashPhase: "pre-codesign",
          executableName: "codex",
          executableMagic: "cffaedfe", // first 4 bytes hex, Mach-O 64-bit LE
          files: [
            { relative: "bin/codex", executable: true },
            { relative: "bin/codex-code-mode-host", executable: true },
            { relative: "codex-path/rg", executable: true },
            { relative: "codex-resources/zsh/bin/zsh", executable: true },
            { relative: "codex-package.json" },
            ...SHARED_LICENSE_FILES,
            {
              relative:
                "third-party/codex-rust/THIRD_PARTY_LICENSES-codex-cli.html",
              expectedSha256:
                "7b1aa4f2b848e7f0e88adcf17e7a7184b454945e66a1d2967854b8a5183cb00d",
            },
          ],
        };
const PACKAGED_CODEX_TARGET = CODEX_PROFILE.target;
const PACKAGED_CODEX_INTEGRITY = CODEX_PROFILE.integrity;
const PACKAGED_CODEX_FILES = CODEX_PROFILE.files;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;

// Development layout roots the uv-managed venv under userData/backend. A test
// can override it to reuse an existing venv — e.g. the Playwright smoke reuses
// the checkout's own .venv so the spawn path is exercised without a download.
const backendRoot = () =>
  process.env.ECHO_DESKTOP_BACKEND_ROOT ||
  path.join(app.getPath("userData"), "backend");
const resourcesPath = () => process.resourcesPath;

// The port must match what main.cjs advertises to the renderer via
// ECHO_BACKEND_URL; derive it from that same env when present.
function backendPort() {
  return backendAddress.backendPort(
    app.isPackaged,
    process.env.ECHO_BACKEND_URL,
  );
}

function pythonExe() {
  return process.platform === "win32"
    ? path.join(backendRoot(), ".venv", "Scripts", "python.exe")
    : path.join(backendRoot(), ".venv", "bin", "python");
}

function packagedBackendExecutable() {
  const exe =
    process.platform === "win32" ? "echo-backend.exe" : "echo-backend";
  return path.join(resourcesPath(), "backend", exe);
}

function requirePackagedBackendExecutable() {
  const executable = packagedBackendExecutable();
  let info;
  try {
    info = fs.statSync(executable);
  } catch {
    throw new Error(
      `packaged backend executable is missing: ${executable}; refusing system/runtime fallback`,
    );
  }
  if (!info.isFile()) {
    throw new Error(`packaged backend path is not a file: ${executable}`);
  }
  return executable;
}

function packagedCodexExecutable() {
  return path.join(
    resourcesPath(),
    "codex",
    "bin",
    CODEX_PROFILE.executableName,
  );
}

function sha256File(file) {
  return crypto
    .createHash("sha256")
    .update(fs.readFileSync(file))
    .digest("hex");
}

function pathIsInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

function requireRegularFileInside(root, realRoot, relative) {
  const candidate = path.resolve(root, relative);
  if (!pathIsInside(root, candidate)) {
    throw new Error(
      `packaged Codex bundle path escapes its resource root: ${relative}`,
    );
  }
  let info;
  try {
    info = fs.lstatSync(candidate);
  } catch {
    throw new Error(
      `packaged Codex bundle file is missing: ${relative}; refusing PATH/network fallback`,
    );
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new Error(
      `packaged Codex bundle path is not a regular file: ${relative}`,
    );
  }
  const realCandidate = fs.realpathSync.native(candidate);
  if (!pathIsInside(realRoot, realCandidate)) {
    throw new Error(
      `packaged Codex bundle file escapes its resource root: ${relative}`,
    );
  }
  return candidate;
}

function requirePackagedCodexBundle() {
  const executable = packagedCodexExecutable();
  let info;
  try {
    info = fs.lstatSync(executable);
  } catch {
    throw new Error(
      `packaged Codex executable is missing: ${executable}; refusing PATH/network fallback`,
    );
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new Error(`packaged Codex path is not a file: ${executable}`);
  }

  const root = path.resolve(resourcesPath(), "codex");
  const rootInfo = fs.lstatSync(root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
    throw new Error(
      `packaged Codex resource root is not a regular directory: ${root}`,
    );
  }
  const realRoot = fs.realpathSync.native(root);
  const manifestPath = requireRegularFileInside(
    root,
    realRoot,
    "echo-codex-bundle.json",
  );
  const manifestInfo = fs.statSync(manifestPath);
  if (manifestInfo.size <= 0 || manifestInfo.size > 1024 * 1024) {
    throw new Error("packaged Codex bundle manifest has an invalid size");
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch {
    throw new Error("packaged Codex bundle manifest is not valid JSON");
  }
  if (
    manifest?.schema !== "echo.codex_bundle.v1" ||
    manifest?.package !== "@openai/codex" ||
    manifest?.version !== PACKAGED_CODEX_VERSION ||
    manifest?.platformPackage !== CODEX_PROFILE.platformPackage ||
    manifest?.platformPackageIntegrity !== PACKAGED_CODEX_INTEGRITY ||
    manifest?.target !== PACKAGED_CODEX_TARGET ||
    manifest?.fileHashPhase !== CODEX_PROFILE.fileHashPhase ||
    manifest?.licenses?.codex?.version !== PACKAGED_CODEX_VERSION ||
    manifest?.licenses?.codex?.sourceTag !==
      `rust-v${PACKAGED_CODEX_VERSION}` ||
    manifest?.licenses?.codex?.sourceCommit !== CODEX_SOURCE_COMMIT ||
    manifest?.licenses?.codex?.cargoLockSha256 !== CODEX_CARGO_LOCK_SHA256 ||
    manifest?.licenses?.codex?.cargoAboutVersion !== "0.9.2" ||
    manifest?.licenses?.ratatui?.version !== RATATUI_VERSION ||
    manifest?.licenses?.ratatui?.crateSha256 !== RATATUI_CRATE_SHA256 ||
    manifest?.licenses?.ripgrep?.version !== RIPGREP_VERSION ||
    manifest?.licenses?.ripgrep?.sourceTag !== RIPGREP_VERSION ||
    manifest?.licenses?.ripgrep?.sourceCommit !== RIPGREP_SOURCE_COMMIT ||
    manifest?.licenses?.ripgrep?.cargoLockSha256 !==
      RIPGREP_CARGO_LOCK_SHA256 ||
    manifest?.licenses?.ripgrep?.cargoAboutVersion !== "0.9.2" ||
    JSON.stringify(manifest?.licenses?.ripgrep?.releaseFeatures) !==
      '["pcre2"]' ||
    !manifest.files ||
    typeof manifest.files !== "object"
  ) {
    throw new Error(
      "packaged Codex bundle manifest does not match the pinned runtime",
    );
  }
  // Windows-only closure artifacts: the native provenance documents the
  // reviewed win32 component list, and ripgrep's prebuilt Windows archive is
  // hashed to the exact reviewed binary. The darwin bundle carries neither —
  // its rg binary is covered by the manifest file map below.
  if (IS_WINDOWS) {
    if (
      manifest?.licenses?.native?.schemaVersion !== "codex-native-notices.v1" ||
      manifest?.licenses?.native?.provenanceSha256 !==
        "5f3387fd6b2bb618e3b8e889dd5aa11d9d3aa118f1997f53f78a901e2d049564" ||
      manifest?.licenses?.native?.noticeSha256 !==
        "d29f6f45e7ba6ca221326de7690739fe489709f222dc7270ab6f32feae9332fd" ||
      manifest?.licenses?.native?.componentCount !== 12 ||
      manifest?.licenses?.native?.licenseInputCount !== 80 ||
      manifest?.licenses?.ripgrep?.windowsArchiveSha256 !==
        "71b2fef860abe467217a538ff31de02f5258807c0129f771846f87bd029aafc5" ||
      manifest?.licenses?.ripgrep?.windowsExecutableSha256 !==
        "14231169855ec5205cf5a1b6f1db358ff4aed4247c86b69ce8aae647c77f6680"
    ) {
      throw new Error(
        "packaged Codex bundle manifest does not match the pinned runtime",
      );
    }
  }

  for (const required of PACKAGED_CODEX_FILES) {
    const file = requireRegularFileInside(root, realRoot, required.relative);
    const sourceHash = manifest.files[required.relative];
    if (typeof sourceHash !== "string" || !SHA256_PATTERN.test(sourceHash)) {
      throw new Error(
        `packaged Codex manifest is missing a source SHA-256: ${required.relative}`,
      );
    }
    if (required.executable) {
      const magicBytes = CODEX_PROFILE.executableMagic.length / 2;
      const descriptor = fs.openSync(file, "r");
      try {
        const header = Buffer.alloc(magicBytes);
        if (
          fs.readSync(descriptor, header, 0, magicBytes, 0) !== magicBytes ||
          header.toString("hex") !== CODEX_PROFILE.executableMagic
        ) {
          throw new Error(
            `packaged Codex executable is not a ${CODEX_PROFILE.target} binary: ${required.relative}`,
          );
        }
      } finally {
        fs.closeSync(descriptor);
      }
      // electron-builder adds Authenticode after this manifest is generated,
      // so the source-package digest cannot match the signed PE. CI verifies
      // every post-signing PE digest, publisher, and timestamp separately.
      // macOS builds may be re-signed/ad-hoc signed during packaging, so
      // executable digests are excluded from hash comparison there too.
      continue;
    }
    const actualHash = sha256File(file);
    const expectedHash = required.expectedSha256 || sourceHash;
    if (sourceHash !== expectedHash || actualHash !== expectedHash) {
      throw new Error(
        `packaged Codex bundle hash mismatch: ${required.relative}`,
      );
    }
  }

  return executable;
}

function requirePackagedCodexExecutable() {
  return requirePackagedCodexBundle();
}

function bundledEngine(name) {
  try {
    fs.lstatSync(path.join(resourcesPath(), name));
    return true;
  } catch {
    return false;
  }
}

// The standard installer ships no engines: the HUB store installs the pinned
// Codex/OpenCode into userData/engines on demand
// (runtime/execution/engine_packages). The full offline installer bundles
// them, and a bundle that is present must verify or the app refuses to start.
// Either way the backend never inherits a host PATH or host-chosen engine.
function packagedEngineEnv(env) {
  delete env.ECHO_CODEX_EXECUTABLE;
  delete env.ECHO_OPENCODE_BIN;
  env.ECHO_ENGINES_DIR = path.join(app.getPath("userData"), "engines");
  env.ECHO_ENGINES_STRICT = "1";
  const bundled = [];
  if (bundledEngine("codex")) {
    env.ECHO_CODEX_EXECUTABLE = requirePackagedCodexExecutable();
    bundled.push("codex");
  }
  if (bundledEngine("opencode")) {
    env.ECHO_OPENCODE_BIN = requirePackagedOpenCode(resourcesPath());
    bundled.push("opencode");
  }
  env.ECHO_ENGINES_BUNDLED = bundled.join(",");
  return env;
}

function developmentUvCmd() {
  if (app.isPackaged) {
    throw new Error("packaged desktop builds must not invoke uv");
  }
  return process.env.ECHO_DESKTOP_DEV_UV || "uv";
}

// Lean core deps for the development-only uv smoke runtime. Keep in sync with
// the `desktop-core` extra in pyproject.toml; released installers use the
// PyInstaller dependency graph instead.
const CORE_DEPS = [
  "tzdata>=2025.2",
  "certifi>=2026.10.18",
  "bcrypt>=4.0",
  "cryptography>=50.0.0",
  "fastapi>=0.115,<1.0",
  "starlette>=1.3.1",
  "uvicorn[standard]>=0.32",
  "pyyaml>=6.0",
  "python-multipart>=0.0.31",
  "httpx>=0.27",
  "python-dotenv>=1.0",
  "ddgs>=9.0",
  "pydantic>=2.12.0",
  "packaging>=24.0",
  // anthropic is required at boot: the default desktop config routes the
  // planner through AnthropicModelRouter, which is constructed eagerly in
  // builder._build_planner. Small pure-Python SDK (~2-3MB), so it lives in
  // the core set instead of the lazy extras.
  "anthropic>=0.40,<1.0",
  "python-docx>=1.2.0",
  "openpyxl>=3.1.5",
  "numpy>=2.0,<2.5",
  "python-pptx>=1.0.2",
  "pypdf>=6.21.4",
  "reportlab>=4.4.4",
  "aiortc>=1.14,<2",
  "mss>=10,<11",
  "pyaudiowpatch>=0.2.12.8,<0.3; sys_platform == 'win32'",
  "pyautogui>=0.9.54",
  "pillow>=13.0.0",
];

// Heavy optional capability → pyproject extra. Installed lazily on first use.
const OPTIONAL_GROUPS = {
  browser: ["playwright>=1.48"],
  desktop: [
    "pyautogui>=0.9.54",
    "pillow>=13.0.0",
    "uiautomation>=2.0; platform_system == 'Windows'",
    "pywin32>=308; platform_system == 'Windows'",
    "windows-capture>=2.0.1,<3; platform_system == 'Windows'",
  ],
  "code-intel": [
    "tree-sitter>=0.23",
    "tree-sitter-python>=0.23",
    "tree-sitter-typescript>=0.23",
  ],
  vision: [
    "fastembed>=0.8.0",
    "insightface>=1.0.1",
    "opencv-python-headless>=5.0.0.93",
    "rapidocr-onnxruntime>=1.3.0",
  ],
  extract: ["trafilatura>=2.0", "pypdf>=6.21.4"],
  office: [
    "python-docx>=1.2.0",
    "openpyxl>=3.1.5",
    "python-pptx>=1.0.2",
    "pypdf>=6.21.4",
    "reportlab>=4.4.4",
  ],
  mcp: [
    "mcp>=2.2.0,<3.0",
    "pydantic-settings>=2.14.2",
    "pyjwt[crypto]>=2.15.0",
  ],
};

function venvReady() {
  return fs.existsSync(pythonExe());
}

// Spawn a process, forward output, resolve on successful exit.
function runProcess(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      stdio: opts.stream ? "inherit" : ["ignore", "inherit", "inherit"],
      env: { ...process.env, ...opts.env },
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited with code ${code}`));
    });
  });
}

// Create the venv + install the core deps if missing. Runs once on first
// launch and downloads the Python interpreter + a lean dep set.
async function bootstrapCore(onProgress) {
  if (app.isPackaged) {
    throw new Error(
      "packaged desktop builds use the bundled backend and cannot bootstrap dependencies",
    );
  }
  if (venvReady()) return;
  onProgress?.({ stage: "venv", message: "首次启动：创建后端虚拟环境…" });
  await runProcess(developmentUvCmd(), [
    "venv",
    path.join(backendRoot(), ".venv"),
  ]);
  onProgress?.({
    stage: "deps",
    message: "安装核心依赖（仅首次，约几百 MB）…",
  });
  await runProcess(developmentUvCmd(), [
    "pip",
    "install",
    "--python",
    pythonExe(),
    ...CORE_DEPS,
  ]);
}

// Lazily install a heavy optional capability group on first use.
async function ensureOptionalDeps(group, onProgress) {
  if (app.isPackaged) {
    throw new Error(
      "released desktop capabilities are fixed at build time; rebuild the signed installer with the required optional dependency",
    );
  }
  const pkgs = OPTIONAL_GROUPS[group];
  if (!pkgs) throw new Error(`unknown optional group: ${group}`);
  onProgress?.({ stage: "optional", message: `安装 ${group} 能力…` });
  await runProcess(developmentUvCmd(), [
    "pip",
    "install",
    "--python",
    pythonExe(),
    ...pkgs,
  ]);
}

let backendChild = null;

// The desktop owner signs in with this per-launch secret. Only the backend
// this shell spawns receives it (as ECHO_DESKTOP_OWNER_TOKEN, which serve pops
// from its environment), and only the main process uses it, so other local
// processes — including other OS accounts reaching the loopback port — and
// renderers never see it. Backend restarts within one launch reuse it.
const DESKTOP_OWNER_TOKEN = crypto.randomBytes(32).toString("base64url");
const DESKTOP_OWNER_USERNAME = "owner";
let desktopOwnerTokenIssued = false;

async function loginDesktopOwner(backendBaseURL, { displayName } = {}) {
  if (!desktopOwnerTokenIssued) {
    // A backend started outside this shell (pnpm dev:full) never got the
    // token; the renderer falls back to its regular login page.
    return { ok: false, reason: "backend-not-owned" };
  }
  const body = {
    username: DESKTOP_OWNER_USERNAME,
    password: DESKTOP_OWNER_TOKEN,
  };
  const name = String(displayName || "")
    .trim()
    .slice(0, 128);
  if (name) body.display_name = name;
  let response;
  try {
    response = await fetch(`${backendBaseURL}/api/auth/local/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    return { ok: false, reason: "backend-unreachable", detail: err.message };
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) {
    return {
      ok: false,
      reason: "rejected",
      status: response.status,
      detail: typeof payload.detail === "string" ? payload.detail : undefined,
    };
  }
  return {
    ok: true,
    access_token: payload.access_token,
    expires_in: payload.expires_in,
    user: payload.user,
  };
}

// Start a fixed bundled executable in packaged mode.  The unpackaged smoke
// path may use the development venv, but there is intentionally no packaged
// fallback to Python, uv or PATH, and nothing is downloaded at startup:
// engines come from the bundle or from an install the person starts.
function backendPidFilePath() {
  return path.join(app.getPath("userData"), "backend.pid.json");
}

async function spawnBackend(configPath, onProgress) {
  if (backendChild) return backendChild;
  const packaged = Boolean(app.isPackaged);
  if (!packaged) await bootstrapCore(onProgress);
  const env = {
    ...process.env,
    ECHO_DESKTOP: "1",
    // Agent-facing computer/browser skills must call this owned backend,
    // rather than silently falling back to the developer gateway on 8310.
    ECHO_INTERNAL_GATEWAY_BASE_URL: `http://127.0.0.1:${backendPort()}`,
    ECHO_DATA_DIR: path.join(app.getPath("userData"), "data"),
    ECHO_RESOURCES_DIR: path.join(app.getPath("userData"), "resources"),
    ECHO_PACKAGED_CODEX_VERSION: PACKAGED_CODEX_VERSION,
    ECHO_DESKTOP_OWNER_TOKEN: DESKTOP_OWNER_TOKEN,
  };
  desktopOwnerTokenIssued = true;
  if (packaged) {
    env.ECHO_BROWSER_EXTENSION_DIR = path.join(
      resourcesPath(),
      "extensions",
      "echo-browser-relay",
    );
  }
  if (!packaged) env.PYTHONPATH = resourcesPath();
  fs.mkdirSync(env.ECHO_DATA_DIR, { recursive: true, mode: 0o700 });
  const executable = packaged
    ? requirePackagedBackendExecutable()
    : pythonExe();
  reapStaleBackendPid(backendPidFilePath(), {
    expectedImageName: path.basename(executable),
  });
  if (packaged) packagedEngineEnv(env);
  const args = packaged
    ? [
        "serve",
        "--config",
        configPath,
        "--host",
        "127.0.0.1",
        "--port",
        backendPort(),
      ]
    : [
        "-m",
        "runtime",
        "serve",
        "--config",
        configPath,
        "--host",
        "127.0.0.1",
        "--port",
        backendPort(),
      ];
  const logFd = packaged
    ? require("@echo/electron-shared/desktop-logging.cjs").openDesktopLog(
        app.getPath("userData"),
        "backend.log",
      )
    : null;
  let child;
  try {
    child = spawn(executable, args, {
      // OS launchers can inherit a read-only working directory such as System32.
      cwd: packaged ? app.getPath("userData") : undefined,
      stdio: packaged ? ["ignore", logFd, logFd] : "inherit",
      env,
      windowsHide: true,
    });
  } finally {
    if (logFd !== null) fs.closeSync(logFd);
  }
  backendChild = child;
  const pidFile = backendPidFilePath();
  writeBackendPidFile(pidFile, { pid: child.pid, port: backendPort() });
  child.on("exit", (code, signal) => {
    console.warn(
      `[echo] backend exited (code=${code}, signal=${signal}); restart via backend.restart`,
    );
    removeBackendPidFile(pidFile, child.pid);
    if (backendChild === child) backendChild = null;
  });
  child.on("error", (err) => {
    console.warn("[echo] backend spawn failed:", err.message);
    removeBackendPidFile(pidFile, child.pid);
    if (backendChild === child) backendChild = null;
  });
  return child;
}

function killBackend() {
  if (!backendChild) {
    removeBackendPidFile(backendPidFilePath());
    return;
  }
  const child = backendChild;
  backendChild = null;
  removeBackendPidFile(backendPidFilePath(), child.pid);
  try {
    terminateBackendChild(child);
  } catch (err) {
    console.warn("[echo] backend kill failed:", err.message);
  }
}

module.exports = {
  spawnBackend,
  killBackend,
  loginDesktopOwner,
  ensureOptionalDeps,
  bootstrapCore,
  venvReady,
  pythonExe,
  packagedBackendExecutable,
  requirePackagedBackendExecutable,
  packagedCodexExecutable,
  requirePackagedCodexBundle,
  requirePackagedCodexExecutable,
  packagedEngineEnv,
};
