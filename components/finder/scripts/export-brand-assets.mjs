// Export runtime sizes from the unmodified imagegen master using existing sharp.
import sharp from "sharp";
import fs from "node:fs/promises";

const master = "assets/branding/lingtu-search-master.png";
for (const [file, size] of [
  ["src/assets/lingtu-search.png", 256],
  ["src/assets/lingtu-search-favicon.png", 64],
  ["desktop/assets/lingtu-search-256.png", 256],
  ["assets/branding/lingtu-search-512.png", 512],
]) {
  await fs.mkdir(new URL("../" + file.slice(0, file.lastIndexOf("/")), import.meta.url), { recursive: true });
  await sharp(master).resize(size, size).png().toFile(file);
  console.log(`${file}: ${size} × ${size}`);
}
