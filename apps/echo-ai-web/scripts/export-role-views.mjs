// Rebuild the bundled HUD sprites from their transparent turnaround sheets.
// From the repository root: node apps/echo-ai-web/scripts/export-role-views.mjs
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const roles = ["eve", "kane", "raven", "luna", "shion", "noah", "zero", "leon"];
const views = ["front", "side", "back"];
const agents = new URL(
  "../../../packages/echo-runtime/agents/",
  import.meta.url,
);

function poseBounds(pixels, width, height) {
  // Some hands and ribbons cross a third of the sheet. Only a completely
  // transparent column separates poses, including their antialiased edges.
  const poses = [];
  let current;
  for (let x = 0; x < width; x++) {
    let top = height;
    let bottom = 0;
    for (let y = 0; y < height; y++) {
      const offset = 4 * (y * width + x);
      if (pixels[offset + 3] === 0) {
        // Discard invisible chroma-key noise when packing the PNG.
        pixels.writeUInt32LE(0, offset);
        continue;
      }
      top = Math.min(top, y);
      bottom = y + 1;
    }
    if (top === height) {
      current = undefined;
    } else if (current) {
      current.right = x + 1;
      current.top = Math.min(current.top, top);
      current.bottom = Math.max(current.bottom, bottom);
    } else {
      current = { left: x, right: x + 1, top, bottom };
      poses.push(current);
    }
  }
  return poses;
}

for (const role of roles) {
  const dir = new URL(`${role}/visuals/`, agents);
  const source =
    role === "noah" ? "source_turnaround.png" : "source-turnaround.png";
  const { data, info } = await sharp(fileURLToPath(new URL(source, dir)))
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 4)
    throw new Error(`${role}: expected an RGBA sprite sheet`);
  const poses = poseBounds(data, info.width, info.height);
  if (poses.length !== views.length) {
    throw new Error(
      `${role}: expected three separate silhouettes, found ${poses.length}`,
    );
  }

  // Keep one native scale for all three views of a character. The tallest
  // pose occupies 90% of the frame and every pair of shoes meets one baseline.
  const maxHeight = Math.max(...poses.map((p) => p.bottom - p.top));
  const maxWidth = Math.max(...poses.map((p) => p.right - p.left));
  const unit = Math.ceil(Math.max(maxHeight / (3 * 0.9), maxWidth / (2 * 0.9)));
  const width = 2 * unit;
  const height = 3 * unit;
  const bottom = Math.round(height * 0.05);
  for (const [index, pose] of poses.entries()) {
    const w = pose.right - pose.left;
    const h = pose.bottom - pose.top;
    const left = Math.floor((width - w) / 2);
    const output = await sharp(data, {
      raw: { width: info.width, height: info.height, channels: 4 },
    })
      .extract({ left: pose.left, top: pose.top, width: w, height: h })
      .extend({
        left,
        right: width - w - left,
        top: height - h - bottom,
        bottom,
        background: "#00000000",
      })
      .png({ compressionLevel: 9 })
      .toBuffer();
    const target = new URL(`${views[index]}.png`, dir);
    const previous = await readFile(target).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (!previous?.equals(output)) await writeFile(target, output);
  }
  console.log(`${role}: ${width} × ${height}, three views`);
}
