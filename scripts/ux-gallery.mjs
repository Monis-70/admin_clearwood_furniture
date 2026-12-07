// ux:gallery — builds .artifacts/ux-admin/index.html from the UX capture (playwright.ux.config.ts):
// every screen, grouped by the navigation, as a state × width grid of screenshots with the
// probe's and axe's findings beside it. Open the file in a browser; it needs no server.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '.artifacts', 'ux-admin');
const STATES = ['populated', 'empty', 'error', 'loading', 'read-only'];
const WIDTHS = [375, 768, 1280, 1920];
const GROUPS = [
  'Overview',
  'Catalog',
  'Media',
  'Pricing',
  'Search',
  'Content',
  'Customers',
  'Enquiries',
  'Orders',
  'Settings',
  'Account',
];

if (!fs.existsSync(OUT)) {
  console.error('No .artifacts/ux-admin: run the capture first (npm run ux:capture).');
  process.exit(1);
}

const escape = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
  );

const audits = fs
  .readdirSync(OUT, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(OUT, entry.name, 'audit.json')))
  .map((entry) => ({
    dir: entry.name,
    ...JSON.parse(fs.readFileSync(path.join(OUT, entry.name, 'audit.json'), 'utf8')),
  }));

function flags(state) {
  const items = [];
  if (!state.settled) items.push('never settled');
  if (state.failed?.length) items.push(`failed responses: ${state.failed.slice(0, 6).join(', ')}`);
  if (state.consoleErrors.length) items.push(`${state.consoleErrors.length} console error(s)`);
  for (const [width, violations] of Object.entries(state.axe)) {
    if (violations.length)
      items.push(`axe ${width}px: ${violations.map((v) => `${v.id} (${v.impact})`).join(', ')}`);
  }
  const overflow = state.widths.filter((w) => w.overflow).map((w) => w.width);
  if (overflow.length) items.push(`scrolls sideways at ${overflow.join(', ')} px`);
  const h1 = state.widths.find((w) => w.width === 1280)?.h1 ?? [];
  if (h1.length !== 1) items.push(`${h1.length} h1`);
  const skips = state.widths.find((w) => w.width === 1280)?.headingSkips ?? [];
  if (skips.length) items.push(`heading skips: ${skips.join('; ')}`);
  const phone = state.widths.find((w) => w.width === 375);
  if (phone?.smallTargets.count) items.push(`${phone.smallTargets.count} small target(s) at 375`);
  const any = (key) => [...new Set(state.widths.flatMap((w) => w[key]))];
  for (const [key, label] of [
    ['rawCodes', 'raw codes'],
    ['dateIssues', 'dates'],
    ['moneyIssues', 'money'],
    ['leaks', 'leaks'],
  ]) {
    const values = any(key);
    if (values.length) items.push(`${label}: ${values.slice(0, 6).join(', ')}`);
  }
  if (state.cls !== null && state.cls > 0.1) items.push(`layout shift ${state.cls.toFixed(3)}`);
  return items;
}

function screenCard(audit) {
  const rows = STATES.filter((state) => audit.states[state])
    .map((state) => {
      const cells = WIDTHS.map((width) => {
        const file = `${audit.dir}/${state}-${width}.png`;
        if (!fs.existsSync(path.join(OUT, file))) return '<td></td>';
        return `<td><a href="${escape(file)}" target="_blank" rel="noopener"><img src="${escape(file)}" alt="${escape(`${audit.label}, ${state}, ${width} px`)}" loading="lazy" width="180"></a></td>`;
      }).join('');
      const found = flags(audit.states[state]);
      const notes = found.length
        ? `<ul>${found.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>`
        : '<p class="ok">No automated findings</p>';
      return `<tr><th scope="row">${escape(state)}</th>${cells}<td class="notes">${notes}</td></tr>`;
    })
    .join('');
  const onHold = Object.values(audit.states).some((state) => state.widths.some((w) => w.onHold));
  return `<section class="screen" id="${escape(audit.dir)}">
  <h3>${escape(audit.label)} <code>${escape(audit.route)}</code>${onHold ? ' <span class="tag">on hold shown</span>' : ''}</h3>
  <table><thead><tr><th scope="col">State</th>${WIDTHS.map((w) => `<th scope="col">${w} px</th>`).join('')}<th scope="col">Automated findings</th></tr></thead><tbody>${rows}</tbody></table>
</section>`;
}

const byGroup = GROUPS.map((group) => ({
  group,
  screens: audits.filter((audit) => audit.group === group),
})).filter((entry) => entry.screens.length);
const stray = audits.filter((audit) => !GROUPS.includes(audit.group));
if (stray.length) byGroup.push({ group: 'Other', screens: stray });

const shots = audits.reduce(
  (sum, audit) => sum + Object.keys(audit.states).length * WIDTHS.length,
  0,
);
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ClearWood admin — UX capture</title>
<style>
  body { font: 14px/1.45 system-ui, sans-serif; margin: 0; color: #1e1a16; background: #faf7f2; }
  header, main { padding: 16px 24px; }
  header { background: #fff; border-bottom: 1px solid #e3dace; position: sticky; top: 0; z-index: 1; }
  nav a { margin-right: 12px; color: #8f4a2b; }
  h2 { margin-top: 32px; border-bottom: 2px solid #8f4a2b; }
  .screen { background: #fff; border: 1px solid #e3dace; border-radius: 8px; padding: 12px 16px; margin: 16px 0; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border-top: 1px solid #efe6da; padding: 6px; vertical-align: top; text-align: left; }
  td img { display: block; width: 180px; max-height: 260px; object-fit: cover; object-position: top; border: 1px solid #e3dace; }
  td.notes { font-size: 12px; min-width: 260px; }
  td.notes ul { margin: 0; padding-left: 16px; }
  .ok { color: #24664a; margin: 0; }
  .tag { font-size: 12px; background: #fff4e0; color: #8a5300; padding: 2px 6px; border-radius: 6px; }
  code { font-size: 12px; color: #6b6058; }
</style>
</head>
<body>
<header>
  <h1>ClearWood admin — UX capture</h1>
  <p>${audits.length} screens, ${shots} screenshots (states × 375 / 768 / 1280 / 1920 px), fake API with the Pass 4 fixtures, clock frozen at 7 Dec 2026, 10:30 IST. Captured ${escape(audits[0]?.capturedAt ?? '')}. Click a thumbnail for the full page.</p>
  <nav aria-label="Groups">${byGroup.map(({ group }) => `<a href="#g-${escape(group)}">${escape(group)}</a>`).join('')}</nav>
</header>
<main>
${byGroup.map(({ group, screens }) => `<h2 id="g-${escape(group)}">${escape(group)}</h2>\n${screens.map(screenCard).join('\n')}`).join('\n')}
</main>
</body>
</html>
`;
fs.writeFileSync(path.join(OUT, 'index.html'), html);
console.log(
  `Gallery: ${path.join(OUT, 'index.html')} (${audits.length} screens, ${shots} screenshots)`,
);
