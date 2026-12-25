import { URL } from "node:url";
import { PNG } from "pngjs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Compare area averages rather than exact glyph edges. Local and CI Chromium
// use different OS text rasterizers. Keep the original full-size capture as
// a review artifact and commit only the small reference maps.
export function tiles(buffer) {
  const { data, width, height } = PNG.sync.read(buffer);
  const size = 24;
  const result = new PNG({
    width: Math.ceil(width / size),
    height: Math.ceil(height / size),
  });
  for (let y = 0; y < height; y += size)
    for (let x = 0; x < width; x += size) {
      const sums = [0, 0, 0];
      let count = 0;
      for (let i = y; i < Math.min(y + size, height); i++)
        for (let j = x; j < Math.min(x + size, width); j++) {
          for (let c = 0; c < 3; c++) sums[c] += data[4 * (i * width + j) + c];
          count++;
        }
      const pos = 4 * ((y / size) * result.width + x / size);
      for (let c = 0; c < 3; c++)
        result.data[pos + c] = Math.round(sums[c] / count);
      result.data[pos + 3] = 255;
    }
  return result;
}

export function difference(actual, expected) {
  if (actual.width !== expected.width || actual.height !== expected.height)
    throw new Error("Viewport changed");
  let total = 0,
    changed = 0;
  const diff = new PNG({ width: actual.width, height: actual.height });
  const count = actual.width * actual.height;
  for (let i = 0; i < actual.data.length; i += 4) {
    const delta = Math.max(
      ...[0, 1, 2].map((c) =>
        Math.abs(actual.data[i + c] - expected.data[i + c]),
      ),
    );
    total += delta;
    if (delta > 24) changed++;
    diff.data.set([Math.min(255, delta * 5), 0, 0, 255], i);
  }
  return { diff, mean: total / count, fraction: changed / count };
}

export async function compare(name, buffer, folder, candidate) {
  const image = tiles(buffer);
  const file = name + ".tiles.png";
  await writeFile(join(folder, file), PNG.sync.write(image));
  if (candidate) return;
  const reference = PNG.sync.read(
    await readFile(new URL("./references/" + file, import.meta.url)),
  );
  const { diff, mean, fraction } = difference(image, reference);
  if (mean > 4 || fraction > 0.04) {
    await writeFile(join(folder, name + ".diff.png"), PNG.sync.write(diff));
    throw new Error(
      name +
        " changed: mean channel delta " +
        mean.toFixed(2) +
        ", " +
        (fraction * 100).toFixed(2) +
        "% of tiles above 24",
    );
  }
}
