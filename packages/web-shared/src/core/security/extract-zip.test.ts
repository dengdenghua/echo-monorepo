import { createRequire } from "node:module";
import {
  mkdtemp,
  readFile,
  writeFile,
  mkdir,
  readdir,
  symlink,
  lstat,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

type ExtractFn = (file: string, options: { dir: string }) => Promise<void>;

// Test the exact maintained extractor used by Electron's installer when the
// host environment provides `electron` (monorepo builds omit it via zeroElectron).
function resolveExtractZip(): ExtractFn | null {
  const candidates = [
    path.join(process.cwd(), "package.json"),
    import.meta.url,
  ];
  for (const base of candidates) {
    try {
      const electronPkg = createRequire(base).resolve("electron/package.json");
      const mod = createRequire(electronPkg)("@electron-internal/extract-zip");
      if (mod && typeof mod.extract === "function") {
        return mod.extract;
      }
    } catch {
      // Electron package is optional in converged zero-Electron workspaces.
    }
  }
  return null;
}

const resolvedExtract = resolveExtractZip();
const extract: ExtractFn = (file, options) => {
  if (!resolvedExtract) {
    throw new Error("@electron-internal/extract-zip is unavailable");
  }
  return resolvedExtract(file, options);
};
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

function crc32(bytes: Buffer) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++)
      value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
}

// Stored ZIP entries with explicit Unix mode bits, including duplicate names.
function zip(entries: { name: string; data: string; link?: boolean }[]) {
  const files: Buffer[] = [],
    index: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name),
      data = Buffer.from(entry.data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(0x0314, 4);
    header.copy(central, 6, 4, 28);
    central.writeUInt32LE(((entry.link ? 0o120777 : 0o100644) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    files.push(header, name, data);
    index.push(central, name);
    offset += header.length + name.length + data.length;
  }
  const directory = Buffer.concat(index),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, directory, end]);
}

async function fixture(entries: Parameters<typeof zip>[0]) {
  const root = await mkdtemp(path.join(tmpdir(), "echo-extract-test-"));
  roots.push(root);
  const archive = path.join(root, "input.zip"),
    dir = path.join(root, "output");
  await writeFile(archive, zip(entries));
  await mkdir(dir);
  return { root, archive, dir };
}

const escapingLinkTargets = [
  "../outside.txt",
  "/tmp/outside.txt",
  ...(process.platform === "win32" ? ["C:\\outside.txt"] : []),
];

describe.skipIf(!resolvedExtract)("electron extract-zip symlink safety", () => {
it.each(escapingLinkTargets)(
  "blocks symlink target %s before creating it",
  async (target) => {
    const { root, archive, dir } = await fixture([
      { name: "link", data: target, link: true },
    ]);
    await writeFile(path.join(root, "outside.txt"), "untouched");
    await expect(extract(archive, { dir })).rejects.toThrow();
    expect(await readFile(path.join(root, "outside.txt"), "utf8")).toBe(
      "untouched",
    );
    await expect(lstat(path.join(dir, "link"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  },
);

it("does not create directories through an existing outside junction", async () => {
  const { root, archive, dir } = await fixture([
    { name: "link/new/entry", data: "bad" },
  ]);
  const outside = path.join(root, "outside");
  await mkdir(outside);
  await symlink(outside, path.join(dir, "link"), "junction");
  await expect(extract(archive, { dir })).rejects.toThrow();
  await expect(lstat(path.join(outside, "new"))).rejects.toMatchObject({
    code: "ENOENT",
  });
});

it("rejects a final-component link instead of following it", async () => {
  const { root, archive, dir } = await fixture([
    { name: "entry", data: "bad" },
  ]);
  const outside = path.join(root, "outside");
  await mkdir(outside);
  await symlink(outside, path.join(dir, "entry"), "junction");
  if (process.platform === "win32") {
    await expect(extract(archive, { dir })).rejects.toThrow();
    expect((await lstat(path.join(dir, "entry"))).isSymbolicLink()).toBe(true);
  } else {
    // Native POSIX extraction safely unlinks a pre-existing final symlink and
    // writes a confined regular file without following into `outside`.
    await extract(archive, { dir });
    expect((await lstat(path.join(dir, "entry"))).isFile()).toBe(true);
    expect(await readdir(outside)).toEqual([]);
  }
});

it.each(["parent", "target"])(
  "resolves %s aliases before processing link traversal",
  async (aliasLocation) => {
    const { archive, dir } = await fixture([
      {
        name: aliasLocation === "parent" ? "alias/escape" : "escape",
        data: aliasLocation === "parent" ? "../outside" : "alias/../outside",
        link: true,
      },
    ]);
    await symlink(dir, path.join(dir, "alias"), "junction");
    await expect(extract(archive, { dir })).rejects.toThrow();
    await expect(lstat(path.join(dir, "escape"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  },
);

// The native replacement has no onEntry callback. Test archive paths directly.
it.each(["../escape/new/file", "/tmp/escape/new/file", "C:\\escape\\new\\file"])(
  "confines archive filename %s to the destination",
  async (name) => {
    const { root, archive, dir } = await fixture([{ name, data: "bad" }]);
    if (!name.startsWith("..")) {
      await extract(archive, { dir });
      // Absolute names are normalized by the native extractor, never written at the root.
      const normalized = name.startsWith("C:") ? "escape/new/file" : "tmp/escape/new/file";
      expect(await readFile(path.join(dir, normalized), "utf8")).toBe("bad");
    } else await expect(extract(archive, { dir })).rejects.toThrow();
    await expect(lstat(path.join(root, "escape"))).rejects.toMatchObject({ code: "ENOENT" });
  },
);

it("duplicate entries cannot use an earlier symlink to overwrite outside", async () => {
  const { root, archive, dir } = await fixture([
    { name: "link", data: "../outside.txt", link: true },
    { name: "link", data: "overwrite" },
  ]);
  await writeFile(path.join(root, "outside.txt"), "untouched");
  // Native extraction resolves duplicate names before materializing entries.
  await extract(archive, { dir });
  expect(await readFile(path.join(root, "outside.txt"), "utf8")).toBe("untouched");
  expect((await lstat(path.join(dir, "link"))).isFile()).toBe(true);
  expect(await readFile(path.join(dir, "link"), "utf8")).toBe("overwrite");
});

it("extracts normal files and can replace a previous regular file", async () => {
  const { archive, dir } = await fixture([
    { name: "folder/file", data: "hello" },
  ]);
  await extract(archive, { dir });
  await extract(archive, { dir });
  expect(await readFile(path.join(dir, "folder/file"), "utf8")).toBe("hello");
});

it.skipIf(process.platform === "win32")(
  "preserves confined framework links and replaces links without following them",
  async () => {
    const { archive, dir } = await fixture([
      { name: "Versions/A/binary", data: "executable" },
      { name: "Versions/Current", data: "A", link: true },
      { name: "binary", data: "Versions/Current/binary", link: true },
    ]);
    await extract(archive, { dir });
    expect(await readFile(path.join(dir, "binary"), "utf8")).toBe("executable");
    await writeFile(archive, zip([{ name: "binary", data: "overwrite" }]));
    await extract(archive, { dir });
    expect((await lstat(path.join(dir, "binary"))).isFile()).toBe(true);
    expect(await readFile(path.join(dir, "binary"), "utf8")).toBe("overwrite");
    expect(await readFile(path.join(dir, "Versions/A/binary"), "utf8")).toBe(
      "executable",
    );
  },
);
});
