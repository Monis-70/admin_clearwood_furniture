// ux:summary — what the UX capture's probes found (playwright.ux.config.ts), by kind. Reads
// .artifacts/ux-admin/*/audit.json and prints, for each kind of finding (an axe rule, a missing or
// second h1, a skipped heading level, sideways scrolling, small targets, raw codes, money and date
// formats, leaked values, layout shift, failed requests, console errors), how many screen × state
// × width cases have it and the first few. The error state answers 500 on purpose, so its 500s are
// left out. MAX=40 shows more examples per kind. A report, not a gate: it always exits 0.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '.artifacts', 'ux-admin');
const MAX = Number(process.env.MAX ?? 12);

if (!fs.existsSync(OUT)) {
  console.error('No .artifacts/ux-admin: run the capture first (npm run ux:capture).');
  process.exit(1);
}

const found = new Map();
const add = (kind, where, detail) => {
  if (!found.has(kind)) found.set(kind, []);
  found.get(kind).push(detail ? `${where} — ${detail}` : where);
};

let screens = 0;
let states = 0;
let screenshots = 0;
for (const dir of fs.readdirSync(OUT, { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  const file = path.join(OUT, dir.name, 'audit.json');
  if (!fs.existsSync(file)) {
    add('no audit.json', dir.name);
    continue;
  }
  const audit = JSON.parse(fs.readFileSync(file, 'utf8'));
  screens += 1;
  screenshots += fs.readdirSync(path.join(OUT, dir.name)).filter((f) => f.endsWith('.png')).length;

  for (const [state, s] of Object.entries(audit.states ?? {})) {
    states += 1;
    const where = `${dir.name} [${state}]`;
    const errorState = state === 'error';
    if (!s.settled) add('did not settle', where);
    const failed = (s.failed ?? []).filter((f) => !(errorState && / 500$/.test(f)));
    if (failed.length) add('failed requests', where, failed.slice(0, 4).join('; '));
    const errors = (s.consoleErrors ?? []).filter(
      (e) => !(errorState && /500|Internal Server Error/i.test(e)),
    );
    if (errors.length) add('console errors', where, errors.slice(0, 3).join(' | ').slice(0, 300));
    if (typeof s.cls === 'number' && s.cls > 0.1) {
      add('layout shift (CLS > 0.1)', where, s.cls.toFixed(3));
    }
    for (const [width, violations] of Object.entries(s.axe ?? {})) {
      for (const v of violations) {
        add(`axe ${v.id} (${v.impact})`, `${where} @${width}`, v.targets.slice(0, 2).join(', '));
      }
    }

    for (const p of s.widths ?? []) {
      const at = `${where} @${p.width}`;
      if (p.h1.length !== 1) add(`h1 count ${p.h1.length}`, at, p.h1.join(' | '));
      if (p.headingSkips.length) {
        add('heading level skipped', at, p.headingSkips.slice(0, 3).join(', '));
      }
      if (p.overflow) {
        const culprits = p.overflow.culprits.slice(0, 3).join(', ');
        add('sideways scroll', at, `${p.overflow.scrollWidth}px: ${culprits}`);
      }
      if (p.smallTargets.count) {
        const examples = p.smallTargets.examples.slice(0, 3).join(', ');
        add('small targets', at, `${p.smallTargets.count}: ${examples}`);
      }
      if (p.rawCodes.length) add('raw codes shown', at, p.rawCodes.slice(0, 5).join(', '));
      if (p.dateIssues.length) add('date format', at, p.dateIssues.slice(0, 3).join(', '));
      if (p.moneyIssues.length) add('money format', at, p.moneyIssues.slice(0, 3).join(', '));
      if (p.leaks.length) add('leaked values', at, p.leaks.slice(0, 3).join(', '));
    }
  }
}

console.log(`screens ${screens}, states ${states}, screenshots ${screenshots}`);
if (found.size === 0) console.log('\nNothing found.');
for (const [kind, list] of [...found.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`\n## ${kind} (${list.length})`);
  for (const line of list.slice(0, MAX)) console.log(`- ${line}`);
  if (list.length > MAX) console.log(`- … ${list.length - MAX} more`);
}
