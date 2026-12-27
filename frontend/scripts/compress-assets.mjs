/**
 * Writes compressed copies beside every built file that compresses well: brotli
 * for current browsers, gzip for the others. The server sends a copy, instead
 * of compressing the same file again for every visitor. index.html is left out:
 * its head is written for each address.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const COPIES = {
  '.br': (content) => promisify(brotliCompress)(content),
  '.gz': (content) => promisify(gzip)(content, { level: constants.Z_BEST_COMPRESSION }),
};
const COMPRESSIBLE = /\.(css|js|mjs|json|svg|txt|xml)$/;

export async function compressAssets(dist) {
  const files = (await readdir(dist, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && COMPRESSIBLE.test(entry.name))
    .map((entry) => path.join(entry.parentPath ?? entry.path, entry.name));
  await Promise.all(files.map(async (file) => {
    const content = await readFile(file);
    for (const [ending, compress] of Object.entries(COPIES)) {
      const packed = await compress(content);
      if (packed.length < content.length) await writeFile(`${file}${ending}`, packed);
    }
  }));
  return files.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const count = await compressAssets(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist'));
  console.log(`Compressed ${count} files`);
}
