import { backend } from '../backend'
import { storeConfig, type StoreConfig } from '../config/store'
import { DEFAULT_SHOP_ID } from './shop'
import { getMenuBundle } from './menuBundle'
import { loadMenuSnapshot, saveMenuSnapshotShop } from './menuSnapshot'

/** One row of `get_shop_by_slug`: the shop's public details. */
export interface Shop {
  id: string
  name_ar: string
  name_en: string
  description: string | null
  /** English description, when the shop has one. Optional: older databases do not return it. */
  description_en?: string | null
  phone: string | null
  /** The shop's second number, for calls only. Optional: older rows have no such column. */
  phone_alt?: string | null
  whatsapp: string | null
  address: string | null
  /** The shop's branches as a JSON array of { name, address }, or null. */
  branches?: string | null
  /** English address, when the shop has one. Optional: older databases do not return it. */
  address_en?: string | null
  map_url: string | null
  latitude: number | null
  longitude: number | null
  timezone: string | null
  currency: string | null
  currency_label: string | null
  /** The shop's own colour, or null for the built-in palette. */
  brand_color: string | null
  /** The shop's logo (transparent PNG/SVG/WebP), or null for the built-in logo. */
  logo_url: string | null
  /** The shop's cover image, or null for the built-in hero photo. */
  cover_url: string | null
  /** Colour tokens the admin set by hand. Empty or null = derive them from brand_color. */
  theme_overrides: Record<string, string> | null
}

export type ShopLookup =
  | { status: 'found'; shop: Shop }
  | { status: 'missing' }
  | { status: 'error' }

/** What the platform says about a shop's right to be shown at all. Past the grace on an
 *  expired or suspended plan the shop is not served: customers get one plain page. */
export type ShopServing =
  | { available: true; state: 'active' | 'grace'; grace_ends_on: string | null }
  | { available: false; state: 'past_due'; grace_ends_on: string | null }

export async function shopServing(slug: string): Promise<ShopServing | null> {
  if (!backend.configured) return null
  const { data, error } = await backend.call<{ available?: boolean; state?: string; grace_ends_on?: string | null }>(
    'get_shop_state_by_slug',
    { p_slug: slug },
  )
  if (error || !data) return null
  if (data.available === false) {
    return { available: false, state: 'past_due', grace_ends_on: data.grace_ends_on ?? null }
  }
  return { available: true, state: data.state === 'grace' ? 'grace' : 'active', grace_ends_on: data.grace_ends_on ?? null }
}

const cache = new Map<string, Shop>()

function asShop(data: unknown): Shop | null {
  const row = Array.isArray(data) ? data[0] : data
  if (!row || typeof row !== 'object') return null
  const shop = row as Partial<Shop>
  if (typeof shop.id !== 'string' || typeof shop.name_ar !== 'string') return null
  // The English name is optional in the database. Requiring it here made every /s/<slug>
  // page of a shop without one render "المحل ده مش موجود" for a shop that exists.
  const nameEn = typeof shop.name_en === 'string' && shop.name_en.trim() ? shop.name_en : shop.name_ar
  return {
    id: shop.id,
    name_ar: shop.name_ar,
    name_en: nameEn,
    description: shop.description ?? null,
    description_en: typeof shop.description_en === 'string' && shop.description_en.trim() ? shop.description_en : null,
    phone: shop.phone ?? null,
    phone_alt: typeof shop.phone_alt === 'string' && shop.phone_alt.trim() ? shop.phone_alt : null,
    whatsapp: shop.whatsapp ?? null,
    address: shop.address ?? null,
    branches: typeof shop.branches === 'string' && shop.branches.trim() ? shop.branches : null,
    address_en: typeof shop.address_en === 'string' && shop.address_en.trim() ? shop.address_en : null,
    map_url: shop.map_url ?? null,
    latitude: shop.latitude ?? null,
    longitude: shop.longitude ?? null,
    timezone: shop.timezone ?? null,
    currency: shop.currency ?? null,
    currency_label: shop.currency_label ?? null,
    brand_color: shop.brand_color ?? null,
    logo_url: shop.logo_url ?? null,
    cover_url: shop.cover_url ?? null,
    theme_overrides: asOverrides(shop.theme_overrides),
  }
}

/** Only a plain object of string -> string is kept; anything else means "derive it". */
function asOverrides(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const out: Record<string, string> = {}
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw === 'string') out[key] = raw
  }
  return Object.keys(out).length ? out : null
}

/** The built-in details of the original shop, used only when the lookup cannot reach the database. */
export function fallbackShop(): Shop {
  return {
    id: DEFAULT_SHOP_ID,
    name_ar: storeConfig.nameAr,
    name_en: storeConfig.nameEn,
    description: storeConfig.description,
    description_en: null,
    phone: storeConfig.phone,
    phone_alt: null,
    whatsapp: storeConfig.whatsapp ?? null,
    address: storeConfig.address,
    branches: null,
    map_url: storeConfig.location.mapUrl,
    latitude: null,
    longitude: null,
    timezone: null,
    currency: null,
    currency_label: null,
    brand_color: null,
    logo_url: null,
    cover_url: null,
    theme_overrides: null,
  }
}

