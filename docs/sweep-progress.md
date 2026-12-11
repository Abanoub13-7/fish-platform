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
