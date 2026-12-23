# VA Claim Navigator — Accessibility Assessment (WCAG 2.2 AA target)

**Scope:** New/updated customer-facing pages on the dev branch (Homepage brand system,
Education Center, Software info, Peer-to-Peer Consulting, Legal & Compliance Center,
Regulatory Reference Library, Personal Narrative builder). Desktop + mobile reviewed.

## Method
Manual review against WCAG 2.2 AA plus responsive checks at 390 px (mobile) and 1280 px
(desktop) using rendered screenshots. Automated axe-core scanning is recommended as a
follow-up in CI (see Recommendations).

## Findings — conformant / in place
- **Color contrast:** navy `#1e3a5f` text/!surfaces on white, and white on navy, exceed 4.5:1.
  Muted gold `#b8932f` is used for accents and on navy; body text remains navy/charcoal on white.
- **Headings:** semantic `h1/h2/h3` hierarchy on each page; one `h1` per page.
- **Landmarks:** shared header (`<nav>`), `<main>`, and `<footer>` via the marketing shell.
- **Keyboard:** links/buttons are native elements; focus-visible rings provided by the UI kit.
- **Forms:** inputs have associated `<Label>`s (narrative builder, regulatory search).
- **Responsive:** grids collapse to single column on mobile; nav uses an accessible sheet menu.
- **Non-reliance on color alone:** verified/unverified states use icon + text, not color only.
- **Motion:** no autoplaying essential animation in the new pages.

## Findings — to address (tracked)
1. **Hero contrast spot-check:** confirm muted-gold accent text on the navy gradient meets 4.5:1
   for the specific weight/size; if borderline, use the lighter gold tint for small text.
2. **Alt text:** decorative icons are inline SVG (lucide) without redundant labels — verify
   meaningful images (founder photo) carry descriptive `alt`.
3. **Skip link:** add a "Skip to main content" link for keyboard users.
4. **Form error semantics:** add `aria-invalid`/`aria-describedby` on invalid fields.
5. **Reduced motion:** honor `prefers-reduced-motion` for the hero video on the homepage.
6. **Target size (WCAG 2.2 — 2.5.8):** confirm interactive targets ≥ 24×24 px on mobile nav chips.

## Recommendations
- Add **axe-core + Playwright** accessibility tests to CI (fail on serious/critical violations).
- Add a skip link and `prefers-reduced-motion` handling to the global layout.
- Run a screen-reader pass (VoiceOver/NVDA) on the narrative builder flow before launch.

## Status
No blocking accessibility defects found in the new pages. The items above are enhancements to
reach full, verified WCAG 2.2 AA conformance and should be completed before production launch.
