# Phase 1: decisions on record

## Brand

The platform is called **fish-menu**. The owner chose it on 2026-12-10. The Latin word is the
brand everywhere it is written, and the Arabic wording around it stays plain Arabic.

It lives in one place, `src/branding.ts`, plus the static files that cannot read a module at
build time: `index.html`, `public/manifest.webmanifest`, `public/sw.js`. Changing the brand is
an edit there and nowhere else.

## First shop

**أسماك الخربوطلي** (slug `elkharboutly`) is the first real shop, created 2026-12-10. It has its
own brand colour, five categories (أسماك طازة، أسماك مشوية، أسماك مقلية، أطباق جانبية، مشروبات)
and a starter list of 27 dishes with no prices: the owner sets today's prices from his phone and
they go live on his menu and on the printed sheet.

The demo shop (`demo`, سوق السمك) stays as a preview with filled prices, so there is always a
shop that shows what a finished menu looks like.

`DEFAULT_SHOP_ID` in `src/lib/shop.ts` is the shop an address with no slug lands on. It is now
`elkharboutly`.

## Earning model

**Monthly subscription.** The owner decided this on 2026-12-10, when asked whether the platform
earns a monthly subscription or a percentage of orders.

Billing is not built and phase 1 charges nothing: no card, no plan, no trial, no paywall. When
billing is built it must not take a cut of orders, because the model is a flat monthly fee per
shop.
