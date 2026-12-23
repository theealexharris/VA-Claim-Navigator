/**
 * Offline test for the build-time analytics gate (staging must ship NO GA/Meta tracking).
 * Validates the real client/index.html markers and the plugin's transform both directions. No build.
 * Run: npm run test:analytics
 */
import { readFileSync } from "fs";
import { resolve } from "path";
import { disableAnalyticsPlugin } from "../../vite-plugin-disable-analytics";

let fail = 0;
const ok = (n: string, c: boolean) => { console.log(`${c ? "PASS" : "FAIL"}  ${n}`); if (!c) fail++; };

const html = readFileSync(resolve("client/index.html"), "utf8");
ok("index.html has ANALYTICS:START/END markers", html.includes("<!-- ANALYTICS:START") && html.includes("<!-- ANALYTICS:END -->"));
ok("index.html block contains GA + Meta Pixel + noscript", /googletagmanager|gtag/i.test(html) && /fbq|connect\.facebook/i.test(html) && /facebook\.com\/tr/i.test(html));

function runTransform(disabled: boolean): string {
  const prev = process.env.VITE_DISABLE_ANALYTICS;
  process.env.VITE_DISABLE_ANALYTICS = disabled ? "true" : "";
  const plugin = disableAnalyticsPlugin();
  const t: any = (plugin as any).transformIndexHtml;
  const fn = typeof t === "function" ? t : t.handler;
  const out = fn.call(plugin, html);
  process.env.VITE_DISABLE_ANALYTICS = prev;
  return typeof out === "string" ? out : html;
}

// Enabled build (production default — var unset): tracking PRESERVED byte-for-byte.
const kept = runTransform(false);
ok("production build (var unset) keeps tracking unchanged", kept === html);

// Staging build (var = true): GA, Meta Pixel, and the noscript pixel ALL stripped.
const stripped = runTransform(true);
ok("staging build strips googletagmanager/gtag", !/googletagmanager|G-HL07D9VTZS/.test(stripped));
ok("staging build strips Meta Pixel (fbq/fbevents)", !/fbq|fbevents|915178521153109/.test(stripped));
ok("staging build strips the noscript facebook.com/tr pixel", !/facebook\.com\/tr/.test(stripped));
ok("staging build leaves the rest of the document intact (root div present)", stripped.includes('<div id="root">'));

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILURE(S)`);
process.exit(fail === 0 ? 0 : 1);
