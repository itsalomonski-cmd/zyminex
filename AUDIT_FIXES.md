# Zyminex Plus — Audit Fixes Report

**Date:** 2026-12-02
**Site:** https://zyminex.plus (Next.js 15.5 App Router, Tailwind CSS v4.1, Vercel behind Cloudflare)
**Status:** All changes are in the local working copy. **Nothing has been committed or deployed.**
The live site still shows the old behaviour until this is deployed.

---

## 1. Summary

| # | Area | Result |
|---|---|---|
| 1 | **Unstyled pages / design rendering** | **Fixed.** Root cause found and fixed at build level, verified on 35 pages |
| 2 | Content hidden until JavaScript runs | Fixed (hidden streamed sections, invisible hero, no-JS fallback) |
| 3 | Performance (LCP, images, fonts) | Fixed: hero paints immediately, images −27% / −35%, unused font removed |
| 4 | SEO (canonicals, sitemap, metadata, headings, anchors, schema) | Fixed |
| 5 | Keyword cannibalization (`/` vs `/zyminex`) | Fixed with canonical consolidation |
| 6 | Layout bug (comparison table) | Fixed |
| 7 | Mobile | Verified on all pages, no defects found |
| 8 | Console errors, broken links, missing alt | None found |
| — | **Hard locks** (channels, copyright, service core) | **Not touched** (see section 6) |

---

## 2. Priority 1: the design rendering bug (unstyled page)

### Symptom
The site sometimes appears as raw HTML: blue underlined links, bullet-point menus, unsized images,
no colours or layout.

### Investigation
- **CSS loading is correct.**
  - `app/layout.tsx` imports `globals.css`.
  - Tailwind v4 is configured in `postcss.config.mjs`. There is no `_app.tsx`.
  - Both stylesheets are `<link rel="stylesheet">` tags in `<head>`, so they block rendering. They return
    `200 text/css` for browsers and Googlebot.
- **No hydration errors.** All 34 pages were loaded in Chrome: 0 console errors, 0 exceptions, 0 failed requests.
- **Root cause.** Tailwind v4 wraps almost all of the site's CSS in **cascade layers** (`@layer theme`,
  `@layer base`, `@layer utilities`).
  - Any browser or renderer without cascade-layer support **ignores every rule inside `@layer`**. That
    includes Chrome or Android WebView before 99, Safari before 15.4, Firefox before 97, many older
    Smart TV browsers and many SEO/screenshot crawlers.
  - Measured: of the 111 KB stylesheet, only **5 KB** survives in such an engine.
  - Screenshot evidence: rendering the homepage with layers removed, as those engines do, gives exactly
    the reported symptom.
  - The pixel difference against the normal page is 85–97% of all pixels, across 3 pages at desktop and
    mobile widths.

### Fix: flatten the cascade layers at build time
- **New file `postcss/flatten-cascade-layers.cjs`.** A small local PostCSS plugin that runs after Tailwind.
  - It removes the `@layer` wrappers, so no engine can drop the rules.
  - It keeps the exact layer priority by adding `:not(#\#)` to selectors. This matches every element
    but raises specificity.
  - The technique is the same as the standard `@csstools/postcss-cascade-layers` plugin.
- **New file `postcss/layer-boost.cjs`.** Shared selector helpers plus the fixed weight for unlayered CSS.
- **`postcss.config.mjs`:** the plugin is registered between Tailwind and Autoprefixer.
- **`app/blog/[slug]/page.tsx`:** each article's own `<style>` block (`ARTICLE_STYLE_BLOCK`, unlayered
  CSS inserted into the HTML) gets the same weight at render time. Without this, the article lists, FAQ
  cards and links would have lost to Tailwind utilities after flattening.
  - This was caught during testing (see "Verification") and fixed. The article text is unchanged.
- **Safety:** the build fails with a clear message if Tailwind ever needs more weight than the shared
  constant. The plugin also warns if `!important` or nested layers could change the cascade. The current
  build has 0 warnings.
- **Why not install the official csstools package:** adding a dependency was blocked in this environment,
  so the same technique was written locally with no new third-party code. `package.json` and the lockfile
  are unchanged.
- **Cost:** the stylesheet grows from 16.0 KB to 17.4 KB compressed (+1.4 KB).

### Verification
- **Old-engine view.** The flattened CSS contains 0 `@layer` blocks, so an engine without layer support
  keeps 100% of the styling instead of 5%.
