/**
 * Copies pdf.js's standard font and CMap data into `public/pdfjs/`.
 *
 * pdf.js does not bundle these: a PDF that uses one of the 14 standard fonts
 * (Helvetica, Times, Courier …) without embedding it renders as a blank white
 * page unless the viewer can fetch the substitute font data at runtime. CMaps
 * are the same story for CJK text.
 *
 * Copied from node_modules rather than committed so they can never drift out
 * of sync with the installed pdfjs-dist version, and served from `public/` so
 * they work offline — no CDN, which this app's offline mode rules out anyway.
 */

import { cp, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'node_modules', 'pdfjs-dist');
const target = path.join(root, 'public', 'pdfjs');

await mkdir(target, { recursive: true });
for (const dir of ['standard_fonts', 'cmaps']) {
  await cp(path.join(source, dir), path.join(target, dir), { recursive: true });
}
