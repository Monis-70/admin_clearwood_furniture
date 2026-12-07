// postbuild — flattens the static export's segment prefetch files. On Windows, `next build` with
// `output: 'export'` writes them as nested folders (out/a/__next.x/a/__PAGE__.txt) because the
// segment path keeps its backslashes (vercel/next.js#92339); the router asks for the flat name
// (out/a/__next.x.a.__PAGE__.txt), so every link prefetch would be a 404 in the preview, in the
// browser tests, and in production if the export was built on Windows. A flat export is left as is.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Renames every file under a `__next.*` folder to its flat, dot-separated name. */
export function flattenSegments(root) {
  let moved = 0;
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const full = path.join(dir, entry.name);
      if (!entry.name.startsWith('__next.')) {
        visit(full);
        continue;
      }
      const files = [];
      const collect = (current) => {
        for (const item of fs.readdirSync(current, { withFileTypes: true })) {
          const itemPath = path.join(current, item.name);
          if (item.isDirectory()) collect(itemPath);
          else files.push(itemPath);
        }
      };
      collect(full);
      for (const file of files) {
        const flat = path.relative(dir, file).split(path.sep).join('.');
        fs.renameSync(file, path.join(dir, flat));
        moved += 1;
      }
      fs.rmSync(full, { recursive: true, force: true });
    }
  };
  visit(root);
  return moved;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'out');
  if (!fs.existsSync(out)) {
    console.error('No out/ directory: run `next build` first.');
    process.exit(1);
  }
  const moved = flattenSegments(out);
  console.log(
    moved
      ? `Flattened ${moved} segment prefetch file(s) in out/ (vercel/next.js#92339).`
      : 'Segment prefetch files are already flat.',
  );
}
