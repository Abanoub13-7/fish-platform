/**
 * Web Push for the order board, on this platform's own keys.
 *
 * The keys are this project's: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT
 * live in this function's variables, and subscriptions live in the `push_subscriptions`
 * table of this project's own database. Nothing here reads or writes another product's
 * keys, database or telemetry: if those variables are absent, push is simply off.
 *
 * A push that a dead device refuses (404/410 from its push service) is marked dead on
 * the row instead of being retried forever. Every other failure is counted and swallowed:
 * an alert must never be the reason an order fails to save.
 */
import webpush from 'web-push'

const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || ''
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || ''
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:support@fish-menu.app'

let ready = false
function configure() {
  if (ready) return true
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return false
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY)
  ready = true
  return true
}

export function pushConfigured() {
  return Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY)
}

async function subscriptionsFor(db, shopId) {
  return db.list('push_subscriptions', [
    { method: 'equal', attribute: 'shop_id', values: [shopId] },
    { method: 'limit', values: [500] },
  ])
}

/** Sends one payload to every live device of a shop. Returns counts, never throws. */
export async function sendToShop(db, shopId, payload) {
  if (!configure()) return { configured: false, devices: 0, sent: 0, dead: 0, failed: 0 }
  let rows = []
  try {
    rows = await subscriptionsFor(db, shopId)
  } catch (error) {
    return { configured: true, devices: 0, sent: 0, dead: 0, failed: 0, error: String(error?.message || error) }
  }
  const live = rows.filter((row) => !row.dead_at)
  let sent = 0
  let dead = 0
  let failed = 0
  await Promise.all(live.map(async (row) => {
    const subscription = { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }
    try {
      await webpush.sendNotification(subscription, JSON.stringify(payload), { TTL: 600 })
      sent += 1
    } catch (error) {
      const status = error?.statusCode
      if (status === 404 || status === 410) {
        dead += 1
        try {
          await db.update('push_subscriptions', row.$id ?? row.id, { dead_at: new Date().toISOString() })
        } catch {
          // The row is gone already; nothing to mark.
        }
      } else {
        failed += 1
      }
    }
  }))
  const summary = { configured: true, devices: live.length, sent, dead, failed }
  // The function's own log is the only place a send that never became a notification can
  // be seen from the server side, so every fan-out leaves one line behind.
  console.log('push', JSON.stringify(summary))
  return summary
}

/** The alert a staff phone shows when a table sends an order. */
export function newOrderPayload(order, shopName) {
  const total = Math.round(Number(order.total_amount) || 0)
  const table = order.table_number ? `طاولة ${order.table_number}` : ''
  return {
    title: 'طلب جديد',
    body: [table, order.display_code, `${total} جنيه`].filter(Boolean).join(' · '),
    shop: shopName || '',
    order_id: order.$id ?? order.id ?? '',
    display_code: order.display_code || '',
    table_number: order.table_number ?? null,
    url: `/s/${order.shop_id}/barista`,
    tag: `order-${order.$id ?? order.id ?? ''}`,
  }
}
