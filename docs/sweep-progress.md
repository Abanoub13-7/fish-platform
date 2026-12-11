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

## Tables — in progress
`admin_table_count_preview` built; `admin_set_table_count` now returns `{count, removed}`
and honours the confirm list, so the page says «تم حفظ 3 طاولة» instead of `undefined`.
Left: verify the reduce path with the delete confirm end to end.

## Subscriptions — not started
`platform_subscriptions_board`, `platform_stats`, `platform_subscription_plans`,
`platform_confirm_payment`, `platform_mark_shop_paid` and the rest of `lib/platform.ts`.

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
