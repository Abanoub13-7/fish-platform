import { backend } from '../backend'

/** One branch of the shop: a short name and the address under it. */
export interface ShopBranch {
  name: string
  address: string
}

/** Everything on the identity page: what a customer reads at the top and bottom of the menu. */
export interface ShopIdentity {
  slug: string
  name_ar: string
  name_en: string | null
  phone: string
  phone_alt: string | null
  whatsapp: string | null
  address_ar: string
  address_en: string | null
  branches: ShopBranch[]
  cover_url: string | null
  brand_color: string | null
}

export type ShopIdentityPatch = Partial<Omit<ShopIdentity, 'slug' | 'brand_color'>>

export class ShopIdentityError extends Error {
  constructor(message: string, public technical?: string, public code?: string) {
    super(message)
    this.name = 'ShopIdentityError'
  }
}

function say(err: { message?: string } | null | undefined): ShopIdentityError {
  const technical = err?.message ?? ''
  if (technical.includes('Sign in first')) return new ShopIdentityError('لازم تسجل دخول تاني', technical, 'unauthorized')
  if (technical.includes('name-required')) return new ShopIdentityError('اسم المحل مطلوب', technical, 'name-required')
  if (technical.includes('bad-phone')) return new ShopIdentityError('رقم التليفون مش صحيح', technical, 'bad-phone')
  if (technical.includes('bad-url')) return new ShopIdentityError('لينك الصورة لازم يبدأ بـ https', technical, 'bad-url')
  if (technical.includes('nothing-to-save')) return new ShopIdentityError('مفيش حاجة اتغيرت', technical, 'nothing-to-save')
  return new ShopIdentityError('تعذر حفظ بيانات المحل، جرّب تاني', technical)
}

/** The shop as the console edits it. Owner or manager only; the function checks. */
export async function getShopIdentity(shopId: string): Promise<ShopIdentity> {
  const { data, error } = await backend.call('get_shop_identity', { p_shop_id: shopId })
  if (error || !data) throw say(error)
  const payload = data as { shop?: ShopIdentity } | ShopIdentity
  const shop = (payload as { shop?: ShopIdentity }).shop ?? (payload as ShopIdentity)
  return { ...shop, branches: Array.isArray(shop.branches) ? shop.branches : [] }
}

/** Writes only the fields that changed. */
export async function saveShopIdentity(shopId: string, patch: ShopIdentityPatch): Promise<ShopIdentity> {
  const { data, error } = await backend.call('admin_update_shop', { p_shop_id: shopId, p_patch: patch })
  if (error || !data) throw say(error)
  const payload = data as { shop?: ShopIdentity } | ShopIdentity
  const shop = (payload as { shop?: ShopIdentity }).shop ?? (payload as ShopIdentity)
  return { ...shop, branches: Array.isArray(shop.branches) ? shop.branches : [] }
}
