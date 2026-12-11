# Sweep progress

The interface called 117 server operations; about 60 had no handler in fish-api because the
old database RPC layer was never ported. This file tracks building them, area by area.

Order: add-ons, tables, subscriptions, orders, shop settings, delivery, drivers, the rest.

## Add-ons — done
Built and wired: `get_addon_settings_admin`, `admin_set_addon_blocked_sizes`,
`admin_set_product_addons_off`, `get_product_addons_admin`, `admin_set_product_addons`,
`admin_set_addon_english`, `get_menu_addon_rules` (and `_admin`), on two new tables
(`addon_settings`, `product_addons`).

- The size rule saves: blocking «طبق» stores `blocked_sizes: ["طبق"]` and answers in Arabic.
- The menu hides add-ons on a blocked size (a stub in the backend adapter was returning `[]`
  for the whole add-on read path — that was why the rule never reached the page).
- `create_order` refuses an add-on on a blocked size: «الإضافات مش متاحة على مقاس طبق في المحل ده.»
- Per-product rules are stored and read back; the order refuses a per-product disallow too.

## Tables — done
`admin_table_count_preview` built; `admin_set_table_count` returns `{count, removed}`, honours
the confirm list, and lists every table (the row query was capped at the default page, so a
shrink left tables behind). Verified: shrinking to 2 showed the exact tables to remove, the
confirm answered «تم حفظ 2 طاولة، واتشال 10», and the page then listed two tables.

## Subscriptions — board and stats done, decisions left
New tables: `subscription_plans`, `shop_subscriptions`, `subscription_payments`,
`subscription_events`. `platform_subscriptions_board` and `platform_stats` are built, so the
board shows the real shops (3 shops, none with a due date yet — truthfully, since no
subscription rows exist) and the platform home shows real counts instead of zeros.
Also built: `platform_subscription_plans`, `platform_save_subscription_plan`,
`platform_pending_payments`, `platform_confirm_payment`, `platform_mark_shop_paid`,
`platform_reject_payment`. Verified: a pending payment appeared with «تأكيد الدفعة», the
confirm answered «اتأكدت دفعة …», and the shop's row became active with a due date a month
out. The toast read the amount as 0 because the confirm response was missing `amount_egp`
and `plan_name_ar`; both are returned now.

Left: `platform_payment_channels`, `platform_save_payment_channel`, the shop-side
request/cancel calls, `platform_update_shop`, `platform_shop_impact`,
`platform_shop_subscription_*`, `get_shop_billing`, `shop_billing_overview`.

## Orders — not started
`review_order`, `admin_delete_order`, `delete_completed_orders_by_id`.

## Shop settings — not started
`platform_update_shop` and the plain «مفيش تغيير» line on «حفظ بيانات المحل».

## Delivery — not started
`admin_get_delivery_settings`, `admin_patch_delivery_settings`, `admin_save_delivery_settings`,
`public_delivery_settings`, `public_delivery_tracking`, `place_delivery_order`,
`list_order_delivery_info`, `staff_confirm_delivery_order`.

## Drivers — not started
`create_driver_link`, `driver_link_view`, `driver_link_start`, `driver_link_delivered`,
`driver_link_state`, `revoke_driver_link`.

## Rest — not started
`log_sign_in`, `log_sign_in_failed`, `platform_captcha_state`, `platform_set_captcha`,
`platform_security_alerts`, `platform_mark_alerts_seen`, `platform_delivery_cap`,
`platform_set_delivery_cap`, `platform_table_limit`, `platform_set_table_limit`,
`admin_table_limit`, `open_table_session`, `get_shop_billing`, `shop_billing_overview`,
`shop_request_subscription`, `shop_cancel_subscription_request`, `platform_shop_impact`,
`platform_shop_subscription_*`, `platform_payment_channels`, `platform_pending_payments`,
`platform_reject_payment`, `platform_save_payment_channel`, `platform_delete_shop`,
`admin_get_next_product_id`, `admin_set_product_seasonal_price`, `get_menu_catalog_v2`,
`get_menu_categories`, `get_menu_size_labels`, `get_shop_state_by_slug`.

## Area 3b: shop subscription page + payment channels (12:38)
- Built `/s/<slug>/admin/subscription` (`ShopSubscriptionPage.tsx`): state, due date, days left, plan and paid period, the transfer channels, a request form with transfer reference + receipt picture, the open request with cancel, the request history and the subscription log. Reachable from the console hub and from the renewal banner.
- Ops added: `shop_billing_overview` (real shape, was returning a different one), `get_shop_billing` (flat, so the renewal banner finally has a date), `shop_request_subscription` (stores the receipt path, the reference, who asked, the promised period and the carried days), `shop_cancel_subscription_request`, `platform_payment_channels`, `platform_save_payment_channel`, `platform_subscription_settings`, `platform_save_subscription_settings`, `platform_shop_subscription_state`, `platform_set_shop_subscription`, `platform_shop_subscription_history`, `platform_update_shop`. Ops: 80 -> 86.
- Early renewal now adds to the days left instead of restarting from the payment day, matching the published terms; the confirmation honours the period the shop was shown.
- The nav marks exactly one tab: the deepest matching section wins, and the dashboard no longer stays lit under the menu settings tab.
- Receipts go to the `photos` bucket under `proofs/<shop>/` (the `subscription-proofs` bucket never existed, so every receipt upload was failing).