- **Modern browsers are unchanged.** In Chrome, I compared the computed style of every element on every
  page with the original layered CSS against the flattened CSS:
  - 67 properties per element, plus `::before` and `::after`.
  - All 34 sitemap pages plus the 404 page, at 1440 px and 390 px.
  - **Result: 0 differences.** The only differences seen were on the homepage, and they changed from run
    to run: elements caught mid-animation (for example opacity 0.9965). Comparing the layered CSS with
    itself shows the same kind of noise.
  - The first run found 167 differing elements on article pages, caused by the article `<style>` block.
    That was fixed as described above, and the re-run shows 0.
- **Pixel comparison.** The homepage and `/pricing` are pixel-identical at both widths.

### Other causes of an "unstyled / empty" first view (also fixed)
| Cause | Fix |
|---|---|
| 5 homepage sections (pricing, catalog, partners, server map, FAQ) were sent as hidden `<div hidden id="S:n">` streaming blocks; non-JS crawlers saw spinners | Loaded with static imports in `app/page.tsx`: 0 hidden blocks (was 5) |
| 42 homepage elements, including the hero H1 and prices, rendered at `opacity:0` until JavaScript animated them in | `<noscript>` style fallback in `app/layout.tsx` (JS visitors see no change); hero fade removed on 6 pages (below) |

**Note:** when the site runs in development mode (`next dev`), Next.js injects CSS with JavaScript, so a
short unstyled flash there is normal. It does not happen in production builds.

---

## 3. Performance fixes

| Problem | Evidence | Fix | Result |
|---|---|---|---|
| Hero (LCP element) hidden until JS loaded, then faded in over 0.7 s | `FadeIn` wrappers render `opacity:0` | Hero wrappers replaced by plain `<div>`s with identical classes on `/`, `/zyminex`, `/reseller`, `/support`, `/setup`, `/pricing` | H1 visible in the first HTML paint on all 6 pages |
| Oversized images sent to every device | `global.png` 978 KB, `neon.webp` 509 KB (lossless), `hero.webp` 241 KB, `background.webp` 112 KB at 1920 px to phones, a 75 KB logo shown at 160 px; several `sizes` attributes without `srcSet` (ignored) | Served through the existing `/_next/image` optimizer with responsive `srcSet` (new helper `optimizedSrcSet()`) | Homepage images: **mobile 3,840 KB → 2,794 KB (−27%)**, **desktop 4,580 KB → 2,975 KB (−35%)**; all 58 optimized URLs return 200; no visible quality change |
| Unused font downloaded and preloaded | Montserrat (6 weights × 2 styles) was only exposed as `--font-montserrat`, which nothing uses; live HTML preloads 2 Montserrat files on every page | Removed from `app/layout.tsx` | Font CSS 22.5 KB → 5.0 KB; 7 → 5 font preloads on live after deploy; no visual change (the font was never rendered) |
| Unused connections | Preconnects to fonts.googleapis.com / fonts.gstatic.com, which are never used because fonts are self-hosted | Removed | 2 fewer connections |
| `X-Powered-By: Next.js` header | Present on every response | `poweredByHeader: false` in `next.config.ts` | Header absent |

---

## 4. SEO fixes

| Problem | Fix | File(s) |
|---|---|---|
| **Keyword cannibalization:** `/zyminex` had the same H1 ("Zyminex Premium IPTV Provider"), purpose and offers as the homepage and competed for "zyminex / zyminex iptv / zyminex tv". Nothing linked to it internally | `/zyminex` stays live (200) for visitors, but its canonical, hreflang and `og:url` now point to the homepage, and it is removed from the sitemap | `app/zyminex/layout.tsx`, `app/sitemap.ts` |
| Player queries ("best iptv player" and similar) | Already one target, `/blog/best-iptv-players`, which receives all 7 internal "IPTV player" anchors. No change needed | — |
| Low-CTR articles (Search Console) | New SEO title and meta description for 4 articles. **Only `metatitle` / `metadescription` changed;** visible titles and body text unchanged | `lib/blog.ts` |
| Heading structure | Comparison-table column labels changed from `h3` to `p`; 3 section titles corrected `h3` → `h2` | `app/page.tsx` |
| Long link anchors (250–300 characters) | Blog cards: link moved to the title, and the whole card stays clickable (stretched link) | `app/page.tsx`, `app/blog/page.tsx`, `app/components/ArticleScrollSidebar.tsx` |
| Relative URLs in JSON-LD | Absolute URLs in 6 places | `app/layout.tsx`, `app/faq/page.tsx`, `app/pricing/layout.tsx`, `app/reseller/layout.tsx`, `app/setup/layout.tsx`, `app/zyminex/layout.tsx` |
| Privacy meta description 193 characters | Shortened to 143 | `app/privacy/page.tsx` |

