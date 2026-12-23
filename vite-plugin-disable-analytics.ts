import type { Plugin } from "vite";

/**
 * Build-time analytics gate.
 *
 * When VITE_DISABLE_ANALYTICS === "true" (set in the STAGING build only), this strips the entire
 * Google Analytics + Meta Pixel block from index.html — scripts AND the <noscript> tracking pixel —
 * so no tracking is shipped on staging. The block is delimited in client/index.html by:
 *     <!-- ANALYTICS:START ... -->  ...  <!-- ANALYTICS:END -->
 *
 * Production builds do NOT set the variable, so the block is left byte-for-byte unchanged — existing
 * production tracking behavior is fully preserved with zero production configuration change.
 */
const START = "<!-- ANALYTICS:START";
const END = "<!-- ANALYTICS:END -->";

export function disableAnalyticsPlugin(): Plugin {
  const disabled = process.env.VITE_DISABLE_ANALYTICS === "true";
  return {
    name: "disable-analytics",
    transformIndexHtml(html) {
      if (!disabled) return html;
      const start = html.indexOf(START);
      const endIdx = html.indexOf(END);
      if (start === -1 || endIdx === -1 || endIdx < start) return html;
      const before = html.slice(0, start);
      const after = html.slice(endIdx + END.length);
      return `${before}<!-- analytics disabled for this build (VITE_DISABLE_ANALYTICS=true) -->${after}`;
    },
  };
}