export async function loadShop(slug: string): Promise<ShopLookup> {
  const hit = cache.get(slug)
  if (hit) return { status: 'found', shop: hit }
  // No database configured (local preview): only the built-in shop exists.
  if (!backend.configured) return slug === DEFAULT_SHOP_ID ? { status: 'found', shop: fallbackShop() } : { status: 'missing' }
  // The menu bundle carries the shop record too, so the first paint costs one request
  // instead of one here plus five on the menu. Null when the function is not installed.
  const bundle = await getMenuBundle(slug)
  const bundled = bundle ? asShop(bundle.shop) : null
  if (bundled) {
    cache.set(slug, bundled)
    saveMenuSnapshotShop(slug, bundled)
    return { status: 'found', shop: bundled }
  }
  const { data, error } = await backend.call('get_shop_by_slug', { p_slug: slug })
  if (error) {
    // A network or server problem is not "this shop does not exist". A shop this phone
    // has already opened keeps its real record, so its menu still opens with no
    // connection; without one, the original shop keeps its built-in details and the
    // others show a retry.
    const saved = loadMenuSnapshot(slug)?.shop
    if (saved) {
      cache.set(slug, saved)
      return { status: 'found', shop: saved }
    }
    return slug === DEFAULT_SHOP_ID ? { status: 'found', shop: fallbackShop() } : { status: 'error' }
  }
  const shop = asShop(data)
  if (!shop) return { status: 'missing' }
  cache.set(slug, shop)
  saveMenuSnapshotShop(slug, shop)
  return { status: 'found', shop }
}

/** Builds the StoreConfig shape the info components already use, from the shop record. */
/** A framed OpenStreetMap view around the shop's pin, or Google's search frame without one. */
export function osmEmbed(latitude: number | null, longitude: number | null, mapQuery: string): string {
  const lat = Number(latitude)
  const lon = Number(longitude)
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) {
    return `https://www.google.com/maps?q=${encodeURIComponent(mapQuery)}&output=embed`
  }
  const box = [lon - 0.006, lat - 0.003, lon + 0.006, lat + 0.003].map((n) => n.toFixed(4)).join('%2C')
  return `https://www.openstreetmap.org/export/embed.html?bbox=${box}&layer=mapnik&marker=${lat.toFixed(5)}%2C${lon.toFixed(5)}`
}

/**
 * The shop's branches, one readable line each.
 *
 * A shop with several branches must never show one address as if it were the whole shop:
 * every branch carries its own name and address, and a customer in Makkah reads Makkah.
 * The column is a JSON string; anything unparseable falls back to the shop's own address.
 */
function parseBranches(shop: Shop): StoreConfig['branches'] {
  const fallback = shop.address
    ? [{ name: shop.name_ar, nameEn: shop.name_en, address: shop.address, addressEn: shop.address_en?.trim() || undefined, phone: shop.phone ?? '', mapUrl: shop.map_url ?? '' }]
    : []
  if (!shop.branches) return fallback
  try {
    const parsed: unknown = JSON.parse(shop.branches)
    if (!Array.isArray(parsed)) return fallback
    const rows = parsed.flatMap((entry) => {
      if (!entry || typeof entry !== 'object') return []
      const row = entry as Record<string, unknown>
      const name = typeof row.name === 'string' ? row.name.trim() : ''
      const address = typeof row.address === 'string' ? row.address.trim() : ''
      if (!name && !address) return []
      const query = encodeURIComponent(`${name} ${address}`.trim())
      return [{
        name,
        address,
        phone: shop.phone ?? '',
        mapUrl: shop.map_url || `https://www.google.com/maps/search/?api=1&query=${query}`,
      }]
    })
    return rows.length ? rows : fallback
  } catch {
    return fallback
  }
}

export function shopToConfig(shop: Shop): StoreConfig {
  const isDefault = shop.id === DEFAULT_SHOP_ID
  const address = shop.address ?? ''
  const phone = shop.phone ?? ''
  const mapQuery = encodeURIComponent(address)
  const mapUrl = shop.map_url || `https://www.google.com/maps/search/?api=1&query=${mapQuery}`
  return {
    nameAr: shop.name_ar,
    nameEn: shop.name_en,
    description: shop.description || `المنيو الرقمي الرسمي لـ ${shop.name_en}`,
    descriptionEn: shop.description_en?.trim() || undefined,
    branchesHeading: isDefault ? storeConfig.branchesHeading : shop.name_ar,
    branchesHeadingEn: isDefault ? storeConfig.branchesHeadingEn : shop.name_en,
    phone,
    whatsapp: shop.whatsapp ?? undefined,
    address,
    addressEn: shop.address_en?.trim() || undefined,
    location: {
      latitude: shop.latitude ?? undefined,
      longitude: shop.longitude ?? undefined,
      mapUrl,
      // The shop's pin, drawn from its own coordinates. Google's `output=embed` frame is
      // refused on most phones now, which is what left this card blank, so the frame comes
      // from OpenStreetMap, which is meant to be embedded and needs no key.
      embedUrl: osmEmbed(shop.latitude, shop.longitude, mapQuery),
    },
    branches: parseBranches(shop),
    phones: [
      ...(phone ? [{ number: phone, whatsapp: Boolean(shop.whatsapp) }] : []),
      ...(shop.phone_alt && shop.phone_alt !== phone ? [{ number: shop.phone_alt }] : []),
    ],
    social: isDefault ? storeConfig.social : undefined,
  }
}