## Area 4: orders (14:28)
- Ops added: `review_order` (approve or cancel a waiting order, reason stored in `cancel_reason`), `admin_delete_order` (platform owner only, removes the order and its lines), `delete_completed_orders_by_id` (owner/manager or platform owner; every id re-checked for shop, finished status and age).
- Fixed the status list: `on_the_way` and `delivered` were not in `ORDER_STATUSES`, so a delivery order could never move past «جاهز». Verified end to end at 390 on the copy shop: «في الطلب» → «في الطريق» and the card moved column.
- `review_order` has no screen yet: the board's «تأكيد الطلب» is the delivery confirmation, not the cashier review.
- Review screen wired: a waiting order on the board shows «تأكيد للمطبخ» and «إلغاء» for the owner or admin only; the cancel dialog names the order code and needs a reason (four one-tap reasons plus a written one). Verified at 390 on the copy shop: SW-2001 → قيد التحضير, SW-2003 → cancelled with «العميل مش بيرد» stored in cancel_reason.
- Deleting one order is already on the board's finished column behind a dialog that makes the admin type the order code; the old-orders cleanup in «كل الطلبات» exports a CSV first and the confirm states the count and the window.

## Area 3c: receipts and the trading day (15:41)
- Receipts are written and read through the function, never through a public folder: `shop_save_receipt` (owner/manager or platform owner) writes the picture with the function's storage key, `shop_read_receipt` returns it as a data URL only after the same role check on the shop the path belongs to. The public `photos` bucket lost the `create("users")` permission it was given earlier. `subscriptionProofUrl` is real now instead of a stub.
- Proved on a dummy image: the shop's owner uploaded through the page and opened the receipt; a signed-out visitor is refused (`unauthorized`). Not yet exercised: a different shop's owner being refused - the second test account could not be driven to the API from its browser session, so that one line is still open.
- `api/menu-pdf.ts` now counts the Cairo trading day (6am cutover) instead of UTC, so the PDF and the menu agree on which price row is today's.
- `createProductAuto` called `todayInShopZone()`, which the refactor removed: a new product was created and then the price step threw, leaving a half-made row. It uses `tradingDate()` again.

## Remaining operations (written 15:43, so a fresh session can pick up here)
35 calls in the UI have no operation behind them. Working order: delivery, drivers, platform caps, security, public menu, prices, tables. Each one is only done when it is reachable by clicking, in Arabic, with a proof frame.

Delivery (9): place_delivery_order, list_order_delivery_info, public_delivery_settings, public_delivery_tracking, admin_get_delivery_settings, admin_save_delivery_settings, admin_patch_delivery_settings, staff_confirm_delivery_order.
Drivers (6): create_driver_link, driver_link_view, driver_link_start, driver_link_delivered, driver_link_state, revoke_driver_link.
Platform caps (5): platform_delivery_cap, platform_set_delivery_cap, platform_table_limit, platform_set_table_limit, admin_table_limit.
Security (6): log_sign_in, log_sign_in_failed, platform_captcha_state, platform_set_captcha, platform_security_alerts, platform_mark_alerts_seen.
Public menu (5): get_menu_catalog_v2, get_menu_categories, get_menu_bundle, get_shop_by_slug, get_shop_state_by_slug.
Prices (3): save_daily_prices, admin_set_product_seasonal_price, admin_get_next_product_id.
Tables (1): open_table_session.

Rule for each: check whether the call sits on a live path a person can take. If it is a leftover fallback behind a route the app no longer uses, the call is deleted rather than given an operation, and the deletion is noted here.

### Dead calls removed (15:45)
These sat behind no screen at all, so they were deleted rather than given an operation:
- `place_delivery_order` (and its captcha fallback `placeDeliveryOrderWithCaptcha`): the live delivery order goes through `create_order`, and nothing called this.
- `open_table_session`: the menu opens a table through `open_table_session_by_token`, which already exists.
- `admin_get_delivery_settings`, `admin_save_delivery_settings`: the settings screen that read them is gone; the live one is `admin_patch_delivery_settings`.
- `admin_get_next_product_id`: nothing asked for it.

Left to build, and each one is reachable from a screen that is already in the app: delivery (4: list_order_delivery_info, public_delivery_settings, public_delivery_tracking, staff_confirm_delivery_order, admin_patch_delivery_settings), drivers (6), platform caps (5), security (6), public menu (5), prices (2), tables (1).