**Task 4 metadata (before → after):**

| Article | New title | New description |
|---|---|---|
| best-iptv-players | Best IPTV Players 2026: 5 Apps Ranked & Tested | What is the best IPTV player? We compare IPTV Smarters Pro, TiviMate, IBO Player Pro, XCIPTV and GSE on Firestick, Smart TV and Apple TV. |
| fix-iptv-buffering | How to Fix IPTV Buffering: 7 Steps That Work (2026) | IPTV buffering or freezing? Work through 7 fixes: device speed test, DNS, decoder, buffer size, VPN and restart order, plus how to spot a provider problem. |
| zyminex-review-honest-look | Zyminex Review 2026: Is It Legit? Pros, Cons & Pricing | Honest Zyminex IPTV review: what works, where it falls short (Roku, 24-hour trial, no phone support), 6 legitimacy checks and full pricing. |
| best-iptv-for-firestick | Best IPTV for Firestick 2026: Top 3 Apps & Setup Guide | The 3 best IPTV apps for Firestick (IPTV Smarters Pro, TiviMate, XCIPTV), which Firestick model to buy, install steps and the fix that stops buffering. |

Previous titles: "Best IPTV Players: Ranked & Tested", "Fix IPTV Buffering: Complete Step-by-Step Guide",
"Zyminex Review + Is It Legit? An Honest Look at What Works" and "Best IPTV for Firestick: Install,
Setup & Stop Buffering".

### Redirects (measured on live)
| URL | Status | Destination | Verdict |
|---|---|---|---|
| `/blog/what-is-iptv-how-it-works-guide/`, `/about/`, `/pricing/`, `/reseller/` | 308 | Same path without the slash | Correct, 1 hop (308 = permanent, treated like 301) |
| `http://zyminex.plus/` | 308 | `https://zyminex.plus/` | Correct |
| `https://www.zyminex.plus/` | **307** | `https://zyminex.plus/` | Temporary. **Vercel domain setting, owner is changing it** |
| `http://www.zyminex.plus/` | 308 → 307 | (2 hops) | Chain. **Vercel/Cloudflare, owner is changing it** |

These redirects happen at the Vercel edge before the application runs, so they cannot be changed in code.

---

## 5. Bug fixes

| Bug | Cause | Fix |
|---|---|---|
| Homepage comparison table ("Zyminex vs Traditional Cable TV") rows scrambled on desktop; cells did not line up under their headers | Each row had `grid grid-cols-3 gap-0 contents`; `grid` overrode `contents` | Row class is now `contents` only (`app/page.tsx`). Verified by screenshot |

---

## 6. Hard locks: confirmed NOT touched

| Hard lock | Status |
|---|---|
| Channel lists and channel information (`lib/channels-data.ts`, `app/channels/[slug]/page.tsx`) | **Unchanged** |
| Copyrighted content: catalog posters and sliders (`app/components/MovieSlider.tsx`, `PartnerSlider.tsx`, `/img/sliders/**`) | **Unchanged.** Not re-encoded or re-served |
| IPTV service core: APIs (`app/api/**`), integrations, billing, subscriptions, `app/components/PricingSection.tsx` (plans, prices, purchase links) | **Unchanged** |
| Article body text and service claims (55,000+ channels, prices and so on) | **Unchanged.** Only article SEO metadata fields changed |

On `/pricing` and `/reseller`, only the **hero wrapper** (`FadeIn` → `div`) and, on `/pricing`, the hero
background image URL were changed. No plan, price or purchase code was edited.

---

## 7. Every file changed (24 modified + 2 new code files + this report)

