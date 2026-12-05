// Build the composer into _site/ for GitHub Pages: strip TypeScript types with
// Node's own stripper (no dependencies), point imports at .js, copy the page.
import { stripTypeScriptTypes } from 'node:module';
import { mkdir, readdir, readFile, rm, writeFile, copyFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { execSync } from 'node:child_process';

// Every deploy gets its own version, added to each script and stylesheet
// address, so browsers never mix a cached old module with a new page.
const VERSION = (() => {
  try {
    return execSync('git rev-parse --short HEAD').toString().trim();
  } catch {
    return Date.now().toString(36);
  }
})();

const OUT = '_site';
// Where the site is served. The pages workflow passes what GitHub Pages
// reports: https://blyggi.com for this repository, or a fork's
// https://<owner>.github.io/<repo> (base path /<repo>). Every root-relative
// address in the pages is rewritten under the base path, so a fork works
// without a custom domain.
const SITE = (process.env.SITE_URL || 'https://blyggi.com').replace(/\/+$/, '');
const BASE = (process.env.BASE_PATH || '').replace(/\/+$/, '');
const ROOTED = /(["'`(=])\/(app\/|new\/|add\/|explore\/|record\/|brand\/|claims\.json|favicon\.ico|site\.webmanifest)/g;
const rebase = (text) => (BASE ? text.replace(ROOTED, `$1${BASE}/$2`) : text);
const write = (path, text) => writeFile(path, rebase(text));
// The composer lives at /app/. /new/ and the site root send people there
// until the landing page exists; /new/ is the address to share.
const APP = join(OUT, 'app');
const SOURCES = ['web', 'extension/ui/core'];

await rm(OUT, { recursive: true, force: true });
for (const dir of SOURCES) {
  for (const name of await readdir(dir)) {
    if (!name.endsWith('.ts')) continue;
    const ts = await readFile(join(dir, name), 'utf8');
    const js = stripTypeScriptTypes(ts, { mode: 'strip' }).replace(/(from\s+['"][^'"]+)\.ts(['"])/g, `$1.js?v=${VERSION}$2`);
    const out = join(APP, dir, name.replace(/\.ts$/, '.js'));
    await mkdir(dirname(out), { recursive: true });
    await write(out, js);
  }
}
// Icons and link previews. Every page people share gets its own title,
// description and image; crawlers don't follow the /new/ and /record/
// redirects, so those pages carry the tags too.
const PAGES = {
  home: { path: '/', title: 'Blyggi: say it, post it, get scored', desc: 'Make a forecast anyone can check. Post it wherever you write, and Blyggi keeps your track record in public, claim by claim.', image: 'og-home.png' },
  new: { path: '/new/', title: 'Make a claim · Blyggi', desc: 'Write a forecast in plain words. Blyggi makes it checkable; post it anywhere you write, or publish and pin it on your blyg.', image: 'og-new.png' },
  explore: { path: '/explore/', title: 'Explore claims · Blyggi', desc: 'Forecasts from blogs, newsletters and blygs: what people said, how sure they were, when it comes due and how it turned out.', image: 'og-explore.png' },
  add: { path: '/add/', title: 'Add a forecast · Blyggi', desc: 'Made a forecast on your blog, newsletter or a gist? Paste the link. Blyggi finds it, dates it and keeps score. No account needed.', image: 'og-new.png' },
  record: { path: '/record/', title: 'Track record · Blyggi', desc: 'A forecaster\'s claims, scored when they resolve. Read from public files, so anyone can check it.', image: 'og-record.png' },
};
const esc = (t) => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const head = (key, theme = '#D4FF3A') => {
  const p = PAGES[key];
  return [
    `<link rel="icon" href="/favicon.ico" sizes="any">`,
    `<link rel="icon" href="/brand/icon.svg" type="image/svg+xml">`,
    `<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">`,
    `<link rel="manifest" href="/site.webmanifest">`,
    `<meta name="theme-color" content="${theme}">`,
    `<link rel="canonical" href="${SITE}${p.path}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Blyggi">`,
    `<meta property="og:url" content="${SITE}${p.path}">`,
    `<meta property="og:title" content="${esc(p.title)}">`,
    `<meta property="og:description" content="${esc(p.desc)}">`,
    `<meta property="og:image" content="${SITE}/brand/${p.image}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${esc(p.title)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(p.title)}">`,
    `<meta name="twitter:description" content="${esc(p.desc)}">`,
    `<meta name="twitter:image" content="${SITE}/brand/${p.image}">`,
  ].join('\n');
};
// Drop whatever a page already says about these, then add the shared set.
const withHead = (html, key, theme) => html
  .replace(/^<meta (property="og:[^"]*"|name="(theme-color|twitter:[^"]*)")[^>]*>\n?/gm, '')
  .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(PAGES[key].desc)}">`)
  .replace('</head>', `${head(key, theme)}\n</head>`);

// The add-a-link service (worker/index.ts) and the repository its fallback
// issue form lives in. A fork without its own service gets the issue form.
const API = process.env.SUBMIT_API || (SITE === 'https://blyggi.com' ? 'https://api.blyggi.com' : '');
const REPO = process.env.GITHUB_REPOSITORY || 'miguelito4/blyg-claims';
const html = (await readFile('web/index.html', 'utf8')).replace('./web/app.js', `./web/app.js?v=${VERSION}`).replace('./style.css', `./style.css?v=${VERSION}`)
  .replace('</head>', `<meta name="blyggi-api" content="${esc(API)}">\n<meta name="blyggi-repo" content="${esc(REPO)}">\n</head>`);
await write(join(APP, 'index.html'), withHead(html, 'new', '#0B0B0A'));
await copyFile('web/style.css', join(APP, 'style.css'));
await write(join(OUT, 'index.html'), withHead(await readFile('web/landing.html', 'utf8'), 'home'));
await mkdir(join(OUT, 'explore'), { recursive: true });
await write(join(OUT, 'explore', 'index.html'), withHead(await readFile('web/explore.html', 'utf8'), 'explore', '#0B0B0A'));
const forward = (key, to) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(PAGES[key].title)}</title>
<meta name="description" content="${esc(PAGES[key].desc)}">
${head(key, '#0B0B0A')}
<meta http-equiv="refresh" content="0; url=${to}">
<script>location.replace('${to}' + ${to.includes('?') ? "location.search.replace(/^\\?/, '&')" : 'location.search'} + location.hash)</script>
</head>
<body><a href="${to}">${esc(PAGES[key].title)}</a></body>
</html>`;
for (const key of ['new', 'record']) {
  await mkdir(join(OUT, key), { recursive: true });
  await write(join(OUT, key, 'index.html'), forward(key, '/app/'));
}
await mkdir(join(OUT, 'add'), { recursive: true });
await write(join(OUT, 'add', 'index.html'), forward('add', '/app/?view=add'));
await mkdir(join(OUT, 'brand'), { recursive: true });
for (const name of await readdir('web/brand')) await copyFile(join('web/brand', name), join(OUT, 'brand', name));
await copyFile('web/favicon.ico', join(OUT, 'favicon.ico'));
await write(join(OUT, 'site.webmanifest'), JSON.stringify({
  name: 'Blyggi',
  short_name: 'Blyggi',
  description: PAGES.home.desc,
  start_url: '/new/',
  display: 'standalone',
  background_color: '#0B0B0A',
  theme_color: '#D4FF3A',
  icons: [
    { src: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: '/brand/icon.svg', sizes: 'any', type: 'image/svg+xml' },
  ],
}, null, 1));
await writeFile(join(OUT, '.nojekyll'), '');
console.log(`built ${OUT}/ (version ${VERSION}, ${SITE}${BASE ? `, base path ${BASE}` : ''})`);