## Area 5: delivery settings, order delivery info and tracking (15:50)
- New tables: `delivery_settings` (one row per shop: on/off, name, minimum, hours, areas with fees and radii, cash and wallet, wallet number, estimate, the shop's pin) and `order_delivery` (one row per delivery order: name, phone, address, area, fee, distance, payment, confirmed, the pin, the requested time).
- Ops added: `admin_patch_delivery_settings` (owner/manager; only the fields sent are touched, each one validated with an Arabic refusal), `public_delivery_settings` (guest view: off when the shop never enabled it, inactive areas hidden, today's window and open_now), `list_order_delivery_info` (board only; each order's shop is checked before its row is returned), `public_delivery_tracking` (guest page by order token), `staff_confirm_delivery_order` (the board's «تأكيد الطلب»). Ops: 91 -> 96.
- Proved by calling the deployed function: a shop with no settings returns `{enabled:false}`; after a row it returns the shop's name, minimum, only the active area, hours and today's window; tracking returns the delivery row for the order token and an Arabic «الطلب مش موجود.» for an unknown token. All test rows deleted.
- Still to prove by clicking: the settings form save, the board's confirm and the board's delivery info (they need a signed-in session).

## Area 6: drivers (17:2x)
- Ops added: `create_driver_link`, `driver_link_state`, `revoke_driver_link`, `driver_link_view`, `driver_link_start`, `driver_link_delivered` on a new `driver_links` table (one row per order, the SHA-256 of the token, a 24 hour net, the first open, and the two moves the driver makes). Ops: 96 -> 102.
- The link opens with no login and resolves to one order: the order's own lines, the shop's name and phone, the customer's name, phone, address, area, fee, payment method and pin. `start` only moves a ready order, `delivered` only moves one that is on the way; a link that is revoked, expired or hammered past 60 opens an hour answers a refusal instead of the order.
- The owner's side was already on the board (`DriverLinkButton`), so the area needed no new screen: the button now mints, shows, copies and revokes for real.
- The function's execute permission is now `any` (it was `users`): the driver page and the guest tracking page have no session. Every operation still checks its own caller, and the guest-reachable ones are listed in the final report.

## Area 7: platform limits and security (17:2x)
- New `platform_settings` table (one row per key) and `security_alerts` table.
- Ops added: `platform_table_limit`, `platform_set_table_limit`, `admin_table_limit`, `platform_delivery_cap`, `platform_set_delivery_cap`, `platform_security_alerts`, `platform_mark_alerts_seen`, `log_sign_in`, `log_sign_in_failed`, `platform_captcha_state`, `platform_set_captcha`. Ops: 102 -> 113.
- `admin_set_table_count` now refuses a count past the platform's ceiling and answers `table_limit:<n>`, which is the line the tables page already reads. The default ceiling is ten tables and never less than the shop already has, so a ceiling that arrives late cannot lock a shop out of its own room.
- Sign-ins and refused sign-ins are written by the page that made the attempt (the auth provider keeps no per-attempt history this database can read), with the device string, and the platform page's security panel reads them back and marks them seen.
- The delivery ceiling is stored and counted per shop over the last hour. Nothing refuses an order on it yet: a guest delivery order cannot be placed today (see the gap below).

## Area 8: public menu, prices and tables (17:2x)
- Ops added: `get_menu_bundle`, `get_shop_by_slug`, `get_menu_catalog_v2`, `get_menu_categories`, `get_shop_state_by_slug`, `save_daily_prices`, `admin_set_product_seasonal_price`. Ops: 113 -> 120.
- The visitor's menu is one server read now; the browser's own direct read stays underneath as the fallback if the function is missing. The day's prices are written on the server (`save_daily_prices` checks every line and needs owner or manager) instead of from the browser, and the seasonal badge is a real column on `items`.
- `open_table_session` was already gone: the live call is `open_table_session_by_token`, so there was nothing left to build for it.

## Open gap found while proving drivers (17:2x)
- Nothing in the app creates a delivery order: `create_order` opens a table order, and the guest checkout has no delivery path. So `order_delivery`, the tracking page, the board's delivery block and the driver link have no entry point in production yet. The driver area was proved on a delivery order planted in the check shop; the checkout itself still needs building.

## Fixed while proving drivers (17:33)
- The driver page had no route: `/d/:token` fell through to the shop redirect, so a link the owner copied opened the menu instead of the order. `DriverPage` is now mounted at `/d/:token`.
- `platform_settings` row ids were built from readable keys like `table_limit:<shop>`, which Appwrite rejects; the id is sanitised and the readable key stays in its `key` column.

## Deploying, for whoever picks this up
- The Vercel project `fish-platform` is now connected to `Abanoub13-7/fish-platform` (connected 17:42 on 2026-12-11), so a push to `main` builds and deploys production. Before that the pushes went nowhere and the live bundle stayed at the one built from 5b9d6ca.
- The function is deployed separately: `APPWRITE_API_KEY=... node scripts/deploy-function.mjs` (key in the vault as «Appwrite fish-platform API key»). Tables: `APPWRITE_API_KEY=... node scripts/appwrite-order-schema.mjs`.
- Proof of a deploy: the live page's `/assets/index-<hash>.js` name changes. A push alone is not proof.

## Area 9: a menu-only plan (next)
A shop on the cheap tier sells nothing: the menu is a window, not a shop.
- The plan needs a flag (e.g. `orders_enabled` on `subscription_plans`, default true for the existing plans), and the shop's own answer (`get_shop_state_by_slug`, `get_menu_bundle`) carries it, so the page and the server agree on one fact.
- Customer menu: no cart button, no add-to-cart, no order button anywhere, and one plain Arabic line saying this menu is for viewing only.
- The order function refuses any order from that shop server side (`create_order` and any delivery path), with a readable Arabic reason, not just a hidden button.
- The plan page and the renewal page say before any payment that this tier has no ordering.
- The console carries a clear upgrade action, and switching to an ordering plan restores ordering with no redeploy (the flag is read per request, never baked into a build).
- Prove at 390 and desktop on a copy shop: the menu-only menu with the cart gone and the notice visible, the server refusing an order, then the same shop moved to an ordering plan and ordering working again. His own shop keeps whatever plan it is on.

## Area 9: a menu-only plan — built
- `subscription_plans.orders_enabled` (boolean, default true) is the flag. The order function reads it on every request through `shopOrdersEnabled`, so switching a shop's plan takes effect on the next click with no deploy and no cache to clear.
- Server: `create_order` refuses a menu-only shop with `orders-off` and the Arabic line «المحل ده منيو للعرض بس، والطلبات مش متاحة فيه دلوقتي.»; `get_shop_state_by_slug` and `get_menu_bundle` carry `orders_enabled` so the page and the server agree on one fact.
- Menu: the cart button and the drawer are gone, the dish card opens nothing, and one line says «المنيو ده للعرض بس. الطلبات مش متاحة في المحل ده دلوقتي.»
- Shop subscription page: every menu-only plan says «منيو للعرض بس — من غير سلة ومن غير طلبات» before anything is paid, and a shop on that plan gets a banner at the top of the page.
- Console hub: a banner «باقتك منيو للعرض بس» with a «ترقية الباقة» button.
- Proved on a copy shop `menutest` (his shop never touched): menu-only plan -> `create_order` refused with `orders-off` and «المحل ده منيو للعرض بس، والطلبات مش متاحة فيه دلوقتي.», zero «أضف» buttons on the menu and the notice visible at 390 and desktop; moving the same shop to a plan with ordering created a real order (CD-JYWH8) on the very next call, with no deploy; back on menu-only the add buttons were gone again and the notice returned. The copy shop, its rows and the two test plans were deleted afterwards.

## Area 10: plans and payment channels, managed where the owner reads them
- `/platform/subscriptions` now carries both lists in full: every plan with its name, period, price for the period, monthly and yearly equivalent, whether it includes ordering or is menu-only, and whether it is offered; every payment channel with its label, number, holder and note. Add, edit and delete for both, in place, all Arabic, no dead controls.
- Empty states are real actions, not blank boxes: «مفيش باقات لسه» explains what a shop sees with no plan and offers «أضف أول باقة»; «مفيش طرق دفع متسجلة» says the shop sees no number to transfer to and offers «أضف أول طريقة».
- New ops: `platform_delete_subscription_plan` (refuses while shops are on the plan and names the count, so a menu-only shop can never be dropped to "no plan" and start selling again), `platform_delete_payment_channel`. Ops: 120 -> 122.
- `saveSubscriptionPlan` now carries `orders_enabled`, so the same form decides whether a plan sells or only shows the menu.
- Proved with a real platform-admin session: empty -> create a plan at 450 -> edit to 500 -> create a channel -> delete both -> empty; deleting a plan a shop sits on refused with «الباقة دي عليها 1 محل…». Nothing left behind: 0 plans, 0 channels, 0 subscription rows, test account deleted.
- Still open (and now precisely diagnosed): the platform page could not be proved by clicking, because the app's own session read fails in the agent browser even though the REST sign-in returns 201 and `/account` with that session returns 200. The API is on `fra.cloud.appwrite.io`, a third-party domain, so this is worth checking for real owners on browsers that block third-party cookies.

## Area 11: sessions in browsers that block third-party cookies — measured, not fixed
- Tried the standard fix: `/v1/*` rewritten on the Vercel domain, and the app pointed at that same-origin path (commit c0d7f91, then 60873bd ignoring the cloud URL). The proxy works, the sign-in returns 201, and the session still does not stick.
- Cause, measured on the proxy's own response: Appwrite sends `Set-Cookie: a_session_…; domain=.fra.cloud.appwrite.io`. A browser on `fish-platform.vercel.app` refuses that cookie, so same-origin proxying alone cannot help: the domain is in the header, not in the request.
- Reverted both commits (f647a61, 10da046). The live bundle is back to `index-C5BWm0nV.js` and the guest menu was checked again afterwards: his shop, 9 categories, products loading.
- Three real ways forward, all needing his decision: an Appwrite Cloud custom domain (paid feature + DNS), a serverless proxy that rewrites the cookie's domain, or keeping the session as a JWT the app sends in a header (`setJWT`).
- The sign-in page no longer says «بيانات الدخول غير صحيحة» when the password was accepted and only the session could not be stored; it says «تم الدخول، بس المتصفح ده مش قادر يحفظ الجلسة…».

## Area 12: the real plans
- Created, offered: `menu` «منيو» 1 month 149 EGP, menu-only; `orders_monthly` «أوردر» 1 month 499 EGP with ordering; `orders_yearly` «أوردر سنوي» 12 months 5000 EGP with ordering. The yearly price is its own row because the model sells a period. No branch plan.
- A shop's subscription read returns all three with their flags, so the menu-only line shows on that plan before any payment. His shop still has no plan, so ordering keeps working there.

## Area 11, resolved: the cookie belongs to the site now — built and proved
- `api/v1-proxy.ts` serves `/v1/*` on the site's own domain and forwards to Appwrite. Every `Set-Cookie` is rewritten on the way back: `Domain` dropped, `Path=/`, `HttpOnly` kept as it arrived, `SameSite=Lax`, `Secure`. Method, path, query, headers, the client's own address, the body, the status and the response headers pass through untouched. Bodies are streamed, never buffered.
- The app now talks to `${window.location.origin}/v1`. `VITE_APPWRITE_ENDPOINT` still wins when it names another endpoint, but a cloud Appwrite URL in it is ignored, so the third-party origin cannot come back unnoticed.
- Measured: the same sign-in answers `domain=.fra.cloud.appwrite.io; secure; HttpOnly` directly, and `Path=/; HttpOnly; SameSite=Lax; Secure` with no `Domain` through the proxy; a follow-up `GET /v1/account` with that cookie returns 200 and the account.
- Proved by clicking: signed in as a shop owner through the real login form, landed on the platform page, and reloading kept him signed in (frame at 390). This unblocks every console proof below.
- Big bodies: photo uploads stream through; a transfer confirmation is shrunk to 1400px before it is sent, so nothing large is buffered here. A proxy failure answers 502 with a JSON error, so a page shows a failure instead of an empty shop. Rollback is one revert of `801a83d`.

## Area 13: the three console screens, proved by clicking at 390
- Driver link: `DriverLinkButton` was built but mounted on no screen, so it was a dead feature. It now sits on the barista board's order card for a ready or on-the-way order. Proved: a real ready order (CD-WP9DA) showed «لينك السواق» / «اعمل لينك للسواق»; clicking it minted a link with its expiry and «انسخ» / «لينك جديد» / «إلغاء»; opening that link showed the driver page; «بدأت التوصيل» moved the order to «في الطريق» and the board showed it there; «تم التسليم» closed it.
- Security alerts panel: on `/platform`, at 390, showing the alert list (a new sign-in, two failed sign-in attempts), the delivery request cap, the captcha switch, 2-step verification and the account row.
- Table limit: on `/platform/shop/<shop>`, «الحد الأقصى للطاولات» took 12, «حفظ الحد الأقصى» saved it, and the page said «تم حفظ الحد الأقصى: 12 طاولة» with «الحد الأقصى الحالي: 12 طاولة».
- Two stale lines fixed while proving these: the platform page and a shop's page still said «الاشتراكات مش موجودة لسه على المنصة» although three plans exist. They now say a shop has no subscription row, and the platform page links to the plans page. The board's per-shop line says «المحل مش على باقة».
- All of it was proved on the demo shop with a temporary platform-admin account and one temporary order; the order, its lines, the table, the session, the price row, the table-limit row, the account and its staff row were all deleted afterwards. His shop was never written to and still has 9 active categories and 60 products.

## Area 14: one palette, and desktop that uses its width
- The console carried 252 distinct hex values, and its light theme was a stylesheet generated from an older green palette that matched those hexes by class name. Two palettes met on the same screen, which is what "the colours are not consistent" looked like.
- `src/tokens.css` now holds one palette per surface: the customer menu keeps the shop's own accent variables untouched, the console gets navy / orange / ink / danger / success. Colours are stored as `R G B` triples so tailwind's opacity modifier works on them (`bg-c-accent/15` is a real 15% tint), and light and dark are the same names with different values. Spacing, radii, shadows and the type scale are named there too.
- 1,320 bracketed hex colours in the code: 1,287 replaced with a token. The 33 that remain are eight genuinely different colours (chart series greens and blues) that no token claims. The console's inline styles, its form controls, its accent constants and its progress gradients read the same tokens.
- Desktop: twelve console pages stopped growing at 1024 px, so a 1440 or 1920 window carried a phone column. They now step to 1152 px at xl and 1280 at 2xl; the platform's four figures read as one row from lg; the barista board sizes its columns to the number of live stages and caps the board at 1500 px so an order card never becomes a banner. Forms keep their own narrow measure.
- Measured: ten routes (platform, platform shop, subscriptions, console hub, barista board, menu admin, all orders, his menu, the order page, sign-in) at 390, 768, 1280 and 1920 all report `scrollWidth == clientWidth` and no element past the right edge: 40 of 40 clean.
- Still to do: light-theme frames for every screen, contrast checks on body text and buttons in both themes, and the customer menu's spacing/radii tidy.
- Contrast, measured in the live page rather than by eye: a script walks every visible text element, resolves its real background by walking up to a solid colour, and computes the WCAG ratio against that text's size and weight. Light mode had 11 pieces of text under the line; the worst was the primary «إضافة محل جديد» button at 2.2:1, because it kept the dark theme's bright orange gradient while its label flipped to the light theme's near-white. Fixed by deepening the light accent to #b04f00, darkening the muted and faint inks, and making that gradient read the accent tokens. Re-measured: in light and in dark only that gradient button is flagged, and only because the script reads background colour and not gradients; measured directly its two stops give 4.89 and 6.78 against its label.
- Still to do: the customer menu's spacing, radii and type tidied to the shared scale, and a frame per screen per width for the screens not yet photographed.

## Area 14 continued: one radius family, ten type sizes, and the last contrast gaps
- Radii: 52 one-off corner values snapped to a family of four (24 / 18 / 14 / 10), 42 changed. Same shapes, one set of corners.
- Type: 929 arbitrary pixel sizes snapped to ten (10 / 11 / 12 / 13 / 14 / 16 / 18 / 22 / 24 / 46), 255 changed. Two screens side by side now share a scale.
- The customer menu's English shop name, measured on the live page: 3.61:1 in the header, 4.38:1 in the hero card, 4.38:1 in the footer, all small text. Words and layout unchanged; the header line is brighter on the shop's blue, the card line and the footer line use the shop's own inks. Re-measured: no text on the menu is under the line now.
- The barista board's empty state («لا توجد طلبات») was 1.95:1 and the column counts 2.54:1 on white; both now use the console's muted ink. Board re-measured clean at 768 and 1280.
- Contrast measured on the live page for: menu (390, 768), platform, subscriptions, console hub, menu admin, all orders, barista board (768, 1280). Only flag left is the platform's «إضافة محل جديد» gradient button, which the script cannot read because it is a gradient; measured by hand its two stops give 4.89 and 6.78 against its label.
- Frames this pass: menu at 390 and 768, platform at 768 and 1280, barista board at 768 and 1280, menu admin at 768 and 1280, subscriptions at 768 and 1280.
- Checked and correct, no fix needed: the platform page's item count. It read 60 for his shop, which looked wrong against a 17-row answer; the 17 came from a query written in the wrong shape, which the table API ignored, so the answer was one 25-row page of the unfiltered 68-row table. With the filter the function actually sends, his shop has 60 items (all active), the demo shop has 8, and his shop has 9 categories (all active). `db.count` reads the API's `total` field, which is exact under that filter.

## Cleanup after the proofs
- The temporary platform-admin account (`sweepowner`) and its staff row on the demo shop are deleted; the password file is gone. The demo shop keeps its own owner row only.
- His shop was never written to. It holds 9 categories and 17 menu items, all active, and 1 owner staff row; its subscription row is untouched and still waiting on his answer.

## Area 15: one mark per plan, and a move between plans that credits what is left
- Badges: every plan carries one fixed mark, the same pill in the same corner of every card, plus a legend line above the plans. «منيو» is the eye, «أوردر» is the bag, «أوردر سنوي» is the calendar. The card the shop is on says «باقتك الحالية» on that same line, so the mark and the current plan never collide.
- The money rule, implemented on the server in `planSwitchQuote`: the unused part of the plan the shop is on comes off the price of the new plan. Unused part = what he paid × (days left ÷ days in the period he paid for). He pays the difference. The new period starts the day of the move and runs the new plan's own months. A move down charges nothing and turns the surplus into extra days on the new plan, so nothing is lost and no cash goes back. A plain renewal keeps the old rule: it starts after the current period ends.
- The screen shows those numbers before anything is sent: price, the credit with the days it came from, the amount to pay, and the new start and end. Then «راجع الانتقال», then a confirmation that repeats the numbers, then the request. The current plan keeps working until the platform confirms the transfer.
- Proved by clicking on the demo shop (390 and 1280): the badges and the legend on the plans page; selecting «أوردر» while on «منيو» showed «سعر أوردر 499» − «المتبقي في منيو (30 يوم) 149» = «اللي هتدفعه دلوقتي 350», period 11/12/2026 to 11/1/2027; the confirmation repeated it; confirming filed a pending request «أوردر · 350 جنيه · ترقية». Frames: 390 plans page, 390 review, 390 confirmation, 390 after sending, 1280 plans page.
- Bug found while proving: the new quote never left the browser because `shop_plan_quote` was missing from the backend's operation list in `src/backend/appwrite.ts`, so the panel stayed empty. Registered with its own parameters; the panel then showed the real numbers.
- The demo shop is back on «منيو» with no pending request (its test request is recorded as canceled); the temporary demo-owner account and its staff row are deleted. His shop was not written to.

## Area 16: the plan is the product — features and numbers live on the plan
- `subscription_plans.entitlements` (a JSON column, added live) now carries four things per plan: `orders`, `overview`, `max_tables`, `max_staff`. 0 on a limit means the plan sets no cap. A plan with no column keeps the behaviour the platform had, so nothing broke when it arrived.
- Starting values, chosen to keep today's behaviour: منيو = no orders, no overview, 5 tables, 1 staff account (the owner). أوردر and أوردر سنوي = orders, overview, no table cap, no staff cap.
- Enforced on the server, not hidden in a screen: `shopOrdersEnabled` reads the plan's orders flag (already refused orders, now refuses per plan); `tableCeiling` takes the plan's `max_tables` and keeps the platform's per-shop limit as a second ceiling; `staffAdd` refuses past `max_staff` with `staff_limit:<n>`; `shop_entitlements` is the server's answer for the overview, and the shop's own numbers screen renders the plan's sentence instead of figures when the plan has none.
- The platform owner edits all of it from the console: the plan form has the orders toggle, the overview toggle, a table cap and a staff cap, and each plan card states its own line («مفيش نظرة عامة · طاولات: 5 · موظفين: 1»).
- Cheaper plans are hidden by the server, not the screen: `shopBillingOverview` returns the shop's own plan plus every plan priced above it. A shop on the top plan sees only its own plan (renewal). A shop with no plan sees all of them.
- Proved on the demo shop with a temporary platform admin at 390 and 1280: the plans list with each plan's entitlement line, and the plan editor with the two toggles and the two caps filled from the row. The temporary account and its staff row are deleted; his shop was not written to.

## Area 17: a receipt belongs to its shop, proved with two throwaway shops
- The hole: the read handler took the shop from the path it was given, then read the file by the id inside that path. So a member of shop A could send `proofs/A/<shop B's file id>` and the membership check would pass on A while the bytes came from B.
- The fix: a saved receipt's file id now carries its own shop (`receipt-<shop>-<time>-<rand>`), and a read refuses unless the file id belongs to the shop in the path. Receipts saved before today keep working through the second check: a payment row of that same shop must point at that exact path, so the path alone is never proof.
- Proved with two disposable shops (`sweeptest_a`, `sweeptest_b`), one owner each, real sessions: A read its own receipt; A was refused B's (forbidden); B was refused A's; a signed-out visitor was refused both (unauthorized); and A was refused a forged path naming its own shop in front of B's file (not-found).
- The old-path branch was exercised too: a legacy-shaped path resolves through the payment row of that shop and reaches the file read (it answered a storage 404 for the missing file rather than «الإيصال مش موجود»).
- Cleanup: both shops, both users, both staff rows and the test payment row are deleted. Two 1-pixel test images (`receipt-sweeptesta-…`, `receipt-sweeptestb-…`) stay in the photos bucket because this key has no storage delete scope; no row points at them.
- Expiry and suspension were left exactly as they were: `shopOrdersEnabled` and `shopEntitlements` read the plan code only and ignore due date, grace days and suspension, and a shop with no plan row keeps everything. That question is with the owner, not decided here.

## Area 18: invitations, the last owner, the closed gaps, and a plan with no orders
- Staff add is an invitation (`staff_invites` table, created live). `staff_add` writes a pending invitation and grants nothing; `my_staff_invites` shows it to the person, `staff_accept_invite` checks the address on the invitation is the caller's own, checks the plan's staff cap again, and only then writes the staff row. `staff_decline_invite` and `staff_cancel_invite` close it. The plan's cap counts members plus pending invitations. The staff page lists the pending invitations with «الغ الدعوة», and the shop chooser offers «أقبل» / «أرفض».
- The last owner: `staff_set_role` now refuses to demote the only owner (the same reason `staff_remove` already refuses to remove him).
- Closed: `get_menu_addon_rules_admin` now needs a member of that shop (the public rules read is untouched), and failed sign-in alerts are limited to one per address per ten minutes and fifty per hour.
- A plan without orders: the orders tab disappears from the staff header, and the three order reads (`list_orders_for_day_shop`, `list_orders_shop`, `list_orders_archive`) refuse on the server with «المحل ده منيو للعرض بس…». Upgrading brings them back on the next request, no deploy.
- Grace: `subscription_plans.grace_days` (default 1 day, edited in the plan form) and `graceWindow()` in the server reporting `due_on`, `grace_ends_on`, `in_grace`, `past_grace`. Nothing acts on `past_grace` yet: that decision is with the owner.
- Proved with two throwaway shops and real sessions: addon admin rules answered unauthorized signed out, forbidden for a member of another shop, and ok for a member of that shop; demoting the only owner answered `last-owner`; an invitation created a pending row and left the person with no role (his `staff_list` answered forbidden), he saw the invitation, accepted it, and the staff row appeared; the rate limit answered `logged:false` for a repeat failed sign-in on the same address. Shops, users, staff rows and invitations are all deleted afterwards.
- Note found while proving: the `admin` role is not in `MANAGE_ROLES` (which lists owner and manager), so an invited «مدير» cannot open the staff list. Left as it is; it is a role-model question, not a bug in this pass.

## Area 19: what turned his منيو plan's orders back on, and the dashboard tile that leaked it
- The mechanism, found in code: the backend mapper for `platform_save_subscription_plan` in `src/backend/appwrite.ts` forwarded only code, name, months, price, list price, offer note, features, active and sort. It dropped `orders_enabled`, `entitlements` and `grace_days` from every save that came from the console, so the server applied its own defaults: `orders_enabled: true` and `entitlements: null`. That is exactly the state the منيو row was left in (orders on, entitlements empty, written 2026-12-11T22:04Z).
- A second hole behind it: the quick plan form on the billing page saves an existing plan with name/price/features only, and the client helper `saveSubscriptionPlan` filled the three missing fields itself with `true`, `null` and `1`. So even with the mapper fixed, that save would have turned orders on and wiped the numbers again.
- Fixed in three places: the mapper forwards the three fields; the helper sends them only when the screen actually edited them; the server keeps the stored value when a field does not arrive (`orders_enabled`, `entitlements`, `grace_days`). Deployed, function revision 6b1c766a860620041bc7.
- Nothing in a deploy writes plan rows: the schema script only adds columns, the function deploy only uploads code, and the site build is static.
- The dashboard hub listed «نظرة عامة» and «كل الطلبات» for a plan that includes neither, so the leak was the tile, not the plan row: the server already resolved منيو to orders off by plan code. The hub now builds its rows and drops a tile the plan does not include (`useShopPlan` for the overview, `useShopOrdersEnabled` for orders). `ConsoleHubPage.tsx`.
- Proved on the demo shop wearing a hidden proof plan (orders off, overview off, 5 tables, 1 staff) at 390 and 1280: the hub lists only الطاولات، بيانات المحل، الاشتراك والدفع، الموظفين and the menu-only banner; the overview page says «باقتك الحالية (منيو (إثبات)) مفيهاش النظرة العامة» with «شوف الباقات»; «كل الطلبات» says «…مفيهاش الجزء ده»; the tables page keeps his six rows and says «عندك 6 طاولات وباقتك بتسمح بـ5» with the field already at 5.
- The proof plan, the temporary owner, its staff row and the demo's temporary plan pointer are deleted; the demo shop is back on منيو. His shop was not written to: same plan, same 6 tables, plan row untouched and waiting on his answer.

## Area 20: the two orphan push operations now have a button
- `push_self_test` and `push_status` had no caller anywhere in the app. Wired, not deleted, on the owner's instruction.
- The hub's alert card now carries a second row, «إشعار الطلبات»: the shop's registered-device count from `push_status` («مفيش أجهزة متسجلة» / «جهاز واحد متسجل» / «3 أجهزة متسجلة») and one button, «جرّب الإشعار», which calls `push_self_test` through the same sender a new order uses. No new screen; the row lives inside the existing card, under the same staff gate as the rest of the hub.
- With nothing registered the button does not fire: the card answers «فعّل التنبيهات من الجرس اللي فوق، وبعدها جرّب الإشعار تاني.» If the server cannot be asked at all the row says it could not read the count rather than showing a zero it did not measure.
- The row is shown only on a plan that sells orders: a menu-only shop has nothing to be notified about, which is the same rule the hub uses for its own tiles.
- Proved on the demo shop at 390 on a plan with orders, real session: the row read «مفيش أجهزة متسجلة», the button answered with the sentence above, and no notification was sent. Temporary owner, staff row and password file deleted; demo back on منيو; his shop not written to.

## Area 21: the tables field told the truth about the plan and a lie about the shop
- The field opened on `min(count, cap)`, so a shop with six tables on a plan that allows five saw «5» in the box while the warning under it said to bring the number down to 5. One save from there would have deleted a table the owner never chose to drop.
- Now the field opens on the shop's real count, the excess is marked («أعلى من الباقة» next to the label, the warning naming how many are over: «طاولة واحدة زيادة»), the input's ceiling is the shop's own count while it is over the cap, and a number above the shop's count is refused with «الخانة دي بتقلّل العدد بس».
- Saving the number the shop already has sends nothing: the button is disabled and the handler returns before any request. Before this it went to the server and came back as `table_limit:5`.
- Lowering the count still asks first, and the dialog now names how many go: «هتتشال طاولة واحدة خالص… طاولة 6».
- The section strip under every console header (`ConsoleSectionNav`) now follows the plan the way the hub does: «نظرة عامة» only when the plan has the overview, «الطلبات والمنتجات» and «كل الطلبات» only when it sells orders. Fixed in one place, so every page that prints the strip follows it.
- Proved on the demo shop at 390 with a menu and six tables on the منيو plan: the field reads 6, the chip and the «طاولة واحدة زيادة» sentence show, the save button is disabled, and typing 5 opens the dialog naming one table. Then the shop moved to a plan with orders and no table cap: the strip shows all five sections, the field still reads 6, no chip, no warning, and the save button is disabled because nothing changed. The six demo tables, the temporary owner, its staff row and the password file are deleted; his shop was not written to.

## Area 22: plan consistency sweep — what was gated, what was not, and two facts
Gated now (this pass):
- `admin/day` («الطلبات والمنتجات») had no plan check at all: by address on a منيو plan it printed «تعذر تحميل الطلبات» from a read the server rightly refused. It now shows the same lock sentence as the archive and the board.
- `open_table_session_by_token` and `staff_open_table` wrote a table visit for any plan. A visit exists to carry orders, so both now refuse with `orders-off` on a plan without orders. Measured: opens on a plan with orders, refused on منيو, and no session row is created. The guest's page already treats any open failure as "no visit": the menu renders, the menu-only notice shows, nothing breaks.
- Two stray links: the shop mark in the staff header pointed at the orders board on every plan (now the hub when the plan has no orders), and the overview's two order tiles pointed at the day page (now not links when the plan has no orders).

Already gated before this pass: hub tiles, section strip, overview page, all-orders, barista board, the three order reads and `create_order` server-side, staff add/accept against `max_staff`, `admin_set_table_count` against `max_tables`.

Reported, not changed:
- `admin/staff` shows every staff row but never says how many the plan allows. A shop downgraded with three people on a one-person plan sees three accounts and no mark, unlike the tables page which now says «أعلى من الباقة». Needs his downgrade decision before the sentence is written.
- Delivery settings (`admin_patch_delivery_settings`, `platform_set_delivery_cap`) are writable on a plan without orders. Nothing can be ordered, so nothing can be delivered; harmless today, worth deciding later.
- The plan editor lets the platform owner set «نظرة عامة» without «طلبات». The overview then has no orders to count and shows empty figures. That is a configuration the console permits, not a code defect.
- Two «العودة للطلبات» links inside permission messages (menu admin, prices admin) still point at the board; they are only shown to a non-admin, who on a منيو plan has no board to return to.

Facts, measured:
- No cap on categories or items on any plan. The plan carries four numbers only: orders, overview, max_tables, max_staff. Nothing in the server counts categories or products against a limit.
- After a downgrade, existing rows stay. Tables are deleted only by `admin_set_table_count` and staff only by `staff_remove`; a plan change writes neither. Over the cap the page marks the excess and only allows lowering (with the dialog), and the server refuses a higher count (`table_limit`) and a new member (`staff_limit:<n>`).

## Area 23: his three answers, built
1. A products cap, on the display plan only. `max_products` sits in the same plan JSON as the other numbers: منيو defaults to 70, every other plan to 0, which means no cap. The server enforces it on the create path (`product_limit:<n>`), so a page that hides the button is a hint, not the rule. The plan editor has the field; the products page counts against it («8 من 2 منتج في باقتك»), and at the cap says «وصلت لحد المنتجات في باقتك… شيل منتج أو ترقّي» with «شوف الباقات». Products over the line are marked and hidden from the customer menu.
2. After the grace the shop is gone for customers. `shopServingState` splits a shop into active / grace / past_due, with the grace starting on the later of the due day and the day the status changed, so a suspension gets its own 24 hours. Past it, the bundle, the shop row, the catalog and the categories all refuse with `shop-unavailable`, and the customer sees one plain page. Inside the grace the shop serves normally. The hub carries a red card with «جدّد الاشتراك» and «شوف الباقات» when past due, and an amber one naming the last grace day while in grace.
3. A downgrade locks at once. `planLock` works the lock out from the rows themselves: the first N by their own order stay live and the rest are locked, so a downgrade bites immediately and freeing a slot unlocks the next row without a second write. Staff are ordered owner first, so the owner is never locked out. Locked tables take no visits (`table-locked`), locked accounts are refused on every operation (`staff-locked`), locked products are off the menu. The tables, staff and products pages say the plan's line and mark the rows over it. A plan change writes a `shop_notices` row listing what was locked and pushes the same words.
Closed with it: the plan editor can no longer set «نظرة عامة» without «طلبات» (the server stores `overview && orders`), delivery settings are behind the orders entitlement, and the two «العودة للطلبات» links point at the hub.
Measured on the demo shop with a plan capped at 1 table / 1 staff / 2 products: `product_limit:2` on create, table 52 locked and its visit refused, the second account locked and refused everywhere, 2 of 8 products in the public bundle, `past_due` and the bundle refused with a 2026-12-01 due date, `grace` and the bundle served with yesterday's. Everything temporary is deleted; his shop is untouched.