| File | Change |
|---|---|
| `postcss/flatten-cascade-layers.cjs` (new) | Layer-flattening PostCSS plugin (design fix) |
| `postcss/layer-boost.cjs` (new) | Shared selector-weight helpers and `UNLAYERED_BOOST` constant |
| `postcss.config.mjs` | Registers the plugin |
| `app/blog/[slug]/page.tsx` | Gives the article `<style>` block the unlayered weight at render time |
| `app/layout.tsx` | No-JS visibility fallback; removed unused Google Fonts preconnects and the unused Montserrat font; absolute schema URLs |
| `app/page.tsx` | Static section imports; static hero; heading levels; blog-card title links; comparison-table fix; optimized images |
| `app/pricing/page.tsx`, `app/setup/page.tsx`, `app/zyminex/page.tsx` | Static hero; optimized hero/section images |
| `app/reseller/page.tsx`, `app/support/page.tsx` | Static hero |
| `app/components/Header.tsx`, `app/components/Footer.tsx` | Logo served resized through the optimizer |
| `app/components/GlobalServerMap.tsx` | Map served resized through the optimizer |
| `app/blog/page.tsx`, `app/components/ArticleScrollSidebar.tsx` | Blog-card title links (short anchors) |
| `app/zyminex/layout.tsx` | Canonical/hreflang/og:url → homepage; absolute schema image URL |
| `app/sitemap.ts` | `/zyminex` removed (non-canonical) |
| `app/faq/page.tsx`, `app/pricing/layout.tsx`, `app/reseller/layout.tsx`, `app/setup/layout.tsx` | Absolute JSON-LD image URLs |
| `app/privacy/page.tsx` | Meta description shortened |
| `lib/blog.ts` | `metatitle` and `metadescription` of 4 articles (no body text) |
| `lib/blog-helpers.ts` | New `optimizedSrcSet()` helper |
| `next.config.ts` | `poweredByHeader: false` (all other settings preserved) |
| `AUDIT_FIXES.md` (new) | This report |

---

## 8. Tests run and results

| Test | Result |
|---|---|
| TypeScript `tsc --noEmit` | Pass, 0 errors |
| ESLint (in `next build`) | 0 errors; 26 warnings, all `no-img-element`, **the same 26 as before** |
| `next build` | Compiles, **39/39 pages generated**, 0 plugin warnings. The final `output: 'standalone'` copy step fails with `EPERM symlink`: a Windows permission limit that **existed before these changes** and does not apply on Vercel. (One intermediate build hit a Google Fonts network error and another a stale-cache error; clean rebuilds passed.) |
| Computed-style equivalence, layered vs flattened CSS (35 pages × 2 widths) | 0 differences, apart from animation-timing noise that also appears when comparing layered CSS with itself |
| Old-engine simulation | Before: 5 KB of 111 KB CSS kept, page unstyled. After: 100% kept |
| Crawl of all 33 sitemap URLs | All 200, self-referencing canonical, unique titles, descriptions of 160 characters or fewer, valid JSON-LD, 0 relative schema URLs, 1 H1 each, no noindex |
| `/zyminex` | 200; canonical, hreflang and og:url → `https://zyminex.plus` |
| Internal links (54) | All resolve |
| Optimized image URLs (58) | All 200 |
| Console scan in Chrome (34 pages + 404) | 0 errors, exceptions, hydration errors or failed requests (except the intended 404) |
| Mobile scan (34 pages, 360 px) | 0 horizontal overflow; valid viewport; tap targets pass WCAG 2.5.8 |
| Visual checks | Hero (desktop and mobile) and article page match the previous design; comparison table now aligned |
| Missing `alt` attributes | 0 |

The project has no automated test suite (no `test` script).

---

## 9. Remaining items (not changed, and why)

| Item | Reason |
|---|---|
| Starting prices fade in after JS (`PricingSection.tsx`) | Subscription/pricing component, a **hard lock**. Prices are visible without JS through the `<noscript>` fallback |
| Slider poster images (about 90 KB each, the largest remaining homepage weight) | Catalog/copyrighted content, a **hard lock** |
| `font-black` / `font-extrabold` (583 uses) render as synthesized bold, because Poppins is loaded only up to weight 700 | Loading weights 800/900 would visibly change the typography; this is a design decision |
| Very old engines (before about 2020) may still miss a few modern CSS features (for example `oklch` accent colours, `:where()`) | Minor visual differences only; the layout and the core styles now apply |
| Homepage testimonials use stock photos labelled "Verified Subscriber"; the "fix 95% of buffering" claim in the article body | Content and claims; please verify them |
| www redirects (307 / 2 hops) | Vercel dashboard; owner is handling it |
| 404 page outputs two robots tags (both `noindex`) | Harmless. Removing the app's tag would make the 404 inherit `index`, which is worse |

---

## 10. After deployment

1. Deploy, then **purge the Cloudflare cache**. HTML is cached for up to 4 hours (`max-age=14400`), and
   old pages reference the old stylesheet.
2. Update the www redirect in Vercel to a permanent redirect.
3. In Search Console, request indexing for `/`, `/zyminex` and the 4 articles from Task 4.
4. Re-run Seobility and check its page preview.

Rankings and audit scores cannot be guaranteed. Off-site factors, such as the low number of referring
domains, are outside the code.
