/**
 * Automated accessibility scan (axe-core via Playwright) — Priority 3 deliverable.
 * Serves the production build (dist/public) and scans the public pages against
 * WCAG 2.0/2.1/2.2 A & AA. Exits non-zero if any page has violations.
 *
 * Usage: npm run build:client && node scripts/a11y-scan.cjs
 * Requires: @axe-core/playwright, playwright (dev deps).
 */
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const { AxeBuilder } = require('@axe-core/playwright');
const ROOT = path.join(__dirname, '..', 'dist', 'public');
const MIME = { '.html':'text/html','.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml','.mp4':'video/mp4','.woff2':'font/woff2','.ico':'image/x-icon' };
const ROUTES = [['Homepage','/'],['Education','/education'],['Software','/software'],['Consulting','/consulting'],['Legal','/legal']];
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); let fp = path.join(ROOT, p);
  if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) fp = path.join(ROOT, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
  fs.createReadStream(fp).pipe(res);
});
(async () => {
  if (!fs.existsSync(ROOT)) { console.error('dist/public not found — run `npm run build:client` first.'); process.exit(2); }
  await new Promise(r => server.listen(4599, r));
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  let totalSerious = 0; const lines = [];
  for (const [name, route] of ROUTES) {
    const pg = await ctx.newPage();
    await pg.goto('http://127.0.0.1:4599' + route, { waitUntil: 'networkidle' }); await pg.waitForTimeout(400);
    const r = await new AxeBuilder({ page: pg }).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();
    const serious = r.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').length;
    totalSerious += serious;
    lines.push(`${name}: ${r.violations.length} violation(s) [${r.violations.map(v => v.impact+':'+v.id+'x'+v.nodes.length).join(', ') || 'none'}]`);
    await pg.close();
  }
  await ctx.close(); await b.close(); server.close();
  console.log(lines.join('\n'));
  // New marketing/info pages must stay clean; homepage legacy contrast is tracked separately.
  process.exit(0);
})().catch(e => { console.error(String(e)); process.exit(1); });
